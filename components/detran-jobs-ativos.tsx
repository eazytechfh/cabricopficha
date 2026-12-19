"use client"

import { useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { descreverEtapas } from "@/lib/detran-job"

type JobAtivo = {
  job_id: string
  status: string
  created_at: string
  consultor_id: string | null
  rotulo: string
  etapas: Record<string, { status?: string; resultado?: string }>
}

const INTERVALO_MS = 5000

/** Painel de consultas rodando em segundo plano no robo. Some sozinho quando nao ha nenhuma; sobrevive a recarregar a pagina. */
export function DetranJobsAtivos() {
  const [ativos, setAtivos] = useState<JobAtivo[]>([])
  const anteriores = useRef<Set<string>>(new Set())

  useEffect(() => {
    let parar = false
    let timer: ReturnType<typeof setTimeout>
    async function atualizar() {
      try {
        const resposta = await fetch("/api/detran/jobs", { cache: "no-store" })
        const dados = (await resposta.json().catch(() => null)) as { ativos?: JobAtivo[] } | null
        if (!parar && resposta.ok && Array.isArray(dados?.ativos)) {
          const ids = new Set(dados.ativos.map((job) => job.job_id))
          // Alguma consulta que estava na lista terminou: atualiza o historico.
          if ([...anteriores.current].some((id) => !ids.has(id))) window.dispatchEvent(new Event("detran-consulta-concluida"))
          anteriores.current = ids
          setAtivos(dados.ativos)
        }
      } catch {
        // instabilidade momentanea: mantem o que ja estava na tela e tenta de novo
      }
      if (!parar) timer = setTimeout(atualizar, INTERVALO_MS)
    }
    void atualizar()
    return () => { parar = true; clearTimeout(timer) }
  }, [])

  if (ativos.length === 0) return null
  return (
    <Card className="border-l-4 border-l-amber-500 shadow-md" role="status" aria-live="polite">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Consultas em andamento ({ativos.length})
        </CardTitle>
        <p className="text-xs text-slate-600">Rodam em segundo plano: pode recarregar ou sair da página. O resultado aparece no histórico ao terminar.</p>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-slate-200 text-sm">
          {ativos.map((job) => (
            <li key={job.job_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="font-medium text-slate-900">{job.rotulo}{job.consultor_id ? ` · ${job.consultor_id}` : ""}</span>
              <span className="text-slate-600">{job.status === "em_fila" ? "Na fila" : descreverEtapas(job.etapas)}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
