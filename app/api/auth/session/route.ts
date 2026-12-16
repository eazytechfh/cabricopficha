import { NextResponse } from "next/server"
import { accessErrorStatus, requireSession } from "@/lib/server-access"

export async function GET() {
  try {
    return NextResponse.json({ consultor: await requireSession() })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Acesso não autorizado." }, { status: accessErrorStatus(error) })
  }
}
