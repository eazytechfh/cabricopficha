// Chaves novas do Supabase (sb_secret_...) nao sao JWT: so podem ir no header `apikey`.
// Enviar a mesma chave em `Authorization: Bearer` gera 401. Chaves legadas (JWT) precisam dos dois.
export function serviceKeyHeaders(key: string | undefined): Record<string, string> {
  const value = key ?? ""
  if (!value) return {}
  return value.startsWith("sb_") ? { apikey: value } : { apikey: value, Authorization: `Bearer ${value}` }
}
