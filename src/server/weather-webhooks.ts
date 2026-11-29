import ipaddr from 'ipaddr.js'
import { canonicalLocation, tokenPolicy } from './admin'
import { digest, equalDigest, randomToken, seal, unseal, utf8 } from './crypto'
import { asRecord, readText } from './http'
import type { Env } from './http'

const maxBody = 256 * 1024
const defaultTtl = 24 * 60 * 60_000
const verifyTtl = 10 * 60_000
export const webhookEventName = 'weather.alert.issued'

export class CallbackError extends Error {
  constructor(readonly reason: string) { super('Callback endpoint could not be verified') }
}

export type WebhookOwner = {
  principal: string; tokenId: string | null; oauthGrant: string | null; resource: string; sourceIp: string
}

type SubscriptionRow = {
  id: string; principal: string; token_id: string | null; oauth_grant: string | null; resource: string
  source_ip: string; location: string; callback_url: string; secret: string; old_secret: string | null
  rotated_until: number | null; verified_at: number; expires_at: number; last_event_id: number
  failures: number; retry_at: number; lease_until: number
}

export function webhookEnabled(env: Env) {
  return Boolean(env.DOTS_WEBHOOK_ORIGINS?.trim())
}

function callbackUrl(env: Env, raw: string) {
  let url: URL
  try { url = new URL(raw) } catch { throw new CallbackError('invalid_url') }
  // The Worker fetch API does not expose a pinned DNS lookup for external zones.
  // Restrict egress to exact operator-trusted HTTPS origins, never subscription-supplied hosts.
  const allowed = env.DOTS_WEBHOOK_ORIGINS?.split(',').map(value => value.trim()) ?? []
  if (raw.length > 2048 || /[\s\\]/.test(raw) || url.protocol !== 'https:' ||
      url.username || url.password || url.hash || url.port ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(url.hostname) || ipaddr.isValid(url.hostname) ||
      /\.(?:localhost|local|internal|lan|home|test|invalid|example)$/.test(url.hostname) ||
      !allowed.includes(url.origin)) throw new CallbackError('invalid_url')
  return url
}

async function validatePublicDns(host: string, signal: AbortSignal) {
  const addresses = (await Promise.all(['A', 'AAAA'].map(async type => {
    const url = new URL('https://cloudflare-dns.com/dns-query')
    url.searchParams.set('name', host)
    url.searchParams.set('type', type)
    const response = await fetch(url, { headers: { Accept: 'application/dns-json' }, redirect: 'manual', signal })
    if (!response.ok) throw new CallbackError('dns_failed')
    const result = asRecord(JSON.parse(await readText(response)))
    if (!result || result.Status !== 0) throw new CallbackError('dns_failed')
    return (Array.isArray(result.Answer) ? result.Answer : []).flatMap(row => {
      const answer = asRecord(row)
      return answer && (answer.type === 1 || answer.type === 28) && typeof answer.data === 'string' ? [answer.data] : []
    })
  }))).flat()
  if (!addresses.length || addresses.some(ip => !ipaddr.isValid(ip) || ipaddr.process(ip).range() !== 'unicast')) {
    throw new CallbackError('non_public_address')
  }
}

export function readSigningKey(secret: string) {
  if (!/^whsec_[A-Za-z0-9+/]{32,88}={0,2}$/.test(secret)) throw new CallbackError('invalid_secret')
  let key: Uint8Array<ArrayBuffer>
  try { key = Uint8Array.from(atob(secret.slice(6)), x => x.charCodeAt(0)) }
  catch { throw new CallbackError('invalid_secret') }
  if (key.length < 24 || key.length > 64) throw new CallbackError('invalid_secret')
  return key
}

async function signature(secret: string, message: string) {
  const key = await crypto.subtle.importKey('raw', readSigningKey(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const raw = new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8.encode(message)))
  return 'v1,' + btoa(String.fromCharCode(...raw))
}

