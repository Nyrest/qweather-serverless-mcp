import { resolveTool } from '../shared/catalog'
import { canonicalLocation, getSettings, poolCredentials } from './admin'
import { base64url, equalDigest, fromBase64url, signCursor, utf8 } from './crypto'
import { asRecord } from './http'
import type { Env } from './http'
import { queryQweather } from './qweather'

export const WEATHER_ALERT_EVENT = 'weather.alert.issued'

export type WeatherEventInput = {
  location: string
  cursor: string | null
  maxAgeMs?: number
  maxEvents?: number
}

export class WeatherEventInputError extends Error {
  constructor(message: string, readonly data?: { locations: string[] }) {
    super(message)
  }
}

const retention = 7 * 24 * 60 * 60 * 1000
type EventRow = { id: number; alert_id: string; timestamp: string; observed_at: number; payload: string }
type Cursor = { location: string; principal: string; id: number; since: number }

async function encodeCursor(env: Env, cursor: Cursor) {
  const data = base64url(utf8.encode(JSON.stringify(cursor)))
  return `${data}.${await signCursor(env, data)}`
}

async function decodeCursor(env: Env, cursor: string, location: string, principal: string) {
  if (!/^[\w-]{1,512}\.[\w-]{43}$/.test(cursor)) throw new WeatherEventInputError('Invalid event cursor.')
  const [data, mac] = cursor.split('.')
  if (!equalDigest(mac, await signCursor(env, data))) throw new WeatherEventInputError('Invalid event cursor.')
  const parsed = JSON.parse(new TextDecoder().decode(fromBase64url(data))) as Cursor
  if (parsed.location !== location || parsed.principal !== principal) throw new WeatherEventInputError('Event cursor belongs to another location or grant.')
  return parsed
}

export async function pollWeatherEvents(env: Env, principal: string, locations: string[], intervalMinutes: number, input: WeatherEventInput) {
  const pollInterval = intervalMinutes * 60_000
  const location = canonicalLocation(input.location)
  if (!location || !locations.includes(location)) throw new WeatherEventInputError('This coordinate is not monitored for weather events.', { locations })
  const now = Date.now()
  const cutoff = now - Math.min(retention, input.maxAgeMs ?? retention)
  const latest = await env.DB.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM weather_events WHERE location = ?').bind(location).first<number>('id') ?? 0
  if (input.cursor === null) return {
    cursor: await encodeCursor(env, { location, principal, id: latest, since: now }), events: [], truncated: false, hasMore: false, nextPollMs: pollInterval,
  }
  const previous = await decodeCursor(env, input.cursor, location, principal)
  const limit = Math.min(input.maxEvents ?? 25, 100)
  const [rows, expired] = await Promise.all([
    env.DB.prepare('SELECT id, alert_id, timestamp, observed_at, payload FROM weather_events WHERE location = ? AND id > ? AND id <= ? AND observed_at >= ? ORDER BY id LIMIT ?')
      .bind(location, previous.id, latest, cutoff, limit + 1).all<EventRow>(),
    env.DB.prepare('SELECT 1 FROM weather_events WHERE location = ? AND id > ? AND id <= ? AND observed_at < ? LIMIT 1')
      .bind(location, previous.id, latest, cutoff).first(),
  ])
  const events = rows.results.slice(0, limit)
  const hasMore = rows.results.length > limit
  const last = events.at(-1)
  return {
    events: events.map(row => ({ eventId: row.alert_id, name: WEATHER_ALERT_EVENT, timestamp: row.timestamp, data: JSON.parse(row.payload) })),
    cursor: await encodeCursor(env, { location, principal, id: hasMore && last ? last.id : Math.max(previous.id, latest), since: hasMore && last ? last.observed_at : now }),
    truncated: previous.since < now - retention || Boolean(expired), hasMore, nextPollMs: pollInterval,
  }
}

let lastPrune = 0

/**
 * Removes expired auth rows. Runs opportunistically from auth request paths (at most hourly per isolate)
 * instead of a fixed cron, so an idle deployment does no background work.
 */
export async function pruneExpired(env: Env) {
  const now = Date.now()
  if (now - lastPrune < 3_600_000) return
  lastPrune = now
  try {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').bind(now),
      env.DB.prepare('DELETE FROM oauth_pending WHERE expires_at < ?').bind(now),
      env.DB.prepare('DELETE FROM oauth_codes WHERE expires_at < ?').bind(now),
      env.DB.prepare('DELETE FROM oauth_tokens WHERE refresh_expires_at < ?').bind(now),
    ])
  } catch (error) {
    console.error('Could not prune expired rows.', error instanceof Error ? error.name : 'UnknownError')
  }
}

export type EventPollSummary = { locations: number; failures: number; inserted: number; skipped?: 'disabled' | 'no-credentials' }

export async function runEventPoll(env: Env, waitUntil: (promise: Promise<unknown>) => void): Promise<EventPollSummary> {
  await env.DB.prepare('DELETE FROM weather_events WHERE observed_at < ?').bind(Date.now() - retention).run()
  const settings = await getSettings(env)
  if (!settings.eventsEnabled || !settings.eventLocations.length) return { locations: 0, failures: 0, inserted: 0, skipped: 'disabled' }
  const credentials = await poolCredentials(env)
  if (!credentials.length) return { locations: settings.eventLocations.length, failures: 0, inserted: 0, skipped: 'no-credentials' }
  let inserted = 0
  const polls = await Promise.allSettled(settings.eventLocations.map(async location => {
    const result = await queryQweather(env, resolveTool('get_weather_alerts', { location }), {
      credentials, cacheEnabled: settings.cacheEnabled, waitUntil,
    })
    if (result.status !== 200) throw new Error(`Warning feed returned status ${result.status}`)
    if (!Array.isArray(result.body.alerts)) return
    const observedAt = Date.now()
    const attributions = asRecord(result.body.metadata)?.attributions
    const inserts = result.body.alerts.flatMap(value => {
      const alert = asRecord(value)
      if (!alert || typeof alert.id !== 'string' || !alert.id) return []
      const payload = { location, alertId: alert.id, issuedTime: alert.issuedTime, headline: alert.headline, severity: alert.severity, messageType: alert.messageType, attributions }
      return [env.DB.prepare('INSERT OR IGNORE INTO weather_events (location, alert_id, observed_at, timestamp, payload) VALUES (?,?,?,?,?)')
        .bind(location, alert.id, observedAt, new Date(observedAt).toISOString(), JSON.stringify(payload))]
    })
    for (let i = 0; i < inserts.length; i += 50) {
      const results = await env.DB.batch(inserts.slice(i, i + 50))
      inserted += results.reduce((sum, result) => sum + (result.meta.changes ?? 0), 0)
    }
  }))
  const failures = polls.filter(poll => poll.status === 'rejected').length
  if (failures) console.error(`Could not refresh ${failures} configured weather event location(s).`)
  return { locations: settings.eventLocations.length, failures, inserted }
}
