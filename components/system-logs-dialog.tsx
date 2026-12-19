"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Pause, Play } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { SYSTEM_LOG_TAB_LABELS, type SystemLogEvent, type SystemLogStatus, type SystemLogTab } from "@/lib/system-log-types"

const INTERVALO_MS = 4000
const FILTROS: Array<"todos" | SystemLogTab> = ["todos", "cadastrar", "consultar", "detran", "configuracoes"]
const COR: Record<SystemLogStatus, string> = {
  info: "bg-slate-400", ok: "bg-emerald-500", alerta: "bg-amber-500", erro: "bg-red-500", andamento: "bg-blue-500 animate-pulse",
}
const hora = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium" }).format(d)
}

export function SystemLogsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [eventos, setEventos] = useState<SystemLogEvent[]>([])
  const [falhas, setFalhas] = useState<string[]>([])
  const [erro, setErro] = useState("")
  const [carregando, setCarregando] = useState(false)
  const [aoVivo, setAoVivo] = useState(true)
  const [filtro, setFiltro] = useState<"todos" | SystemLogTab>("todos")
  const [novos, setNovos] = useState<Set<string>>(new Set())
  const [atualizadoEm, setAtualizadoEm] = useState("")
  const vistos = useRef<Set<string> | null>(null)

  useEffect(() => {
    if (!open) { vistos.current = null; return }
    if (!aoVivo) return
    let parar = false
    let timer: ReturnType<typeof setTimeout>
    async function atualizar() {
      try {
        const resposta = await fetch("/api/system-logs", { cache: "no-store" })
        const dados = (await resposta.json().catch(() => null)) as { eventos?: SystemLogEvent[]; falhas?: string[]; error?: string } | null
        if (!resposta.ok || !dados?.eventos) throw new Error(dados?.error || "Não foi possível carregar os logs.")
        if (parar) return
        const ids = new Set(dados.eventos.map((e) => e.id))
        // Primeira carga nao marca nada como novo; depois destaca o que apareceu desde a ultima leitura.
        setNovos(vistos.current ? new Set([...ids].filter((id) => !vistos.current!.has(id))) : new Set())
        vistos.current = ids
        setEventos(dados.eventos)
        setFalhas(dados.falhas ?? [])
        setErro("")
        setAtualizadoEm(new Intl.DateTimeFormat("pt-BR", { timeStyle: "medium" }).format(new Date()))
      } catch (e) {
        if (!parar) setErro(e instanceof Error ? e.message : "Não foi possível carregar os logs.")
      } finally {
        if (!parar) { setCarregando(false); timer = setTimeout(atualizar, INTERVALO_MS) }
      }
    }
    setCarregando(true)
    void atualizar()
    return () => { parar = true; clearTimeout(timer) }
  }, [open, aoVivo])

  const contagem = useMemo(() => {
    const c: Record<string, number> = { todos: eventos.length }
    for (const e of eventos) c[e.tab] = (c[e.tab] ?? 0) + 1
    return c
  }, [eventos])
  const visiveis = filtro === "todos" ? eventos : eventos.filter((e) => e.tab === filtro)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-3">
            Logs do sistema
            <span className={`inline-flex items-center gap-1.5 text-xs font-normal ${aoVivo ? "text-emerald-600" : "text-slate-500"}`}>
              <span className={`size-2 rounded-full ${aoVivo ? "bg-emerald-500 animate-pulse" : "bg-slate-400"}`} aria-hidden />
              {aoVivo ? "Ao vivo" : "Pausado"}{atualizadoEm ? ` · atualizado às ${atualizadoEm}` : ""}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={() => setAoVivo((v) => !v)}>
              {aoVivo ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {aoVivo ? "Pausar" : "Retomar"}
            </Button>
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filtrar por aba">
          {FILTROS.map((f) => (
            <Button key={f} type="button" role="tab" aria-selected={filtro === f} size="sm" variant={filtro === f ? "default" : "outline"} onClick={() => setFiltro(f)}>
              {f === "todos" ? "Todas as abas" : SYSTEM_LOG_TAB_LABELS[f]} ({contagem[f] ?? 0})
            </Button>
          ))}
        </div>

        {erro ? <p role="alert" className="text-sm text-red-600">{erro}</p> : null}
        {falhas.length ? <p className="text-xs text-amber-700">Algumas fontes não responderam e podem estar incompletas: {falhas.join(", ")}.</p> : null}

        <div className="flex-1 space-y-1 overflow-y-auto pr-1" aria-live="polite">
          {carregando && eventos.length === 0 ? <p className="text-sm text-muted-foreground">Carregando logs...</p> : null}
          {!carregando && !erro && visiveis.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum evento nesta aba.</p> : null}
          {visiveis.map((e) => (
            <div key={e.id} className={`flex gap-3 rounded-md border px-3 py-2 text-sm transition-colors ${novos.has(e.id) ? "border-blue-300 bg-blue-50" : "border-slate-200"}`}>
              <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${COR[e.status]}`} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-slate-900">{e.titulo}{novos.has(e.id) ? <span className="ml-2 text-xs font-bold text-blue-600">NOVO</span> : null}</p>
                {e.detalhe ? <p className="break-words text-xs text-slate-600">{e.detalhe}</p> : null}
                <p className="text-xs text-slate-500">{SYSTEM_LOG_TAB_LABELS[e.tab]} · {hora(e.at)}{e.ator ? ` · ${e.ator}` : ""}</p>
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
