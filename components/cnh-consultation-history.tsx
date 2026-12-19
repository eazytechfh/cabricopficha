"use client"

import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"

type Consultation = {
  resultado_tabelas: unknown
  possui_suspensao_ativa: boolean | null
  possui_cassacao_ativa: boolean | null
  consultor_id: string | null
  created_at: string | null
  infracoes_5_anos: unknown
  infracoes_pontuaveis_julgadas_5_anos: unknown
}

type ProcessConsultation = {
  tipo: "cassacao" | "suspensao"
  resultado: "positivo" | "negativo" | "erro"
  processos: Array<Record<string, unknown>>
  erro_codigo: string | null
  consultor_id: string | null
  created_at: string | null
}

type Infraction = Record<string, unknown>

type ResultTable = string[][]

function normalizeTables(value: unknown): ResultTable[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((table): table is unknown[] => Array.isArray(table))
    .map((table) => table
      .filter((row): row is unknown[] => Array.isArray(row))
      .map((row) => row.map((cell) => String(cell ?? "-"))))
    .filter((table) => table.length > 0)
}

function formatDateTime(value: string | null) {
  if (!value) return "-"
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(date)
}

const infractionFields: Array<[string, string]> = [
  ["numero_auto", "Nº do Auto"], ["data", "Data"], ["hora", "Hora"], ["orgao", "Órgão"],
  ["placa", "Placa"], ["proprietario", "Proprietário"], ["responsavel_pontos", "Responsável pelos pontos"],
  ["situacao", "Situação"], ["infracao", "Infração"], ["local", "Local"],
  ["enquadramento", "Enquadramento"], ["pontos", "Pontos"], ["vencimento", "Vencimento"],
  ["valor", "Valor"], ["valor_com_desconto", "Valor com desconto"], ["processo", "Processo"],
]

function normalizeInfractions(value: unknown): Infraction[] {
  return Array.isArray(value)
    ? value.filter((item): item is Infraction => Boolean(item) && typeof item === "object" && !Array.isArray(item))
    : []
}

/** Quando verdadeiro, infracoes e andamentos aparecem em blocos que abrem ao clicar (recurso liberado so para alguns usuarios). */
const RecolhivelContext = createContext(false)

/** Bloco que abre ao clicar (fechado por padrao) ou, sem o recurso, o titulo + conteudo sempre abertos como antes. */
function Disclosure({ title, count, variant, children }: { title: string; count: number; variant: "processo" | "lista"; children: ReactNode }) {
  const recolhivel = useContext(RecolhivelContext)
  if (!recolhivel) {
    return variant === "processo" ? (
      <div className="space-y-2">
        <h5 className="text-xs font-bold uppercase tracking-wide text-[#214674]">{title} ({count})</h5>
        {children}
      </div>
    ) : (
      <div className="space-y-2">
        <h4 className="text-sm font-bold uppercase tracking-wide text-[#214674]">{title}</h4>
        {children}
      </div>
    )
  }
  return (
    <Collapsible className="group/disclosure overflow-hidden rounded-md border border-slate-200">
      <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 bg-slate-50 px-3 py-2.5 text-left transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#214674]">
        <span className="text-xs font-bold uppercase tracking-wide text-[#214674]">{title} ({count})</span>
        <ChevronDown className="size-4 shrink-0 text-slate-500 transition-transform group-data-[state=open]/disclosure:rotate-180" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 border-t border-slate-200 p-3">{children}</CollapsibleContent>
    </Collapsible>
  )
}

