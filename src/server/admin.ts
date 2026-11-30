import ipaddr from 'ipaddr.js'
import { apiEndpoints, tools } from '../shared/catalog'
import { canonicalLocation } from '../shared/event-location'
import { digest, equalDigest, passwordHash, randomToken, seal, unseal } from './crypto'
import { bodyJson, HttpError, isLocal, json, limitAuth, requestIp, requireMethod, requireSameOrigin } from './http'
import type { Env } from './http'
import { searchLocations } from './location-search'
import { importQweatherPrivateKey, normalizeQweatherHost } from './qweather'
import { eventIntervals, scheduler, validTimeZone } from './scheduler'

export { canonicalLocation } from '../shared/event-location'

interface AdminRow { username: string; password_hash: string; salt: string }
interface CredentialRow {
  id: string; name: string; kind: 'api-key' | 'jwt'; host: string; encrypted_secret: string
  developer_id: string | null; project_id: string | null; credential_id: string | null
}
interface TokenRow {
  id: string; name: string; prefix: string; enabled: number; api_access: number; mcp_access: number
  tools: string; ip_whitelist: string; created_at: string
}
export interface AccessPolicy { id: string; apiAccess: boolean; mcpAccess: boolean; tools: string[] | null }
const sessionAge = 8 * 60 * 60
const sessionName = 'qw_admin'
const setupKeyRequired = (env: Env, request: Request) => Boolean(env.SETUP_KEY) || !isLocal(request)

async function adminRow(env: Env) {
  return env.DB.prepare('SELECT username, password_hash, salt FROM admin WHERE id = 1').first<AdminRow>()
}

function sessionValue(request: Request) {
  return request.headers.get('cookie')?.match(/(?:^|;\s*)qw_admin=([\w-]{43})(?:;|$)/)?.[1]
}

function sessionCookie(request: Request, value: string, maxAge: number) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''
  return `${sessionName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`
}

export async function hasAdminSession(env: Env, request: Request) {
  const value = sessionValue(request)
  if (!value) return false
  return Boolean(await env.DB.prepare('SELECT 1 FROM admin_sessions WHERE digest = ? AND expires_at > ?')
    .bind(await digest(value), Date.now()).first())
}

export async function checkAdminPassword(env: Env, username: string, password: string) {
  const admin = await adminRow(env)
  const hash = await passwordHash(password, admin?.salt ?? 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')
  return admin?.username === username && equalDigest(hash, admin.password_hash)
}

async function startSession(env: Env, request: Request) {
  const token = randomToken()
  const previous = sessionValue(request)
  const statements = [env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').bind(Date.now())]
  if (previous) statements.push(env.DB.prepare('DELETE FROM admin_sessions WHERE digest = ?').bind(await digest(previous)))
  statements.push(env.DB.prepare('INSERT INTO admin_sessions VALUES (?, ?)').bind(await digest(token), Date.now() + sessionAge * 1000))
  await env.DB.batch(statements)
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, token, sessionAge) })
}

function credentialView(row: CredentialRow) {
  return {
    id: row.id, name: row.name, kind: row.kind, host: row.host,
    developerId: row.developer_id ?? undefined, projectId: row.project_id ?? undefined, credentialId: row.credential_id ?? undefined,
  }
}

export async function poolCredentials(env: Env) {
  const { results } = await env.DB.prepare('SELECT * FROM upstream_credentials ORDER BY id').all<CredentialRow>()
  const credentials = await Promise.allSettled(results.map(async row => {
    const secret = await unseal(env, row.id, row.encrypted_secret)
    return { ...credentialView(row), ...(row.kind === 'jwt' ? { privateKey: secret } : { apiKey: secret }) }
  }))
  if (credentials.some(result => result.status === 'rejected')) console.error('Unable to decrypt one or more upstream credentials.')
  return credentials.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
}

function tokenView(row: TokenRow) {
  return {
    id: row.id, name: row.name, prefix: row.prefix, apiAccess: Boolean(row.api_access), mcpAccess: Boolean(row.mcp_access),
    tools: JSON.parse(row.tools) as string[] | null, ipWhitelist: JSON.parse(row.ip_whitelist) as string[],
    enabled: Boolean(row.enabled), createdAt: row.created_at,
  }
}

