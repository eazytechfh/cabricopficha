import type { Browser, Page } from "puppeteer-core"
import * as TwoCaptcha from "2captcha"
import type { ConsultaInput, Etapa } from "./types.js"
import { log } from "./logger.js"

// Acompanhamento de processo administrativo (suspensao / cassacao) do GAIDE Web (Detran-RJ).
// Formularios oficiais (confirmados por inspecao do HTML em 2026-12-18):
//   POST de pagina inteira (sem AJAX) para <URL>/busca, campos: cpf (#cpf), cnh (#cnh),
//   dataNascimento (#dataNascimento), dataPrimeiraHabilitacao (#dataPrimeiraHabilitacao) em dd/mm/yyyy,
//   reCAPTCHA v2 (g-recaptcha-response) e botao <button name="nameConsultar" type="submit">.
//   Nao existe campo de UF nesses formularios.
// NAO confirmado: o HTML da resposta (tabela/mensagens de "encontrado"/"nao encontrado"). Por isso a
// classificacao e conservadora: positivo so com tabela com coluna "Processo" e linha com identificador;
// negativo so com a mensagem oficial configurada em env; todo o resto e erro (nunca negativo).
// Nada da pagina e persistido: so campos whitelisted, truncados e sem CPF/CNH.

export type TipoProcesso = "cassacao" | "suspensao"
const SITE_KEY = "6LdbMaYUAAAAAKDuamVtV8-MfAqzU9bbvoZMiJOv"
const BASE = "http://multas.detran.rj.gov.br/gaideweb2"
export const URLS: Record<TipoProcesso, string> = {
  suspensao: `${BASE}/acompanhamentoRecursoSuspensao`,
  cassacao: `${BASE}/acompanhamentoRecursoCassacao`,
}
const NEGATIVO_ENV: Record<TipoProcesso, string> = {
  suspensao: "DETRAN_PROCESSO_SUSPENSAO_NEGATIVO_TEXT",
  cassacao: "DETRAN_PROCESSO_CASSACAO_NEGATIVO_TEXT",
}

const MAX_LINHAS = 20, MAX_TABELAS = 5, MAX_ALERTAS = 5, MAX_TEXTO = 200, MAX_VALOR = 120

/** Snapshot reduzido da resposta (nunca o HTML/texto inteiro). */
export type Snapshot = {
  formPresente: boolean
  /** a mensagem negativa oficial configurada aparece no corpo da pagina (calculado no navegador) */
  marcadorNegativo: boolean
  alertas: string[]
  tabelas: { cabecalhos: string[]; linhas: string[][] }[]
  mensagens: string[]
  /** paineis (.panel) da pagina de resultado: Dados do Processo, Infracoes do Processo, ANDAMENTOS */
  paineis?: Painel[]
}
export type Painel = { titulo: string; tabelas: { cab: string[]; linhas: string[][] }[] }
export type Detalhe = {
  data_processo?: string; prazo_suspensao?: string; total_multas?: string; total_pontos?: string
  prazos?: Record<string, string>
  infracoes?: Record<string, string>[]
  andamentos?: Record<string, string>[]
  /** true se infracoes/andamentos foram cortados pelos limites de extracao (lista incompleta) */
  truncado?: boolean
}
export type Classificacao = { resultado: "positivo" | "negativo" | "erro"; processos?: Record<string, unknown>[]; erro_codigo?: string }

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase()

/** "yyyy-mm-dd" ou "dd/mm/yyyy" -> "dd/mm/yyyy" (exigido pelo datepicker); null se invalida. */
export function formatarData(v: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v), br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v)
  const p = iso ? [iso[3], iso[2], iso[1]] : br ? [br[1], br[2], br[3]] : null
  if (!p) return null
  const [d, m, y] = p as [string, string, string]
  const dt = new Date(Date.UTC(+y, +m - 1, +d))
  if (dt.getUTCFullYear() !== +y || dt.getUTCMonth() !== +m - 1 || dt.getUTCDate() !== +d) return null
  return `${d}/${m}/${y}`
}

