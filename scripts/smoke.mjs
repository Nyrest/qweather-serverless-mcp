import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'

const config = JSON.parse(await readFile('dist/server/wrangler.json', 'utf8'))
const assetModules = (await readdir('dist/server/assets')).filter(file => file.endsWith('.js'))
const setupKey = randomBytes(32).toString('base64url')
const apiKey = randomBytes(16).toString('hex')
let currentRequests = 0
let throttledRequests = 0
const callback = 'https://webhook.example.com/mcp-events/callback'
const signingSecret = `whsec_${randomBytes(32).toString('base64')}`
const webhookCalls = []
let callbackStatus = 204
let alertSequence = 1
let dnsMode = 'public'
let verificationMode = 'accept'
let followedRedirect = false
assert(config.compatibility_flags.includes('global_fetch_strictly_public'))
const mf = new Miniflare(convertV4MiniflareOptions({
  modules: [config.main, ...assetModules.map(file => `assets/${file}`)].map(path => ({ type: 'ESModule', path: resolve('dist/server', path) })),
  modulesRoot: resolve('dist/server'),
  compatibilityDate: config.compatibility_date,
  compatibilityFlags: config.compatibility_flags,
  bindings: { SETUP_KEY: setupKey },
  d1Databases: { DB: 'smoke-db' },
  kvNamespaces: { CACHE: 'smoke-cache' },
  durableObjects: { SCHEDULER: { className: 'EventScheduler', useSQLite: true } },
  ratelimits: Object.fromEntries(config.ratelimits.map(({ name, ...options }) => [name, options])),
  assets: { directory: resolve('dist/client'), routerConfig: { has_user_worker: true } },
  async outboundService(request) {
    const url = new URL(request.url)
    if (url.hostname === 'cloudflare-dns.com') {
      assert.equal(url.searchParams.get('name'), 'webhook.example.com')
      return Response.json({ Status: 0, Answer: url.searchParams.get('type') === 'A' ? [{ type: 1, data: dnsMode === 'private' ? '10.0.0.1' : '1.1.1.1' }] : [] })
    }
    if (url.hostname === 'redirect.example.com') {
      followedRedirect = true
      return Response.json({ challenge: 'unexpected' })
    }
    if (request.url === callback) {
      const body = await request.text()
      const id = request.headers.get('webhook-id')
      const timestamp = request.headers.get('webhook-timestamp')
      const expected = createHmac('sha256', Buffer.from(signingSecret.slice(6), 'base64')).update(`${id}.${timestamp}.${body}`).digest('base64')
      assert.equal(request.headers.get('webhook-signature'), `v1,${expected}`)
      const payload = JSON.parse(body)
      const subscriptionId = request.headers.get('X-MCP-Subscription-Id')
      assert.match(subscriptionId, /^sub_/)
      assert.equal(request.method, 'POST')
      webhookCalls.push({ payload, id, subscriptionId })
      if (payload.type === 'verification') {
        if (verificationMode === 'redirect') return Response.redirect('https://redirect.example.com/receiver', 307)
        if (verificationMode === 'mismatch') return Response.json({ challenge: 'wrong' })
        return Response.json({ challenge: payload.challenge })
      }
      assert.equal(payload.eventId, id)
      return new Response(null, { status: callbackStatus })
    }
    if (url.hostname === 'limited.test.qweatherapi.com') {
      throttledRequests++
      return Response.json({ code: '429' }, { status: 429, headers: { 'Retry-After': '60' } })
    }
    assert.equal(url.hostname, 'mock.test.qweatherapi.com')
    assert.equal(request.headers.get('X-QW-Api-Key'), apiKey)
    if (url.pathname === '/weatheralert/v1/current/1.29/103.85') {
      return Response.json({ alerts: [{ id: `alert-${alertSequence}`, issuedTime: '2026-11-29T10:00:00+08:00', headline: 'Rain', messageType: { code: 'alert' } }], metadata: { attributions: ['Test provider'] } })
    }
    if (url.pathname === '/geo/v2/city/lookup' || url.pathname === '/geo/v2/poi/lookup') {
      const scenic = url.pathname === '/geo/v2/poi/lookup'
      assert.equal(url.searchParams.get('number'), '6')
      assert.equal(url.searchParams.get('type'), scenic ? 'scenic' : null)
      const query = url.searchParams.get('location')
      if (query === 'no matches') {
        assert.equal(url.searchParams.get('lang'), 'zh')
        return scenic ? Response.json({ code: '204' }) : Response.json({ error: {
          status: 400, type: 'https://dev.qweather.com/docs/resource/error-code/#no-such-location',
        } }, { status: 400 })
      }
      if (query === 'upstream unavailable') {
        assert.equal(url.searchParams.get('lang'), 'en')
        return Response.json({ code: '500' }, { status: 500 })
      }
      assert.equal(query, '北京')
      assert.equal(url.searchParams.get('lang'), 'zh-hant')
      const place = { id: '101010100', name: '北京', lon: '116.40529', lat: '39.90499', adm2: '北京', adm1: '北京', country: '中國' }
      return scenic ? Response.json({ code: '200', poi: [{
        ...place, id: '10101010012A', name: '景山公園', lon: '116.38999', lat: '39.91999',
      }], refer: { sources: ['QWeather GeoAPI'] } }) : Response.json({
        code: '200', location: [place, { ...place, id: 'bad-coordinate', lat: '91' }], metadata: { attributions: ['Test cities provider'] },
      })
    }
    assert.equal(url.pathname, '/v7/weather/now')
    assert.equal(url.searchParams.get('location'), '101010100')
    currentRequests++
    return Response.json({ code: '200', now: { temp: '24' }, refer: { sources: ['Test provider'] } })
  },
}))

