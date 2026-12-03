'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

type Choice = 'accepted' | 'refused'
type AnalyticsWindow = Window & {
  dataLayer?: unknown[]
  gtag?: (...args: unknown[]) => void
}

const cookie = 'pco_audience_v1'
const productionHosts = ['www.lesjardinsduclos.com', 'lesjardinsduclos.com']
const publicPages = new Set([
  '/', '/notre-histoire', '/chantiers-participatifs', '/pebi-formations',
  '/boutique', '/contact', '/mentions-legales', '/cgv', '/politique-confidentialite',
])

function preference(): Choice | null {
  const value = document.cookie.split('; ').find(item => item.startsWith(cookie + '='))?.split('=')[1]
  return value === 'accepted' || value === 'refused' ? value : null
}

export function AnalyticsPreferences() {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    setAvailable(/^G-[A-Z0-9]+$/.test(process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID ?? '') &&
      productionHosts.includes(location.hostname))
  }, [])
  if (!available) return null

  return <button type="button" className="underline underline-offset-4"
    onClick={() => window.dispatchEvent(new Event('audience-preferences'))}>
    Gérer mes cookies
  </button>
}

export default function AnalyticsConsent({ measurementId }: { measurementId: string }) {
  const pathname = usePathname()
  const [allowedHost, setAllowedHost] = useState(false)
  const [choice, setChoice] = useState<Choice | null>(null)
  const [opened, setOpened] = useState(false)
  const previous = useRef<string>()

  useEffect(() => {
    setAllowedHost(productionHosts.includes(location.hostname))
    setChoice(preference())
    const open = () => setOpened(true)
    window.addEventListener('audience-preferences', open)
    return () => window.removeEventListener('audience-preferences', open)
  }, [])

  useEffect(() => {
    if (!allowedHost || choice !== 'accepted') return
    const disableKey = 'ga-disable-' + measurementId
    if (!publicPages.has(pathname)) {
      Reflect.set(window, disableKey, true)
      previous.current = undefined
      return
    }
    Reflect.set(window, disableKey, false)
    if (previous.current === pathname) return

    const browser = window as AnalyticsWindow
    let referrer = ''
    if (!previous.current && document.referrer) {
      try {
        const source = new URL(document.referrer)
        if (['https:', 'http:'].includes(source.protocol) && source.origin !== location.origin) {
          referrer = source.origin
        }
      } catch {
        // Ignore malformed referrers rather than interrupting the consent flow.
      }
    }
    const page = {
      page_location: location.origin + pathname,
      page_referrer: referrer,
      page_title: document.title,
    }
    if (!browser.gtag) {
      // Google reads the argument objects queued before its script loads.
      browser.dataLayer = browser.dataLayer || []
      browser.gtag = function () { browser.dataLayer?.push(arguments) }
      browser.gtag('consent', 'default', {
        analytics_storage: 'granted',
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
      })
      browser.gtag('js', new Date())
      browser.gtag('config', measurementId, {
        ...page,
        send_page_view: false,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        cookie_expires: 180 * 86400,
        cookie_update: false,
      })
      const script = document.createElement('script')
      script.async = true
      script.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId
      document.head.appendChild(script)
    } else {
      // Keep automatic engagement events free of URL queries and fragments too.
      browser.gtag('config', measurementId, { ...page, send_page_view: false, update: true })
    }

    browser.gtag('event', 'page_view', {
      send_to: measurementId,
      ...page,
    })
    previous.current = pathname
  }, [allowedHost, choice, measurementId, pathname])

  function record(next: Choice) {
    document.cookie = cookie + '=' + next + '; Max-Age=15552000; Path=/; SameSite=Lax; Secure'
    setOpened(false)
    setChoice(next)
    if (next === 'refused' && choice === 'accepted') {
      Reflect.set(window, 'ga-disable-' + measurementId, true)
      const names = document.cookie.split('; ').map(entry => entry.split('=')[0])
      for (const name of names.filter(name => /^_ga(?:_|$)/.test(name))) {
        document.cookie = name + '=; Max-Age=0; Path=/; Secure'
        document.cookie = name + '=; Max-Age=0; Path=/; Domain=lesjardinsduclos.com; Secure'
      }
      location.reload()
    }
  }

  if (!allowedHost || (!opened && (choice || !publicPages.has(pathname)))) return null

  const button = 'rounded-xl border border-green-800 bg-white px-4 py-2.5 font-semibold text-green-900 hover:bg-green-50'
  return (
    <aside aria-labelledby="analytics-consent-title" className="fixed inset-x-3 bottom-3 z-50 max-w-lg rounded-2xl border border-green-200 bg-white p-4 shadow-xl sm:left-auto sm:right-6 sm:bottom-6 sm:p-6">
      <h2 id="analytics-consent-title" className="font-serif text-xl">Mesure d’audience</h2>
      <p className="mt-2 text-sm text-neutral-700">
        Avec votre accord, Google Analytics mesure les visites pour nous aider à améliorer le site.
        Vous pouvez modifier votre choix à tout moment. <Link className="underline" href="/politique-confidentialite">Politique de confidentialité</Link>
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => record('refused')}>Refuser</button>
        <button type="button" className={button} onClick={() => record('accepted')}>Accepter</button>
        {opened && choice && <button type="button" className="px-3 py-2 underline" onClick={() => setOpened(false)}>Fermer</button>}
      </div>
    </aside>
  )
}
