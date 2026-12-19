import test from "node:test"
import assert from "node:assert/strict"
import { consultaDetranAbaHabilitada } from "./server-recursos.ts"

test("aba Consulta Detran: so e-mails da lista, sem diferenciar maiusculas", () => {
  process.env.DETRAN_ABA_EMAILS = " Admin@Admin.com ; outro@x.com "
  assert.equal(consultaDetranAbaHabilitada("admin@admin.com"), true)
  assert.equal(consultaDetranAbaHabilitada("OUTRO@x.com"), true)
  assert.equal(consultaDetranAbaHabilitada("ti@cabricop.com.br"), false)
  assert.equal(consultaDetranAbaHabilitada(""), false)
})
test("aba Consulta Detran: sem variavel ninguem ve", () => {
  delete process.env.DETRAN_ABA_EMAILS
  assert.equal(consultaDetranAbaHabilitada("admin@admin.com"), false)
})