// Colunas aceitas (por cabecalho normalizado). Qualquer outra coluna e descartada.
const CAMPOS: [string, RegExp][] = [
  ["numero_processo", /processo/],
  ["situacao", /situacao|status/],
  ["fase", /fase|andamento|etapa|movimento/],
  ["instancia", /instancia/],
  ["data", /^data/],
]

function limpar(v: string, segredos: string[]): string {
  let s = v.replace(/\s+/g, " ").trim()
  for (const x of segredos) if (x) s = s.split(x).join("[omitido]")
  return s.slice(0, MAX_VALOR)
}

const MAX_INFRACOES = 30, MAX_ANDAMENTOS = 60, MAX_DET = 160
const INFRACAO_CAMPOS: [string, RegExp][] = [
  ["numero_auto", /auto de infracao/], ["placa", /^placa/], ["orgao", /^orgao/], ["data", /^data/], ["hora", /^hora/],
  ["enquadramento", /enquadramento/], ["descricao", /descricao/], ["pontos", /^pontos/],
]
const DADOS_CAMPOS: [string, RegExp][] = [
  ["data_processo", /data do processo/], ["prazo_suspensao", /prazo suspensao/], ["total_multas", /total de multas/], ["total_pontos", /total de pontos/],
]
const ANDAMENTO_CAMPOS: [string, RegExp][] = [["evento", /^evento:?$/], ["data", /^data:?$/], ["entregue", /^entregue:?$/], ["rastreamento", /^numero de rastreamento/]]

function lim(v: string, segredos: string[]): string {
  let r = v.replace(/\s+/g, " ").trim()
  for (const x of segredos) if (x) r = r.split(x).join("[omitido]")
  return r.slice(0, MAX_DET)
}

