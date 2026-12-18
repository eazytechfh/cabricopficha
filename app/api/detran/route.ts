import { NextResponse } from 'next/server'
import { AccessError, accessErrorStatus, requireSession } from '@/lib/server-access'

const databaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const databaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY

async function readHistory(table: string, select: string, cpf: string, cnh: string) {
  const query = new URLSearchParams({ select, cpf_condutor: `eq.${cpf}`, cnh_condutor: `eq.${cnh}`, order: 'created_at.desc' })
  const response = await fetch(`${databaseUrl}/rest/v1/${table}?${query}`, {
    headers: { Accept: 'application/json', apikey: databaseKey!, Authorization: `Bearer ${databaseKey}` },
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(`${table}: ${response.status}`)
  return response.json()
}

export async function GET(request: Request) {
  try {
    await requireSession()
    if (!databaseUrl || !databaseKey) return NextResponse.json({ error: 'Configuração do banco indisponível.' }, { status: 500 })
    const query = new URL(request.url).searchParams
    const cpf = (query.get('cpf') || '').replace(/\D/g, '')
    const cnh = (query.get('cnh') || '').replace(/\D/g, '')
    if (cpf.length !== 11 || !cnh) return NextResponse.json({ error: 'CPF e CNH são obrigatórios.' }, { status: 400 })
    const [consultas, processos] = await Promise.all([
      readHistory('historico_consultas_cnh', 'resultado_tabelas,possui_suspensao_ativa,possui_cassacao_ativa,consultor_id,created_at,infracoes_5_anos,infracoes_pontuaveis_julgadas_5_anos', cpf, cnh),
      readHistory('historico_processos_cnh', 'tipo,resultado,processos,erro_codigo,consultor_id,created_at', cpf, cnh),
    ])
    return NextResponse.json({ consultas, processos })
  } catch (error) {
    if (error instanceof AccessError) return NextResponse.json({ error: error.message }, { status: accessErrorStatus(error) })
    console.error('[Detran API] Falha ao carregar histórico:', error instanceof Error ? error.message : 'erro desconhecido')
    return NextResponse.json({ error: 'Não foi possível carregar o histórico da CNH.' }, { status: 502 })
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireSession()
    const body = await request.json()
    const cpf = String(body.cpf || '').replace(/\D/g, '')
    const cnh = String(body.cnh || '').replace(/\D/g, '')
    const dataNascimento = String(body.data_nascimento || '')
    const dataPrimeiraCnh = String(body.data_primeira_cnh || '')
    if (cpf.length !== 11 || !cnh || !/^\d{4}-\d{2}-\d{2}$/.test(dataNascimento) || !/^\d{4}-\d{2}-\d{2}$/.test(dataPrimeiraCnh)) {
      return NextResponse.json({ status: 'erro', details: 'Informe CPF, CNH, data de nascimento e data da primeira habilitação.' }, { status: 400 })
    }
    const baseUrl = process.env.DETRAN_RPA_URL
    const token = process.env.DETRAN_API_TOKEN
    if (!baseUrl || !token) return NextResponse.json({ status: 'erro', details: 'Configuração do serviço Detran indisponível.' }, { status: 500 })
    const url = new URL('/v1/consultas', baseUrl)
    if (url.protocol !== 'https:' && process.env.NODE_ENV === 'production') return NextResponse.json({ status: 'erro', details: 'A URL do serviço Detran precisa usar HTTPS.' }, { status: 500 })
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ cpf, cnh, data_nascimento: dataNascimento, data_primeira_cnh: dataPrimeiraCnh, uf: String(body.uf || 'RJ'), eh_pgu: body.eh_pgu === 'S' ? 'S' : 'N', consultor_id: session.nome }),
      signal: AbortSignal.timeout(15000),
      cache: 'no-store',
    })
    const data = await response.json().catch(() => null)
    if (!response.ok || !data?.job_id) return NextResponse.json({ status: 'erro', details: data?.details || 'Falha ao iniciar a consulta.' }, { status: response.status >= 400 ? response.status : 502 })
    return NextResponse.json({ job_id: data.job_id, status: data.status || 'em_fila' }, { status: 202 })
  } catch (error) {
    if (error instanceof AccessError) return NextResponse.json({ status: 'erro', details: error.message }, { status: accessErrorStatus(error) })
    console.error('[Detran API] Falha ao iniciar consulta:', error instanceof Error ? error.name : 'erro desconhecido')
    return NextResponse.json({ status: 'erro', details: 'Não foi possível iniciar a consulta ao Detran.' }, { status: 502 })
  }
}
