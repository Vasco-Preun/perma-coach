'use client'

import Link from 'next/link'
import { FormEvent, useState } from 'react'
import Header from '@/components/Header'
import Footer from '@/components/Footer'
import type { AnalyticsReport, AnalyticsRow } from '@/lib/analytics'

const integer = new Intl.NumberFormat('fr-FR')
const percentage = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 })
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' })
const dayLabel = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const dayMs = 86_400_000
const periods = { '1': 'Aujourd’hui', '7': '7 jours', '30': '30 jours', '90': '90 jours', custom: 'Personnalisée' }
type Period = keyof typeof periods
type Range = { startDate: string; endDate: string }
const panel = 'rounded-2xl border border-green-200/70 bg-white p-4 shadow-sm sm:p-6'
const field = 'w-full rounded-xl border border-green-300 bg-white px-3 py-2.5 text-base'
const button = 'rounded-xl bg-green-700 px-4 py-2.5 font-semibold text-white hover:bg-green-800 disabled:opacity-60'
const metricNames = ['Visiteurs uniques', 'Visites', 'Pages vues', 'Durée moyenne', 'Taux de rebond']

function toDate(value: number) {
  return new Date(value).toISOString().slice(0, 10)
}

function preset(days: number): Range {
  const endDate = calendar.format(new Date())
  return { endDate, startDate: toDate(Date.parse(endDate) - (days - 1) * dayMs) }
}

function metricValue(value: number, index: number, sessions: number) {
  if (index >= 3 && !sessions) return '—'
  if (index === 4) return percentage.format(value)
  if (index === 3) {
    const seconds = Math.round(value)
    return Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' s'
  }
  return integer.format(value)
}

function Trend({ rows, range }: { rows: AnalyticsRow[]; range: Range }) {
  const values = new Map(rows.map(row => [row.label, row.value]))
  const max = Math.max(0, ...values.values())
  const start = Date.parse(range.startDate)
  const length = Math.round((Date.parse(range.endDate) - start) / dayMs) + 1
  const days = Array.from({ length }, (_, index) => {
    const date = toDate(start + index * dayMs)
    return { date, label: dayLabel.format(new Date(date)), value: values.get(date.replaceAll('-', '')) }
  })
  return (
    <section className={panel}>
      <h2 className="font-serif text-xl font-semibold">Évolution des visites</h2>
      <p className="mt-1 text-sm text-neutral-600">Visites par jour · maximum de {integer.format(max)}</p>
      <div aria-hidden="true" className="mt-5 flex h-36 items-end gap-px border-b border-green-200 bg-green-50/50">
        {days.map(day => <div key={day.date} className="flex h-full flex-1 items-end" title={day.value === undefined ? day.label : day.label + ' · ' + day.value + ' visites'}>
          {day.value !== undefined && <div className="w-full rounded-t-sm bg-green-700" style={{ height: day.value / (max || 1) * 100 + '%' }} />}
        </div>)}
      </div>
      <div className="mt-2 flex justify-between text-sm text-neutral-600">
        <time dateTime={range.startDate}>{days[0].label}</time>
        {length > 1 && <time dateTime={range.endDate}>{days[length - 1].label}</time>}
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-green-800 underline">Afficher les visites par jour</summary>
        <dl className="mt-2 max-h-48 overflow-auto">
          {days.filter(day => day.value !== undefined).map(day => <div key={day.date} className="flex justify-between border-b py-1">
            <dt><time dateTime={day.date}>{day.label}</time></dt><dd>{integer.format(day.value!)}</dd>
          </div>)}
        </dl>
      </details>
    </section>
  )
}

const labels = new Map(Object.entries({
  '(direct)': 'Accès direct', '(not set)': 'Non renseigné', '(other)': 'Autres',
  desktop: 'Ordinateur', mobile: 'Mobile', tablet: 'Tablette',
}))

function Breakdown({ title, unit, rows }: { title: string; unit: string; rows: AnalyticsRow[] }) {
  return (
    <section className={panel}>
      <h2 className="font-serif text-xl font-semibold">{title}</h2>
      {rows.length ? (
        <table className="mt-3 w-full table-fixed text-sm">
          <thead><tr className="text-neutral-600">
            <th scope="col" className="text-left font-medium">Détail</th>
            <th scope="col" className="w-24 text-right font-medium">{unit}</th>
          </tr></thead>
          <tbody>{rows.map(row => <tr key={row.label} className="border-t border-green-100">
            <th scope="row" className="break-all py-2 pr-2 text-left font-normal">{labels.get(row.label) ?? row.label}</th>
            <td className="py-2 text-right tabular-nums">{integer.format(row.value)}</td>
          </tr>)}</tbody>
        </table>
      ) : <p className="mt-3 text-sm text-neutral-600">Aucune donnée disponible pour cette période.</p>}
    </section>
  )
}