/** Dados do processo (datas/totais/prazos), infracoes do processo e andamentos, a partir dos paineis da pagina. */
export function extrairDetalhe(paineis: Painel[] | undefined, segredos: string[] = []): Detalhe {
  const d: Detalhe = {}
  for (const p of paineis ?? []) {
    const t = norm(p.titulo)
    if (t.startsWith("dados do processo")) {
      for (const tab of p.tabelas) {
        const cab = tab.cab.map(norm), linha = tab.linhas[0] ?? []
        const prazos = cab.some((c) => /^prazo/.test(c)) && !cab.some((c) => /prazo suspensao/.test(c))
        cab.forEach((c, i) => {
          const v = lim(linha[i] ?? "", segredos)
          if (!v || /^x+(\/x+)*$/i.test(v)) return // "xx/xx/xxxx" = prazo nao aplicavel
          if (prazos) { (d.prazos ??= {})[c.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")] = v; return }
          const k = DADOS_CAMPOS.find(([, re]) => re.test(c))?.[0] as keyof Detalhe | undefined
          if (k && k !== "prazos" && k !== "infracoes" && k !== "andamentos" && k !== "truncado" && !d[k]) d[k] = v
        })
      }
    } else if (t.startsWith("infracoes do processo")) {
      const lista: Record<string, string>[] = []
      for (const tab of p.tabelas) {
        const cab = tab.cab.map(norm)
        for (const linha of tab.linhas) {
          const item: Record<string, string> = {}
          cab.forEach((c, i) => { const k = INFRACAO_CAMPOS.find(([, re]) => re.test(c))?.[0]; const v = lim(linha[i] ?? "", segredos); if (k && v && !(k in item)) item[k] = v })
          if (item.numero_auto || item.descricao) lista.push(item)
          if (lista.length >= MAX_INFRACOES) break
        }
      }
      d.infracoes = lista
      if (p.tabelas.some((tab) => tab.linhas.length > MAX_INFRACOES)) d.truncado = true
    } else if (t.startsWith("andamentos")) {
      const lista: Record<string, string>[] = []
      for (const tab of p.tabelas) {
        const item: Record<string, string> = {}
        for (const linha of tab.linhas) {
          const rot = norm(linha[0] ?? "")
          const k = ANDAMENTO_CAMPOS.find(([, re]) => re.test(rot))?.[0]
          const v = lim(linha[1] ?? "", segredos)
          if (k && v && !(k in item)) item[k] = v
        }
        if (item.evento) lista.push(item)
        if (lista.length >= MAX_ANDAMENTOS) break
      }
      d.andamentos = lista
      if (p.tabelas.length > MAX_ANDAMENTOS) d.truncado = true
    }
  }
  return d
}

export function classificarResposta(s: Snapshot, segredos: string[] = []): Classificacao {
  const alertas = s.alertas.map(norm)
  if (alertas.some((a) => /captcha|robo|recaptcha|resposta cont/.test(a))) return { resultado: "erro", erro_codigo: "CAPTCHA_REJEITADO" }
  if (alertas.some((a) => /invalid|incorret|obrigatori|preench/.test(a))) return { resultado: "erro", erro_codigo: "DADOS_REJEITADOS" }

  const processos: Record<string, unknown>[] = []
  for (const t of s.tabelas.slice(0, MAX_TABELAS)) {
    const cab = t.cabecalhos.map(norm)
    if (!cab.some((c) => /processo/.test(c))) continue
    const mapa = cab.map((c) => CAMPOS.find(([, re]) => re.test(c))?.[0])
    for (const linha of t.linhas) {
      const item: Record<string, unknown> = {}
      linha.forEach((cel, i) => {
        const k = mapa[i]
        if (k && !(k in item) && cel.trim()) item[k] = limpar(cel, segredos)
      })
      // Linha so conta como processo se tiver identificador com digitos (evita linha vazia/aviso).
      if (typeof item.numero_processo === "string" && /\d{4,}/.test(item.numero_processo)) processos.push(item)
      if (processos.length >= MAX_LINHAS) break
    }
  }
  // Mensagens oficiais observadas em consultas reais (2026-12-18): cassacao sem processo -> "PROCESSO INEXISTENTE";
  // suspensao sem processo -> "Ocorreu um erro ao tentar listar processos de suspensao" (so vira negativo apos repeticao).
  const inexistente = alertas.some((a) => /processo inexistente/.test(a))
  if (processos.length && (s.marcadorNegativo || inexistente)) return { resultado: "erro", erro_codigo: "RESPOSTA_CONFLITANTE" }
  if (!processos.length && inexistente) return { resultado: "negativo" }
  if (!processos.length && alertas.some((a) => /erro ao tentar listar processos/.test(a))) return { resultado: "erro", erro_codigo: "LISTAGEM_FALHOU" }
  if (processos.length) {
    // A pagina mostra um unico processo: dados complementares, infracoes e andamentos vao nele.
    processos[0] = { ...processos[0], ...extrairDetalhe(s.paineis, segredos) }
    return { resultado: "positivo", processos }
  }
  if (s.marcadorNegativo && s.tabelas.every((t) => !t.cabecalhos.some((c) => /processo/.test(norm(c))) || t.linhas.length === 0)) {
    return { resultado: "negativo" }
  }
  return { resultado: "erro", erro_codigo: s.formPresente ? "RESPOSTA_NAO_RECONHECIDA" : "RESPOSTA_NAO_CLASSIFICAVEL" }
}

/** Extrai do DOM apenas o snapshot limitado. Script em string para evitar helpers injetados pelo bundler. */
async function capturar(page: Page, negativo: string): Promise<Snapshot> {
  const script = `((neg, M) => {
    const clean = (v) => (v || "").replace(/\\s+/g, " ").trim().slice(0, M.txt)
    const norm = (s) => s.normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").replace(/\\s+/g, " ").trim().toLowerCase()
    const alertas = Array.from(document.querySelectorAll(".alert, .contentModal, .text-danger, .has-error .help-block, .error, .erro"))
      .map((e) => clean(e.textContent)).filter(Boolean).slice(0, M.al)
    const tabelas = Array.from(document.querySelectorAll("table")).slice(0, M.tb).map((t) => {
      const rows = Array.from(t.querySelectorAll("tr"))
      const cells = (r) => Array.from(r.querySelectorAll("th, td")).map((c) => clean(c.textContent))
      const head = rows.find((r) => r.querySelector("th")) || rows[0]
      const cabecalhos = head ? cells(head) : []
      const linhas = rows.filter((r) => r !== head && r.querySelector("td")).slice(0, M.ln).map(cells)
      return { cabecalhos, linhas }
    })
    const marcadorNegativo = !!neg && norm(document.body ? document.body.innerText : "").includes(norm(neg))
    const mensagens = (document.body ? document.body.innerText : "").split("\\n")
      .map((s) => clean(s)).filter((s) => /encontrad|localizad|nenhum|n[aã]o consta|inexistent|captcha|processo/i.test(s))
      .slice(-8)
    const paineis = Array.from(document.querySelectorAll(".panel")).map((p) => {
      const tt = p.querySelector(":scope > .panel-heading .panel-title")
      const tabelas = Array.from(p.querySelectorAll("table")).filter((t) => t.closest(".panel") === p).slice(0, M.an).map((t) => ({
        cab: Array.from(t.querySelectorAll("thead th")).map((c) => clean(c.textContent)).filter(Boolean),
        linhas: Array.from(t.querySelectorAll("tbody tr")).slice(0, M.lp).map((r) => Array.from(r.querySelectorAll("th, td")).map((c) => clean(c.textContent))),
      }))
      return { titulo: tt ? clean(tt.textContent) : "", tabelas }
    }).filter((p) => p.titulo).slice(0, 12)
    return { paineis, formPresente: !!document.getElementById("cpf") && !!document.getElementById("dataNascimento"), marcadorNegativo, alertas, tabelas, mensagens }
  })(${JSON.stringify(negativo)}, ${JSON.stringify({ txt: MAX_TEXTO, al: MAX_ALERTAS, tb: MAX_TABELAS, ln: MAX_LINHAS, lp: MAX_INFRACOES + 1, an: MAX_ANDAMENTOS + 1 })})`
  return (await page.evaluate(script)) as Snapshot
}

async function consultarSite(tipo: TipoProcesso, browser: Browser, input: ConsultaInput): Promise<Etapa> {
  const erro = (erro_codigo: string): Etapa => ({ status: "concluida", resultado: "erro", encontrado: null, erro_codigo })
  const apiKey = process.env.TWOCAPTCHA_API_KEY
  if (!apiKey) return erro("CAPTCHA_NAO_CONFIGURADO")
  const nasc = formatarData(input.data_nascimento), prim = formatarData(input.data_primeira_cnh)
  if (!nasc || !prim) return erro("DATA_INVALIDA")

  const url = URLS[tipo]
  let page: Page | undefined
  let passo = "captcha"
  try {
    const solver = new (TwoCaptcha as any).Solver(apiKey)
    log("info", "captcha_solicitado", { site: tipo })
    let t = Date.now()
    const captcha = await solver.recaptcha(SITE_KEY, url)
    log("info", "captcha_resolvido", { site: tipo, ms: Date.now() - t })
    passo = "abrir_site"; t = Date.now()
    page = await browser.newPage()
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.waitForSelector("#cpf", { timeout: 15000 })
    log("info", "site_aberto", { site: tipo, pagina: url.replace(/^https?:\/\/[^/]+/, ""), ms: Date.now() - t })
    // Valores definidos direto (datepicker bootstrap so aceita dd/mm/yyyy e mascaras usam eventos legados).
    await page.evaluate(`((v) => {
      for (const [id, val] of Object.entries(v)) { const el = document.getElementById(id); if (el) { el.value = val; el.dispatchEvent(new Event("change", { bubbles: true })) } }
      const t = document.getElementById("g-recaptcha-response") || document.querySelector("textarea[name='g-recaptcha-response']")
      if (t) { t.innerHTML = v.__token; t.value = v.__token }
    })(${JSON.stringify({ cpf: input.cpf, cnh: input.cnh, dataNascimento: nasc, dataPrimeiraHabilitacao: prim, __token: captcha.data })})`)
    passo = "enviar_formulario"; t = Date.now()
    log("info", "formulario_enviado", { site: tipo })
    await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 30000 }),
      page.click("button[name='nameConsultar']"),
    ])
    passo = "ler_resposta"
    const snap = await capturar(page, (process.env[NEGATIVO_ENV[tipo]] || "").trim())
    const cpfFormatado = input.cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4")
    const c = classificarResposta(snap, [input.cpf, cpfFormatado, input.cnh, input.data_nascimento, input.data_primeira_cnh, nasc, prim])
    const p0 = c.processos?.[0] as { infracoes?: unknown[]; andamentos?: unknown[] } | undefined
    log(c.resultado === "erro" ? "warn" : "info", "resposta_recebida", {
      site: tipo, ms: Date.now() - t, resultado: c.resultado, erro_codigo: c.erro_codigo,
      infracoes: p0?.infracoes?.length, andamentos: p0?.andamentos?.length,
    })
    if (c.resultado === "positivo") return { status: "concluida", resultado: "positivo", encontrado: true, processos: c.processos }
    if (c.resultado === "negativo") return { status: "concluida", resultado: "negativo", encontrado: false, processos: [] }
    return erro(c.erro_codigo ?? "RESPOSTA_NAO_CLASSIFICAVEL")
  } catch (e) {
    const m = e instanceof Error ? e.message : ""
    const codigo = /timeout/i.test(m) ? "TIMEOUT" : /captcha/i.test(m) ? "CAPTCHA_FALHOU" : /net::|ECONN|ENOTFOUND/i.test(m) ? "DETRAN_INDISPONIVEL" : "ERRO_INESPERADO"
    log("warn", "passo_falhou", { site: tipo, passo, erro_codigo: codigo })
    return erro(codigo)
  } finally {
    await page?.close().catch(() => undefined)
  }
}

