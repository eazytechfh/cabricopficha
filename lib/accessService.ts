"use client"

import type { ConsultorSession } from "@/lib/ficha-types"

async function parseResponse<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(payload?.error || "Erro ao validar acesso.")
  }
  return payload as T
}

export async function loginWithPassword(email: string, password: string) {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  })

  const payload = await parseResponse<{ consultor: ConsultorSession }>(response)
  return payload.consultor
}

export async function requestPasswordRecovery(email: string) {
  const response = await fetch("/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  })

  return parseResponse<{ success: boolean; message: string }>(response)
}

export async function resetPasswordWithPhone(email: string, telefone: string, password: string) {
  const response = await fetch("/api/auth/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, telefone, password }),
  })

  return parseResponse<{ success: boolean; message: string }>(response)
}

export async function resetPassword(accessToken: string, password: string) {
  const response = await fetch("/api/auth/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accessToken, password }),
  })

  return parseResponse<{ success: boolean; message: string }>(response)
}

export async function getCurrentAccess() {
  const response = await fetch("/api/auth/session", { cache: "no-store" })
  if (!response.ok) return null
  const payload = await response.json() as { consultor: ConsultorSession }
  return payload.consultor
}

export async function logout() {
  await fetch("/api/auth/logout", { method: "POST" })
}

export function hasAdminAccess(access: ConsultorSession | null) {
  return access?.nivelAcesso === "admin"
}
