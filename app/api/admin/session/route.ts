import { NextRequest, NextResponse } from 'next/server'
import { adminAuthConfigured, adminCookieName, adminRequestOriginAllowed, adminSessionDuration, createAdminSession, matchesAdminPassword, verifyAdminSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'
const attempts = new Map<string, { count: number; until: number }>()
const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: NextRequest) {
  return NextResponse.json({ authenticated: verifyAdminSession(request) }, { headers })
}

export async function POST(request: NextRequest) {
  if (!adminRequestOriginAllowed(request)) {
    return NextResponse.json({ message: 'Requête non autorisée.' }, { status: 403, headers })
  }
  if (!adminAuthConfigured()) return NextResponse.json({ message: 'Administration en cours de configuration.' }, { status: 503, headers })
  const ip = request.headers.get('x-real-ip') ?? 'unknown'
  const now = Date.now()
  const previous = attempts.get(ip)
  if (previous && previous.until > now && previous.count >= 10) {
    return NextResponse.json({ message: 'Trop de tentatives. Réessayez dans quelques minutes.' }, { status: 429, headers: { ...headers, 'Retry-After': '900' } })
  }
  const input = await request.json().catch(() => null)
  if (typeof input?.password !== 'string' || input.password.length > 256 || !matchesAdminPassword(input.password)) {
    for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key)
    if (attempts.size >= 1000 && !attempts.has(ip)) attempts.delete(attempts.keys().next().value!)
    attempts.set(ip, { count: previous && previous.until > now ? previous.count + 1 : 1, until: previous && previous.until > now ? previous.until : now + 900_000 })
    return NextResponse.json({ message: 'Code d’accès incorrect.' }, { status: 401, headers })
  }
  attempts.delete(ip)
  const response = NextResponse.json({ authenticated: true }, { headers })
  response.cookies.set(adminCookieName, createAdminSession(), {
    httpOnly: true, secure: request.nextUrl.protocol === 'https:', sameSite: 'strict',
    path: '/', maxAge: adminSessionDuration,
  })
  return response
}

export async function DELETE(request: NextRequest) {
  if (!adminRequestOriginAllowed(request)) {
    return NextResponse.json({ message: 'Requête non autorisée.' }, { status: 403, headers })
  }
  const response = NextResponse.json({ authenticated: false }, { headers })
  response.cookies.set(adminCookieName, '', { httpOnly: true, secure: request.nextUrl.protocol === 'https:', sameSite: 'strict', path: '/', maxAge: 0 })
  return response
}
