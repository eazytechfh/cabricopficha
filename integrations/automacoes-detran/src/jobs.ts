import { randomUUID } from "node:crypto"
import puppeteer, { type Browser } from "puppeteer-core"
import type { ConsultaInput, Etapa, Job } from "./types.js"
import { consultarPontuacao, type PontuacaoDados } from "./pontuacao.js"
import { consultarProcesso } from "./processos.js"
import { persistir } from "./persist.js"
import { comContexto, log } from "./logger.js"

const jobs = new Map<string, Job>()
const navegadores = new Map<string, Browser>()
const fila: string[] = []
let ativos = 0
const concorrencia = () => Math.max(1, Number(process.env.JOB_CONCURRENCY) || 1)
export const maxFila = () => Number(process.env.MAX_QUEUE) || 50
const pendente = (): Etapa => ({ status: "pendente" })

export function filaCheia() { return fila.length >= maxFila() }
export function stats() { return { fila: fila.length, ativos } }

export function criarJob(input: ConsultaInput): Job {
  const now = new Date().toISOString()
  const job: Job = {
    job_id: randomUUID(), status: "em_fila", input, created_at: now, updated_at: now,
    etapas: { pontuacao: pendente(), cassacao: pendente(), suspensao: pendente() },
  }
  jobs.set(job.job_id, job)
  fila.push(job.job_id)
  setImmediate(pump)
  return job
}

export function obterJob(id: string) { return jobs.get(id) }

/** Consultas em fila/andamento, para o CRM mostrar o que roda em segundo plano. Sem dados pessoais alem do CPF mascarado. */
export function listarAtivos() {
  return [...jobs.values()]
    .filter((j) => j.status === "em_fila" || j.status === "em_andamento")
    .map((j) => ({
      job_id: j.job_id, status: j.status, created_at: j.created_at, consultor_id: j.input.consultor_id,
      rotulo: `CPF ***.${j.input.cpf.slice(3, 6)}.***-**`, etapas: j.etapas,
    }))
}

/** Visao publica: nunca expoe CPF/CNH/datas. */
export function visaoPublica(job: Job) {
  const { input: _i, ...resto } = job
  return resto
}

function pump() {
  while (ativos < concorrencia() && fila.length) {
    const id = fila.shift()!
    const job = jobs.get(id)
    if (!job) continue
    ativos++
    comLimite(job).catch(() => undefined).finally(() => { ativos--; pump() })
  }
}

const limiteMs = () => Math.max(1, Number(process.env.JOB_TIMEOUT_MINUTES) || 20) * 60_000

/** Um job travado nao pode bloquear a fila: ao estourar o limite, etapas pendentes viram erro TIMEOUT_JOB. */
async function comLimite(job: Job) {
  let timer: NodeJS.Timeout | undefined
  const estouro = new Promise<"timeout">((r) => { timer = setTimeout(() => r("timeout"), limiteMs()) })
  const r = await Promise.race([executar(job).then(() => "ok" as const), estouro])
  clearTimeout(timer)
  if (r === "timeout") {
    await navegadores.get(job.job_id)?.close().catch(() => undefined) // derruba chamadas pendentes do job travado
    for (const k of Object.keys(job.etapas) as Array<keyof Job["etapas"]>) {
      if (job.etapas[k].status !== "concluida") job.etapas[k] = { status: "concluida", resultado: "erro", encontrado: null, erro_codigo: "TIMEOUT_JOB" }
    }
    job.status = "erro"; job.persistencia ??= "falhou"; job.updated_at = new Date().toISOString()
    log("error", "job_timeout", { job_id: job.job_id })
  }
}

