import express from "express"
import { timingSafeEqual, createHash } from "node:crypto"
import { parseInput } from "./src/validate.js"
import { criarJob, filaCheia, listarAtivos, obterJob, stats, visaoPublica } from "./src/jobs.js"
import { log } from "./src/logger.js"

const TOKEN = process.env.DETRAN_API_TOKEN
if (!TOKEN) { console.error("DETRAN_API_TOKEN ausente; abortando."); process.exit(1) }
const tokenHash = createHash("sha256").update(TOKEN).digest()

const app = express()
app.disable("x-powered-by")
app.use(express.json({ limit: "16kb" }))

// Sem dados sensiveis e sem autenticacao.
app.get("/health", (_req, res) => res.json({ status: "ok", ...stats() }))

// Log de acesso da API (sem corpo, sem CPF/CNH). GETs de acompanhamento com sucesso nao sao logados (repetem a cada poucos segundos).
app.use("/v1", (req, res, next) => {
  const t0 = Date.now()
  res.on("finish", () => {
    if (req.method === "GET" && res.statusCode < 400) return
    log(res.statusCode >= 400 ? "warn" : "info", "requisicao", {
      metodo: req.method, rota: req.originalUrl.split("?")[0].replace(/[0-9a-f-]{36}/i, ":job_id"), status: res.statusCode, ms: Date.now() - t0,
    })
  })
  next()
})

app.use("/v1", (req, res, next) => {
  const m = /^Bearer (.+)$/.exec(req.header("authorization") || "")
  const ok = !!m && timingSafeEqual(createHash("sha256").update(m[1]).digest(), tokenHash)
  if (!ok) return res.status(401).json({ error: "nao_autorizado" })
  next()
})

app.post("/v1/consultas", (req, res) => {
  const p = parseInput(req.body)
  if (!p.ok) return res.status(400).json({ error: "dados_invalidos", campos: p.campos })
  if (filaCheia()) return res.status(429).json({ error: "fila_cheia" })
  const job = criarJob(p.value)
  log("info", "job_criado", { job_id: job.job_id })
  res.status(202).json({ job_id: job.job_id })
})

app.get("/v1/consultas", (_req, res) => res.json({ ativos: listarAtivos() }))

app.get("/v1/consultas/:job_id", (req, res) => {
  const job = obterJob(req.params.job_id)
  if (!job) return res.status(404).json({ error: "job_nao_encontrado" })
  res.json(visaoPublica(job))
})

app.use((_req, res) => res.status(404).json({ error: "nao_encontrado" }))
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  log("error", "erro_requisicao")
  res.status(400).json({ error: "requisicao_invalida" })
})

const PORT = Number(process.env.PORT) || 8080
const server = app.listen(PORT, () => log("info", "servico_iniciado", { port: PORT }))
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close(() => process.exit(0)))