async function post(env: Env, row: Pick<SubscriptionRow, 'id' | 'callback_url'>, id: string, payload: object, secrets: string[]) {
  const url = callbackUrl(env, row.callback_url)
  const signal = AbortSignal.timeout(10_000)
  const body = JSON.stringify(payload)
  if (utf8.encode(body).length > maxBody) return new Response(null, { status: 413 })
  const timestamp = String(Math.floor(Date.now() / 1000))
  const sig = (await Promise.all(secrets.map(secret => signature(secret, `${id}.${timestamp}.${body}`)))).join(' ')
  await validatePublicDns(url.hostname, signal)
  return fetch(url, {
    method: 'POST', redirect: 'manual', signal, body,
    headers: { 'Content-Type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp,
      'webhook-signature': sig, 'X-MCP-Subscription-Id': row.id },
  })
}

async function identity(env: Env, owner: WebhookOwner, location: string, url: string) {
  const safeUrl = callbackUrl(env, url).href
  return { id: 'sub_' + await digest(JSON.stringify([owner.principal, webhookEventName, location, safeUrl])), callback_url: safeUrl }
}

export async function subscribeWeatherWebhook(env: Env, owner: WebhookOwner, location: string, url: string, secret: string, ttlMs?: number | null) {
  readSigningKey(secret)
  const callback = await identity(env, owner, location, url)
  const current = await env.DB.prepare('SELECT * FROM weather_webhooks WHERE id = ? AND principal = ?')
    .bind(callback.id, owner.principal).first<SubscriptionRow>()
  const now = Date.now()
  const prior = current && current.expires_at > now ? current : null
  const old = prior ? await unseal(env, callback.id, prior.secret) : null
  let verifiedAt = prior?.verified_at ?? 0
  if (secret !== old || now - verifiedAt >= verifyTtl) {
    const challenge = randomToken()
    try {
      const response = await post(env, callback, 'msg_verify_' + randomToken(), { type: 'verification', challenge }, [secret])
      if (!response.ok) {
        void response.body?.cancel()
        throw new CallbackError('challenge_failed')
      }
      const echoed = asRecord(JSON.parse(await readText(response, 4096)))?.challenge
      if (typeof echoed !== 'string' || !equalDigest(challenge, echoed)) throw new CallbackError('challenge_failed')
      verifiedAt = Date.now()
    } catch (error) {
      if (error instanceof CallbackError) throw error
      throw new CallbackError(error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'timeout' : 'challenge_failed')
    }
  }
  const expires = Date.now() + Math.min(defaultTtl, Math.max(60_000, ttlMs ?? defaultTtl))
  const cursor = prior?.last_event_id ?? await env.DB.prepare('SELECT COALESCE(MAX(id),0) AS id FROM weather_events WHERE location = ?').bind(location).first<number>('id') ?? 0
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM weather_webhooks WHERE principal = ? AND expires_at > ?')
    .bind(owner.principal, now).first<number>('n')
  if (!prior && (count ?? 0) >= 20) throw new CallbackError('subscription_limit')
  const rotating = Boolean(old && secret !== old)
  await env.DB.prepare(`INSERT INTO weather_webhooks (id, principal, token_id, oauth_grant, resource, source_ip, location, callback_url,
     secret, old_secret, rotated_until, verified_at, expires_at, last_event_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET source_ip=excluded.source_ip, secret=excluded.secret, old_secret=excluded.old_secret,
      rotated_until=excluded.rotated_until, verified_at=excluded.verified_at, expires_at=excluded.expires_at,
      last_event_id=CASE WHEN weather_webhooks.expires_at<=? THEN excluded.last_event_id ELSE weather_webhooks.last_event_id END,
      failures=CASE WHEN weather_webhooks.expires_at<=? THEN 0 ELSE weather_webhooks.failures END,
      retry_at=CASE WHEN weather_webhooks.expires_at<=? THEN 0 ELSE weather_webhooks.retry_at END`)
    .bind(callback.id, owner.principal, owner.tokenId, owner.oauthGrant, owner.resource, owner.sourceIp, location, callback.callback_url,
      await seal(env, callback.id, secret), rotating ? prior!.secret : prior?.old_secret ?? null,
      rotating ? now + verifyTtl : prior?.rotated_until ?? null, verifiedAt, expires, cursor, now, now, now).run()
  return { id: callback.id, refreshBefore: new Date(expires).toISOString(), cursor: null, truncated: false }
}

export async function unsubscribeWeatherWebhook(env: Env, owner: WebhookOwner, location: string, url: string) {
  const callback = await identity(env, owner, location, url)
  await env.DB.prepare('DELETE FROM weather_webhooks WHERE id = ? AND principal = ?').bind(callback.id, owner.principal).run()
  return {}
}

