import { NextResponse } from "next/server"
import { clearSessionCookies } from "@/lib/server-access"

export async function POST() {
  await clearSessionCookies()
  return NextResponse.json({ ok: true })
}
