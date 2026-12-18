// Logs estruturados sem dados sensiveis: nunca registrar CPF, CNH, nascimento, token ou conteudo de paginas.
export function log(level: "info" | "warn" | "error", event: string, fields: Record<string, string | number | boolean | undefined> = {}) {
  const safe: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(fields)) {
    if (/cpf|cnh|nasc|token|key|secret|senha/i.test(k)) continue
    safe[k] = v
  }
  console[level === "info" ? "log" : level](JSON.stringify({ t: new Date().toISOString(), level, event, ...safe }))
}
