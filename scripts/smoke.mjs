import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'

const config = JSON.parse(await readFile('dist/server/wrangler.json', 'utf8'))
const assetModules = (await readdir('dist/server/assets')).filter(file => file.endsWith('.js'))
const setupKey = randomBytes(32).toString('base64url')
const apiKey = randomBytes(16).toString('hex')
let currentRequests = 0
let throttledRequests = 0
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
  outboundService(request) {
    const url = new URL(request.url)
    if (url.hostname === 'limited.test.qweatherapi.com') {
      throttledRequests++
      return Response.json({ code: '429' }, { status: 429, headers: { 'Retry-After': '60' } })
    }
    assert.equal(url.hostname, 'mock.test.qweatherapi.com')
    assert.equal(request.headers.get('X-QW-Api-Key'), apiKey)
    if (url.pathname === '/weatheralert/v1/current/1.29/103.85') {
      return Response.json({ alerts: [{ id: 'alert-1', headline: 'Rain', messageType: { code: 'alert' } }], metadata: { attributions: ['Test provider'] } })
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
const version = '2026-07-28'
const rpc = (method, params = {}, key = token, header = 'X-API-Key') => json('/mcp', 'POST', {
  jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: {
    'io.modelcontextprotocol/protocolVersion': version,
    'io.modelcontextprotocol/clientInfo': { name: 'smoke', version: '1' },
    'io.modelcontextprotocol/clientCapabilities': {},
  } },
}, {
  'MCP-Protocol-Version': version, 'Mcp-Method': method, [header]: header === 'Authorization' ? `Bearer ${key}` : key,
  'CF-Connecting-IP': '203.0.113.5', ...(params.name ? { 'Mcp-Name': params.name } : {}),
})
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
  const original = { name: 'Mock QWeather', host: 'mock.test.qweatherapi.com', kind: 'api-key', projectId: 'QW_Test_Project' }
  await expect(await admin('credentials', { ...original, apiKey }), 200)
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

  const discovery = await (await expect(await rpc('server/discover'), 200)).json()
  assert.equal(discovery.result.cacheScope, 'private')
  assert(discovery.result.ttlMs > 0)
  const scopedList = await (await expect(await rpc('tools/list'), 200)).json()
  assert.equal(scopedList.result.tools.length, 2)
  const weather = await (await expect(await rpc('tools/call', { name: 'get_city_current_weather', arguments: { location: '101010100' } }), 200)).json()
  assert.equal(weather.result.structuredContent.now.temp, '24')
  assert.equal(currentRequests, 1)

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
  await expect(await proxy({ headers: proxyHeaders }), 200)
  assert.equal(currentRequests, 2)
  const event = { name: 'weather.alert.issued', arguments: { location: '103.85,1.29' } }
  const initial = (await (await expect(await rpc('events/poll', event), 200)).json()).result
  assert.deepEqual(initial.events, [])
  assert.equal(initial.nextPollMs, 3_600_000)
  const firstRun = (await (await expect(await admin('events/run', {}), 200)).json()).schedule
  assert.equal(firstRun.lastRun.ok, true)
  assert.equal(firstRun.lastRun.inserted, 1)
  const observed = (await (await expect(await rpc('events/poll', { ...event, cursor: initial.cursor }), 200)).json()).result
  assert.equal(observed.events[0].eventId, 'alert-1')
  assert.deepEqual(observed.events[0].data.attributions, ['Test provider'])
  assert.equal((await (await expect(await admin('events/run', {}), 200)).json()).schedule.lastRun.inserted, 0)
  assert.deepEqual((await (await expect(await rpc('events/poll', { ...event, cursor: observed.cursor }), 200)).json()).result.events, [])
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
    const page = await expect(await request(`/oauth/authorize?${search}`), 200)
    const pending = (await page.text()).match(/name="pending" value="([\w-]+)"/)[1]
    const callback = await expect(await form('/oauth/authorize', { decision: 'allow', pending, ...proof }, { Origin: origin, 'CF-Connecting-IP': '203.0.113.5' }), 303)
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
  assert(full.result.nextCursor)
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
  console.log('Worker smoke test passed (admin, proxy, cache, pooling, alarm scheduler, MCP, OAuth and revocation).')
} finally {
  await mf.dispose()
}
