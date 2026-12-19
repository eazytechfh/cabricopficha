export type SystemLogTab = "cadastrar" | "consultar" | "detran" | "configuracoes"
export type SystemLogStatus = "info" | "ok" | "alerta" | "erro" | "andamento"

export type SystemLogEvent = {
  id: string
  at: string
  tab: SystemLogTab
  titulo: string
  detalhe?: string
  ator?: string
  status: SystemLogStatus
}

export const SYSTEM_LOG_TAB_LABELS: Record<SystemLogTab, string> = {
  cadastrar: "Cadastrar Ficha",
  consultar: "Consulta de Ficha",
  detran: "Consulta Detran",
  configuracoes: "Configurações",
}
