import { AsyncLocalStorage } from "node:async_hooks"

// Logs estruturados sem dados sensiveis: nunca registrar CPF, CNH, nascimento, token ou conteudo de paginas.
type Campos = Record<string, string | number | boolean | undefined>
const contexto = new AsyncLocalStorage<Campos>()

/** Executa `fn` com campos (ex.: job_id, etapa) anexados automaticamente a todo log emitido dentro dela. */
export function comContexto<T>(campos: Campos, fn: () => Promise<T>): Promise<T> {
  return contexto.run({ ...(contexto.getStore() ?? {}), ...campos }, fn)
}

export function log(level: "info" | "warn" | "error", event: string, fields: Campos = {}) {
  const safe: Record<string, unknown> = {}
  for (const [k, v] of Object.entries({ ...(contexto.getStore() ?? {}), ...fields })) {
    if (/cpf|cnh|nasc|token|key|secret|senha/i.test(k)) continue
    safe[k] = v
  }
  console[level === "info" ? "log" : level](JSON.stringify({ t: new Date().toISOString(), level, event, ...safe }))
}