async function executar(job: Job) {
  const touch = () => { job.updated_at = new Date().toISOString() }
  job.status = "em_andamento"; touch()
  const inicio = Date.now()
  log("info", "job_iniciado", { job_id: job.job_id })
  let browser: Browser | undefined
  let dados: PontuacaoDados | undefined
  try {
    browser = await puppeteer.launch({
      headless: true,
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/chromium",
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
    })
    navegadores.set(job.job_id, browser)
    // Etapas independentes: falha de uma nao afeta as outras.
    const rodar = (nome: "pontuacao" | "cassacao" | "suspensao", fn: () => Promise<Etapa>) => comContexto({ job_id: job.job_id, etapa: nome }, async () => {
      job.etapas[nome] = { status: "em_andamento" }; touch()
      log("info", "etapa_iniciada")
      const t0 = Date.now()
      try { job.etapas[nome] = await fn() }
      catch { job.etapas[nome] = { status: "concluida", resultado: "erro", encontrado: null, erro_codigo: "ERRO_INESPERADO" } }
      touch()
      log(job.etapas[nome].resultado === "erro" ? "warn" : "info", "etapa_concluida", { resultado: job.etapas[nome].resultado, erro_codigo: job.etapas[nome].erro_codigo, ms: Date.now() - t0 })
    })
    // As tres consultas usam sites e captchas independentes: rodam em paralelo (cada uma com sua pagina).
    await Promise.all([
      rodar("pontuacao", async () => { const r = await consultarPontuacao(browser!, job.input); dados = r.dados; return r.etapa }),
      rodar("cassacao", () => consultarProcesso("cassacao", browser!, job.input)),
      rodar("suspensao", () => consultarProcesso("suspensao", browser!, job.input)),
    ])
    // Negativo de processo so e forte se a pontuacao confirmou que CPF/CNH/datas existem no Detran.
    // (Teste com identidade inexistente: cassacao e suspensao voltaram "negativo" mesmo assim.)
    // Se a pontuacao chegou a carregar o resumo (falhou depois, ao listar infracoes), a identidade existe.
    const identidadeExiste = !["erro"].includes(job.etapas.pontuacao.resultado ?? "") || /^(INFRACOES_FALHOU|PONTUACAO_NAO_CLASSIFICAVEL)$/.test(job.etapas.pontuacao.erro_codigo ?? "")
    if (!identidadeExiste) {
      for (const k of ["cassacao", "suspensao"] as const) {
        if (job.etapas[k].resultado === "negativo") job.etapas[k] = { ...job.etapas[k], aviso: "IDENTIDADE_NAO_CONFIRMADA" }
      }
    }
    if (job.etapas.suspensao.erro_codigo === "TIMEOUT_JOB" || job.persistencia) return // job ja encerrado pelo limite de tempo
    const persistido = await persistir(job, dados).catch(() => false)
    // Falha de gravacao fica visivel: status "erro" + persistencia "falhou" (as etapas continuam legiveis no job).
    job.persistencia = persistido ? "ok" : "falhou"
    job.status = persistido ? "concluido" : "erro"
    log(persistido ? "info" : "error", "job_finalizado", { job_id: job.job_id, status: job.status, ms: Date.now() - inicio })
    if (!persistido) log("error", "job_persistencia_falhou", { job_id: job.job_id })
  } catch (e) {
    for (const k of Object.keys(job.etapas) as Array<keyof Job["etapas"]>) {
      if (job.etapas[k].status !== "concluida") job.etapas[k] = { status: "concluida", resultado: "erro", encontrado: null, erro_codigo: "NAVEGADOR_INDISPONIVEL" }
    }
    job.status = "erro"
    log("error", "job_falhou", { job_id: job.job_id })
  } finally {
    navegadores.delete(job.job_id)
    await browser?.close().catch(() => undefined)
    if (job.persistencia !== "falhou" || job.status !== "erro") touch()
  }
}

setInterval(() => {
  const ttl = (Number(process.env.JOB_TTL_MINUTES) || 60) * 60_000
  for (const [id, j] of jobs) {
    if ((j.status === "concluido" || j.status === "erro") && Date.now() - Date.parse(j.updated_at) > ttl) jobs.delete(id)
  }
}, 60_000).unref()
