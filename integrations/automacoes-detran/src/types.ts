export type EtapaNome = "pontuacao" | "cassacao" | "suspensao"
export type Resultado = "positivo" | "negativo" | "erro"
export type Etapa = {
  status: "pendente" | "em_andamento" | "concluida"
  resultado?: Resultado
  /** processo/pontuacao encontrado; null quando houve erro (desconhecido) */
  encontrado?: boolean | null
  processos?: unknown[]
  erro_codigo?: string
  diagnostico?: { form: boolean; cabecalhos: string[][]; alertas: string[]; mensagens: string[] }
}
export type JobStatus = "em_fila" | "em_andamento" | "concluido" | "erro"
export type ConsultaInput = {
  cpf: string; cnh: string; data_nascimento: string; data_primeira_cnh: string
  uf: string; eh_pgu: boolean; consultor_id: string | null
}
export type Job = {
  job_id: string; status: JobStatus
  etapas: Record<EtapaNome, Etapa>
  created_at: string; updated_at: string
  input: ConsultaInput // nunca serializar
}