// Adaptadores independentes: cada um tem URL, env de mensagem negativa e captcha proprios.
type Adaptador = (browser: Browser, input: ConsultaInput) => Promise<Etapa>
export const adaptadores: Record<TipoProcesso, Adaptador> = {
  suspensao: (b, i) => consultarSite("suspensao", b, i),
  cassacao: (b, i) => consultarSite("cassacao", b, i),
}

/** Uma tentativa com ate 3 tokens (o Detran as vezes recusa o token do 2Captcha). */
async function comCaptchaRetry(tipo: TipoProcesso, browser: Browser, input: ConsultaInput): Promise<Etapa> {
  let etapa = await adaptadores[tipo](browser, input)
  for (let i = 1; i < 3 && etapa.resultado === "erro" && /^CAPTCHA_/.test(etapa.erro_codigo ?? "") && etapa.erro_codigo !== "CAPTCHA_NAO_CONFIGURADO"; i++) {
    log("warn", "nova_tentativa", { site: tipo, tentativa: i + 1, motivo: etapa.erro_codigo })
    etapa = await adaptadores[tipo](browser, input)
  }
  return etapa
}

/** Opt-in: aceita "erro ao listar processos" repetido como negativo (inferencia nao comprovada pelo Detran). */
const listagemFalhouComoNegativo = () => /^(1|true|sim)$/i.test((process.env.DETRAN_SUSPENSAO_LISTAGEM_FALHOU_COMO_NEGATIVO || "").trim())