function matchesIp(ip: string, rule: string) {
  try {
    const address = ipaddr.process(ip)
    if (!rule.includes('/')) return address.toString() === ipaddr.process(rule).toString()
    const [network, bits] = ipaddr.parseCIDR(rule)
    if (address instanceof ipaddr.IPv4 && network instanceof ipaddr.IPv4) return address.match(network, bits)
    if (address instanceof ipaddr.IPv6 && network instanceof ipaddr.IPv6) return address.match(network, bits)
    return address instanceof ipaddr.IPv4 && network instanceof ipaddr.IPv6 && network.isIPv4MappedAddress() && bits >= 96
      && address.match(network.toIPv4Address(), bits - 96)
  } catch { return false }
}

export async function tokenPolicy(env: Env, request: Request, value: string, byId = false) {
  if (!byId && !/^qw_[\w-]{43}$/.test(value)) return null
  const row = await env.DB.prepare(`SELECT * FROM access_tokens WHERE ${byId ? 'id' : 'digest'} = ? AND enabled = 1`)
    .bind(byId ? value : await digest(value)).first<TokenRow>()
  if (!row) return null
  const token = tokenView(row)
  if (token.ipWhitelist.length && !token.ipWhitelist.some(rule => matchesIp(requestIp(request), rule))) return null
  return token satisfies AccessPolicy
}

export async function getSettings(env: Env) {
  const row = await env.DB.prepare('SELECT * FROM gateway_settings WHERE id = 1').first<{
    cache_enabled: number; events_enabled: number; event_locations: string; event_interval?: number; event_anchor?: number; event_timezone?: string
  }>()
  return {
    cacheEnabled: Boolean(row?.cache_enabled ?? 1), eventsEnabled: Boolean(row?.events_enabled),
    eventLocations: JSON.parse(row?.event_locations ?? '[]') as string[],
    eventInterval: row?.event_interval ?? 15, eventAnchor: row?.event_anchor ?? 0, eventTimezone: row?.event_timezone ?? 'UTC',
  }
}

function validName(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 80
}

function idFrom(value: unknown) {
  if (value === undefined) return crypto.randomUUID()
  if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value)) throw new HttpError(400, 'Invalid identifier.')
  return value
}

function normalizeHost(host: unknown) {
  const value = typeof host === 'string' ? normalizeQweatherHost(host.trim().replace(/\/$/, '')) : undefined
  if (!value) {
    throw new HttpError(400, 'Enter the API Host assigned by QWeather.', 'invalid_host')
  }
  return value
}

async function saveCredential(env: Env, body: Record<string, unknown>) {
  const { kind, name, developerId, projectId, credentialId } = body
  if (!validName(name) || (kind !== 'jwt' && kind !== 'api-key')) {
    throw new HttpError(400, 'Enter a credential name and type.')
  }
  const host = normalizeHost(body.host)
  const id = idFrom(body.id)
  const old = body.id ? await env.DB.prepare('SELECT * FROM upstream_credentials WHERE id = ?').bind(id).first<CredentialRow>() : null
  if (body.id && !old) throw new HttpError(404, 'Credential not found.')
  const supplied = kind === 'jwt' ? body.privateKey : body.apiKey
  let secret: string | null = null
  const validProjectId = typeof projectId === 'string' && /^[\w-]{1,100}$/.test(projectId)
  if (kind === 'jwt') {
    if (typeof developerId !== 'string' || !/^Q[A-Za-z0-9]{9}$/.test(developerId) ||
      !validProjectId ||
      typeof credentialId !== 'string' || !/^[\w-]{1,100}$/.test(credentialId)) {
      throw new HttpError(400, 'JWT credentials require a valid Developer ID, Project ID and Credential ID.', 'invalid_jwt_ids')
    }
    if (supplied !== undefined && supplied !== '') {
      try {
        if (typeof supplied !== 'string') throw new Error()
        await importQweatherPrivateKey(supplied)
      } catch { throw new HttpError(400, 'Enter an Ed25519 PKCS#8 private key in PEM format.', 'invalid_private_key') }
      secret = await seal(env, id, supplied.trim())
    }
  } else {
    if (projectId !== undefined && projectId !== '' && !validProjectId) {
      throw new HttpError(400, 'Enter a valid QWeather Project ID.', 'invalid_project_id')
    }
    if (supplied !== undefined && supplied !== '') {
      if (typeof supplied !== 'string' || !/^[A-Za-z0-9_-]{8,256}$/.test(supplied.trim())) {
        throw new HttpError(400, 'Enter a valid QWeather API key.', 'invalid_upstream_key')
      }
      secret = await seal(env, id, supplied.trim())
    }
  }
  if (!secret && old?.kind !== kind) throw new HttpError(400, 'A credential secret is required.', 'missing_credential_secret')
  const values = [name.trim(), kind, host, secret, kind === 'jwt' ? developerId : null, validProjectId ? projectId : null, kind === 'jwt' ? credentialId : null]
  if (old) {
    const update = await env.DB.prepare(`UPDATE upstream_credentials SET name=?, kind=?, host=?,
      encrypted_secret=COALESCE(?, encrypted_secret), developer_id=?, project_id=?, credential_id=? WHERE id=? AND (? IS NOT NULL OR kind=?)`)
      .bind(...values, id, secret, kind).run()
    if (!update.meta.changes) throw new HttpError(409, 'This credential changed. Reload and try again.', 'credential_changed')
  } else {
    await env.DB.prepare('INSERT INTO upstream_credentials (id,name,kind,host,encrypted_secret,developer_id,project_id,credential_id) VALUES (?,?,?,?,?,?,?,?)')
      .bind(id, ...values).run()
  }
  return json({ ok: true })
}

