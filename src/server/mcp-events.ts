import { ProtocolError, ProtocolErrorCode } from '@modelcontextprotocol/server'
import type { Server, ServerContext } from '@modelcontextprotocol/server'
import { z } from 'zod/v4'
import { WEATHER_ALERT_EVENT, WeatherEventInputError } from './events'
import type { pollWeatherEvents, WeatherEventInput } from './events'
import { canonicalLocation } from './admin'
import { CallbackError, monitoredLocation } from './weather-webhooks'
import type { subscribeWeatherWebhook } from './weather-webhooks'

export type PollWeatherEvents = (input: WeatherEventInput) => ReturnType<typeof pollWeatherEvents>
export type WeatherWebhookMethods = {
  locations: string[]
  subscribe: (location: string, url: string, secret: string, ttlMs?: number | null) => ReturnType<typeof subscribeWeatherWebhook>
  unsubscribe: (location: string, url: string) => Promise<Record<string, never>>
}

const location = z.string().min(1).max(80).describe('Monitored coordinate as longitude,latitude in decimal degrees, for example 116.41,39.92.')
const eventArguments = z.strictObject({ location })
const eventParams = z.object({ name: z.string().min(1) })
const pollParams = eventParams.extend({
  arguments: eventArguments,
  cursor: z.string().max(512).nullish(),
  maxAgeMs: z.int().nonnegative().optional(),
  maxEvents: z.int().positive().optional(),
})

const callbackParams = eventParams.extend({
  arguments: eventArguments,
  delivery: z.object({ mode: z.literal('webhook'), url: z.string().max(2048) }),
})
const subscribeParams = callbackParams.extend({
  delivery: callbackParams.shape.delivery.extend({ secret: z.string().max(100) }),
  cursor: z.string().max(512).nullish(),
  ttlMs: z.int().positive().nullish(),
})

const weatherAlert = {
  name: WEATHER_ALERT_EVENT,
  description: 'An official alert message first observed by the server for a monitored coordinate, including publications, updates, and cancellations. Use get_weather_alerts to fetch the current active alerts.',
  inputSchema: z.toJSONSchema(eventArguments),
  payloadSchema: {
    type: 'object',
    properties: {
      location: { type: 'string' },
      alertId: { type: 'string' },
      headline: { type: ['string', 'null'] },
      severity: { type: ['string', 'null'] },
      issuedTime: { type: 'string', format: 'date-time' },
      messageType: {
        type: ['object', 'null'],
        properties: {
          code: { type: 'string', description: 'Alert, update, or cancellation' },
          supersedes: { type: 'array', items: { type: 'string' } },
        },
      },
      attributions: { type: 'array', items: { type: 'string' } },
    },
    required: ['location', 'alertId'],
  },
}

function decodeNameHeader(value: string | null | undefined) {
  if (!value?.startsWith('=?base64?') || !value.endsWith('?=')) return value
  try {
    const bytes = Uint8Array.from(atob(value.slice(9, -2)), character => character.charCodeAt(0))
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}

export function registerWeatherEvents(server: Server, poll: PollWeatherEvents | undefined, webhook: WeatherWebhookMethods | undefined, canReadAlerts: boolean) {
  if (canReadAlerts) {
    if (poll) server.registerCapabilities({ extensions: { 'io.modelcontextprotocol/events': {} } })
    if (webhook) server.registerCapabilities({ events: {} } as Parameters<typeof server.registerCapabilities>[0])
    const delivery = [...(webhook ? ['webhook'] : []), ...(poll ? ['poll'] : [])]
    server.setRequestHandler('events/list', { params: z.object({}) }, () => ({ events: [{ ...weatherAlert, delivery }] }))
  }

  function requireAlert(name: string, ctx: ServerContext) {
    // The SDK checks Mcp-Name for core methods. This extension mirrors its own event name.
    if (name !== decodeNameHeader(ctx.http?.req?.headers.get('Mcp-Name'))) {
      throw new ProtocolError(-32020, 'Mcp-Name is missing, malformed, or does not match the request body')
    }
    if (!canReadAlerts) throw new ProtocolError(-32024, 'Access to weather alert events is required')
    if (name !== WEATHER_ALERT_EVENT) throw new ProtocolError(-32023, 'Event not found', { kind: 'event' })
  }

  if (poll) server.setRequestHandler('events/poll', { params: pollParams }, async (params, ctx) => {
    requireAlert(params.name, ctx)
    try {
      return await poll({
        location: params.arguments.location, cursor: params.cursor ?? null,
        maxAgeMs: params.maxAgeMs, maxEvents: params.maxEvents,
      })
    } catch (error) {
      if (error instanceof WeatherEventInputError) {
        throw new ProtocolError(ProtocolErrorCode.InvalidParams, error.message, error.data)
      }
      throw new ProtocolError(ProtocolErrorCode.InternalError, 'Internal error')
    }
  })
  function requireWebhook(name: string, rawLocation: string) {
    if (!canReadAlerts) throw new ProtocolError(-32024, 'Access to weather alert events is required')
    if (name !== WEATHER_ALERT_EVENT) throw new ProtocolError(-32023, 'Event not found', { kind: 'event' })
    const location = monitoredLocation(rawLocation, webhook!.locations)
    if (!location) throw new ProtocolError(ProtocolErrorCode.InvalidParams, 'This coordinate is not monitored for weather events', { locations: webhook!.locations })
    return location
  }
  async function withCallbackError<T>(operation: () => Promise<T>) {
    try { return await operation() }
    catch (error) {
      if (error instanceof CallbackError) {
        if (error.reason === 'invalid_secret' || error.reason === 'subscription_limit') {
          throw new ProtocolError(ProtocolErrorCode.InvalidParams, error.message, { reason: error.reason })
        }
        throw new ProtocolError(-32015, error.message, { reason: error.reason })
      }
      throw new ProtocolError(ProtocolErrorCode.InternalError, 'Internal error')
    }
  }
  if (webhook) {
    server.setRequestHandler('events/subscribe', { params: subscribeParams }, params => {
      const location = requireWebhook(params.name, params.arguments.location)
      return withCallbackError(() => webhook.subscribe(location, params.delivery.url, params.delivery.secret, params.ttlMs))
    })
    server.setRequestHandler('events/unsubscribe', { params: callbackParams }, params => {
      if (!canReadAlerts) throw new ProtocolError(-32024, 'Access to weather alert events is required')
      const location = canonicalLocation(params.arguments.location)
      if (!location) throw new ProtocolError(ProtocolErrorCode.InvalidParams, 'Invalid coordinate')
      if (params.name !== WEATHER_ALERT_EVENT) throw new ProtocolError(-32023, 'Event not found', { kind: 'event' })
      return withCallbackError(() => webhook.unsubscribe(location, params.delivery.url))
    })
  }
  for (const method of webhook ? ['events/stream'] : ['events/stream', 'events/subscribe', 'events/unsubscribe']) {
    server.setRequestHandler(method, { params: eventParams }, ({ name }, ctx) => {
      requireAlert(name, ctx)
      const value = method === 'events/stream' ? 'push' : 'webhook'
      throw new ProtocolError(-32026, 'Unsupported event delivery mode', { feature: 'deliveryMode', value })
    })
  }
}
