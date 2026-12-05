const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const crypto = require('node:crypto')
const ts = require('typescript')

function moduleFrom(path, imports, globals = {}) {
  const code = ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const module = { exports: {} }
  vm.runInNewContext(code, {
    module, exports: module.exports,
    require: name => Object.hasOwn(imports, name) ? imports[name] : require(name),
    Buffer, URL, URLSearchParams, AbortSignal, console, ...globals,
  }, { filename: path })
  return module.exports
}

function consentBrowser({ host = 'www.lesjardinsduclos.com', choice, path = '/', referrer = '' } = {}) {
  const slots = []
  let cursor = 0
  let effects = []
  let currentPath = path
  const cookies = new Map(choice ? [['pco_audience_v1', choice]] : [])
  const scripts = []
  let reloads = 0
  const location = { hostname: host, origin: 'https://' + host, reload() { reloads++ } }
  const document = {
    referrer, title: 'Les Jardins du Clos',
    createElement: () => ({}), head: { appendChild: script => scripts.push(script) },
    get cookie() { return [...cookies].map(([k, v]) => k + '=' + v).join('; ') },
    set cookie(value) {
      const [name, content] = value.split(';')[0].split('=')
      if (value.includes('Max-Age=0')) cookies.delete(name)
      else cookies.set(name, content)
    },
  }
  const listeners = new Map()
  const window = {
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: name => listeners.delete(name),
  }
  const react = {
    useState(initial) {
      const id = cursor++
      if (!slots[id]) slots[id] = { value: initial }
      return [slots[id].value, value => { slots[id].value = value }]
    },
    useRef(initial) {
      const id = cursor++
      if (!slots[id]) slots[id] = { current: initial }
      return slots[id]
    },
    useEffect(fn, deps) {
      const id = cursor++
      const before = slots[id]
      if (!before || deps.some((dep, index) => !Object.is(dep, before[index]))) effects.push(fn)
      slots[id] = deps
    },
  }
  const element = (type, props) => ({ type, props })
  const { default: Component } = moduleFrom('components/AnalyticsConsent.tsx', {
    react, 'react/jsx-runtime': { jsx: element, jsxs: element },
    'next/link': { default: 'a' }, 'next/navigation': { usePathname: () => currentPath },
  }, { document, window, location, process: { env: {} } })
  function render() {
    cursor = 0
    effects = []
    const output = Component({ measurementId: 'G-TEST123' })
    effects.forEach(fn => fn())
    return output
  }
  function findButton(tree, text) {
    if (!tree || typeof tree !== 'object') return
    if (tree.type === 'button' && tree.props.children === text) return tree
    const children = tree.props?.children
    for (const child of Array.isArray(children) ? children : [children]) {
      const found = findButton(child, text)
      if (found) return found
    }
  }
  render()
  return {
    window, cookies, scripts, render, findButton,
    openPreferences() { listeners.get('audience-preferences')(); return render() },
    navigate(next) { currentPath = next; return render() },
    get reloads() { return reloads },
    events() { return (window.dataLayer || []).map(item => Array.from(item)) },
  }
}

test('consent: no Google script or events before consent, after refusal, or on preview hosts', () => {
  for (const options of [{}, { choice: 'refused' }, { host: 'preview.vercel.app', choice: 'accepted' }]) {
    const browser = consentBrowser(options)
    browser.render()
    assert.equal(browser.scripts.length, 0)
    assert.equal(browser.events().length, 0)
  }
})

test('consent: accepted public visits are sent once and URLs/referrers omit queries', () => {
  const browser = consentBrowser({ choice: 'accepted', referrer: 'https://google.com/search?q=private' })
  browser.render()
  browser.render()
  browser.navigate('/boutique')
  const events = browser.events()
  const config = events.find(item => item[0] === 'config')[2]
  assert.equal(config.send_page_view, false)
  assert.equal(config.page_location, 'https://www.lesjardinsduclos.com/')
  assert.equal(config.page_referrer, 'https://google.com')
  assert.equal(config.allow_google_signals, false)
  assert.equal(browser.scripts.length, 1)
  assert.equal(events.filter(item => item[0] === 'event' && item[1] === 'page_view').length, 2)
  const update = events.filter(item => item[0] === 'config').at(-1)[2]
  assert.equal(update.page_location, 'https://www.lesjardinsduclos.com/boutique')
  assert.equal(update.update, true)
  assert.equal(update.send_page_view, false)
})

