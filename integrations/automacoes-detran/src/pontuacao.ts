import type { Browser, Page } from "puppeteer-core"
import * as TwoCaptcha from "2captcha"
import type { ConsultaInput, Etapa } from "./types.js"

// Seletores/URL herdados do robo anterior em producao. Nao foi possivel reconfirmar
// contra a pagina oficial (conexao recusada em 2026-12-18); revalidar antes do go-live.
const BASE_URL = "http://multas.detran.rj.gov.br/gaideweb2/consultaPontuacao"
const BASE_PATH = "/gaideweb2/consultaPontuacao"
const SITE_KEY = "6LdbMaYUAAAAAKDuamVtV8-MfAqzU9bbvoZMiJOv"

export type PontuacaoDados = {
  tabelas: string[][][]
  infracoes_5_anos: Record<string, string>[]
  infracoes_pontuaveis_julgadas_5_anos: Record<string, string>[]
}
export type PontuacaoSaida = { etapa: Etapa; dados?: PontuacaoDados }

// Desde 2026 o Detran abre os detalhes por POST do formulario #formDetalheDaConsulta (cpf/cnh/uf/pgu ocultos);
// GET direto na URL cai em "portal em manutencao". O POST e feito dentro da pagina de resultado (mesma sessao).
async function extract(page: Page, path: string): Promise<Record<string, string>[]> {
  await page.addScriptTag({ content: "globalThis.__name = function(v){return v};" })
  const r = (await page.evaluate(`(async () => {
    const form = document.getElementById("formDetalheDaConsulta")
    if (!form) return { erro: "sem_formulario_detalhe" }
    const body = new URLSearchParams()
    form.querySelectorAll("input[name]").forEach((i) => body.append(i.name, i.value))
    const resp = await fetch(${JSON.stringify(BASE_PATH)} + ${JSON.stringify(path)}, { method: "POST", credentials: "include", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body })
    const buf = await resp.arrayBuffer()
    let html
    try { html = new TextDecoder(document.characterSet || "iso-8859-1").decode(buf) } catch (e) { html = new TextDecoder("iso-8859-1").decode(buf) }
    const doc = new DOMParser().parseFromString(html, "text/html")
    if (!doc.querySelector("#accordion, .panel-group")) {
      return { erro: "sem_acordeao", status: resp.status, texto: (doc.body ? doc.body.innerText : "").replace(/\\s+/g, " ").slice(0, 200) }
    }
    const clean = (v) => (v || "").replace(/\\s+/g, " ").trim()
    const field = (root, label) => {
      const sa = (v) => v.normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLocaleLowerCase("pt-BR")
      const w = sa(label)
      const el = Array.from(root.querySelectorAll("label")).find((i) => sa(clean(i.textContent).replace(/:$/, "")) === w)
      if (!el || !el.parentElement) return ""
      return clean(Array.from(el.parentElement.querySelectorAll("span")).map((s) => s.textContent).join(" "))
    }
    const itens = Array.from(doc.querySelectorAll("#accordion .panel.panel-default")).map((p) => {
      const dt = field(p, "Data").split(/\\s+/), fr = field(p, "Enquadramento"), pm = fr.match(/Pontos:\\s*(\\d+)/i)
      return { numero_auto: field(p, "Nº Auto"), data: dt[0] || "", hora: dt[1] || "", orgao: field(p, "Órgão"), placa: field(p, "Placa"),
        proprietario: field(p, "Proprietário"), responsavel_pontos: field(p, "Resp. Pontos"), situacao: field(p, "Situação"),
        infracao: field(p, "Infração"), local: field(p, "Local"), enquadramento: fr.replace(/\\s*Pontos:\\s*\\d+/i, "").trim(),
        pontos: pm ? pm[1] : "", vencimento: field(p, "Vencimento"), valor: field(p, "Valor"),
        valor_com_desconto: field(p, "Valor com desconto"), processo: field(p, "Processo") }
    })
    return { itens }
  })()`)) as { erro?: string; status?: number; texto?: string; itens?: Record<string, string>[] }
  if (r.erro) throw new Error(`${r.erro} status=${r.status ?? "-"} ${r.texto ?? ""}`)
  return r.itens ?? []
}

