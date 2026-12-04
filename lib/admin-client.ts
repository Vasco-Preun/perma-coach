'use client'

export async function hasAdminSession() {
  try {
    const response = await fetch('/api/admin/session', { cache: 'no-store' })
    return response.ok && (await response.json()).authenticated === true
  } catch { return false }
}

export async function loginAdmin(password: string) {
  const response = await fetch('/api/admin/session', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }), cache: 'no-store',
  })
  const body = await response.json()
  if (!response.ok) throw new Error(body.message || 'Connexion impossible.')
}
