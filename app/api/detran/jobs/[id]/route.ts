import { NextResponse } from 'next/server'
import { AccessError, accessErrorStatus, requireSession } from '@/lib/server-access'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { await requireSession() } catch (error) {
    return NextResponse.json({ status: 'erro', details: error instanceof AccessError ? error.message : 'Sessão inválida.' }, { status: accessErrorStatus(error) })
  }
  const { id } = await params
  if (!/^[a-zA-Z0-9-]{8,80}$/.test(id)) return NextResponse.json({ status: 'erro', details: 'Identificador inválido.' }, { status: 400 })
  const baseUrl = process.env.DETRAN_RPA_URL
  const token = process.env.DETRAN_API_TOKEN
  if (!baseUrl || !token) return NextResponse.json({ status: 'erro', details: 'Configuração do serviço Detran indisponível.' }, { status: 500 })
  try {
    const url = new URL(`/v1/consultas/${id}`, baseUrl)
    if (url.protocol !== 'https:' && process.env.NODE_ENV === 'production') return NextResponse.json({ status: 'erro', details: 'A URL do serviço Detran precisa usar HTTPS.' }, { status: 500 })
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000), cache: 'no-store' })
    const data = await response.json().catch(() => null)
    return NextResponse.json(data || { status: 'erro', details: 'Resposta inválida do serviço Detran.' }, { status: response.ok ? 200 : response.status })
  } catch (error) {
    console.error('[Detran API] Falha ao consultar andamento:', error instanceof Error ? error.name : 'erro desconhecido')
    return NextResponse.json({ status: 'erro', details: 'Não foi possível consultar o andamento.' }, { status: 502 })
  }
}
