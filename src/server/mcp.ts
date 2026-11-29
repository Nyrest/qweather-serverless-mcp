import {
  createMcpHandler, isJsonContentType, isLegacyRequest, JSONRPC_VERSION, McpServer,
  ProtocolErrorCode, readRequestBody, WebStandardStreamableHTTPServerTransport,
} from '@modelcontextprotocol/server'
import { asRecord, json } from './http'
import { registerWeatherEvents } from './mcp-events'
import type { PollWeatherEvents, WeatherWebhookMethods } from './mcp-events'
import { registerQWeatherSkill } from './mcp-skills'
import { registerWeatherTools } from './mcp-tools'
import type { WeatherToolOptions } from './mcp-tools'

const SERVER_INFO = { name: 'qweather-serverless-mcp', title: 'QWeather', version: '1.0.0' }
const INSTRUCTIONS = 'Resolve ambiguous place names with the city lookup tool, then choose the smallest weather product and forecast window that answer the question. Follow the selected tool’s location format. Preserve the source and attribution included in results. Weather workflow guidance is available at skill://qweather/SKILL.md.'
const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26']
const BODY_LIMIT = 128 * 1024

type McpOptions = WeatherToolOptions & {
  cacheEnabled: boolean
  events?: PollWeatherEvents
  webhook?: WeatherWebhookMethods
}

async function createServer(options: McpOptions, modern: boolean) {
  const catalogCache = { ttlMs: options.cacheEnabled ? 30_000 : 0, cacheScope: 'private' as const }
  const resourceCache = { ...catalogCache, ttlMs: options.cacheEnabled ? 300_000 : 0 }
  const server = new McpServer(SERVER_INFO, {
    instructions: INSTRUCTIONS,
    supportedProtocolVersions: LEGACY_VERSIONS,
    capabilities: { resources: { listChanged: false } },
    cacheHints: {
      'server/discover': catalogCache,
      'tools/list': catalogCache,
      'resources/list': resourceCache,
      'resources/templates/list': resourceCache,
      'resources/read': resourceCache,
    },
  })
  registerWeatherTools(server.server, options, modern)
  await registerQWeatherSkill(server, modern, resourceCache.ttlMs)
  if ((modern && options.events) || options.webhook) {
    const canReadAlerts = !options.allowedTools || options.allowedTools.includes('get_weather_alerts')
    registerWeatherEvents(server.server, modern ? options.events : undefined, options.webhook, canReadAlerts)
  }
  return server
}

async function serveLegacy(request: Request, parsedBody: unknown, options: McpOptions) {
  const server = await createServer(options, false)
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true })
  // The legacy transport requires both media types even in JSON response mode.
  const headers = new Headers(request.headers)
  headers.set('Accept', 'application/json, text/event-stream')
  const legacyRequest = new Request(request.url, { method: 'POST', headers, signal: request.signal })
  await server.connect(transport)
  try {
    return await transport.handleRequest(legacyRequest, { parsedBody })
  } finally {
    await server.close()
  }
}

function rpcError(code: number, message: string, status: number) {
  return json({ jsonrpc: JSONRPC_VERSION, id: null, error: { code, message } }, status)
}

export async function handleMcp(request: Request, options: McpOptions) {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'no-store' } })
  }
  const accept = request.headers.get('Accept')
  if (accept && !accept.split(',').some(type => /^(application\/(?:json|\*)|\*\/\*)$/i.test(type.split(';')[0].trim()))) {
    return json({ error: 'Accept must allow application/json' }, 406)
  }
  if (!isJsonContentType(request.headers.get('Content-Type'))) {
    return json({ error: 'Content-Type must be application/json' }, 415)
  }

  let body: unknown
  try {
    const result = await readRequestBody(request, BODY_LIMIT)
    if (result.tooLarge) return rpcError(ProtocolErrorCode.InvalidRequest, 'Request body is too large', 413)
    body = JSON.parse(result.text)
  } catch {
    return rpcError(ProtocolErrorCode.ParseError, 'Parse error', 400)
  }
  // Keep one RPC per HTTP request so every upstream call is rate limited.
  if (!asRecord(body)) return rpcError(ProtocolErrorCode.InvalidRequest, 'Expected a single JSON-RPC message', 400)
  if (await isLegacyRequest(request, body)) return withMcpHeaders(await serveLegacy(request, body, options))

  // Webhooks are persisted separately; no streaming subscriptions are maintained.
  const handler = createMcpHandler(() => createServer(options, true), { legacy: 'reject', maxSubscriptions: 0 })
  const response = await handler.fetch(request, { parsedBody: body })
  return withMcpHeaders(response)
}

function withMcpHeaders(response: Response) {
  const secured = new Response(response.body, response)
  secured.headers.set('Cache-Control', 'no-store')
  secured.headers.set('X-Content-Type-Options', 'nosniff')
  return secured
}
