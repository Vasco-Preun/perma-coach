import { createHash, timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { getAnalyticsReport } from '@/lib/analytics'

export const dynamic = 'force-dynamic'

function response(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

function matchesSecret(candidate: string, secret: string) {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(candidate), digest(secret))
}

function dateValue(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date.getTime() : NaN
}

export async function POST(request: NextRequest) {
  const secret = process.env.ANALYTICS_ADMIN_PASSWORD
  if (!secret || secret.length < 24) {
    return response({ code: 'not_configured', message: 'Les statistiques attendent leur configuration.' }, 503)
  }

  const authorization = request.headers.get('authorization') ?? ''
  if (!authorization.startsWith('Bearer ') || !matchesSecret(authorization.slice(7), secret)) {
    return response({ message: 'Code d’accès aux statistiques incorrect.' }, 401)
  }

  const input = await request.json().catch(() => null)
  const start = dateValue(input?.startDate)
  const end = dateValue(input?.endDate)
  const today = dateValue(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date()))
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || end > today ||
    start < Date.UTC(2020, 0, 1) || end - start > 365 * 86_400_000) {
    return response({ message: 'Choisissez des dates valides sur une période de 366 jours maximum.' }, 400)
  }

  try {
    const report = await getAnalyticsReport(input.startDate, input.endDate)
    if (!report) return response({ code: 'not_configured', message: 'La connexion à Google Analytics reste à configurer.' }, 503)
    return response(report)
  } catch (error) {
    const detail = error instanceof Error ? error.message.match(/^Google (?:OAuth|Analytics Data API) HTTP \d{3}$/)?.[0] : undefined
    console.error('Échec du rapport de fréquentation', detail ?? 'Erreur de configuration ou de connexion')
    return response({ message: 'Google Analytics est indisponible. Réessayez dans quelques instants.' }, 502)
  }
}
