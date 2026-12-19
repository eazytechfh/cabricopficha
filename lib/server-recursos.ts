// Liberacao gradual de recursos por usuario. A lista vem de variavel de ambiente (so no servidor).
function listaDeEmails(valor: string | undefined) {
  return (valor || "").split(/[,;\s]+/).map((item) => item.trim().toLowerCase()).filter(Boolean)
}

/** Contas de teste (as de DETRAN_ABA_EMAILS) so aparecem na lista de usuarios para elas mesmas. */
export function contaOcultaParaOutros(email: string, emailDoSolicitante: string) {
  const alvo = email.trim().toLowerCase()
  const solicitante = emailDoSolicitante.trim().toLowerCase()
  return alvo !== solicitante && listaDeEmails(process.env.DETRAN_ABA_EMAILS).includes(alvo)
}

/** Aba "Consulta Detran": visivel apenas para os e-mails em DETRAN_ABA_EMAILS (vazio = ninguem). */
export function consultaDetranAbaHabilitada(email: string) {
  return listaDeEmails(process.env.DETRAN_ABA_EMAILS).includes(email.trim().toLowerCase())
}
