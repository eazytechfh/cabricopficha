import type { SystemLogEvent } from "@/lib/system-log-types"

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

async function rest<T>(table: string, query: Record<string, string>): Promise<T[]> {
  if (!supabaseUrl || !serviceKey) throw new Error("Supabase não configurado")
  const response = await fetch(`${supabaseUrl}/rest/v1/${table}?${new URLSearchParams(query)}`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error(`${table}: ${response.status}`)
  return response.json()
}

/** CPF mascarado: o log nunca mostra o documento inteiro. */
const cpfMascarado = (cpf: unknown) => {
  const d = String(cpf ?? "").replace(/\D/g, "")
  return d.length === 11 ? `CPF ***.${d.slice(3, 6)}.***-**` : "CPF não informado"
}
const TIPO: Record<string, string> = { cassacao: "cassação", suspensao: "suspensão" }
const RESULTADO: Record<string, string> = { positivo: "processo encontrado", negativo: "processo não encontrado", erro: "erro na consulta" }
const ETAPAS: Record<string, string> = { pontuacao: "Pontuação", cassacao: "Cassação", suspensao: "Suspensão" }

async function fichas(): Promise<SystemLogEvent[]> {
  const rows = await rest<Record<string, string | number | null>>("fichas_venda", {
    select: "id,numero_ficha,nome_cliente,nome_consultor,created_at", order: "created_at.desc", limit: "40",
  })
  return rows.map((r) => ({
    id: `ficha-${r.id}`, at: String(r.created_at), tab: "cadastrar", status: "ok", titulo: "Ficha cadastrada",
    detalhe: `${r.nome_cliente ?? ""}${r.numero_ficha ? ` · ficha nº ${r.numero_ficha}` : ""}`, ator: String(r.nome_consultor ?? "") || undefined,
  }))
}

async function atividades(): Promise<SystemLogEvent[]> {
  const rows = await rest<Record<string, string>>("activity_logs", {
    select: "id,entity_type,entity_label,action,summary,actor_name,created_at", order: "created_at.desc", limit: "80",
  })
  return rows.map((r) => ({
    id: `act-${r.id}`, at: r.created_at, ator: r.actor_name || undefined,
    tab: r.entity_type === "document_template" ? "configuracoes" : "consultar",
    status: r.action === "delete" ? "alerta" : "info",
    titulo: r.entity_type === "document_template" ? "Modelo de documento alterado" : r.action === "delete" ? "Ficha excluída" : "Ficha alterada",
    detalhe: [r.entity_label, r.summary].filter(Boolean).join(" · "),
  }))
}

async function detranProcessos(): Promise<SystemLogEvent[]> {
  const rows = await rest<Record<string, string>>("historico_processos_cnh", {
    select: "tipo,resultado,erro_codigo,consultor_id,created_at,cpf_condutor", order: "created_at.desc", limit: "50",
  })
  return rows.map((r, i) => ({
    id: `proc-${r.created_at}-${r.tipo}-${i}`, at: r.created_at, tab: "detran", ator: r.consultor_id || undefined,
    status: r.resultado === "erro" ? "erro" : r.resultado === "positivo" ? "alerta" : "ok",
    titulo: `Detran · ${TIPO[r.tipo] ?? r.tipo}: ${RESULTADO[r.resultado] ?? r.resultado}`,
    detalhe: `${cpfMascarado(r.cpf_condutor)}${r.erro_codigo ? ` · ${r.erro_codigo}` : ""}`,
  }))
}

async function detranPontuacao(): Promise<SystemLogEvent[]> {
  const rows = await rest<Record<string, string>>("historico_consultas_cnh", {
    select: "consultor_id,created_at,cpf_condutor", order: "created_at.desc", limit: "30",
  })
  return rows.map((r, i) => ({
    id: `pont-${r.created_at}-${i}`, at: r.created_at, tab: "detran", ator: r.consultor_id || undefined, status: "ok",
    titulo: "Detran · pontuação consultada", detalhe: cpfMascarado(r.cpf_condutor),
  }))
}

/** Consultas rodando agora no robo (em tempo real). */
async function detranAtivas(): Promise<SystemLogEvent[]> {
  const base = process.env.DETRAN_RPA_URL, token = process.env.DETRAN_API_TOKEN
  if (!base || !token) return []
  const response = await fetch(new URL("/v1/consultas", base), { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new Error("robo")
  const data = (await response.json()) as { ativos?: Array<{ job_id: string; status: string; created_at: string; consultor_id: string | null; rotulo: string; etapas: Record<string, { status?: string; resultado?: string }> }> }
  return (data.ativos ?? []).map((j) => ({
    id: `job-${j.job_id}`, at: j.created_at, tab: "detran", status: "andamento", ator: j.consultor_id || undefined,
    titulo: j.status === "em_fila" ? "Detran · consulta na fila" : "Detran · consulta em andamento",
    detalhe: `${j.rotulo} · ${Object.entries(j.etapas).map(([k, e]) => `${ETAPAS[k] ?? k}: ${e.resultado ?? e.status ?? "aguardando"}`).join(" · ")}`,
  }))
}

export async function listarEventosSistema() {
  const fontes = { fichas, atividades, detranProcessos, detranPontuacao, detranAtivas }
  const nomes = Object.keys(fontes) as Array<keyof typeof fontes>
  const resultados = await Promise.allSettled(nomes.map((n) => fontes[n]()))
  const eventos: SystemLogEvent[] = []
  const falhas: string[] = []
  resultados.forEach((r, i) => { if (r.status === "fulfilled") eventos.push(...r.value); else falhas.push(nomes[i]) })
  eventos.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return { eventos: eventos.slice(0, 200), falhas }
}
