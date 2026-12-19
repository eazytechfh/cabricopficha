// Liberacao gradual de recursos por usuario. A lista vem de variavel de ambiente (so no servidor).
function listaDeEmails(valor: string | undefined) {
  return (valor || "").split(/[,;\s]+/).map((item) => item.trim().toLowerCase()).filter(Boolean)
}

/** Aba "Consulta Detran": visivel apenas para os e-mails em DETRAN_ABA_EMAILS (vazio = ninguem). */
export function consultaDetranAbaHabilitada(email: string) {
  return listaDeEmails(process.env.DETRAN_ABA_EMAILS).includes(email.trim().toLowerCase())
}
