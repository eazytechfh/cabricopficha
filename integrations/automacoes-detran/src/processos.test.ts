import test from "node:test"
import assert from "node:assert/strict"
import { classificarResposta, formatarData, URLS, type Snapshot } from "./processos.js"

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
