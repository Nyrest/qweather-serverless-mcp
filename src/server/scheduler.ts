import { DurableObject } from 'cloudflare:workers'
import { getSettings } from './admin'
import { runEventPoll, type EventPollSummary } from './events'
import { dispatchWeatherWebhooks, webhookEnabled } from './weather-webhooks'
import type { Env } from './http'

/** Allowed polling intervals in minutes. Each divides a day so slots stay aligned to local midnight. */
export const eventIntervals = [5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440] as const

export function validTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 64) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch { return false }
}

const formatters = new Map<string, Intl.DateTimeFormat>()
function localParts(timeZone: string, time: number) {
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    })
    formatters.set(timeZone, formatter)
  }
  const parts = Object.fromEntries(formatter.formatToParts(time).filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]))
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour % 24, minute: parts.minute, second: parts.second }
}

function offset(timeZone: string, time: number) {
  const p = localParts(timeZone, time)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(time / 1000) * 1000
}

function localToUtc(timeZone: string, year: number, month: number, day: number, minuteOfDay: number) {
  const naive = Date.UTC(year, month - 1, day, 0, minuteOfDay)
  const first = naive - offset(timeZone, naive)
  return naive - offset(timeZone, first)
}

/**
 * Next run strictly after `now`. Slots are `anchor + k * interval` minutes past local midnight in `timeZone`,
 * so "every 6 hours from 08:00 Asia/Shanghai" fires at 02:00, 08:00, 14:00 and 20:00 local time.
 */
export function nextRunAt(now: number, interval: number, anchor: number, timeZone: string) {
  const today = localParts(timeZone, now)
  const base = ((anchor % interval) + interval) % interval
  const nowMinute = today.hour * 60 + today.minute + today.second / 60
  for (let day = 0; day < 3; day++) {
    const first = day === 0 ? Math.max(0, Math.floor((nowMinute - base) / interval) + 1) : 0
    for (let slot = base + first * interval; slot < 1440; slot += interval) {
      const time = localToUtc(timeZone, today.year, today.month, today.day + day, slot)
      if (time > now + 1000) return time
    }
  }
  return now + interval * 60_000
}

export type LastRun = { at: number; ok: boolean; durationMs: number; error?: string } & Partial<EventPollSummary>
export type ScheduleStatus = { nextRunAt: number | null; lastRun: LastRun | null }

/**
 * One instance per deployment. It holds a single alarm only while scheduled events are enabled,
 * so a disabled gateway performs no background work at all.
 */
export class EventScheduler extends DurableObject<Env> {
  async configure(): Promise<ScheduleStatus> {
    const settings = await getSettings(this.env)
    if (!settings.eventsEnabled || !settings.eventLocations.length) {
      await this.ctx.storage.deleteAlarm()
    } else {
      await this.ctx.storage.setAlarm(nextRunAt(Date.now(), settings.eventInterval, settings.eventAnchor, settings.eventTimezone))
    }
    return this.status()
  }

  async status(): Promise<ScheduleStatus> {
    const [nextRunAt, lastRun] = await Promise.all([this.ctx.storage.getAlarm(), this.ctx.storage.get<LastRun>('lastRun')])
    return { nextRunAt: nextRunAt ?? null, lastRun: lastRun ?? null }
  }

  async runNow(): Promise<ScheduleStatus> {
    await this.run()
    return this.configure()
  }

  async alarm() {
    const settings = await getSettings(this.env)
    if (settings.eventsEnabled && settings.eventLocations.length) await this.run()
    await this.configure()
  }

  private async run() {
    const at = Date.now()
    let lastRun: LastRun
    try {
      const summary = await runEventPoll(this.env, promise => this.ctx.waitUntil(promise))
      if (webhookEnabled(this.env)) {
        const settings = await getSettings(this.env)
        if (settings.eventsEnabled) await dispatchWeatherWebhooks(this.env, settings.eventLocations)
      }
      lastRun = { at, ok: summary.failures === 0, durationMs: Date.now() - at, ...summary }
    } catch (error) {
      console.error('Scheduled weather event poll failed.', error instanceof Error ? error.message : 'UnknownError')
      lastRun = { at, ok: false, durationMs: Date.now() - at, error: error instanceof Error ? error.message : 'Unknown error' }
    }
    await this.ctx.storage.put('lastRun', lastRun)
  }
}

export function scheduler(env: Env) {
  return env.SCHEDULER.get(env.SCHEDULER.idFromName('weather-events'))
}
