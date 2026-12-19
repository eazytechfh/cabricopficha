// Acompanhamento de um job do robo Detran pelas rotas autenticadas do CRM (/api/detran/jobs/:id).
// Compartilhado pela aba Consulta Detran e pela ficha, para que ambas tratem tempo, erro e persistencia igual.

export const DETRAN_STAGE_LABELS: Record<string, string> = { pontuacao: "Pontuação", cassacao: "Cassação", suspensao: "Suspensão" }
const RESULT_LABELS: Record<string, string> = { positivo: "encontrado", negativo: "nada consta", erro: "erro" }
const STATUS_LABELS: Record<string, string> = { pendente: "aguardando", em_andamento: "consultando" }

type Etapa = { status?: string; resultado?: string; erro_codigo?: string }
type Progresso = { status?: string; details?: string; persistencia?: string; etapas?: Record<string, Etapa> }

// Um job real leva ~9 min (3 consultas com reCAPTCHA resolvido por terceiros); o robo encerra jobs travados em 20 min.
const INTERVALO_MS = 3000
const LIMITE_MS = 21 * 60_000
const FALHAS_SEGUIDAS_MAX = 5

export type ResumoJobDetran = { etapasComErro: string[] }

export function descreverEtapas(etapas: Record<string, Etapa> | undefined) {
  return Object.entries(etapas || {})
    .map(([chave, etapa]) => `${DETRAN_STAGE_LABELS[chave] || chave}: ${etapa.resultado ? RESULT_LABELS[etapa.resultado] || etapa.resultado : STATUS_LABELS[etapa.status || ""] || "aguardando"}`)
    .join(" · ")
}

/** Acompanha o job ate terminar. Lanca Error com mensagem para o usuario se nao der para confiar no resultado gravado. */
export async function acompanharJobDetran(jobId: string, aoAtualizar: (texto: string) => void): Promise<ResumoJobDetran> {
  const inicio = Date.now()
  let falhas = 0
  while (Date.now() - inicio < LIMITE_MS) {
    await new Promise((resolve) => setTimeout(resolve, INTERVALO_MS))
    let progresso: Progresso | null = null
    try {
      const resposta = await fetch(`/api/detran/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" })
      progresso = (await resposta.json().catch(() => null)) as Progresso | null
      if (!resposta.ok) {
        // 401/403/404 nao se resolvem sozinhos; 5xx/502 podem ser instabilidade momentanea.
        if (resposta.status < 500) throw new Error(progresso?.details || "Não foi possível acompanhar as consultas.")
        throw new TypeError("indisponivel")
      }
      falhas = 0
    } catch (error) {
      if (!(error instanceof TypeError) || ++falhas >= FALHAS_SEGUIDAS_MAX) {
        throw error instanceof TypeError ? new Error("Perda de conexão ao acompanhar as consultas. Confira o histórico em instantes.") : error
      }
      continue
    }
    const texto = descreverEtapas(progresso?.etapas)
    const minutos = Math.floor((Date.now() - inicio) / 60_000)
    aoAtualizar(`${texto || "Consultas em andamento..."}${minutos >= 1 ? ` (${minutos} min)` : ""}`)
    if (progresso?.status === "concluido") {
      return { etapasComErro: Object.entries(progresso.etapas || {}).filter(([, e]) => e.resultado === "erro").map(([k]) => DETRAN_STAGE_LABELS[k] || k) }
    }
    if (progresso?.status === "erro") {
      if (progresso.persistencia === "falhou") {
        throw new Error(`As consultas terminaram (${texto || "sem detalhes"}), mas o resultado NÃO foi gravado no histórico. Tente consultar novamente.`)
      }
      throw new Error(progresso.details || `As consultas terminaram com erro (${texto || "sem detalhes"}).`)
    }
  }
  throw new Error("As consultas ainda estão em andamento. Consulte o histórico mais tarde.")
}
