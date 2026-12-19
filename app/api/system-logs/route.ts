import { NextResponse } from "next/server"
import { accessErrorStatus, requireAdminSession } from "@/lib/server-access"
import { listarEventosSistema } from "@/lib/server-system-logs"

export const dynamic = "force-dynamic"

/** Feed unificado de eventos do sistema (somente administrador). */
export async function GET() {
  try {
    await requireAdminSession()
    return NextResponse.json(await listarEventosSistema())
  } catch (error) {
    const status = accessErrorStatus(error)
    if (status >= 500) console.error("[system-logs]", error instanceof Error ? error.message : "erro")
    return NextResponse.json({ error: status >= 500 ? "Não foi possível carregar os logs." : (error instanceof Error ? error.message : "Acesso negado.") }, { status })
  }
}