const processFields: Array<[string, string]> = [
  ["numero_processo", "Processo"], ["data_processo", "Data do processo"], ["situacao", "Situação atual"],
  ["prazo_suspensao", "Prazo da suspensão"], ["total_multas", "Total de multas"], ["total_pontos", "Total de pontos"],
  ["instancia", "Instância"], ["fase", "Fase"], ["data", "Data"],
]
const processInfractionFields: Array<[string, string]> = [
  ["numero_auto", "Auto de infração"], ["placa", "Placa"], ["orgao", "Órgão"], ["data", "Data"], ["hora", "Hora"],
  ["enquadramento", "Enquadramento"], ["descricao", "Descrição"], ["pontos", "Pontos"],
]
const andamentoFields: Array<[string, string]> = [["data", "Data"], ["entregue", "Entregue"], ["rastreamento", "Rastreamento (Correios)"]]

const ERRO_MENSAGENS: Record<string, string> = {
  LISTAGEM_FALHOU_REPETIDA: "O portal do Detran respondeu \"erro ao listar processos\" duas vezes. Isso não comprova que não há processo: tente novamente mais tarde ou confira no site do Detran.",
  CAPTCHA_REJEITADO: "O Detran recusou a verificação anti-robô. Tente novamente.",
  IDENTIDADE_NAO_CONFIRMADA: "Nada consta, mas a pontuação não confirmou que CPF/CNH/datas existem no Detran. Confira os dados e refaça a consulta antes de concluir que não há processo.",
  DADOS_REJEITADOS: "O Detran recusou os dados informados (CPF, CNH ou datas). Confira o cadastro.",
  TIMEOUT: "O Detran demorou demais para responder. Tente novamente.",
  DETRAN_INDISPONIVEL: "O portal do Detran está indisponível. Tente novamente mais tarde.",
}

function asRecords(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter((v): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v)) : []
}

function ProcessDetails({ processo }: { processo: Record<string, unknown> }) {
  const infracoes = asRecords(processo.infracoes)
  const andamentos = asRecords(processo.andamentos)
  const prazos = processo.prazos && typeof processo.prazos === "object" ? Object.entries(processo.prazos as Record<string, unknown>) : []
  return (
    <div className="space-y-3 rounded-md border border-slate-200 p-3 text-sm">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {processFields.filter(([key]) => String(processo[key] ?? "").trim()).map(([key, label]) => (
          <p key={key} className="break-words"><span className="font-medium">{label}:</span> {String(processo[key])}</p>
        ))}
        {prazos.map(([key, value]) => (
          <p key={key} className="break-words"><span className="font-medium">{key.replace(/_/g, " ")}:</span> {String(value ?? "-")}</p>
        ))}
      </div>
      {processo.truncado === true ? (
        <p role="note" className="text-xs font-medium text-amber-700">Atenção: o processo tem mais itens do que o limite de leitura do robô; infrações/andamentos abaixo podem estar incompletos.</p>
      ) : null}
      {infracoes.length > 0 ? (
        <Disclosure title="Infrações do processo" count={infracoes.length} variant="processo">
          {infracoes.map((inf, index) => (
            <div key={`${String(inf.numero_auto || "inf")}-${index}`} className="grid grid-cols-1 gap-x-4 gap-y-1 rounded border border-slate-200 bg-slate-50 p-2 sm:grid-cols-2 lg:grid-cols-4">
              {processInfractionFields.filter(([key]) => String(inf[key] ?? "").trim()).map(([key, label]) => (
                <p key={key} className="break-words"><span className="font-medium">{label}:</span> {String(inf[key])}</p>
              ))}
            </div>
          ))}
        </Disclosure>
      ) : null}
      {andamentos.length > 0 ? (
        <Disclosure title="Andamentos" count={andamentos.length} variant="processo">
          <ol className="space-y-2 border-l-2 border-slate-200 pl-3">
            {andamentos.map((and, index) => (
              <li key={index} className="break-words">
                <p className="font-medium text-slate-900">{String(and.evento ?? "-")}</p>
                <p className="text-xs text-slate-600">
                  {andamentoFields.filter(([key]) => String(and[key] ?? "").trim()).map(([key, label]) => `${label}: ${String(and[key])}`).join(" · ")}
                </p>
              </li>
            ))}
          </ol>
        </Disclosure>
      ) : null}
    </div>
  )
}

