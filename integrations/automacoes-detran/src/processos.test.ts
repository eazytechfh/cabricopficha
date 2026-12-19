import test from "node:test"
import assert from "node:assert/strict"
import { adaptadores, classificarResposta, consultarProcesso, extrairDetalhe, formatarData, URLS, type Snapshot } from "./processos.js"

// Snapshots SINTETICOS: a estrutura real da resposta oficial nao foi confirmada.
const base: Snapshot = { formPresente: false, marcadorNegativo: false, alertas: [], tabelas: [] }
const tab = (linhas: string[][]) => [{ cabecalhos: ["Nº do Processo", "Situação", "Instância", "Data", "Extra"], linhas }]

test("positivo: tabela com processo; campos limitados e CPF omitido", () => {
  const r = classificarResposta({ ...base, tabelas: tab([["123456/2024", "Em análise", "JARI", "01/02/2024", "12345678901"]]) }, ["12345678901"])
  assert.equal(r.resultado, "positivo")
  assert.deepEqual(r.processos, [{ numero_processo: "123456/2024", situacao: "Em análise", instancia: "JARI", data: "01/02/2024" }])
})
test("positivo: valor igual ao CPF e mascarado", () => {
  const r = classificarResposta({ ...base, tabelas: tab([["123456/2024", "CPF 12345678901", "", "", ""]]) }, ["12345678901"])
  assert.equal(r.processos?.[0].situacao, "CPF [omitido]")
})
test("negativo so com marcador oficial e sem linhas", () => {
  assert.equal(classificarResposta({ ...base, marcadorNegativo: true }).resultado, "negativo")
  const sem = classificarResposta(base)
  assert.equal(sem.resultado, "erro")
})
test("pagina vazia ou formulario de volta nunca e negativo", () => {
  assert.equal(classificarResposta({ ...base, formPresente: true }).erro_codigo, "RESPOSTA_NAO_RECONHECIDA")
  assert.equal(classificarResposta(base).resultado, "erro")
})
test("marcador + processos = conflito (erro)", () => {
  const r = classificarResposta({ ...base, marcadorNegativo: true, tabelas: tab([["999999/2023", "", "", "", ""]]) })
  assert.deepEqual([r.resultado, r.erro_codigo], ["erro", "RESPOSTA_CONFLITANTE"])
})
test("alertas de captcha/dados viram erro mesmo com marcador", () => {
  assert.equal(classificarResposta({ ...base, marcadorNegativo: true, alertas: ["Falha na verificação do reCAPTCHA"] }).erro_codigo, "CAPTCHA_REJEITADO")
  assert.equal(classificarResposta({ ...base, marcadorNegativo: true, alertas: ["CPF inválido"] }).erro_codigo, "DADOS_REJEITADOS")
})
test("linha sem identificador numerico nao e processo", () => {
  assert.equal(classificarResposta({ ...base, tabelas: tab([["Nenhum registro", "", "", "", ""]]) }).resultado, "erro")
})
test("formatarData", () => {
  assert.equal(formatarData("1990-05-07"), "07/05/1990")
  assert.equal(formatarData("07/05/1990"), "07/05/1990")
  assert.equal(formatarData("1990-02-31"), null)
  assert.equal(formatarData("x"), null)
})
test("urls oficiais", () => {
  assert.equal(URLS.suspensao, "http://multas.detran.rj.gov.br/gaideweb2/acompanhamentoRecursoSuspensao")
  assert.equal(URLS.cassacao, "http://multas.detran.rj.gov.br/gaideweb2/acompanhamentoRecursoCassacao")
})

import { zeradaPontuaveis } from "./pontuacao.js"
test("pontuacao zerada so e negativa com todos os numeros em 0", () => {
  const cab = ["Infrações Pontuáveis e Mandatórias:", "Quantidade de Autos", "Pontos"]
  assert.equal(zeradaPontuaveis([[cab, ["Infrações Pontuáveis (últimos 5 anos)", "0", "0"]]]), true)
  assert.equal(zeradaPontuaveis([[cab, ["Infrações Pontuáveis (últimos 5 anos)", "2", "7"]]]), false)
  assert.equal(zeradaPontuaveis([]), false)
})

