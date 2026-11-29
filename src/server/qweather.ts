import type { ResolvedRequest } from '../shared/catalog'
import { createQweatherJwt, qweatherBase64Url } from '../shared/qweather-jwt.ts'
import type { QweatherJwtCredential } from '../shared/qweather-jwt.ts'

export { createQweatherJwt, importQweatherPrivateKey } from '../shared/qweather-jwt.ts'

export interface QweatherCredential extends QweatherJwtCredential {
  id: string
  name: string
  kind: 'api-key' | 'jwt'
  host: string
  apiKey?: string
}

export interface QweatherResult {
  status: number
  body: Record<string, unknown>
  ttl: number
  cacheHit: boolean
  retryAfter?: number
}

interface CacheEntry {
  body: Record<string, unknown>
  expiresAt: number
}

interface Cooldown {
  attempts: number
  until: number
}

interface PoolOptions {
  credentials: readonly QweatherCredential[]
  cacheEnabled?: boolean
  cacheEpoch?: string | number
  waitUntil?: (promise: Promise<unknown>) => void
  signal?: AbortSignal
}

const encoder = new TextEncoder()

export function normalizeQweatherHost(input: string): string | undefined {
  const host = input.trim().toLowerCase().replace(/^https:\/\//u, '')
  const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
  return host.length <= 253 && new RegExp(`^(?:${label}\\.)+qweatherapi\\.com$`, 'u').test(host)
    ? host
    : undefined
}

async function digest(value: string) {
  return qweatherBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))))
}

async function readKv<T>(kv: KVNamespace, key: string): Promise<T | null> {
  try {
    return await kv.get<T>(key, 'json')
  } catch {
    return null
  }
}

async function writeKv(kv: KVNamespace, key: string, value: unknown, ttl: number) {
  try {
    await kv.put(key, JSON.stringify(value), { expirationTtl: Math.max(60, Math.ceil(ttl)) })
  } catch {
    // A temporary cache failure must not prevent a weather response.
  }
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function firstRecord(value: unknown) {
  return Array.isArray(value) ? objectValue(value[0]) : undefined
}

function timestamp(value: unknown) {
  return typeof value === 'string' ? Date.parse(value) : NaN
}

function forecastDayEnd(body: Record<string, unknown>) {
  const modernEnd = timestamp(firstRecord(body.days)?.forecastEndTime)
  if (Number.isFinite(modernEnd)) return modernEnd
  const first = firstRecord(body.daily)
  const date = first?.fxDate ?? first?.date
  const timezone = [first?.sunset, first?.sunrise, body.updateTime]
    .map((value) => typeof value === 'string' ? /(?:Z|[+-]\d\d:\d\d)$/u.exec(value)?.[0] : undefined)
    .find(Boolean)
  return typeof date === 'string' && timezone ? Date.parse(`${date}T00:00:00${timezone}`) + 86400000 : NaN
}

function dataTtl(request: ResolvedRequest, body: Record<string, unknown>, now: number) {
  let freshThrough = now + request.endpoint.ttl * 1000
  if (request.endpoint.forecastBoundary === 'day') {
    const dayEnd = forecastDayEnd(body)
    if (Number.isFinite(dayEnd)) freshThrough = Math.min(freshThrough, dayEnd)
  }
  if (request.endpoint.forecastBoundary === 'hour') {
    const reference = timestamp(firstRecord(body.hours)?.forecastTime ?? firstRecord(body.hourly)?.fxTime)
    if (Number.isFinite(reference)) {
      const nextHour = reference > now ? reference : reference + 3600000
      freshThrough = Math.min(freshThrough, nextHour)
    }
  }
  if (Array.isArray(body.alerts)) {
    for (const alert of body.alerts) {
      const expires = timestamp(objectValue(alert)?.expireTime)
      if (Number.isFinite(expires)) freshThrough = Math.min(freshThrough, expires)
    }
  }
  return Math.max(0, Math.floor((freshThrough - now) / 1000))
}

function failure(status: number, title: string, code?: string, retryAfter?: number): QweatherResult {
  return { status, body: { status, title, ...(code ? { code } : {}) }, ttl: 0, cacheHit: false, retryAfter }
}

function upstreamStatus(httpStatus: number, body: Record<string, unknown> | undefined) {
  if (httpStatus >= 400) return httpStatus
  const code = Number(objectValue(body?.error)?.status ?? body?.code)
  return Number.isInteger(code) && code >= 400 && code <= 599 ? code : httpStatus
}

function problemCode(body: Record<string, unknown> | undefined): string | undefined {
  const type = objectValue(body?.error)?.type ?? body?.type
  if (typeof type === 'string') {
    const match = /^https:\/\/dev\.qweather\.com\/(?:en\/)?docs\/resource\/error-code\/?#([a-z-]{3,60})$/u.exec(type)
    if (match) return match[1]
  }
  if (typeof body?.code === 'string' && /^\d{3}$/u.test(body.code)) return body.code
}

function retryIn(value: string | null) {
  if (!value) return 0
  if (/^\d+$/u.test(value)) return Math.min(Number(value), 2678400)
  const time = Date.parse(value)
  return Number.isFinite(time) ? Math.min(Math.max(0, Math.ceil((time - Date.now()) / 1000)), 2678400) : 0
}

async function cooldown(kv: KVNamespace, key: string, attempts: number, seconds: number) {
  await writeKv(kv, key, { attempts, until: Date.now() + seconds * 1000 }, Math.max(seconds + 120, 900))
}

function shuffled<T>(items: T[]) {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    const item = items[i]!
    items[i] = items[j]!
    items[j] = item
  }
  return items
}

