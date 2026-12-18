import { NextResponse } from "next/server"
import { findPotentialDuplicateFichas } from "@/lib/server-fichas"
import type { FichaFormValues } from "@/lib/ficha-types"
import { accessErrorStatus, requireSession } from "@/lib/server-access"

export async function POST(request: Request) {
  try {
    await requireSession()
    const { data } = (await request.json()) as { data: FichaFormValues }
    const matches = await findPotentialDuplicateFichas(data)
    return NextResponse.json({ matches })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erro ao verificar cadastros semelhantes."
    return NextResponse.json({ error: message }, { status: accessErrorStatus(error) })
  }
}