import { extrairDetalhe, type Painel } from "./processos.js"
test("detalhe: dados do processo, infracoes e andamentos (estrutura real, dados sinteticos)", () => {
  const paineis: Painel[] = [
    { titulo: "Dados do condutor:", tabelas: [{ cab: ["NOME", "CPF", "CNH"], linhas: [["FULANO", "12345678901", "10987654321"]] }] },
    { titulo: "Dados do Processo:", tabelas: [
      { cab: ["PROCESSO", "DATA DO PROCESSO", "SITUAÇÃO ATUAL", "PRAZO SUSPENSÃO", "TOTAL DE MULTAS", "TOTAL DE PONTOS"], linhas: [["E-16/061/000001/2019", "01/02/2019", "PENALIDADE CUMPRIDA", "3 mês(es)", "2", "21"]] },
      { cab: ["PRAZO DEFESA (VIA POSTAGEM)", "PRAZO ENTREGA CNH (VIA POSTAGEM)"], linhas: [["xx/xx/xxxx", "05/06/2019"]] },
    ] },
    { titulo: "Infrações do Processo:", tabelas: [{ cab: ["AUTO DE INFRAÇÃO", "PLACA", "ÓRGÃO", "DATA", "HORA", "ENQUADRAMENTO", "DESCRIÇÃO", "PONTOS"], linhas: [["C0000001", "ABC1D23", "PMERJ", "10/01/2019", "10:30", "230 INC V", "NAO LICENCIADO", "5"]] }] },
    { titulo: "ANDAMENTOS:", tabelas: [
      { cab: [], linhas: [["Evento:", "DEFESA PRÉVIA RECEBIDA"], ["Data:", "04/09/2019"]] },
      { cab: [], linhas: [["Evento: ", "REGISTRAR AR"], ["Data:", "05/09/2019"], ["Entregue:", "SIM"], ["O endereço utilizado é o cadastrado para CNH do condutor:", "Imagem de AR não disponibilizada"]] },
      { cab: [], linhas: [["Evento:", "EMISSÃO DE NOTIFICAÇÃO"], ["Número de rastreamento para acompanhamento do site dos CORREIOS (disponibilizado até 90 dias):", "YA123456789BR"]] },
    ] },
  ]
  const d = extrairDetalhe(paineis, ["12345678901"])
  assert.equal(d.data_processo, "01/02/2019"); assert.equal(d.total_pontos, "21"); assert.equal(d.prazo_suspensao, "3 mês(es)")
  assert.deepEqual(d.prazos, { prazo_entrega_cnh_via_postagem: "05/06/2019" })
  assert.deepEqual(d.infracoes?.[0], { numero_auto: "C0000001", placa: "ABC1D23", orgao: "PMERJ", data: "10/01/2019", hora: "10:30", enquadramento: "230 INC V", descricao: "NAO LICENCIADO", pontos: "5" })
  assert.deepEqual(d.andamentos, [
    { evento: "DEFESA PRÉVIA RECEBIDA", data: "04/09/2019" },
    { evento: "REGISTRAR AR", data: "05/09/2019", entregue: "SIM" },
    { evento: "EMISSÃO DE NOTIFICAÇÃO", rastreamento: "YA123456789BR" },
  ])
  const r = classificarResposta({ ...base, tabelas: [{ cabecalhos: ["PROCESSO", "DATA DO PROCESSO", "SITUAÇÃO ATUAL"], linhas: [["E-16/061/000001/2019", "01/02/2019", "PENALIDADE CUMPRIDA"]] }], paineis }, [])
  assert.equal(r.resultado, "positivo"); assert.equal((r.processos?.[0].andamentos as unknown[]).length, 3)
})

