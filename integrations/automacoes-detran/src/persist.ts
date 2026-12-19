import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import type { Job } from "./types.js"
import type { PontuacaoDados } from "./pontuacao.js"
import { log } from "./logger.js"

let client: SupabaseClient | null | undefined
function db() {
  if (client !== undefined) return client
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
  client = url && key ? createClient(url, key, { auth: { persistSession: false } }) : null
  return client
}

/** Persiste sem nunca derrubar o job. Retorna falso se algo falhou. */
export async function persistir(job: Job, dados?: PontuacaoDados): Promise<boolean> {
  const sb = db()
  if (!sb) return false
  const { input, etapas } = job
  let ok = true
  // historico_consultas_cnh: so quando a pontuacao foi lida. Colunas possui_*_ativa
  // so sao enviadas quando a etapa correspondente foi conclusiva (nao ha erro virando "false").
  if (dados) {
    const row: Record<string, unknown> = {
      cpf_condutor: input.cpf, cnh_condutor: input.cnh, uf_consulta: input.uf, consultor_id: input.consultor_id,
      resultado_tabelas: dados!.tabelas,
      // O acompanhamento de processo não informa se há penalidade ativa.
      possui_suspensao_ativa: null,
      possui_cassacao_ativa: null,
      infracoes_5_anos: dados!.infracoes_5_anos,
      infracoes_pontuaveis_julgadas_5_anos: dados!.infracoes_pontuaveis_julgadas_5_anos,
    }
    const { error } = await sb.from("historico_consultas_cnh").insert(row)
    if (error) { ok = false; log("error", "persist_pontuacao_falhou", { job_id: job.job_id, code: error.code }) }
  }
  // historico_processos_cnh (proposta; migracao feita por outro agente)
  const linhas = (["cassacao", "suspensao"] as const).map((tipo) => ({
    cpf_condutor: input.cpf, cnh_condutor: input.cnh, consultor_id: input.consultor_id,
    tipo, resultado: etapas[tipo].resultado ?? "erro",
    processos: etapas[tipo].processos ?? [], erro_codigo: etapas[tipo].erro_codigo ?? etapas[tipo].aviso ?? null,
  }))
  const { error } = await sb.from("historico_processos_cnh").insert(linhas)
  if (error) { ok = false; log("error", "persist_processos_falhou", { job_id: job.job_id, code: error.code }) }
  return ok
}