async function credentialHeaders(credential: QweatherCredential) {
  const headers = new Headers({ Accept: 'application/json' })
  if (credential.kind === 'api-key') {
    if (!credential.apiKey?.trim()) throw new Error('Missing QWeather API key.')
    headers.set('X-QW-Api-Key', credential.apiKey.trim())
  } else {
    headers.set('Authorization', `Bearer ${await createQweatherJwt(credential)}`)
  }
  return headers
}

export async function queryQweather(
  env: { CACHE: KVNamespace },
  request: ResolvedRequest,
  options: PoolOptions,
): Promise<QweatherResult> {
  const pool = shuffled(options.credentials
    .flatMap((credential) => {
      const host = normalizeQweatherHost(credential.host)
      return host ? [{ credential, host }] : []
    }))
  if (pool.length === 0) return failure(503, 'No QWeather credential is configured.')

  const useCache = options.cacheEnabled !== false && request.endpoint.ttl > 0
  const query = request.query.toString().replace(/\+/gu, '%20')
  const cacheKey = useCache
    ? `weather:v1:${options.cacheEpoch ?? 0}:${await digest(`${request.path}?${query}`)}`
    : undefined
  if (cacheKey) {
    const entry = await readKv<CacheEntry>(env.CACHE, cacheKey)
    if (entry && objectValue(entry.body)) {
      const ttl = Math.floor((entry.expiresAt - Date.now()) / 1000)
      if (ttl > 0) return { status: 200, body: entry.body, ttl, cacheHit: true }
    }
  }

  const blocked = new Set<string>()
  const scopeStates = new Map<string, Cooldown | null>()
  let unavailable: QweatherResult | undefined
  let retryAfter: number | undefined
  let attempts = 0

  for (const { credential, host } of pool.slice(0, 16)) {
    options.signal?.throwIfAborted()
    if (attempts >= 3) break
    const hostScope = `weather-limit:${host}`
    const rateScope = credential.projectId ? `${hostScope}:${credential.projectId}` : hostScope
    const authKey = `weather-auth:${credential.id}:${await digest(JSON.stringify([
      host, credential.kind, credential.apiKey, credential.credentialId, credential.developerId, credential.projectId, credential.privateKey,
    ]))}`
    if (blocked.has(hostScope) || blocked.has(rateScope)) continue
    const scopeKeys = [...new Set([hostScope, rateScope, authKey])]
    const missing = scopeKeys.filter((key) => !scopeStates.has(key))
    if (missing.length > 0) {
      const states = await env.CACHE.get<Cooldown>(missing, { type: 'json', cacheTtl: 30 }).catch(() => null)
      for (const key of missing) scopeStates.set(key, states?.get(key) ?? null)
    }
    const nextAttempt = Math.max(...scopeKeys.map((key) => scopeStates.get(key)?.until ?? 0))
    if (nextAttempt > Date.now()) {
      const delay = Math.ceil((nextAttempt - Date.now()) / 1000)
      retryAfter = Math.min(retryAfter ?? delay, delay)
      continue
    }

    const origin = `https://${host}`
    const url = new URL(request.path, origin)
    if (url.origin !== origin || url.search || url.hash) return failure(400, 'Invalid QWeather API path.')
    url.search = query

    let headers: Headers
    try {
      headers = await credentialHeaders(credential)
    } catch {
      unavailable = failure(502, 'An upstream QWeather credential could not be used.')
      await cooldown(env.CACHE, authKey, 1, 120)
      continue
    }
    attempts += 1
    let response: Response
    let body: Record<string, unknown> | undefined
    try {
      const timeout = AbortSignal.timeout(5000)
      const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
      response = await fetch(url, { method: 'GET', headers, redirect: 'manual', signal })
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel()
        throw new Error('Unexpected upstream redirect.')
      }
      body = objectValue(await response.json().catch(() => undefined))
    } catch {
      options.signal?.throwIfAborted()
      blocked.add(hostScope)
      unavailable = failure(502, 'QWeather did not return a response.')
      continue
    }

    const status = upstreamStatus(response.status, body)
    const code = problemCode(body)
    if (status === 429 || (status === 403 && ['no-credit', 'overdue', 'account-suspension', 'invalid-host'].includes(code ?? ''))) {
      const scope = status === 429 && code !== 'over-monthly-limit' ? rateScope : hostScope
      blocked.add(scope)
      const consecutive = Math.min((scopeStates.get(scope)?.attempts ?? 0) + 1, 10)
      const backoff = 2 ** consecutive
      const delay = Math.max(retryIn(response.headers.get('retry-after')), backoff + Math.floor(Math.random() * backoff),
        code === 'over-monthly-limit' ? 3600 : status === 403 ? 300 : 0)
      const reason = status === 429 ? 'The QWeather request limit was reached.' : 'The upstream QWeather account or API Host is unavailable.'
      await cooldown(env.CACHE, scope, consecutive, delay)
      retryAfter = Math.min(retryAfter ?? delay, delay)
      unavailable = failure(status === 429 ? 429 : 502, reason, code, delay)
      continue
    }
    if (status === 401 || (status === 403 && code !== 'deprecated')) {
      await cooldown(env.CACHE, authKey, 1, 120)
      unavailable = failure(502, 'QWeather rejected an upstream credential or its permissions.', code)
      continue
    }
    if (status >= 500 || (status < 400 && !body)) {
      blocked.add(hostScope)
      unavailable = failure(502, 'QWeather returned an invalid or unavailable response.', code)
      continue
    }
    if (status >= 400) return failure(status, 'QWeather rejected this data request.', code)
    if (!body) return failure(502, 'QWeather returned an empty response.')

    const writes = scopeKeys.flatMap((key) =>
      scopeStates.get(key) ? [env.CACHE.delete(key).catch(() => {})] : [])
    const now = Date.now()
    const ttl = cacheKey ? dataTtl(request, body, now) : 0
    if (cacheKey && ttl > 0 && status === 200) {
      const entry = { body, expiresAt: now + ttl * 1000 }
      writes.push(writeKv(env.CACHE, cacheKey, entry, ttl))
    }
    if (writes.length) {
      const write = Promise.all(writes)
      if (options.waitUntil) options.waitUntil(write)
      else await write
    }
    return { status, body, ttl, cacheHit: false }
  }

  if (unavailable) return retryAfter ? { ...unavailable, retryAfter } : unavailable
  return failure(503, 'The QWeather credential pool is temporarily unavailable.', undefined, retryAfter)
}
