"use client"

import { useState } from "react"
import { AlertCircle, Search } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { DateField } from "@/components/ui/date-field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { CnhConsultationHistory } from "@/components/cnh-consultation-history"
import { validarCPF } from "@/lib/cpf-utils"
import type { FichaListItem, FichaRecord } from "@/lib/ficha-types"

const STAGE_LABELS: Record<string, string> = { pontuacao: "Pontuação", cassacao: "Cassação", suspensao: "Suspensão" }
const RESULT_LABELS: Record<string, string> = { positivo: "encontrado", negativo: "nada consta", erro: "erro" }
const STATUS_LABELS: Record<string, string> = { pendente: "aguardando", em_andamento: "consultando" }

/** "12345678901 / AB" -> "12345678901" (a CNH da ficha pode vir com a categoria). */
function cnhDigits(value: string) {
  return (value.split("/")[0] || "").replace(/\D/g, "")
}

export function DetranConsultaTab() {
  const [busca, setBusca] = useState("")
  const [buscando, setBuscando] = useState(false)
  const [resultados, setResultados] = useState<FichaListItem[] | null>(null)
  const [cpf, setCpf] = useState("")
  const [cnh, setCnh] = useState("")
  const [dataNascimento, setDataNascimento] = useState("")
  const [dataPrimeiraCnh, setDataPrimeiraCnh] = useState("")
  const [uf, setUf] = useState("RJ")
  const [pgu, setPgu] = useState(false)
  const [consultando, setConsultando] = useState(false)
  const [andamento, setAndamento] = useState("")

  const cpfDigits = cpf.replace(/\D/g, "")
  const cpfStatus = cpfDigits.length === 11 ? (validarCPF(cpf) ? "CPF valido" : "CPF invalido") : ""

  async function buscarCliente() {
    const termo = busca.trim()
    if (!termo) return
    const digits = termo.replace(/\D/g, "")
    const params = new URLSearchParams(digits.length >= 11 ? { cpf: digits } : { nome: termo })
    setBuscando(true)
    try {
      const response = await fetch(`/api/fichas?${params}`, { cache: "no-store" })
      const data = (await response.json().catch(() => null)) as { fichas?: FichaListItem[]; error?: string } | null
      if (!response.ok) throw new Error(data?.error || "Não foi possível buscar o cliente.")
      // Uma linha por cliente (a mesma pessoa pode ter várias fichas).
      const vistos = new Set<string>()
      const unicos = (data?.fichas || []).filter((ficha) => {
        const chave = ficha.cpfCnpj.replace(/\D/g, "") || ficha.id
        if (vistos.has(chave)) return false
        vistos.add(chave)
        return true
      })
      setResultados(unicos)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível buscar o cliente.")
    } finally {
      setBuscando(false)
    }
  }

  async function usarFicha(id: string) {
    try {
      const response = await fetch(`/api/fichas/${encodeURIComponent(id)}`, { cache: "no-store" })
      const data = (await response.json().catch(() => null)) as { ficha?: FichaRecord; error?: string } | null
      if (!response.ok || !data?.ficha) throw new Error(data?.error || "Não foi possível carregar a ficha.")
      const ficha = data.ficha
      setCpf(ficha.cpfCnpj)
      setCnh(cnhDigits(ficha.cnh))
      setDataNascimento(ficha.dataNascimento)
      setDataPrimeiraCnh(ficha.dataPrimeiraCnh)
      setUf(/^[A-Za-z]{2}$/.test(ficha.uf.trim()) ? ficha.uf.trim().toUpperCase() : "RJ")
      setPgu(false)
      setResultados(null)
      setBusca("")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível carregar a ficha.")
    }
  }

  async function consultar() {
    const cnhNumero = cnh.replace(/\D/g, "")
    if (cpfDigits.length !== 11 || !cnhNumero || !dataNascimento || !dataPrimeiraCnh) {
      toast.error("Preencha CPF, CNH, data de nascimento e data da primeira habilitação antes de consultar o Detran.")
      return
    }

    setConsultando(true)
    setAndamento("Iniciando consultas...")
    try {
      const response = await fetch("/api/detran", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cpf: cpfDigits,
          cnh: cnhNumero,
          data_nascimento: dataNascimento,
          data_primeira_cnh: dataPrimeiraCnh,
          uf: uf.trim().toUpperCase() || "RJ",
          eh_pgu: pgu ? "S" : "N",
        }),
      })
      const data = (await response.json().catch(() => null)) as
        | { status?: string; details?: string; message?: string; job_id?: string }
        | null
      if (!response.ok || !data?.job_id) {
        throw new Error(data?.details || data?.message || "Não foi possível consultar o Detran.")
      }

      let concluido = false
      for (let tentativa = 0; tentativa < 90; tentativa += 1) {
        await new Promise((resolve) => setTimeout(resolve, 3000))
        const progressResponse = await fetch(`/api/detran/jobs/${encodeURIComponent(data.job_id)}`, { cache: "no-store" })
        const progress = (await progressResponse.json().catch(() => null)) as
          | { status?: string; details?: string; etapas?: Record<string, { status?: string; resultado?: string }> }
          | null
        if (!progressResponse.ok) throw new Error(progress?.details || "Não foi possível acompanhar as consultas.")
        const etapas = Object.entries(progress?.etapas || {}).map(([chave, etapa]) => {
          const estado = etapa.resultado ? RESULT_LABELS[etapa.resultado] || etapa.resultado : STATUS_LABELS[etapa.status || ""] || "aguardando"
          return `${STAGE_LABELS[chave] || chave}: ${estado}`
        })
        setAndamento(etapas.join(" · ") || "Consultas em andamento...")
        if (progress?.status === "concluido" || progress?.status === "erro") {
          concluido = true
          if (progress.status === "erro") throw new Error(progress.details || "As consultas terminaram com erro.")
          window.dispatchEvent(new Event("detran-consulta-concluida"))
          toast.success("Consultas finalizadas. Confira os resultados abaixo.")
          break
        }
      }
      if (!concluido) throw new Error("As consultas ainda estão em andamento. Consulte o histórico mais tarde.")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível consultar o Detran.")
    } finally {
      setConsultando(false)
      setAndamento("")
    }
  }

  return (
    <div className="space-y-6">
      <Card className="border-l-4 border-l-primary shadow-md">
        <CardHeader>
          <CardTitle>Consulta Detran</CardTitle>
          <p className="text-sm text-slate-600">
            Consulta pontuação, cassação e suspensão (processo, infrações e andamentos) no Detran-RJ. Busque um cliente cadastrado ou preencha os dados manualmente.
          </p>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="detranBusca">Buscar cliente cadastrado (nome ou CPF)</Label>
            <div className="flex gap-2">
              <Input
                id="detranBusca"
                value={busca}
                onChange={(event) => setBusca(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault()
                    void buscarCliente()
                  }
                }}
                placeholder="Digite o nome ou o CPF"
                disabled={consultando}
              />
              <Button type="button" variant="outline" onClick={() => void buscarCliente()} disabled={buscando || consultando || !busca.trim()}>
                {buscando ? <Spinner className="w-4 h-4 mr-2" /> : <Search className="w-4 h-4 mr-2" />}
                Buscar
              </Button>
            </div>
            {resultados ? (
              resultados.length === 0 ? (
                <p className="text-sm text-slate-500">Nenhum cliente encontrado.</p>
              ) : (
                <ul className="divide-y divide-slate-200 rounded-md border border-slate-200">
                  {resultados.map((ficha) => (
                    <li key={ficha.id}>
                      <button
                        type="button"
                        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50"
                        onClick={() => void usarFicha(ficha.id)}
                      >
                        <span className="font-medium text-slate-900">{ficha.nomeCliente}</span>
                        <span className="text-slate-500">{ficha.cpfCnpj}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <div className="space-y-2">
              <Label htmlFor="detranCpf">CPF</Label>
              <Input id="detranCpf" value={cpf} onChange={(event) => setCpf(event.target.value)} disabled={consultando} />
              {cpfStatus ? <p className={`text-xs ${cpfStatus === "CPF valido" ? "text-green-600" : "text-red-600"}`}>{cpfStatus}</p> : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="detranCnh">CNH</Label>
              <Input id="detranCnh" value={cnh} onChange={(event) => setCnh(event.target.value)} disabled={consultando} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="detranNascimento">Data de Nascimento</Label>
              <DateField id="detranNascimento" name="detranNascimento" value={dataNascimento} onChange={setDataNascimento} disabled={consultando} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="detranPrimeiraCnh">Data da 1a CNH</Label>
              <DateField id="detranPrimeiraCnh" name="detranPrimeiraCnh" value={dataPrimeiraCnh} onChange={setDataPrimeiraCnh} disabled={consultando} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <Label htmlFor="detranUf">UF</Label>
              <Input id="detranUf" className="w-16 uppercase" maxLength={2} value={uf} onChange={(event) => setUf(event.target.value)} disabled={consultando} />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox id="detranPgu" checked={pgu} onCheckedChange={(checked) => setPgu(checked === true)} disabled={consultando} />
              <Label htmlFor="detranPgu" className="cursor-pointer">PGU</Label>
            </div>
            <Button type="button" onClick={() => void consultar()} disabled={consultando}>
              {consultando ? (
                <>
                  <Spinner className="w-4 h-4 mr-2" />
                  Consultando Detran...
                </>
              ) : (
                <>
                  <AlertCircle className="w-4 h-4 mr-2" />
                  Consultar Histórico no Detran
                </>
              )}
            </Button>
          </div>
          {andamento ? <p role="status" className="text-sm text-slate-600">{andamento}</p> : null}
        </CardContent>
      </Card>

      <CnhConsultationHistory cpf={cpf} cnh={cnh} recolhivel />
    </div>
  )
}
