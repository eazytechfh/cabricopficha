import type { Browser, Page } from "puppeteer-core"
import * as TwoCaptcha from "2captcha"
import type { ConsultaInput, Etapa } from "./types.js"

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
}
export type Classificacao = { resultado: "positivo" | "negativo" | "erro"; processos?: Record<string, string>[]; erro_codigo?: string }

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

export function classificarResposta(s: Snapshot, segredos: string[] = []): Classificacao {
  const alertas = s.alertas.map(norm)
  if (alertas.some((a) => /captcha|robo|recaptcha|resposta cont/.test(a))) return { resultado: "erro", erro_codigo: "CAPTCHA_REJEITADO" }
  if (alertas.some((a) => /invalid|incorret|obrigatori|preench/.test(a))) return { resultado: "erro", erro_codigo: "DADOS_REJEITADOS" }

  const processos: Record<string, string>[] = []
  for (const t of s.tabelas.slice(0, MAX_TABELAS)) {
    const cab = t.cabecalhos.map(norm)
    if (!cab.some((c) => /processo/.test(c))) continue
    const mapa = cab.map((c) => CAMPOS.find(([, re]) => re.test(c))?.[0])
    for (const linha of t.linhas) {
      const item: Record<string, string> = {}
      linha.forEach((cel, i) => {
        const k = mapa[i]
        if (k && !(k in item) && cel.trim()) item[k] = limpar(cel, segredos)
      })
      // Linha so conta como processo se tiver identificador com digitos (evita linha vazia/aviso).
      if (item.numero_processo && /\d{4,}/.test(item.numero_processo)) processos.push(item)
      if (processos.length >= MAX_LINHAS) break
    }
  }
  if (processos.length && s.marcadorNegativo) return { resultado: "erro", erro_codigo: "RESPOSTA_CONFLITANTE" }
  if (processos.length) return { resultado: "positivo", processos }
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
    return { formPresente: !!document.getElementById("cpf") && !!document.getElementById("dataNascimento"), marcadorNegativo, alertas, tabelas, mensagens }
  })(${JSON.stringify(negativo)}, ${JSON.stringify({ txt: MAX_TEXTO, al: MAX_ALERTAS, tb: MAX_TABELAS, ln: MAX_LINHAS })})`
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
  try {
    const solver = new (TwoCaptcha as any).Solver(apiKey)
    const captcha = await solver.recaptcha(SITE_KEY, url)
    page = await browser.newPage()
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.waitForSelector("#cpf", { timeout: 15000 })
    // Valores definidos direto (datepicker bootstrap so aceita dd/mm/yyyy e mascaras usam eventos legados).
    await page.evaluate(`((v) => {
      for (const [id, val] of Object.entries(v)) { const el = document.getElementById(id); if (el) { el.value = val; el.dispatchEvent(new Event("change", { bubbles: true })) } }
      const t = document.getElementById("g-recaptcha-response") || document.querySelector("textarea[name='g-recaptcha-response']")
      if (t) { t.innerHTML = v.__token; t.value = v.__token }
    })(${JSON.stringify({ cpf: input.cpf, cnh: input.cnh, dataNascimento: nasc, dataPrimeiraHabilitacao: prim, __token: captcha.data })})`)
    await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 30000 }),
      page.click("button[name='nameConsultar']"),
    ])
    const snap = await capturar(page, (process.env[NEGATIVO_ENV[tipo]] || "").trim())
    const cpfFormatado = input.cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4")
    const c = classificarResposta(snap, [input.cpf, cpfFormatado, input.cnh, input.data_nascimento, input.data_primeira_cnh, nasc, prim])
    if (c.resultado === "positivo") return { status: "concluida", resultado: "positivo", encontrado: true, processos: c.processos }
    if (c.resultado === "negativo") return { status: "concluida", resultado: "negativo", encontrado: false, processos: [] }
    const falha = erro(c.erro_codigo ?? "RESPOSTA_NAO_CLASSIFICAVEL")
    if (process.env.DETRAN_DIAGNOSTICO === "1") {
      const limparDiagnostico = (value: string) => {
        let result = value
        for (const secret of [input.cpf, cpfFormatado, input.cnh, input.data_nascimento, input.data_primeira_cnh, nasc, prim]) {
          if (secret) result = result.split(secret).join("[omitido]")
        }
        return result.replace(/\d/g, "#").slice(0, 160)
      }
      falha.diagnostico = {
        form: snap.formPresente,
        cabecalhos: snap.tabelas.map((table) => table.cabecalhos.map(limparDiagnostico)),
        alertas: snap.alertas.map(limparDiagnostico),
        mensagens: snap.mensagens.map(limparDiagnostico),
      }
    }
    return falha
  } catch (e) {
    const m = e instanceof Error ? e.message : ""
    if (/timeout/i.test(m)) return erro("TIMEOUT")
    if (/captcha/i.test(m)) return erro("CAPTCHA_FALHOU")
    if (/net::|ECONN|ENOTFOUND/i.test(m)) return erro("DETRAN_INDISPONIVEL")
    return erro("ERRO_INESPERADO")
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

export async function consultarProcesso(tipo: TipoProcesso, browser: Browser, input: ConsultaInput): Promise<Etapa> {
  try {
    // O Detran as vezes recusa o token do 2Captcha; um token novo costuma resolver. Ate 3 tentativas.
    let etapa = await adaptadores[tipo](browser, input)
    for (let i = 1; i < 3 && etapa.resultado === "erro" && /^CAPTCHA_/.test(etapa.erro_codigo ?? "") && etapa.erro_codigo !== "CAPTCHA_NAO_CONFIGURADO"; i++) {
      etapa = await adaptadores[tipo](browser, input)
    }
    return etapa
  } catch {
    return { status: "concluida", resultado: "erro", encontrado: null, erro_codigo: "ERRO_INESPERADO" }
  }
}