test('consent: malformed referrers do not interrupt accepted collection', () => {
  const browser = consentBrowser({ choice: 'accepted', referrer: 'not-a-url' })
  browser.render()
  assert.equal(browser.events().find(item => item[0] === 'config')[2].page_referrer, '')
})

test('consent: administration and checkout do not send manual page views', () => {
  const browser = consentBrowser({ choice: 'accepted' })
  browser.render()
  browser.navigate('/admin/statistiques')
  browser.navigate('/checkout')
  assert.equal(browser.window['ga-disable-G-TEST123'], true)
  assert.equal(browser.events().filter(item => item[0] === 'event').length, 1)
})

test('consent: withdrawal removes audience cookies and disables collection', () => {
  const browser = consentBrowser({ choice: 'accepted' })
  browser.render()
  browser.cookies.set('_ga', 'test-id')
  browser.cookies.set('_ga_TEST123', 'session-id')
  const preferences = browser.openPreferences()
  const button = browser.findButton(preferences, 'Refuser')
  assert.ok(button)
  button.props.onClick()
  assert.equal(browser.cookies.get('pco_audience_v1'), 'refused')
  assert.equal(browser.cookies.has('_ga'), false)
  assert.equal(browser.cookies.has('_ga_TEST123'), false)
  assert.equal(browser.window['ga-disable-G-TEST123'], true)
  assert.equal(browser.reloads, 1)
})

test('server: unauthorized, malformed dates and missing configuration fail closed', async () => {
  let calls = 0
  const env = { ADMIN_PASSWORD: 'existing-admin-test-code', ADMIN_SESSION_SECRET: 'test-session-signing-secret-long-enough' }
  const auth = moduleFrom('lib/auth.ts', {}, { process: { env } })
  const session = auth.createAdminSession()
  const route = moduleFrom('app/api/admin/statistiques/route.ts', {
    'next/server': { NextResponse: { json: (body, options) => ({ body, ...options }) } },
    '@/lib/analytics': { getAnalyticsReport: async () => { calls++; return null } },
    '@/lib/auth': auth,
  }, { process: { env } })
  const request = (cookie, body) => ({ headers: new Headers(cookie ? { cookie: auth.adminCookieName + '=' + cookie } : {}), json: async () => body })
  assert.equal((await route.POST(request(null, {}))).status, 401)
  assert.equal((await route.POST(request('wrong', {}))).status, 401)
  for (const body of [
    { startDate: '2026-02-30', endDate: '2026-03-01' },
    { startDate: '2026-02-02', endDate: '2026-02-01' },
    { startDate: '2020-01-01', endDate: '2026-01-01' },
    { startDate: '9999-01-01', endDate: '9999-01-01' },
  ]) assert.equal((await route.POST(request(session, body))).status, 400)
  assert.equal(calls, 0)
  const result = await route.POST(request(session, { startDate: '2026-01-01', endDate: '2026-01-01' }))
  assert.equal(result.status, 503)
  assert.equal(result.headers['Cache-Control'], 'private, no-store')
  delete env.ADMIN_SESSION_SECRET
  assert.equal((await route.POST(request(session, {}))).status, 503)
})

test('admin session: shared access, signature tampering, expiry and password rotation', () => {
  let now = Date.now()
  class Clock extends Date { static now() { return now } }
  const env = { ADMIN_PASSWORD: 'existing-admin-test-code', ADMIN_SESSION_SECRET: 'test-session-signing-secret-long-enough' }
  const auth = moduleFrom('lib/auth.ts', {}, { process: { env }, Date: Clock })
  const token = auth.createAdminSession()
  const request = (value, origin) => new Request('https://example.com/api/admin/orders', { headers: {
    cookie: auth.adminCookieName + '=' + value, ...(origin ? { origin } : {}),
  } })
  assert.equal(auth.verifyAdminSession(request(token)), true)
  assert.equal(auth.verifyAdminAuth(request(token)), true)
  assert.equal(auth.verifyAdminAuth(request(token, 'https://attacker.example')), false)
  assert.equal(auth.verifyAdminSession(request(token + '.extra')), false)
  assert.equal(auth.verifyAdminSession(request(token.slice(0, -1) + '!')), false)
  env.ADMIN_PASSWORD = 'changed-test-code'
  assert.equal(auth.verifyAdminSession(request(token)), false)
  env.ADMIN_PASSWORD = 'existing-admin-test-code'
  now += (auth.adminSessionDuration + 1) * 1000
  assert.equal(auth.verifyAdminSession(request(token)), false)
})

