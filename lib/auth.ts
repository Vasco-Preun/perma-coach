import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export const adminCookieName = 'clos_admin_session'
export const adminSessionDuration = 8 * 60 * 60

export function adminAuthConfigured() {
  return Boolean(process.env.ADMIN_PASSWORD && (process.env.ADMIN_SESSION_SECRET?.length ?? 0) >= 32)
}

export function matchesAdminPassword(candidate: string) {
  if (!process.env.ADMIN_PASSWORD) return false
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(candidate), digest(process.env.ADMIN_PASSWORD))
}

function signature(expires: string) {
  return createHmac('sha256', process.env.ADMIN_SESSION_SECRET!)
    .update(expires + ':' + process.env.ADMIN_PASSWORD).digest('base64url')
}

export function createAdminSession() {
  if (!adminAuthConfigured()) throw new Error('Administration non configurée')
  const expires = String(Math.floor(Date.now() / 1000) + adminSessionDuration)
  return expires + '.' + signature(expires)
}

export function verifyAdminSession(request: Request): boolean {
  if (!adminAuthConfigured()) return false
  const token = (request.headers.get('cookie') ?? '').split('; ')
    .find(value => value.startsWith(adminCookieName + '='))?.slice(adminCookieName.length + 1)
  if (!token) return false
  const [expires, signed, extra] = token.split('.')
  const now = Math.floor(Date.now() / 1000)
  if (extra || !/^\d{10}$/.test(expires) || !signed || Number(expires) <= now || Number(expires) > now + adminSessionDuration) return false
  const expected = Buffer.from(signature(expires))
  const received = Buffer.from(signed)
  return expected.length === received.length && timingSafeEqual(expected, received)
}

export function verifyAdminAuth(request: Request): boolean {
  if (!adminRequestOriginAllowed(request)) return false
  if (verifyAdminSession(request)) return true
  const authorization = request.headers.get('authorization') ?? ''
  return authorization.startsWith('Bearer ') && matchesAdminPassword(authorization.slice(7))
}

export function adminRequestOriginAllowed(request: Request) {
  const origin = request.headers.get('origin')
  if (!origin) return true
  try {
    const parsed = new URL(origin)
    const host = request.headers.get('host') ?? new URL(request.url).host
    return ['https:', 'http:'].includes(parsed.protocol) && parsed.host === host
  } catch { return false }
}