async function saveToken(env: Env, body: Record<string, unknown>) {
  const { name, apiAccess, mcpAccess, tools: allowed, ipWhitelist, enabled } = body
  if (!validName(name) || typeof enabled !== 'boolean' || typeof apiAccess !== 'boolean' || typeof mcpAccess !== 'boolean') {
    throw new HttpError(400, 'Enter a token name and valid permissions.')
  }
  if (allowed !== null && (!Array.isArray(allowed) || allowed.some(name => !tools.some(tool => tool.name === name)))) {
    throw new HttpError(400, 'One or more MCP tools are unknown.')
  }
  if (!Array.isArray(ipWhitelist) || ipWhitelist.length > 50 || ipWhitelist.some(value => {
    if (typeof value !== 'string' || !/^[0-9a-f.:]+(?:\/\d{1,3})?$/i.test(value)) return true
    if (!value.includes('/')) return !ipaddr.isValid(value)
    try { ipaddr.parseCIDR(value); return false } catch { return true }
  })) throw new HttpError(400, 'Use valid IP addresses or CIDR prefixes for the allowlist.', 'invalid_ip')
  const id = idFrom(body.id)
  const fields = [name.trim(), Number(apiAccess), Number(mcpAccess), JSON.stringify(allowed), JSON.stringify(ipWhitelist), Number(enabled)]
  if (body.id) {
    const update = await env.DB.prepare('UPDATE access_tokens SET name=?, api_access=?, mcp_access=?, tools=?, ip_whitelist=?, enabled=? WHERE id=?')
      .bind(...fields, id).run()
    if (!update.meta.changes) throw new HttpError(404, 'Access token not found.')
    return json({ ok: true })
  }
  const token = `qw_${randomToken()}`
  await env.DB.prepare('INSERT INTO access_tokens VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, await digest(token), fields[0], token.slice(0, 11), ...fields.slice(1), new Date().toISOString()).run()
  return json({ token })
}

export async function handleAdmin(request: Request, env: Env, path: string): Promise<Response> {
  requireSameOrigin(request)
  if (path === '/admin/status') {
    requireMethod(request, 'GET')
    const [admin, authenticated] = await Promise.all([adminRow(env), hasAdminSession(env, request)])
    return json({ initialized: Boolean(admin), authenticated, username: authenticated ? admin?.username : undefined, setupKeyRequired: setupKeyRequired(env, request) })
  }
  if (path === '/admin/setup' || path === '/admin/login') {
    requireMethod(request, 'POST')
    const { username, password, setupKey } = await bodyJson(request)
    if (typeof username !== 'string' || typeof password !== 'string' || username.length > 80 || password.length > 256) {
      throw new HttpError(400, 'Enter a username and password.')
    }
    if (path === '/admin/login') {
      await limitAuth(env, request, 'login')
      if (!await checkAdminPassword(env, username.trim(), password)) throw new HttpError(401, 'Incorrect username or password.', 'invalid_login')
    } else {
      await limitAuth(env, request, 'setup')
      if (setupKeyRequired(env, request)) {
        if (!env.SETUP_KEY || env.SETUP_KEY.length < 24) throw new HttpError(503, 'Configure a Worker SETUP_KEY secret with at least 24 characters.', 'setup_secret_missing')
        if (typeof setupKey !== 'string' || !equalDigest(await digest(setupKey), await digest(env.SETUP_KEY))) {
          throw new HttpError(403, 'The deployment setup key is incorrect.', 'invalid_setup_key')
        }
      }
      if (!validName(username) || password.length < 12) throw new HttpError(400, 'Use a username and a password with at least 12 characters.', 'short_password')
      const salt = randomToken()
      const insert = await env.DB.prepare('INSERT OR IGNORE INTO admin VALUES (1, ?, ?, ?)')
        .bind(username.trim(), await passwordHash(password, salt), salt).run()
      if (!insert.meta.changes) throw new HttpError(409, 'The admin account already exists.', 'already_initialized')
    }
    return startSession(env, request)
  }
  if (!await hasAdminSession(env, request)) throw new HttpError(401, 'Sign in to manage the server.')
  if (path === '/admin/logout') {
    requireMethod(request, 'POST')
    await env.DB.prepare('DELETE FROM admin_sessions WHERE digest = ?').bind(await digest(sessionValue(request)!)).run()
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, '', 0) })
  }
  if (path === '/admin/config') {
    requireMethod(request, 'GET')
    const [credentials, tokens, settings] = await Promise.all([
      env.DB.prepare('SELECT * FROM upstream_credentials ORDER BY name').all<CredentialRow>(),
      env.DB.prepare('SELECT * FROM access_tokens ORDER BY created_at DESC').all<TokenRow>(), getSettings(env),
    ])
    // The scheduler is only contacted while events are enabled, so a disabled gateway costs nothing here either.
    const schedule = settings.eventsEnabled ? await scheduler(env).status().catch(() => null) : null
    return json({ credentials: credentials.results.map(credentialView), tokens: tokens.results.map(tokenView), settings, schedule,
      tools: tools.map(({ name, title, description, category }) => ({ name, title, description, category })), apis: apiEndpoints })
  }
  if (path === '/admin/locations') {
    requireMethod(request, 'GET')
    const url = new URL(request.url)
    const { success } = await env.REQUEST_LIMIT.limit({ key: `${url.hostname}:admin-locations:${requestIp(request)}` })
    if (!success) throw new HttpError(429, 'Too many location searches. Try again in a minute.', 'location_search_failed')
    const credentials = await poolCredentials(env)
    return json(await searchLocations(env, credentials, url.searchParams, request.signal))
  }
  if (path === '/admin/settings') {
    requireMethod(request, 'PUT')
    const current = await getSettings(env)
    const { cacheEnabled, eventsEnabled, eventLocations, eventInterval = current.eventInterval,
      eventAnchor = current.eventAnchor, eventTimezone = current.eventTimezone } = await bodyJson(request)
    if (typeof cacheEnabled !== 'boolean' || typeof eventsEnabled !== 'boolean' || !Array.isArray(eventLocations) || eventLocations.length > 8) {
      throw new HttpError(400, 'Select valid settings and at most eight event locations.')
    }
    const locations = eventLocations.map(value => typeof value === 'string' ? canonicalLocation(value) : null)
    if (locations.some(value => value === null) || (eventsEnabled && !locations.length)) {
      throw new HttpError(400, 'Enter event locations as longitude,latitude.', 'invalid_event_locations')
    }
    if (!eventIntervals.includes(eventInterval as typeof eventIntervals[number]) || !Number.isInteger(eventAnchor) ||
      (eventAnchor as number) < 0 || (eventAnchor as number) >= 1440 || !validTimeZone(eventTimezone)) {
      throw new HttpError(400, 'Choose a supported frequency, start time and time zone.', 'invalid_schedule')
    }
    await env.DB.prepare('UPDATE gateway_settings SET cache_enabled=?, events_enabled=?, event_locations=?, event_interval=?, event_anchor=?, event_timezone=? WHERE id=1')
      .bind(Number(cacheEnabled), Number(eventsEnabled), JSON.stringify([...new Set(locations)]), eventInterval, eventAnchor, eventTimezone).run()
    // Reschedule (or cancel) the alarm only when something relevant changed or events are on.
    const schedule = eventsEnabled || current.eventsEnabled ? await scheduler(env).configure() : null
    return json({ ok: true, schedule: eventsEnabled ? schedule : null })
  }
  if (path === '/admin/events/run') {
    requireMethod(request, 'POST')
    if (!(await getSettings(env)).eventsEnabled) throw new HttpError(409, 'Scheduled events are disabled.', 'events_disabled')
    return json({ ok: true, schedule: await scheduler(env).runNow() })
  }
  for (const [prefix, table, save] of [
    ['/admin/credentials', 'upstream_credentials', saveCredential], ['/admin/tokens', 'access_tokens', saveToken],
  ] as const) {
    if (path === prefix) {
      requireMethod(request, 'POST')
      return save(env, await bodyJson(request))
    }
    if (path.startsWith(`${prefix}/`)) {
      requireMethod(request, 'DELETE')
      await env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(idFrom(path.slice(prefix.length + 1))).run()
      return json({ ok: true })
    }
  }
  throw new HttpError(404, 'Endpoint not found.')
}
