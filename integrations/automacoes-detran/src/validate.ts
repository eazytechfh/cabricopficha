import type { ConsultaInput } from "./types.js"

const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "")
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) || /^\d{2}\/\d{2}\/\d{4}$/.test(v)

export function parseInput(body: any): { ok: true; value: ConsultaInput } | { ok: false; campos: string[] } {
  const campos: string[] = []
  const cpf = digits(body?.cpf), cnh = digits(body?.cnh)
  const nasc = String(body?.data_nascimento ?? ""), prim = String(body?.data_primeira_cnh ?? "")
  const uf = String(body?.uf ?? "RJ").toUpperCase()
  if (cpf.length !== 11) campos.push("cpf")
  if (cnh.length < 9 || cnh.length > 11) campos.push("cnh")
  if (!isDate(nasc)) campos.push("data_nascimento")
  if (!isDate(prim)) campos.push("data_primeira_cnh")
  if (!/^[A-Z]{2}$/.test(uf)) campos.push("uf")
  if (campos.length) return { ok: false, campos }
  const pgu = body?.eh_pgu
  return {
    ok: true,
    value: {
      cpf, cnh, data_nascimento: nasc, data_primeira_cnh: prim, uf,
      eh_pgu: pgu === true || pgu === "S" || pgu === "true",
      consultor_id: body?.consultor_id ? String(body.consultor_id) : null,
    },
  }
}