/** Ate 3 tentativas (token novo) quando o captcha/resultado falha; nunca transforma falha em negativo. */
export async function consultarPontuacao(browser: Browser, input: ConsultaInput): Promise<PontuacaoSaida> {
  let r = await tentarPontuacao(browser, input)
  for (let i = 1; i < 3 && r.etapa.resultado === "erro" && /^(CAPTCHA_FALHOU|RESULTADO_FALHOU)$/.test(r.etapa.erro_codigo ?? ""); i++) {
    r = await tentarPontuacao(browser, input)
  }
  return r
}

async function tentarPontuacao(browser: Browser, input: ConsultaInput): Promise<PontuacaoSaida> {
  const apiKey = process.env.TWOCAPTCHA_API_KEY
  if (!apiKey) return { etapa: { status: "concluida", resultado: "erro", encontrado: null, erro_codigo: "CAPTCHA_NAO_CONFIGURADO" } }
  let fase = "CAPTCHA"
  let linksDiag = ""
  let page: Page | undefined
  try {
    const solver = new (TwoCaptcha as any).Solver(apiKey)
    const captcha = await solver.recaptcha(SITE_KEY, BASE_URL)
    fase = "FORMULARIO"
    page = await browser.newPage()
    await page.goto(BASE_URL, { waitUntil: "networkidle2", timeout: 30000 })
    await page.type("#cpf", input.cpf)
    await page.type("#cnh", input.cnh)
    if (input.eh_pgu) await page.click("#pgu")
    await page.select("#uf", input.uf)
    await page.evaluate((token: string) => {
      const el = document.getElementById("g-recaptcha-response") as HTMLTextAreaElement | null
      if (el) { el.innerHTML = token; el.value = token }
    }, captcha.data)
    await page.click("input.btn-primary[value='Consultar']")
    fase = "RESULTADO"
    await page.waitForSelector("table", { timeout: 25000 })

    const tabelas = (await page.evaluate(() => Array.from(document.querySelectorAll("table")).map((t) =>
      Array.from(t.querySelectorAll("tr")).map((r) => Array.from(r.querySelectorAll("td, th")).map((c) => c.textContent?.trim() || ""))))) as string[][][]
    const texto = (await page.evaluate(() => document.body.innerText)) as string
    fase = "INFRACOES"
    if (process.env.DETRAN_DIAGNOSTICO === "1") {
      // Temporario: caminhos dos links/formularios do resultado (digitos mascarados), para entender a navegacao real.
      const links = (await page.evaluate(`Array.from(document.querySelectorAll("a[href], form[action]")).map((e) => (e.getAttribute("href") || e.getAttribute("action") || "") + "#" + (e.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 30)).filter((x) => !/^(#|javascript)/.test(x)).slice(0, 20)`)) as string[]
      linksDiag = " LINKS=" + links.join(" ; ")
    }
    // Resumo oficial: se informa 0 autos, a lista e vazia (a pagina de detalhe nao teria acordeao).
    const julgadas = quantidade(tabelas, /pontuaveis.*5 anos/) === 0 ? [] : await extract(page, "/busca/pontuaveis/julgadas/5anos")
    const todas = quantidade(tabelas, /todas as infracoes \(ultimos 5 anos\)/) === 0 ? [] : await extract(page, "/busca/5anos")
    const dados: PontuacaoDados = { tabelas, infracoes_5_anos: todas, infracoes_pontuaveis_julgadas_5_anos: julgadas }

    const pontos = julgadas.reduce((s, i) => s + (parseInt(i.pontos, 10) || 0), 0)
    if (pontos > 0) {
      return { dados, etapa: { status: "concluida", resultado: "positivo", encontrado: true, processos: julgadas } }
    }
    // Negativo estrutural: tabela oficial "Infracoes Pontuaveis" com todos os numeros em 0 e nenhuma infracao pontuavel julgada.
    // (as demais infracoes, nao pontuaveis ou nao julgadas, continuam gravadas em infracoes_5_anos)
    if (julgadas.length === 0 && zeradaPontuaveis(tabelas)) {
      return { dados, etapa: { status: "concluida", resultado: "negativo", encontrado: false, processos: [] } }
    }
    // Negativo so com mensagem oficial configurada; sem ela, ausencia de dados e erro, nunca negativo.
    const marcador = (process.env.DETRAN_PONTUACAO_NEGATIVO_TEXT || "").trim()
    if (marcador && texto.includes(marcador) && julgadas.length === 0) {
      return { dados, etapa: { status: "concluida", resultado: "negativo", encontrado: false, processos: [] } }
    }
    const falha: Etapa = { status: "concluida", resultado: "erro", encontrado: null, erro_codigo: "PONTUACAO_NAO_CLASSIFICAVEL" }
    if (process.env.DETRAN_DIAGNOSTICO === "1") {
      const mask = (v: string) => v.replace(/\d/g, "#").replace(/\s+/g, " ").trim().slice(0, 160)
      falha.diagnostico = {
        form: false,
        cabecalhos: tabelas.map((t) => (t[0] ?? []).map(mask)),
        alertas: [],
        mensagens: texto.split("\n").filter((l) => /possui|pontu|suspens|cassa|nenhum|infra|consta/i.test(l)).slice(0, 8).map(mask),
      }
    }
    return { dados, etapa: falha }
  } catch (e) {
    const codigo = classify(e)
    const etapa: Etapa = { status: "concluida", resultado: "erro", encontrado: null, erro_codigo: codigo === "ERRO_INESPERADO" ? `${fase}_FALHOU` : codigo }
    if (process.env.DETRAN_DIAGNOSTICO === "1") {
      // Temporario: so a mensagem do erro, com digitos mascarados (sem CPF/CNH/datas).
      const msg = ((e instanceof Error ? e.message : String(e)).slice(0, 200) + linksDiag).replace(/\d/g, "#").slice(0, 900)
      etapa.diagnostico = { form: false, cabecalhos: [], alertas: [], mensagens: [`fase=${fase} erro=${msg}`] }
    }
    return { etapa }
  } finally {
    await page?.close().catch(() => undefined)
  }
}

