import { serviceKeyHeaders } from "@/lib/supabase-key"
import { NextResponse } from 'next/server'
import { calculatePrazoServico } from '@/lib/prazo-servico'
import { parsePaymentAmount, parsePaymentEntries, reconcilePaymentValues, validatePaymentEntries } from '@/lib/payment-details'
import { accessErrorStatus, requireSession } from '@/lib/server-access'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const tableName = process.env.SUPABASE_TABLE_NAME || 'fichas_venda'

export async function POST(request: Request) {
  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      { error: 'Variaveis do Supabase nao configuradas no servidor.' },
      { status: 500 }
    )
  }

  try {
    const consultor = await requireSession()
    if (consultor.nivelAcesso === "andamento") {
      return NextResponse.json({ error: 'Você não tem permissão para criar fichas.' }, { status: 403 })
    }
    const data = await request.json()
    const payments = parsePaymentEntries(data.pagamentos, data)
    const paymentError = validatePaymentEntries(String(data.valorTotal || ''), payments)
    if (paymentError) return NextResponse.json({ error: paymentError }, { status: 400 })
    const paymentTotals = reconcilePaymentValues(String(data.valorTotal || ''), payments)
    const payload: Record<string, unknown> = {
      data_contrato: data.dataContrato || null,
      prazo_servico: calculatePrazoServico(data.prazoProcesso, data.prazoMulta) || null,
      nome_cliente: data.nomeCliente || null,
      terceiros: data.terceiros || null,
      telefone_terceiros: data.telefoneTerceiros || null,
      email_terceiros: data.emailTerceiros || null,
      telefones: data.telefones || null,
      endereco: data.endereco || null,
      numero_endereco: data.numeroEndereco || null,
      complemento_endereco: data.complementoEndereco || null,
      cep: data.cep || null,
      municipio: data.municipio || null,
      uf: data.uf || null,
      cpf_cnpj: data.cpfCnpj || null,
      cnh: data.cnh || null,
      data_nascimento: data.dataNascimento || null,
      data_primeira_cnh: data.dataPrimeiraCnh || null,
      nacionalidade: data.nacionalidade || null,
      estado_civil: data.estadoCivil || null,
      profissao: data.profissao || null,
      email: data.email || null,
      nome_consultor: data.nomeConsultor || null,
      origem: data.origem || null,
      sne: data.sne || null,
      forma_pagamento: payments.map((payment) => payment.formaPagamento).filter(Boolean).join('\n') || null,
      banco: payments.map((payment) => payment.banco).filter(Boolean).join('\n') || null,
      pagamentos: payments,
      valor_total: data.valorTotal ? parsePaymentAmount(String(data.valorTotal)) : null,
      valor_entrada: paymentTotals.paid || null,
      valor_restante: paymentTotals.remaining,
      instancia_processo: data.instanciaProcesso || null,
      tipo_processo: data.tipoProcesso || null,
      tipo_outro_servico: data.tipoOutroServico || null,
      poderes_outro_servico: data.poderesOutroServico || null,
      numero_processo: data.numeroProcesso || null,
      prazo_processo: data.prazoProcesso || null,
      visto_juridico: data.vistoJuridico || null,
      assinatura_visto_juridico: data.assinaturaVistoJuridico || null,
      instancia_multa: data.instanciaMulta || null,
      auto_detran: data.autoDetran || null,
      auto_renainf: data.autoRenainf || null,
      tipo_multa: data.tipoMulta || null,
      placa: data.placa || null,
      renavam: data.renavam || null,
      prazo_multa: data.prazoMulta || null,
      visto_juridico_multa: data.vistoJuridicoMulta || null,
      observacoes: data.observacoes || null,
      data_envio: data.dataEnvio || new Date().toISOString(),
    }

    if (parsePaymentAmount(String(data.valorRestante || '')) > 0) {
      payload.observacao_valor_restante = data.observacaoValorRestante || null
    }

    const response = await fetch(`${supabaseUrl}/rest/v1/${tableName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...serviceKeyHeaders(serviceRoleKey),
        Prefer: 'return=representation',
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
    })

    if (!response.ok) {
      const errorText = await response.text()
      console.error('[supabase] erro ao inserir registro:', errorText)

      return NextResponse.json(
        { error: `Erro ao salvar no Supabase: ${response.status} - ${errorText}` },
        { status: response.status }
      )
    }

    return NextResponse.json({ success: true, message: 'Dados salvos com sucesso!' })
  } catch (error) {
    console.error('[supabase] erro ao processar formulario:', error)
    const errorMessage = error instanceof Error ? error.message : 'Erro desconhecido'

    return NextResponse.json(
      { error: `Erro ao salvar dados: ${errorMessage}` },
      { status: accessErrorStatus(error) }
    )
  }
}


