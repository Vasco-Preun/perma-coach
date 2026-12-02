import { createSign } from 'node:crypto'

export const analyticsHosts = ['www.lesjardinsduclos.com', 'lesjardinsduclos.com']

export type AnalyticsRow = { label: string; value: number }
export type AnalyticsReport = {
  totals: number[] | null
  trend: AnalyticsRow[]
  pages: AnalyticsRow[]
  sources: AnalyticsRow[]
  countries: AnalyticsRow[]
  devices: AnalyticsRow[]
  partial: boolean
}

type GoogleReport = {
  rows?: { dimensionValues?: { value: string }[]; metricValues: { value: string }[] }[]
  metadata?: { subjectToThresholding?: boolean; dataLossFromOtherRow?: boolean; samplingMetadatas?: unknown[] }
}

const tokenUrl = 'https://oauth2.googleapis.com/token'
let accessToken: { value: string; expiresAt: number } | undefined

async function getAccessToken(email: string, key: string) {
  if (accessToken && accessToken.expiresAt > Date.now() + 60_000) return accessToken.value

  const now = Math.floor(Date.now() / 1000)
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const claims = encode({
    iss: email,
    scope: 'https://www.googleapis.com/auth/analytics.readonly',
    aud: tokenUrl,
    iat: now,
    exp: now + 3600,
  })
  const jwt = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + claims
  const signature = createSign('RSA-SHA256').update(jwt).sign(key, 'base64url')
  const response = await fetch(tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt + '.' + signature,
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error('Google OAuth HTTP ' + response.status)
  const data = await response.json() as { access_token: string; expires_in: number }
  accessToken = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 }
  return accessToken.value
}

export async function getAnalyticsReport(startDate: string, endDate: string): Promise<AnalyticsReport | null> {
  const { GA4_PROPERTY_ID: property, GA4_CLIENT_EMAIL: email, GA4_PRIVATE_KEY: key } = process.env
  if (!property || !/^\d+$/.test(property) || !email || !key) return null

  const token = await getAccessToken(email, key.replace(/\\n/g, '\n'))
  const base = {
    dateRanges: [{ startDate, endDate }],
    dimensionFilter: { filter: { fieldName: 'hostName', inListFilter: { values: analyticsHosts } } },
  }
  const metrics = (...names: string[]) => names.map(name => ({ name }))
  const ranking = (dimensionName: string, metricName: string, limit = 10) => ({
    ...base,
    dimensions: [{ name: dimensionName }],
    metrics: metrics(metricName),
    orderBys: [{ metric: { metricName }, desc: true }],
    limit,
  })

  async function report<T>(operation: string, body: object): Promise<T> {
    const response = await fetch('https://analyticsdata.googleapis.com/v1beta/properties/' + property + ':' + operation, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw new Error('Google Analytics Data API HTTP ' + response.status)
    return response.json()
  }

  const [summary, breakdown] = await Promise.all([
    report<GoogleReport>('runReport', {
      ...base,
      metrics: metrics('totalUsers', 'sessions', 'screenPageViews', 'averageSessionDuration', 'bounceRate'),
    }),
    report<{ reports: GoogleReport[] }>('batchRunReports', { requests: [
      {
        ...base,
        dimensions: [{ name: 'date' }],
        metrics: metrics('sessions'),
        orderBys: [{ dimension: { dimensionName: 'date' } }],
      },
      ranking('pagePath', 'screenPageViews'),
      ranking('sessionSource', 'sessions'),
      ranking('country', 'sessions'),
      ranking('deviceCategory', 'sessions', 20),
    ] }),
  ])

  const rows = (item: GoogleReport): AnalyticsRow[] => (item.rows ?? []).map(row => ({
    label: row.dimensionValues?.[0]?.value || 'Non renseigné',
    value: Number(row.metricValues[0].value),
  }))
  const [trend, pages, sources, countries, devices] = breakdown.reports.map(rows)
  const partial = [summary, ...breakdown.reports].some(({ metadata }) =>
    metadata?.subjectToThresholding || metadata?.dataLossFromOtherRow || metadata?.samplingMetadatas?.length
  )
  return {
    totals: summary.rows?.[0]?.metricValues.map(metric => Number(metric.value)) ?? null,
    trend, pages, sources, countries, devices, partial,
  }
}