export async function consultarProcesso(tipo: TipoProcesso, browser: Browser, input: ConsultaInput): Promise<Etapa> {
  try {
    let etapa = await comCaptchaRetry(tipo, browser, input)
    // "Erro ao listar processos" repetido com token novo NAO prova ausencia de processo: o portal responde
    // igual para quem nao tem processo e (possivelmente) para indisponibilidade/dados nao localizados.
    // Por padrao continua sendo ERRO (LISTAGEM_FALHOU_REPETIDA). So vira negativo com opt-in explicito
    // (DETRAN_SUSPENSAO_LISTAGEM_FALHOU_COMO_NEGATIVO=true), quando a operacao aceita essa inferencia.
    if (etapa.resultado === "erro" && etapa.erro_codigo === "LISTAGEM_FALHOU") {
      log("info", "confirmando_listagem_falhou", { site: tipo })
      const segunda = await comCaptchaRetry(tipo, browser, input)
      if (segunda.erro_codigo !== "LISTAGEM_FALHOU") etapa = segunda
      else if (listagemFalhouComoNegativo()) {
        log("warn", "listagem_falhou_inferida_negativo", { site: tipo })
        etapa = { status: "concluida", resultado: "negativo", encontrado: false, processos: [] }
      } else etapa = { status: "concluida", resultado: "erro", encontrado: null, erro_codigo: "LISTAGEM_FALHOU_REPETIDA" }
    }
    return etapa
  } catch {
    return { status: "concluida", resultado: "erro", encontrado: null, erro_codigo: "ERRO_INESPERADO" }
  }
}