const origin = 'https://gateway.example.test'
const request = (path, init) => mf.dispatchFetch(`${origin}${path}`, { redirect: 'manual', ...init })
const resource = `${origin}/mcp`
const json = (path, method, data, headers) => request(path, {
  method, body: JSON.stringify(data), headers: { 'Content-Type': 'application/json', ...headers },
})
const form = (path, data, headers) => request(path, { method: 'POST', body: new URLSearchParams(data), headers })
const admin = (path, data, method = 'POST') => json(`/admin/${path}`, method, data, { Cookie: cookie, Origin: origin })
const search = (q, lang) => {
  const params = new URLSearchParams({ q, lang })
  return request(`/admin/locations?${params}`, { headers: { Cookie: cookie } })
}
const version = '2026-07-28'
const skillUri = 'skill://qweather/SKILL.md'
const eventsExtension = 'io.modelcontextprotocol/events'
const rpc = (method, params = {}, key = token, header = 'X-API-Key', headers = {}) => json('/mcp', 'POST', {
  jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: {
    'io.modelcontextprotocol/protocolVersion': version,
    'io.modelcontextprotocol/clientInfo': { name: 'smoke', version: '1' },
    'io.modelcontextprotocol/clientCapabilities': {},
  } },
}, {
  'MCP-Protocol-Version': version, 'Mcp-Method': method, [header]: header === 'Authorization' ? `Bearer ${key}` : key,
  'CF-Connecting-IP': '203.0.113.5',
  ...(params.name ? { 'Mcp-Name': params.name } : {}),
  ...(method === 'resources/read' ? { 'Mcp-Name': params.uri } : {}),
  ...headers,
})
const legacyRpc = (body, headers) => json('/mcp', 'POST', body, { 'CF-Connecting-IP': '203.0.113.5', ...headers })
let cookie
let token

async function expect(response, status) {
  assert.equal(response.status, status, `${response.status} ${await response.clone().text()}`)
  return response
}