import { quantidade } from "./pontuacao.js"
test("quantidade le o resumo oficial", () => {
  const tabs = [[["Infrações Pontuáveis e Mandatórias:", "Quantidade de Autos", "Pontos"], ["Infrações Pontuáveis (últimos 5 anos)", "1", "7"], ["Infrações Pontuáveis (últimos 12 meses)", "0", "0"]],
    [["Todas as Infrações", "Quantidade de Autos"], ["Todas as Infrações (últimos 5 anos)", "0"]]]
  assert.equal(quantidade(tabs, /pontuaveis.*5 anos/), 1)
  assert.equal(quantidade(tabs, /todas as infracoes \(ultimos 5 anos\)/), 0)
  assert.equal(quantidade([], /x/), null)
})

test("cassacao: PROCESSO INEXISTENTE e negativo; com processo e conflito", () => {
  assert.equal(classificarResposta({ ...base, formPresente: true, alertas: ["× Atenção! PROCESSO INEXISTENTE"] }).resultado, "negativo")
  const r = classificarResposta({ ...base, alertas: ["PROCESSO INEXISTENTE"], tabelas: tab([["999999/2023", "", "", "", ""]]) })
  assert.deepEqual([r.resultado, r.erro_codigo], ["erro", "RESPOSTA_CONFLITANTE"])
})
test("suspensao: erro ao listar processos e erro ate confirmar (nunca negativo direto)", () => {
  const r = classificarResposta({ ...base, formPresente: true, alertas: ["× Atenção! Ocorreu um erro ao tentar listar processos de suspensão."] })
  assert.deepEqual([r.resultado, r.erro_codigo], ["erro", "LISTAGEM_FALHOU"])
})

test("detalhe: marca truncado quando infracoes passam do limite de extracao", () => {
  const cab = ["Auto de Infração", "Placa"]
  const linhas = Array.from({ length: 31 }, (_, i) => [`A${1000 + i}`, "ABC1D23"])
  const d = extrairDetalhe([{ titulo: "Infrações do Processo", tabelas: [{ cab, linhas }] }])
  assert.equal(d.infracoes?.length, 30)
  assert.equal(d.truncado, true)
  const ok = extrairDetalhe([{ titulo: "Infrações do Processo", tabelas: [{ cab, linhas: linhas.slice(0, 5) }] }])
  assert.equal(ok.truncado, undefined)
})

const entrada = { cpf: "00000000000", cnh: "00000000000", data_nascimento: "1980-01-01", data_primeira_cnh: "2000-01-01", uf: "RJ", eh_pgu: false, consultor_id: null }
const falha = { status: "concluida" as const, resultado: "erro" as const, encontrado: null, erro_codigo: "LISTAGEM_FALHOU" }

test("suspensao: listagem falha duas vezes continua erro (LISTAGEM_FALHOU_REPETIDA), sem opt-in", async () => {
  const original = adaptadores.suspensao
  delete process.env.DETRAN_SUSPENSAO_LISTAGEM_FALHOU_COMO_NEGATIVO
  let chamadas = 0
  adaptadores.suspensao = async () => { chamadas++; return falha }
  try {
    const r = await consultarProcesso("suspensao", {} as never, entrada)
    assert.deepEqual([r.resultado, r.encontrado, r.erro_codigo], ["erro", null, "LISTAGEM_FALHOU_REPETIDA"])
    assert.equal(chamadas, 2)
  } finally { adaptadores.suspensao = original }
})

test("suspensao: so vira negativo com opt-in explicito; segunda resposta diferente prevalece", async () => {
  const original = adaptadores.suspensao
  process.env.DETRAN_SUSPENSAO_LISTAGEM_FALHOU_COMO_NEGATIVO = "true"
  try {
    adaptadores.suspensao = async () => falha
    const neg = await consultarProcesso("suspensao", {} as never, entrada)
    assert.deepEqual([neg.resultado, neg.encontrado], ["negativo", false])
    let n = 0
    adaptadores.suspensao = async () => (++n === 1 ? falha : { status: "concluida", resultado: "positivo", encontrado: true, processos: [{ numero_processo: "123456" }] })
    const pos = await consultarProcesso("suspensao", {} as never, entrada)
    assert.equal(pos.resultado, "positivo")
  } finally { adaptadores.suspensao = original; delete process.env.DETRAN_SUSPENSAO_LISTAGEM_FALHOU_COMO_NEGATIVO }
})
