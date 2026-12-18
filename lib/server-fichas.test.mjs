import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"

test("filters ficha rows in PostgREST with an accent-insensitive name pattern", async () => {
  const source = await readFile(new URL("./server-fichas.ts", import.meta.url), "utf8")

  assert.match(source, /buildNameSearchFilter\(filters\.nome \|\| "", \["nome_cliente", "terceiros"\]\)/)
  assert.match(source, /searchParams\.append\("or", nameFilter\)/)
  assert.doesNotMatch(source, /pageSearchParams\.set\("offset"/)
})

test("duplicate protection creates a new ficha while updating client data on related fichas", async () => {
  const server = await readFile(new URL("./server-fichas.ts", import.meta.url), "utf8")
  const collectionRoute = await readFile(new URL("../app/api/fichas/route.ts", import.meta.url), "utf8")
  const itemRoute = await readFile(new URL("../app/api/fichas/[id]/route.ts", import.meta.url), "utf8")
  const createService = await readFile(new URL("./fichaCreateService.ts", import.meta.url), "utf8")

  assert.match(server, /export async function findPotentialDuplicateFichas/)
  assert.match(server, /export async function deleteFicha/)
  assert.match(server, /export async function deleteFichaFromExcel/)
  assert.match(collectionRoute, /POTENTIAL_DUPLICATE/)
  assert.match(collectionRoute, /findPotentialDuplicateFichas\(data\)/)
  assert.match(collectionRoute, /resolution\?\.action === "overwrite_client"/)
  assert.match(collectionRoute, /mergeFichaClients\(ficha\.id, \[ficha\.id, \.\.\.relatedFichaIds\], consultor\)/)
  assert.match(collectionRoute, /ficha = await getFichaById\(ficha\.id\)/)
  assert.doesNotMatch(createService, /updateFicha\(resolution\.matchedFichaId/)
  assert.match(itemRoute, /export async function DELETE/)
  assert.match(itemRoute, /canEditFicha/)
  assert.match(itemRoute, /deleteFichaFromExcel/)
})

test("creates ficha numbers from the highest existing client number instead of row count", async () => {
  const server = await readFile(new URL("./server-fichas.ts", import.meta.url), "utf8")

  assert.match(server, /select: "numero_ficha"/)
  assert.match(server, /order: "numero_ficha\.desc"/)
  assert.match(server, /const highestSequence = Number\(rows\[0\]\?\.numero_ficha \?\? 0\)/)
  assert.match(server, /return highestSequence \+ 1/)
  assert.match(server, /payload\.numero_ficha = sequence/)
  assert.match(server, /getFichaSequenceByCpf\(data\.cpfCnpj\)/)
  assert.match(server, /if \(!cpfNormalizado\) return 1/)
  assert.doesNotMatch(server, /\)\.length \+ 1/)
})

test("persists complete process and fine deadlines in dedicated text columns", async () => {
  const server = await readFile(new URL("./server-fichas.ts", import.meta.url), "utf8")

  assert.match(server, /prazos_processo_texto: normalizedData\.prazoProcesso \|\| null/)
  assert.match(server, /prazos_multa_texto: normalizedData\.prazoMulta \|\| null/)
  assert.match(server, /String\(row\.prazos_processo_texto \?\? row\.assinatura_visto_juridico \?\? ""\)/)
  assert.match(server, /String\(row\.prazos_multa_texto \?\? ""\) \|\| fromDatabaseDate\(row\.prazo_multa\)/)
  assert.match(server, /return !\["prazos_processo_texto", "prazos_multa_texto", "cpf_proprietario"\]\.includes\(column\)/)
})

test("never drops a filled field when the database schema is outdated", async () => {
  const server = await readFile(new URL("./server-fichas.ts", import.meta.url), "utf8")

  assert.match(server, /if \(payload\[column\] != null\) return false/)
  assert.match(server, /fichaMutationError\(responsePayload, "Erro ao atualizar ficha\."\)/)
  assert.match(server, /A coluna \$\{missingColumn\} não existe no banco de dados/)
})

test("provides a migration for missing process and fine columns", async () => {
  const migration = await readFile(new URL("../supabase/2026-11-19-ensure-ficha-columns.sql", import.meta.url), "utf8")

  for (const column of ["tipo_outro_servico", "poderes_outro_servico", "multas_processo", "processo_vinculado_multa"]) {
    assert.match(migration, new RegExp(`add column if not exists ${column} text`))
  }
})

test("merges selected client records through one atomic database operation", async () => {
  const server = await readFile(new URL("./server-fichas.ts", import.meta.url), "utf8")
  const route = await readFile(new URL("../app/api/fichas/merge/route.ts", import.meta.url), "utf8")
  const migration = await readFile(new URL("../supabase/2026-08-28-merge-ficha-clients.sql", import.meta.url), "utf8")

  assert.match(server, /rpc\/merge_ficha_clients/)
  assert.match(route, /await requireAdminSession\(\)/)
  assert.match(migration, /create or replace function public\.merge_ficha_clients/i)
  assert.match(migration, /security definer/i)
  assert.match(migration, /revoke all on function/i)
  assert.match(migration, /insert into public\.activity_logs/i)
  assert.match(migration, /client_group_id uuid/i)
  assert.match(migration, /group_id_value := coalesce\(principal\.client_group_id, gen_random_uuid\(\)\)/i)
  assert.match(migration, /update public\.fichas_venda set numero_ficha = null[\s\S]*client_group_id = group_id_value/i)
  assert.match(migration, /row_number\(\) over \(order by data_contrato nulls last, created_at nulls last, id\)/i)
  assert.match(migration, /set numero_ficha = pending\.position/i)
})

test("merge does not overwrite client data with blank values from the principal record", async () => {
  const migration = await readFile(new URL("../supabase/2026-11-19-merge-ficha-clients-keep-nonblank.sql", import.meta.url), "utf8")

  assert.match(migration, /nome_cliente = coalesce\(nullif\(btrim\(principal\.nome_cliente::text\), ''\), ficha\.nome_cliente\)/i)
  assert.doesNotMatch(migration, /nome_cliente = principal\.nome_cliente/i)
})

test("persists and reads third-party contact fields", async () => {
  const server = await readFile(new URL("./server-fichas.ts", import.meta.url), "utf8")

  assert.match(server, /telefone_terceiros: normalizedData\.telefoneTerceiros/)
  assert.match(server, /email_terceiros: normalizedData\.emailTerceiros/)
  assert.match(server, /telefoneTerceiros: String\(row\.telefone_terceiros/)
  assert.match(server, /emailTerceiros: String\(row\.email_terceiros/)
})

test("round-trips the third-party ownership flag and CPF", async () => {
  const server = await readFile(new URL("./server-fichas.ts", import.meta.url), "utf8")

  assert.match(server, /placa_proprietario: normalizedData\.placaProprietario \|\| null/)
  assert.match(server, /cpf_proprietario: normalizedData\.cpfProprietario \|\| null/)
  assert.match(server, /placaProprietario: normalizeOwnerFlags\(/)
  assert.match(server, /cpfProprietario: String\(row\.cpf_proprietario \?\? ""\)/)
})