async function canDeliver(env: Env, row: SubscriptionRow) {
  if (row.oauth_grant && !await env.DB.prepare('SELECT 1 FROM oauth_tokens WHERE grant_id = ? AND resource = ? AND refresh_expires_at > ?')
    .bind(row.oauth_grant, row.resource, Date.now()).first()) return false
  if (!row.token_id) return row.oauth_grant !== null
  const request = new Request(row.resource, { headers: { 'CF-Connecting-IP': row.source_ip } })
  const policy = await tokenPolicy(env, request, row.token_id, true)
  return Boolean(policy?.mcpAccess && (!policy.tools || policy.tools.includes('get_weather_alerts')))
}

export async function dispatchWeatherWebhooks(env: Env, locations: string[]) {
  const now = Date.now()
  await env.DB.prepare('DELETE FROM weather_webhooks WHERE expires_at <= ?').bind(now).run()
  if (!webhookEnabled(env)) return
  // A bounded batch leaves headroom for provider requests and Cloudflare subrequest limits.
  const { results } = await env.DB.prepare(`SELECT * FROM weather_webhooks AS w
    WHERE retry_at <= ? AND lease_until <= ? AND EXISTS
    (SELECT 1 FROM weather_events WHERE location = w.location AND id > w.last_event_id)
    ORDER BY retry_at, id LIMIT 8`).bind(now, now).all<SubscriptionRow>()
  await Promise.all(results.map(async row => {
    const lease = now + 30_000
    const claim = await env.DB.prepare('UPDATE weather_webhooks SET lease_until = ? WHERE id = ? AND lease_until <= ? AND last_event_id = ? AND retry_at <= ?')
      .bind(lease, row.id, now, row.last_event_id, now).run()
    if (!claim.meta.changes) return
    const remove = () => env.DB.prepare('DELETE FROM weather_webhooks WHERE id = ? AND lease_until = ?').bind(row.id, lease).run()
    try {
      if (!locations.includes(row.location) || !await canDeliver(env, row)) return void await remove()
      const event = await env.DB.prepare('SELECT id, alert_id, timestamp, payload FROM weather_events WHERE location = ? AND id > ? ORDER BY id LIMIT 1')
        .bind(row.location, row.last_event_id).first<{id: number; alert_id: string; timestamp: string; payload: string}>()
      if (!event) return
      const eventId = 'evt_' + await digest(JSON.stringify([row.id, event.id]))
      const data = JSON.parse(event.payload)
      const issued = typeof data.issuedTime === 'string' && Number.isFinite(Date.parse(data.issuedTime)) ? new Date(data.issuedTime).toISOString() : event.timestamp
      const secrets = [await unseal(env, row.id, row.secret)]
      if (row.old_secret && (row.rotated_until ?? 0) > now) secrets.push(await unseal(env, row.id, row.old_secret))
      // Do not deliver a row deleted or refreshed after we claimed it.
      if (!await env.DB.prepare('SELECT 1 FROM weather_webhooks WHERE id = ? AND lease_until = ? AND secret = ?')
        .bind(row.id, lease, row.secret).first()) return
      let status = 503
      try {
        const res = await post(env, row, eventId, { eventId, name: webhookEventName, timestamp: issued, data, cursor: null }, secrets)
        status = res.status
        void res.body?.cancel()
      } catch (error) {
        if (error instanceof CallbackError && error.reason === 'invalid_url') return void await remove()
      }
      if (status === 410) return void await remove()
      const retry = (status === 408 || status === 429 || status >= 500) && row.failures < 4
      await env.DB.prepare(`UPDATE weather_webhooks SET last_event_id = ?, failures = ?, retry_at = ?, lease_until = 0
        WHERE id = ? AND lease_until = ?`).bind(retry ? row.last_event_id : event.id, retry ? row.failures + 1 : 0,
          retry ? now + 60_000 * 2 ** row.failures : 0, row.id, lease).run()
    } finally {
      await env.DB.prepare('UPDATE weather_webhooks SET lease_until = 0 WHERE id = ? AND lease_until = ?').bind(row.id, lease).run()
    }
  }))
}

export function monitoredLocation(input: string, locations: string[]) {
  const location = canonicalLocation(input)
  return location && locations.includes(location) ? location : null
}