try {
  const database = await mf.getD1Database('DB')
  const migrations = (await readdir('migrations')).filter(file => file.endsWith('.sql')).sort()
  for (const file of migrations) {
    const migration = await readFile(`migrations/${file}`, 'utf8')
    await database.batch(migration.split(';').map(statement => statement.trim()).filter(Boolean).map(statement => database.prepare(statement)))
  }

  const page = await expect(await request('/'), 200)
  assert.match(await page.text(), /QWeather/)
  assert.deepEqual(await (await request('/admin/status')).json(), { initialized: false, authenticated: false, setupKeyRequired: true })
  const credentials = { username: 'admin', password: randomBytes(24).toString('base64url') }
  await expect(await json('/admin/setup', 'POST', credentials), 403)
  const setup = await expect(await json('/admin/setup', 'POST', { ...credentials, setupKey }), 200)
  cookie = setup.headers.get('Set-Cookie').split(';')[0]
  assert.match(setup.headers.get('Set-Cookie'), /HttpOnly.*Secure/)
  await expect(await json('/admin/setup', 'POST', { ...credentials, setupKey }), 409)
  await expect(await json('/admin/login', 'POST', { ...credentials, password: 'incorrect passphrase' }), 401)
  await expect(await json('/admin/login', 'POST', credentials), 200)
  await expect(await request('/admin/locations?q=Beijing'), 401)
  const unconfiguredSearch = await expect(await search('Beijing', 'en'), 503)
  assert.equal((await unconfiguredSearch.json()).code, 'location_search_unconfigured')
  const original = { name: 'Mock QWeather', host: 'mock.test.qweatherapi.com', kind: 'api-key', projectId: 'QW_Test_Project' }
  await expect(await admin('credentials', { ...original, apiKey }), 200)
  const lookup = await expect(await search('北京', 'zh-Hant'), 200)
  assert.equal(lookup.headers.get('Cache-Control'), 'no-store')
  assert.deepEqual(await lookup.json(), {
    locations: [
      { id: '101010100', name: '北京', detail: '中國', coordinate: '116.40529,39.90499' },
      { id: '10101010012A', name: '景山公園', detail: '北京 · 中國', coordinate: '116.38999,39.91999' },
    ],
    attributions: ['Test cities provider', 'QWeather GeoAPI'],
  })
  assert.deepEqual(await (await expect(await search('no matches', 'zh'), 200)).json(), { locations: [] })
  const failedSearch = await expect(await search('upstream unavailable', 'en'), 502)
  assert.equal((await failedSearch.json()).code, 'location_search_failed')
  const access = { name: 'Smoke token', apiAccess: true, mcpAccess: true, tools: ['get_city_current_weather', 'get_weather_alerts'], ipWhitelist: ['203.0.113.0/24'], enabled: true }
  token = (await (await expect(await admin('tokens', access), 200)).json()).token
  const configResponse = await (await request('/admin/config', { headers: { Cookie: cookie } })).text()
  assert(!configResponse.includes(apiKey) && !configResponse.includes(token))
  const settings = JSON.parse(configResponse)
  assert.equal(settings.tools.length, 25)
  const tokenId = settings.tokens[0].id
  const credentialId = settings.credentials[0].id
  assert.equal(settings.credentials[0].projectId, original.projectId)
  assert.equal('enabled' in settings.credentials[0], false)
  await expect(await admin('credentials', { ...original, id: credentialId, name: 'Updated QWeather' }), 200)

  const proxyPath = '/api/v7/weather/now?location=101010100'
  const proxy = init => request(proxyPath, init)
  await expect(await proxy({ headers: { 'X-API-Key': token, 'CF-Connecting-IP': '198.51.100.2' } }), 401)
  const proxyHeaders = { 'X-API-Key': token, 'CF-Connecting-IP': '203.0.113.5' }
  assert.equal((await expect(await proxy({ headers: proxyHeaders }), 200)).headers.get('X-QWeather-Cache'), 'MISS')
  assert.equal((await expect(await proxy({ headers: proxyHeaders }), 200)).headers.get('X-QWeather-Cache'), 'HIT')
  assert.equal(currentRequests, 1)
  await expect(await request('/api/prohibited', { headers: proxyHeaders }), 404)
  assert.match((await expect(await request('/mcp'), 401)).headers.get('WWW-Authenticate'), /oauth-protected-resource\/mcp/)
  assert.equal((await (await request('/.well-known/oauth-protected-resource/mcp')).json()).resource, resource)
  await expect(await rpc('tools/list', {}, token, 'X-API-Key', { Origin: 'http://gateway.example.test' }), 403)
  const mismatch = await expect(await rpc('tools/list', {}, token, 'X-API-Key', { 'Mcp-Method': 'resources/list' }), 400)
  assert.equal((await mismatch.json()).error.code, -32020)
  await expect(await legacyRpc({ jsonrpc: '2.0', id: 1, method: 'ping', params: { padding: 'x'.repeat(128 * 1024) } }, proxyHeaders), 413)

  const discovery = await (await expect(await rpc('server/discover'), 200)).json()
  assert.equal(discovery.result.cacheScope, 'private')
  assert(discovery.result.ttlMs > 0)
  assert.equal(discovery.result.capabilities.extensions?.[eventsExtension], undefined)
  const scopedList = await (await expect(await rpc('tools/list'), 200)).json()
  assert.deepEqual(scopedList.result.tools.map(tool => tool.name).sort(), [...access.tools].sort())
  const deniedTool = await rpc('tools/call', { name: 'get_daily_forecast', arguments: { location: '103.85,1.29', days: 3 } })
  assert.equal((await deniedTool.json()).error?.code, -32602)
  const weather = await (await expect(await rpc('tools/call', { name: 'get_city_current_weather', arguments: { location: ' 101010100 ' } }), 200)).json()
  assert.equal(weather.result.structuredContent.now.temp, '24')
  assert.deepEqual(JSON.parse(weather.result.content[0].text), weather.result.structuredContent)
  assert.equal(currentRequests, 1)

  const skillList = (await (await expect(await rpc('skills/list'), 200)).json()).result
  const [skill] = skillList.skills
  assert.equal(skill.uri, skillUri)
  assert.equal(skill.frontmatter.name, 'qweather')
  const skillDetails = (await (await expect(await rpc('skills/get', { uri: skillUri }), 200)).json()).result
  assert.deepEqual(skillDetails.skill, skill)
  const directory = (await (await expect(await rpc('resources/directory/read', { uri: 'skill://qweather' }), 200)).json()).result
  assert(directory.resources.some(entry => entry.uri === skillUri))
  const skillFile = (await (await expect(await rpc('resources/read', { uri: skillUri }), 200)).json()).result.contents[0]
  const [publishedFile] = skill.resources
  assert.equal(skillFile.uri, publishedFile.uri)
  assert.equal(Buffer.byteLength(skillFile.text), publishedFile.size)
  assert.equal(`sha256:${createHash('sha256').update(skillFile.text).digest('hex')}`, publishedFile.digest)

  assert.equal(JSON.parse(configResponse).schedule, null)
  await expect(await admin('events/run', {}), 409)
  await expect(await admin('settings', { cacheEnabled: false, eventsEnabled: true, eventLocations: ['103.85,1.29'], eventInterval: 7 }, 'PUT'), 400)
  await expect(await admin('settings', { cacheEnabled: false, eventsEnabled: true, eventLocations: ['103.85,1.29'], eventTimezone: 'Mars/Base' }, 'PUT'), 400)
  const scheduled = await (await expect(await admin('settings', {
    cacheEnabled: false, eventsEnabled: true, eventLocations: ['103.85,1.29'], eventInterval: 60, eventAnchor: 30, eventTimezone: 'Asia/Kolkata',
  }, 'PUT'), 200)).json()
  const next = scheduled.schedule.nextRunAt
  assert(next > Date.now() && next <= Date.now() + 3_600_000 + 1000)
  // Asia/Kolkata is UTC+5:30, so local hh:30 slots land exactly on UTC hour boundaries.
  assert.equal(new Date(next).getUTCMinutes(), 0)
  const lastDiscovery = await (await expect(await rpc('server/discover'), 200)).json()
  assert.equal(lastDiscovery.result.ttlMs, 0)
  assert.deepEqual(lastDiscovery.result.capabilities.extensions[eventsExtension], {})
  assert.deepEqual(lastDiscovery.result.capabilities.events, {})
  const legacyEventHeaders = { 'X-API-Key': token, 'MCP-Protocol-Version': '2025-11-25' }
  const legacyEvent = async (method, params = {}) => (await legacyRpc({ jsonrpc: '2.0', id: 11, method, params }, legacyEventHeaders)).json()
  const legacyDiscovery = await legacyEvent('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  assert.deepEqual(legacyDiscovery.result.capabilities.events, {})
  assert.deepEqual((await legacyEvent('events/list')).result.events[0].delivery, ['webhook'])
  assert.deepEqual((await (await rpc('events/list')).json()).result.events[0].delivery, ['webhook', 'poll'])
  await expect(await proxy({ headers: proxyHeaders }), 200)
  assert.equal(currentRequests, 2)
  const legacyToolCall = {
    jsonrpc: '2.0', method: 'tools/call', params: { name: 'get_city_current_weather', arguments: { location: '101010100' } },
  }
  await expect(await legacyRpc([{ ...legacyToolCall, id: 1 }, { ...legacyToolCall, id: 2 }], proxyHeaders), 400)
  assert.equal(currentRequests, 2)

  const event = { name: 'weather.alert.issued', arguments: { location: '103.85,1.29' } }
  const weatherOnly = (await (await expect(await admin('tokens', {
    ...access, name: 'Weather-only smoke token', tools: ['get_city_current_weather'],
  }), 200)).json()).token
  const weatherOnlyDiscovery = (await (await expect(await rpc('server/discover', {}, weatherOnly), 200)).json()).result
  assert.equal(weatherOnlyDiscovery.capabilities.extensions?.[eventsExtension], undefined)
  const deniedEvent = await rpc('events/poll', event, weatherOnly)
  assert.equal((await deniedEvent.json()).error?.code, -32024)
  const mismatchedEvent = await rpc('events/poll', event, token, 'X-API-Key', { 'Mcp-Name': 'other.event' })
  assert.equal((await mismatchedEvent.json()).error?.code, -32020)
  const initial = (await (await expect(await rpc('events/poll', event), 200)).json()).result
  assert.deepEqual(initial.events, [])
  assert.equal(initial.nextPollMs, 3_600_000)
  const webhook = { ...event, cursor: null, ttlMs: 300_000, delivery: { mode: 'webhook', url: callback, secret: signingSecret } }
  const forbidden = await legacyEvent('events/subscribe', { ...webhook, delivery: { ...webhook.delivery, url: 'https://127.0.0.1/receiver' } })
  assert.equal(forbidden.error?.code, -32015)
  assert.equal(webhookCalls.length, 0)
  const sameOrigin = await legacyEvent('events/subscribe', { ...webhook, delivery: { ...webhook.delivery, url: resource } })
  assert.equal(sameOrigin.error?.data.reason, 'invalid_url')
  dnsMode = 'private'
  assert.equal((await legacyEvent('events/subscribe', webhook)).error?.data.reason, 'non_public_address')
  assert.equal(webhookCalls.length, 0)
  dnsMode = 'public'
  verificationMode = 'redirect'
  assert.equal((await legacyEvent('events/subscribe', webhook)).error?.data.reason, 'challenge_failed')
  assert.equal(followedRedirect, false)
  verificationMode = 'mismatch'
  assert.equal((await legacyEvent('events/subscribe', webhook)).error?.data.reason, 'challenge_failed')
  assert.equal(await database.prepare('SELECT 1 FROM weather_webhooks').first(), null)
  webhookCalls.length = 0
  verificationMode = 'accept'
  const subscribeResponse = await legacyEvent('events/subscribe', webhook)
  assert.ok(subscribeResponse.result, JSON.stringify(subscribeResponse))
  const subscribed = subscribeResponse.result
  assert.match(subscribed.id, /^sub_/)
  assert.equal(subscribed.cursor, null)
  const refreshed = (await legacyEvent('events/subscribe', { ...webhook, arguments: { location: '103.8500, 1.29' } })).result
  assert.equal(refreshed.id, subscribed.id)
  assert.equal(webhookCalls.length, 1)
  assert.equal(webhookCalls[0].payload.type, 'verification')
  const firstRun = (await (await expect(await admin('events/run', {}), 200)).json()).schedule
  assert.equal(firstRun.lastRun.ok, true)
  assert.equal(firstRun.lastRun.inserted, 1)
  const observed = (await (await expect(await rpc('events/poll', { ...event, cursor: initial.cursor }), 200)).json()).result
  assert.equal(observed.events[0].eventId, 'alert-1')
  assert.deepEqual(observed.events[0].data.attributions, ['Test provider'])
  assert.equal(webhookCalls.length, 2)
  assert.equal(webhookCalls[1].subscriptionId, subscribed.id)
  assert.equal(webhookCalls[1].payload.data.alertId, 'alert-1')
  assert.equal(webhookCalls[1].payload.name, event.name)
  assert.equal(webhookCalls[1].payload.timestamp, '2026-11-29T02:00:00.000Z')
  assert.equal((await (await expect(await admin('events/run', {}), 200)).json()).schedule.lastRun.inserted, 0)
  assert.deepEqual((await (await expect(await rpc('events/poll', { ...event, cursor: observed.cursor }), 200)).json()).result.events, [])
  assert.equal(webhookCalls.length, 2)
  callbackStatus = 503
  alertSequence++
  await expect(await admin('events/run', {}), 200)
  const firstAttempt = webhookCalls.at(-1)
  assert.equal(firstAttempt.payload.data.alertId, 'alert-2')
  assert.equal((await database.prepare('SELECT failures FROM weather_webhooks WHERE id = ?').bind(subscribed.id).first()).failures, 1)
  await database.prepare('UPDATE weather_webhooks SET retry_at = 0 WHERE id = ?').bind(subscribed.id).run()
  callbackStatus = 204
  await expect(await admin('events/run', {}), 200)
  assert.equal(webhookCalls.at(-1).id, firstAttempt.id)
  const unsubscribe = { ...event, delivery: { mode: 'webhook', url: callback } }
  assert.deepEqual((await legacyEvent('events/unsubscribe', unsubscribe)).result, {})
  assert.deepEqual((await legacyEvent('events/unsubscribe', unsubscribe)).result, {})
  assert.equal(await database.prepare('SELECT 1 FROM weather_webhooks WHERE id = ?').bind(subscribed.id).first(), null)
  const finalCalls = webhookCalls.length
  alertSequence++
  await expect(await admin('events/run', {}), 200)
  assert.equal(webhookCalls.length, finalCalls)
  const status = JSON.parse(await (await request('/admin/config', { headers: { Cookie: cookie } })).text()).schedule
  assert(status.nextRunAt && status.lastRun)
  await expect(await admin('settings', { cacheEnabled: false, eventsEnabled: false, eventLocations: ['103.85,1.29'] }, 'PUT'), 200)
  const scheduler = (await mf.getDurableObjectNamespace('SCHEDULER'))
  assert.equal((await scheduler.get(scheduler.idFromName('weather-events')).status()).nextRunAt, null)
  await expect(await admin('settings', { cacheEnabled: false, eventsEnabled: true, eventLocations: ['103.85,1.29'] }, 'PUT'), 200)

  await expect(await request(`/admin/credentials/${credentialId}`, { method: 'DELETE', headers: { Cookie: cookie, Origin: origin } }), 200)
  const limitedCredential = { name: 'Limited QWeather', host: 'limited.test.qweatherapi.com', apiKey, kind: 'api-key' }
  await expect(await admin('credentials', limitedCredential), 200)
  assert(Number((await expect(await proxy({ headers: proxyHeaders }), 429)).headers.get('Retry-After')) > 0)
  assert.equal(throttledRequests, 1)
  await expect(await admin('credentials', { ...original, apiKey }), 200)
  await expect(await proxy({ headers: proxyHeaders }), 200)
  assert.equal(currentRequests, 3)
  assert.equal(throttledRequests, 1)

  const redirectUri = 'https://client.example.test/callback'
  const registration = await expect(await json('/oauth/register', 'POST', { redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' }), 201)
  const { client_id } = await registration.json()
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  async function grant(proof) {
    const search = new URLSearchParams({ response_type: 'code', client_id, redirect_uri: redirectUri, resource, state: 'smoke', scope: 'mcp', code_challenge: challenge, code_challenge_method: 'S256' })
    const page = await expect(await request(`/oauth/authorize?${search}`, { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' } }), 200)
    assert.equal(page.headers.get('Referrer-Policy'), 'same-origin')
    const pending = (await page.text()).match(/name="pending" value="([\w-]+)"/)[1]
    const submission = { decision: 'allow', pending, ...proof }
    await expect(await form('/oauth/authorize', submission, { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' }), 403)
    const callback = await expect(await form('/oauth/authorize', submission, { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': '203.0.113.5' }), 303)
    assert.equal(callback.headers.get('Referrer-Policy'), 'no-referrer')
    const query = new URL(callback.headers.get('Location')).searchParams
    assert.equal(query.get('state'), 'smoke')
    assert.equal(query.get('iss'), origin)
    const exchange = { grant_type: 'authorization_code', client_id, resource, redirect_uri: redirectUri, code: query.get('code'), code_verifier: verifier }
    await expect(await form('/oauth/token', { ...exchange, code_verifier: 'X'.repeat(43) }), 400)
    const pair = await (await expect(await form('/oauth/token', exchange), 200)).json()
    await expect(await form('/oauth/token', exchange), 400)
    return pair
  }
  const limited = await grant({ access_token: token })
  const limitedList = await (await expect(await rpc('tools/list', {}, limited.access_token, 'Authorization'), 200)).json()
  assert.equal(limitedList.result.tools.length, 2)
  const authorized = await grant(credentials)
  const full = await (await expect(await rpc('tools/list', {}, authorized.access_token, 'Authorization'), 200)).json()
  assert.equal(full.result.tools.length, 16)
  assert(full.result.nextCursor)
  const nextPageParams = { cursor: full.result.nextCursor }
  const nextPage = await (await expect(await rpc('tools/list', nextPageParams, authorized.access_token, 'Authorization'), 200)).json()
  assert.equal(nextPage.result.nextCursor, undefined)
  const fullToolNames = [...full.result.tools, ...nextPage.result.tools].map(tool => tool.name)
  assert.deepEqual([...fullToolNames].sort(), settings.tools.map(tool => tool.name).sort())
  const deniedCursor = await rpc('tools/list', nextPageParams)
  assert.equal((await deniedCursor.json()).error?.code, -32602)

  const legacyHeaders = { Authorization: `Bearer ${authorized.access_token}` }
  const legacyVersion = '2025-11-25'
  const legacyInitialize = await expect(await legacyRpc({
    jsonrpc: '2.0', id: 'legacy-init', method: 'initialize',
    params: { protocolVersion: legacyVersion, clientInfo: { name: 'smoke', version: '1' }, capabilities: {} },
  }, { ...legacyHeaders, Accept: 'application/json' }), 200)
  const initialized = await legacyInitialize.json()
  assert.equal(initialized.id, 'legacy-init')
  assert.equal(initialized.result.protocolVersion, legacyVersion)
  assert.equal(initialized.result.serverInfo.name, 'qweather-serverless-mcp')
  const legacySessionHeaders = { ...legacyHeaders, 'MCP-Protocol-Version': legacyVersion }
  await expect(await legacyRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, legacySessionHeaders), 202)
  const legacyList = await (await expect(await legacyRpc({
    jsonrpc: '2.0', id: 'legacy-list', method: 'tools/list',
  }, legacySessionHeaders), 200)).json()
  assert.equal(legacyList.id, 'legacy-list')
  assert.equal(legacyList.result.nextCursor, undefined)
  assert.deepEqual(legacyList.result.tools.map(tool => tool.name), fullToolNames)
  const legacyWeather = (await (await expect(await legacyRpc({ ...legacyToolCall, id: 'legacy-weather' }, legacySessionHeaders), 200)).json()).result
  assert.equal(legacyWeather.structuredContent.now.temp, '24')
  assert.deepEqual(JSON.parse(legacyWeather.content[0].text), legacyWeather.structuredContent)

  const refresh = { grant_type: 'refresh_token', client_id, resource, refresh_token: authorized.refresh_token }
  const rotated = await (await expect(await form('/oauth/token', refresh), 200)).json()
  assert.notEqual(rotated.refresh_token, authorized.refresh_token)
  await expect(await rpc('tools/list', {}, rotated.access_token, 'Authorization'), 200)
  await expect(await form('/oauth/token', refresh), 400)
  await expect(await rpc('tools/list', {}, rotated.access_token, 'Authorization'), 401)
  const revocable = await grant(credentials)
  await expect(await admin('tokens', { ...access, id: tokenId, enabled: false }), 200)
  await expect(await rpc('tools/list', {}, limited.access_token, 'Authorization'), 401)
  await expect(await proxy({ headers: proxyHeaders }), 401)
  await expect(await form('/oauth/revoke', { client_id, token: revocable.refresh_token }), 200)
  await expect(await rpc('tools/list', {}, revocable.access_token, 'Authorization'), 401)
  console.log('Worker smoke test passed (admin, proxy, cache, pooling, alarm scheduler, MCP polling, Dots webhooks, OAuth and revocation).')
} finally {
  await mf.dispose()
}
