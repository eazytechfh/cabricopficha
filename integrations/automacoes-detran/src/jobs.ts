import { randomUUID } from "node:crypto"
import puppeteer, { type Browser } from "puppeteer-core"
import type { ConsultaInput, Etapa, Job } from "./types.js"
import { consultarPontuacao, type PontuacaoDados } from "./pontuacao.js"
import { consultarProcesso } from "./processos.js"
import { persistir } from "./persist.js"
import { comContexto, log } from "./logger.js"

const jobs = new Map<string, Job>()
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
    executar(job).catch(() => undefined).finally(() => { ativos--; pump() })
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
    await rodar("pontuacao", async () => { const r = await consultarPontuacao(browser!, job.input); dados = r.dados; return r.etapa })
    await rodar("cassacao", () => consultarProcesso("cassacao", browser!, job.input))
    await rodar("suspensao", () => consultarProcesso("suspensao", browser!, job.input))
    const persistido = await persistir(job, dados).catch(() => false)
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
    await browser?.close().catch(() => undefined)
    touch()
  }
}

setInterval(() => {
  const ttl = (Number(process.env.JOB_TTL_MINUTES) || 60) * 60_000
  for (const [id, j] of jobs) {
    if ((j.status === "concluido" || j.status === "erro") && Date.now() - Date.parse(j.updated_at) > ttl) jobs.delete(id)
  }
}, 60_000).unref()