export default function StatisticsPage() {
  const [password, setPassword] = useState('')
  const [unlocked, setUnlocked] = useState(false)
  const [period, setPeriod] = useState<Period>('30')
  const [custom, setCustom] = useState(preset(30))
  const [result, setResult] = useState<{ report: AnalyticsReport; range: Range }>()
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')

  async function load(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const range = period === 'custom' ? custom : preset(Number(period))
    setLoading(true)
    setResult(undefined)
    setMessage('')
    try {
      const response = await fetch('/api/admin/statistiques', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + password, 'Content-Type': 'application/json' },
        body: JSON.stringify(range),
        cache: 'no-store',
        signal: AbortSignal.timeout(20000),
      })
      const payload = await response.json()
      if (!response.ok) {
        if (response.status === 401) {
          setUnlocked(false)
          setPassword('')
        }
        setMessage(payload.message || 'Impossible de charger les statistiques.')
        return
      }
      setResult({ report: payload, range })
      setUnlocked(true)
    } catch {
      setMessage('Impossible de charger les statistiques. Réessayez.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <Header />
      <main className="min-h-screen bg-gradient-to-br from-green-50 via-white to-earth-50 pb-16 pt-28 sm:pt-36">
        <div className="container-custom max-w-6xl space-y-5">
          <nav aria-label="Administration" className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-green-800">
            <Link href="/admin" className="underline">Formations</Link>
            <Link href="/admin/boutique" className="underline">Boutique</Link>
            <Link href="/admin/commandes" className="underline">Commandes</Link>
            <span aria-current="page" className="font-semibold">Statistiques</span>
          </nav>
          <h1 className="font-serif text-3xl font-semibold sm:text-4xl">Statistiques de fréquentation</h1>
          <form onSubmit={load} className={panel}>
            {unlocked ? (
              <fieldset disabled={loading} className="flex flex-wrap items-end gap-3">
                <label className="w-full sm:w-auto">Période
                  <select className={field} value={period} onChange={event => {
                    setPeriod(event.target.value as Period)
                    setResult(undefined)
                    setMessage('')
                  }}>
                    {Object.entries(periods).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                  </select>
                </label>
                {period === 'custom' && (
                  <>
                    <label className="min-w-0 flex-1 sm:flex-none">Du
                      <input className={field} type="date" required min="2020-01-01" max={custom.endDate} value={custom.startDate}
                        onChange={event => { setCustom({ ...custom, startDate: event.target.value }); setResult(undefined) }} />
                    </label>
                    <label className="min-w-0 flex-1 sm:flex-none">Au
                      <input className={field} type="date" required min={custom.startDate} max={calendar.format(new Date())}
                        value={custom.endDate}
                        onChange={event => { setCustom({ ...custom, endDate: event.target.value }); setResult(undefined) }} />
                    </label>
                  </>
                )}
                <button className={button} type="submit">Afficher</button>
                <button type="button" className="px-3 py-2.5 underline" onClick={() => {
                  setPassword('')
                  setUnlocked(false)
                  setResult(undefined)
                  setMessage('')
                }}>Déconnexion</button>
              </fieldset>
            ) : (
              <div className="max-w-sm space-y-3">
                <label className="block">Code d’accès aux statistiques
                  <input className={field} type="password" autoComplete="current-password"
                    required maxLength={256} value={password} disabled={loading}
                    onChange={event => setPassword(event.target.value)} />
                </label>
                <button className={button} type="submit" disabled={loading}>Ouvrir les statistiques</button>
              </div>
            )}
            {message && <p role="alert" className="mt-3 text-sm text-red-800">{message}</p>}
            {loading && <p role="status" className="mt-3 text-sm">Chargement des statistiques…</p>}
          </form>
          {result && (
            <>
              <p className="text-sm text-neutral-600">
                Google Analytics 4 · Visites mesurées avec consentement. Les données récentes peuvent évoluer.
                {result.report.partial && ' Google a limité certaines données de cette période.'}
              </p>
              {result.report.totals ? (
                <>
                  <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
                    {metricNames.map((name, i) => <div key={name} className={panel}>
                      <dt className="text-sm text-neutral-600">{name}</dt>
                      <dd className="mt-1 text-xl font-semibold text-green-900 sm:text-2xl">
                        {metricValue(result.report.totals![i], i, result.report.totals![1])}
                      </dd>
                    </div>)}
                  </dl>
                  <Trend rows={result.report.trend} range={result.range} />
                  <div className="grid gap-4 md:grid-cols-2">
                    <Breakdown title="Pages les plus consultées" unit="Vues" rows={result.report.pages} />
                    <Breakdown title="Sources de trafic" unit="Visites" rows={result.report.sources} />
                    <Breakdown title="Pays des visiteurs" unit="Visites" rows={result.report.countries} />
                    <Breakdown title="Appareils" unit="Visites" rows={result.report.devices} />
                  </div>
                </>
              ) : <p className={panel}>Google Analytics ne renvoie aucune donnée pour cette période.</p>}
            </>
          )}
        </div>
      </main>
      <Footer />
    </>
  )
}
