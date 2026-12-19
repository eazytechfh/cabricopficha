import { NextResponse } from 'next/server'
import { AccessError, accessErrorStatus, requireSession } from '@/lib/server-access'

/** Consultas Detran em fila/andamento no robo (rodam em segundo plano, independente da pagina aberta). */
export async function GET() {
  try {
    const session = await requireSession()
    // Painel de consultas em segundo plano: recurso restrito aos e-mails de DETRAN_ABA_EMAILS (mesma regra da aba).
    if (session.recursos?.consultaDetranAba !== true) return NextResponse.json({ status: 'erro', details: 'Recurso não liberado.' }, { status: 403 })
  } catch (error) {
    return NextResponse.json({ status: 'erro', details: error instanceof AccessError ? error.message : 'Sessão inválida.' }, { status: accessErrorStatus(error) })
  }
  const baseUrl = process.env.DETRAN_RPA_URL
  const token = process.env.DETRAN_API_TOKEN
  if (!baseUrl || !token) return NextResponse.json({ status: 'erro', details: 'Configuração do serviço Detran indisponível.' }, { status: 500 })
  try {
    const response = await fetch(new URL('/v1/consultas', baseUrl), { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000), cache: 'no-store' })
    const data = await response.json().catch(() => null)
    if (!response.ok || !Array.isArray(data?.ativos)) return NextResponse.json({ status: 'erro', details: 'Resposta inválida do serviço Detran.' }, { status: 502 })
    return NextResponse.json({ ativos: data.ativos })
  } catch (error) {
    console.error('[Detran API] Falha ao listar consultas ativas:', error instanceof Error ? error.name : 'erro desconhecido')
    return NextResponse.json({ status: 'erro', details: 'Não foi possível listar as consultas em andamento.' }, { status: 502 })
  }
}