test('admin login: existing code creates an HttpOnly shared session; logout and throttling', async () => {
  const env = { ADMIN_PASSWORD: 'existing-admin-test-code', ADMIN_SESSION_SECRET: 'test-session-signing-secret-long-enough' }
  const auth = moduleFrom('lib/auth.ts', {}, { process: { env } })
  const route = moduleFrom('app/api/admin/session/route.ts', {
    '@/lib/auth': auth,
    'next/server': { NextResponse: { json: (body, options) => {
      const result = { body, status: 200, ...options, cookie: undefined }
      result.cookies = { set: (name, value, settings) => { result.cookie = { name, value, settings } } }
      return result
    } } },
  }, { process: { env } })
  const request = (password, origin = 'https://example.com', ip = 'test') => ({
    headers: new Headers({ origin, 'x-real-ip': ip }), url: 'https://example.com/api/admin/session', nextUrl: new URL('https://example.com/api/admin/session'),
    json: async () => ({ password }),
  })
  assert.equal((await route.POST(request(env.ADMIN_PASSWORD, 'https://attacker.example'))).status, 403)
  assert.equal((await route.POST(request('wrong'))).status, 401)
  const login = await route.POST(request(env.ADMIN_PASSWORD))
  assert.equal(login.status, 200)
  assert.equal(login.cookie.settings.httpOnly, true)
  assert.equal(login.cookie.settings.secure, true)
  assert.equal(login.cookie.settings.sameSite, 'strict')
  assert.equal(login.cookie.name, auth.adminCookieName)
  assert.equal(auth.verifyAdminSession(new Request('https://example.com', { headers: { cookie: login.cookie.name + '=' + login.cookie.value } })), true)
  const logout = await route.DELETE(request(''))
  assert.equal(logout.cookie.settings.maxAge, 0)
  for (let i = 0; i < 10; i++) assert.equal((await route.POST(request('wrong', 'https://example.com', 'limited'))).status, 401)
  assert.equal((await route.POST(request('wrong', 'https://example.com', 'limited'))).status, 429)
})

test('GA4: signed OAuth, real API request schema, conversion and token reuse', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const env = {
    GA4_CLIENT_EMAIL: 'reader@example.iam.gserviceaccount.com', GA4_PROPERTY_ID: '123456',
    GA4_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).replaceAll('\n', '\\n'),
  }
  let tokenRequests = 0
  const fetch = async (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      tokenRequests++
      const jwt = options.body.get('assertion')
      const [header, claims, signature] = jwt.split('.')
      assert.ok(crypto.verify('RSA-SHA256', Buffer.from(header + '.' + claims), publicKey, Buffer.from(signature, 'base64url')))
      assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).scope, 'https://www.googleapis.com/auth/analytics.readonly')
      return { ok: true, json: async () => ({ access_token: 'test-token', expires_in: 3600 }) }
    }
    assert.equal(options.headers.Authorization, 'Bearer test-token')
    const body = JSON.parse(options.body)
    for (const request of body.requests || [body]) {
      assert.deepEqual(request.dimensionFilter.filter.inListFilter.values, ['www.lesjardinsduclos.com', 'lesjardinsduclos.com'])
    }
    if (url.endsWith(':runReport')) return { ok: true, json: async () => ({ rows: [{ metricValues: ['12', '15', '30', '42.5', '0.2'].map(value => ({ value })) }] }) }
    assert.equal(body.requests.length, 5)
    return { ok: true, json: async () => ({ reports: body.requests.map((_, index) => ({
      rows: [{ dimensionValues: [{ value: index ? 'example' : '20260101' }], metricValues: [{ value: '15' }] }],
      metadata: { subjectToThresholding: index === 3 },
    })) }) }
  }
  const api = moduleFrom('lib/analytics.ts', {}, { process: { env }, fetch })
  const result = await api.getAnalyticsReport('2026-01-01', '2026-01-01')
  assert.equal(JSON.stringify(result.totals), '[12,15,30,42.5,0.2]')
  assert.equal(result.partial, true)
  assert.equal(result.trend[0].value, 15)
  await api.getAnalyticsReport('2026-01-01', '2026-01-01')
  assert.equal(tokenRequests, 1)
})
