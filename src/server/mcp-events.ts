import { ProtocolError, ProtocolErrorCode } from '@modelcontextprotocol/server'
import type { Server, ServerContext } from '@modelcontextprotocol/server'
import { z } from 'zod/v4'
import { WEATHER_ALERT_EVENT, WeatherEventInputError } from './events'
import type { pollWeatherEvents, WeatherEventInput } from './events'

export type PollWeatherEvents = (input: WeatherEventInput) => ReturnType<typeof pollWeatherEvents>

const location = z.string().min(1).max(80).describe('Monitored coordinate as longitude,latitude in decimal degrees, for example 116.41,39.92.')
const eventArguments = z.strictObject({ location })
const eventParams = z.object({ name: z.string().min(1) })
const pollParams = eventParams.extend({
  arguments: eventArguments,
  cursor: z.string().max(512).nullish(),
  maxAgeMs: z.int().nonnegative().optional(),
  maxEvents: z.int().positive().optional(),
})

const weatherAlert = {
  name: WEATHER_ALERT_EVENT,
  description: 'An official alert message first observed by the server for a monitored coordinate, including publications, updates, and cancellations. Use get_weather_alerts to fetch the current active alerts.',
  delivery: ['poll'],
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

export function registerWeatherEvents(server: Server, poll: PollWeatherEvents, canReadAlerts: boolean) {
  if (canReadAlerts) {
    server.registerCapabilities({ extensions: { 'io.modelcontextprotocol/events': {} } })
    server.setRequestHandler('events/list', { params: z.object({}) }, () => ({ events: [weatherAlert] }))
  }

  function requireAlert(name: string, ctx: ServerContext) {
    // The SDK checks Mcp-Name for core methods. This extension mirrors its own event name.
    if (name !== decodeNameHeader(ctx.http?.req?.headers.get('Mcp-Name'))) {
      throw new ProtocolError(-32020, 'Mcp-Name is missing, malformed, or does not match the request body')
    }
    if (!canReadAlerts) throw new ProtocolError(-32024, 'Access to weather alert events is required')
    if (name !== WEATHER_ALERT_EVENT) throw new ProtocolError(-32023, 'Event not found', { kind: 'event' })
  }

  server.setRequestHandler('events/poll', { params: pollParams }, async (params, ctx) => {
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
  for (const method of ['events/stream', 'events/subscribe', 'events/unsubscribe']) {
    server.setRequestHandler(method, { params: eventParams }, ({ name }, ctx) => {
      requireAlert(name, ctx)
      const value = method === 'events/stream' ? 'push' : 'webhook'
      throw new ProtocolError(-32026, 'Unsupported event delivery mode', { feature: 'deliveryMode', value })
    })
  }
}