/** "Quantidade de Autos" da linha do resumo cujo rotulo casa com `re`; null se nao encontrada/nao numerica. */
export function quantidade(tabelas: string[][][], re: RegExp): number | null {
  const norm = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  for (const t of tabelas) for (const r of t.slice(1)) if (re.test(norm(r[0] ?? "")) && /^\d+$/.test((r[1] ?? "").trim())) return Number(r[1])
  return null
}

export function zeradaPontuaveis(tabelas: string[][][]): boolean {
  const norm = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  const t = tabelas.find((x) => x[0]?.some((c) => /infracoes pontuaveis/.test(norm(c))) && x[0]?.some((c) => /quantidade/.test(norm(c))) && x[0]?.some((c) => /pontos/.test(norm(c))))
  if (!t) return false
  const linhas = t.slice(1).filter((r) => /pontuaveis/.test(norm(r[0] ?? "")))
  if (!linhas.length) return false
  return linhas.every((r) => r.slice(1).every((c) => /^0+$/.test(c.trim())))
}

function classify(e: unknown): string {
  const m = e instanceof Error ? e.message : ""
  if (/timeout/i.test(m)) return "TIMEOUT"
  if (/captcha/i.test(m)) return "CAPTCHA_FALHOU"
  if (/net::|ECONN|ENOTFOUND/i.test(m)) return "DETRAN_INDISPONIVEL"
  return "ERRO_INESPERADO"
}