function InfractionList({ title, items }: { title: string; items: Infraction[] }) {
  if (items.length === 0) return null
  return (
    <Disclosure title={title} count={items.length} variant="lista">
      <div className="space-y-3">
        {items.map((item, index) => (
          <div key={`${String(item.numero_auto || "infracao")}-${index}`} className="overflow-hidden rounded-md border border-slate-200">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
              {infractionFields.map(([key, label]) => {
                const value = String(item[key] ?? "").trim()
                if (!value || value === "-") return null
                return (
                  <div key={key} className="min-w-0 border-b border-slate-100 px-3 py-2.5 lg:border-r">
                    <p className="text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500">{label}</p>
                    <p className="mt-1 break-words text-sm text-slate-900">{value}</p>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </Disclosure>
  )
}

function Status({ label, active }: { label: string; active: boolean | null }) {
  const unknown = active === null
  return (
    <div className="min-w-0 px-3 py-3">
      <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-500">{label}</p>
      <span className={`mt-1 inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${unknown ? "bg-slate-100 text-slate-600" : active ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"}`}>
        {unknown ? "Não informado" : active ? "Sim" : "Não"}
      </span>
    </div>
  )
}

export function CnhConsultationHistory({ cpf, cnh, recolhivel = false }: { cpf: string; cnh: string; recolhivel?: boolean }) {
  const [consultations, setConsultations] = useState<Consultation[]>([])
  const [processConsultations, setProcessConsultations] = useState<ProcessConsultation[]>([])
  const [loading, setLoading] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [error, setError] = useState("")
  const normalizedCpf = cpf.replace(/\D/g, "")
  const normalizedCnh = cnh.replace(/\D/g, "")

  useEffect(() => {
    const refresh = () => setRefreshKey((value) => value + 1)
    window.addEventListener("detran-consulta-concluida", refresh)
    return () => window.removeEventListener("detran-consulta-concluida", refresh)
  }, [])

  useEffect(() => {
    if (!normalizedCpf || !normalizedCnh) {
      setConsultations([])
      setProcessConsultations([])
      setError("")
      return
    }

    const controller = new AbortController()
    setLoading(true)
    setError("")

    fetch(`/api/detran?cpf=${encodeURIComponent(normalizedCpf)}&cnh=${encodeURIComponent(normalizedCnh)}`, { signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json().catch(() => null) as { consultas?: Consultation[]; processos?: ProcessConsultation[]; error?: string } | null
        if (!response.ok) throw new Error(payload?.error || "Não foi possível carregar o histórico.")
        setConsultations(Array.isArray(payload?.consultas) ? payload.consultas : [])
        setProcessConsultations(Array.isArray(payload?.processos) ? payload.processos : [])
      })
      .catch((fetchError: unknown) => {
        if (fetchError instanceof DOMException && fetchError.name === "AbortError") return
        setConsultations([])
        setProcessConsultations([])
        setError(fetchError instanceof Error ? fetchError.message : "Não foi possível carregar o histórico.")
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })

    return () => controller.abort()
  }, [normalizedCpf, normalizedCnh, refreshKey])

  if (!normalizedCpf || !normalizedCnh) return null

  return (
    <RecolhivelContext.Provider value={recolhivel}>
    <section className="overflow-hidden border-x border-b border-slate-300 bg-white first:border-t">
      <h3 className="bg-[#214674] px-4 py-2 text-center text-sm font-bold uppercase tracking-wide text-white">Histórico de Consultas da CNH</h3>
      {loading ? <p className="px-4 py-5 text-center text-sm text-slate-500">Carregando consultas...</p> : null}
      {!loading && error ? <p role="alert" className="px-4 py-5 text-center text-sm text-red-600">{error}</p> : null}
      {!loading && !error && consultations.length === 0 && processConsultations.length === 0 ? <p className="px-4 py-5 text-center text-sm text-slate-500">Nenhuma consulta encontrada.</p> : null}
      {!loading && !error ? (
        <div className="divide-y divide-slate-300">
          {processConsultations.map((item, index) => (
            <article key={`processo-${item.created_at}-${index}`} className="space-y-2 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <h4 className="text-sm font-bold text-[#214674]">Processo de {item.tipo === "cassacao" ? "cassação" : "suspensão"}</h4>
                <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${item.resultado === "positivo" ? "bg-amber-100 text-amber-800" : item.resultado === "negativo" ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
                  {item.resultado === "positivo" ? "Processo encontrado" : item.resultado === "negativo" ? "Processo não encontrado" : "Erro na consulta"}
                </span>
              </div>
              <p className="text-xs text-slate-500">{formatDateTime(item.created_at)}{item.consultor_id ? ` · Consultor: ${item.consultor_id}` : ""}</p>
              {Array.isArray(item.processos) && item.processos.map((processo, processIndex) => (
                <ProcessDetails key={processIndex} processo={processo} />
              ))}
              {(item.resultado === "erro" || item.resultado === "negativo") && item.erro_codigo ? (
                <p className="text-xs text-slate-500">{ERRO_MENSAGENS[item.erro_codigo] ? `${ERRO_MENSAGENS[item.erro_codigo]} ` : ""}Código: {item.erro_codigo}</p>
              ) : null}
              {item.resultado === "positivo" ? <p className="text-xs text-slate-500">Processo encontrado não significa penalidade ativa: confira a situação do processo.</p> : null}
            </article>
          ))}
          {consultations.map((consultation, consultationIndex) => {
            const tables = normalizeTables(consultation.resultado_tabelas)
            const infractions = normalizeInfractions(consultation.infracoes_5_anos)
            const judgedInfractions = normalizeInfractions(consultation.infracoes_pontuaveis_julgadas_5_anos)
            return (
              <article key={`${consultation.created_at || "consulta"}-${consultationIndex}`} className="space-y-4 p-4">
                <div className="grid grid-cols-1 overflow-hidden rounded-md border border-slate-200 md:grid-cols-3 md:divide-x md:divide-slate-200">
                  <div className="px-3 py-3">
                    <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-500">Data da consulta</p>
                    <p className="mt-1 text-sm font-medium text-slate-900">{formatDateTime(consultation.created_at)}</p>
                  </div>
                  <Status label="Suspensão ativa" active={consultation.possui_suspensao_ativa} />
                  <Status label="Cassação ativa" active={consultation.possui_cassacao_ativa} />
                </div>
                {consultation.consultor_id ? <p className="text-xs text-slate-500">Consultor: <span className="font-medium text-slate-700">{consultation.consultor_id}</span></p> : null}
                {tables.map((table, tableIndex) => {
                  const [header, ...rows] = table
                  return (
                    <div key={`table-${tableIndex}`} className="overflow-x-auto rounded-md border border-slate-200">
                      <table className="w-full min-w-max border-collapse text-left text-sm">
                        <thead className="bg-slate-100 text-slate-700">
                          <tr>{header.map((cell, index) => <th key={index} className="border-b border-slate-200 px-3 py-2 font-semibold">{cell}</th>)}</tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {rows.map((row, rowIndex) => (
                            <tr key={rowIndex} className="even:bg-slate-50/60">
                              {header.map((_, cellIndex) => <td key={cellIndex} className="px-3 py-2 text-slate-800">{row[cellIndex] || "-"}</td>)}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                })}
                <InfractionList title="Todas as infrações — últimos 5 anos" items={infractions} />
                <InfractionList title="Infrações pontuáveis transitadas em julgado — últimos 5 anos" items={judgedInfractions} />
              </article>
            )
          })}
        </div>
      ) : null}
    </section>
    </RecolhivelContext.Provider>
  )
}
