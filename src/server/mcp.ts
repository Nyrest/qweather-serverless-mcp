import skillText from '../../public/skills/qweather/SKILL.md?raw'
import { RequestValidationError, tools } from '../shared/catalog'

const MODERN_VERSION = '2026-07-28'
const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26']
const SUPPORTED_VERSIONS = [MODERN_VERSION, ...LEGACY_VERSIONS]
const SERVER_INFO = { name: 'qweather-serverless-mcp', title: 'QWeather', version: '1.0.0' }
const INSTRUCTIONS = 'Resolve ambiguous place names with the city lookup tool, then choose the smallest weather product and forecast window that answer the question. Follow the selected tool’s location format. Preserve the source and attribution included in results. Weather workflow guidance is available at skill://qweather/SKILL.md.'
const META_PREFIX = 'io.modelcontextprotocol/'
const SKILLS_EXTENSION = `${META_PREFIX}skills`
const EVENTS_EXTENSION = `${META_PREFIX}events`
const SKILL_URI = 'skill://qweather/SKILL.md'
const SKILL_DIRECTORY_URI = 'skill://qweather'
const TOOLS_PER_PAGE = 16
const BODY_LIMIT = 128 * 1024

export const MCP_WEATHER_ALERT_EVENT = 'weather.alert.issued'

const nameMethods = new Set(['tools/call', 'resources/read', 'prompts/get', 'events/poll', 'events/stream', 'events/subscribe', 'events/unsubscribe'])

type RecordValue = Record<string, unknown>
type RpcId = string | number

export type McpEventInput = {
  location: string
  cursor: string | null
  maxAgeMs?: number
  maxEvents?: number
}

export type McpEventPage = {
  events: Array<{ eventId: string; name: string; timestamp: string; data: RecordValue }>
  cursor: string
  truncated: boolean
  hasMore: boolean
  nextPollMs: number
}

export type McpOptions = {
  allowedTools: readonly string[] | null
  cacheEnabled: boolean
  callTool: (name: string, args: RecordValue, signal: AbortSignal) => Promise<RecordValue>
  events?: (input: McpEventInput) => Promise<McpEventPage>
}

export class McpToolError extends Error {}

class RpcError extends Error {
  constructor(readonly code: number, message: string, readonly status: number, readonly data?: unknown) {
    super(message)
  }
}

export class McpEventError extends RpcError {
  constructor(code: number, message: string, data?: unknown) {
    super(code, message, code === -32602 || code === -32026 ? 400 : 200, data)
  }
}

const eventDefinition = {
  name: MCP_WEATHER_ALERT_EVENT,
  description: 'An official alert message first observed by the server for a monitored coordinate, including publications, updates, and cancellations. Use get_weather_alerts to fetch the current active alerts.',
  delivery: ['poll'],
  inputSchema: {
    type: 'object',
    properties: {
      location: { type: 'string', description: 'Monitored coordinate as longitude,latitude in decimal degrees, for example 116.41,39.92.' },
    },
    required: ['location'],
    additionalProperties: false,
  },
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

const skillFrontmatter = Object.fromEntries(
  (skillText.split(/^---\r?$/m)[1] ?? '').trim().split(/\r?\n/).map((line) => {
    const separator = line.indexOf(':')
    return [line.slice(0, separator), line.slice(separator + 1).trim()]
  }),
)
const skillResource = {
  uri: SKILL_URI,
  name: skillFrontmatter.name,
  title: 'QWeather workflow',
  description: skillFrontmatter.description,
  mimeType: 'text/markdown',
}

function asRecord(value: unknown): RecordValue | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined
}

function isRpcId(value: unknown): value is RpcId {
  return typeof value === 'string' || (typeof value === 'number' && Number.isInteger(value))
}

function jsonResponse(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
}

function errorResponse(error: RpcError, id?: RpcId, legacy = false) {
  return jsonResponse({
    jsonrpc: '2.0',
    id: id ?? (legacy ? null : undefined),
    error: { code: error.code, message: error.message, data: error.data },
  }, error.status)
}

function invalidParams(message: string, status = 200) {
  return new RpcError(-32602, message, status)
}

function methodNotFound(modern: boolean) {
  return new RpcError(-32601, 'Method not found', modern ? 404 : 200)
}

export function validateMcpOrigin(request: Request) {
  const origin = request.headers.get('Origin')
  return origin === null || origin === new URL(request.url).origin
}

async function readRpcBody(request: Request): Promise<unknown> {
  if (Number(request.headers.get('Content-Length')) > BODY_LIMIT) {
    throw new RpcError(-32600, 'Request body is too large', 413)
  }
  if (!request.body) throw new RpcError(-32700, 'Parse error', 400)

  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > BODY_LIMIT) {
        void reader.cancel().catch(() => undefined)
        throw new RpcError(-32600, 'Request body is too large', 413)
      }
      text += decoder.decode(value, { stream: true })
    }
    return JSON.parse(text + decoder.decode()) as unknown
  } catch (error) {
    if (error instanceof RpcError) throw error
    throw new RpcError(-32700, 'Parse error', 400)
  } finally {
    reader.releaseLock()
  }
}

function decodeNameHeader(value: string | null) {
  if (value === null || !/^[\x09\x20-\x7E]*$/.test(value)) return undefined
  if (!value.startsWith('=?base64?') || !value.endsWith('?=')) return value
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(value.slice(9, -2)), (character) => character.charCodeAt(0)))
  } catch {
    return undefined
  }
}

function headerMismatch(name: string) {
  return new RpcError(-32020, `${name} is missing, malformed, or does not match the request body`, 400)
}

function unsupportedVersion(version: string) {
  return new RpcError(-32022, 'Unsupported protocol version', 400, { supported: SUPPORTED_VERSIONS, requested: version })
}

function validateModernRequest(request: Request, method: string, params: RecordValue) {
  const meta = asRecord(params._meta)
  const version = meta?.[`${META_PREFIX}protocolVersion`]
  if (typeof version !== 'string' || !version) throw invalidParams('Missing or invalid protocol version in params._meta', 400)
  if (version !== request.headers.get('MCP-Protocol-Version')) throw headerMismatch('MCP-Protocol-Version')
  if (method !== request.headers.get('Mcp-Method')) throw headerMismatch('Mcp-Method')
  if (version !== MODERN_VERSION) throw unsupportedVersion(version)
  if (!asRecord(meta?.[`${META_PREFIX}clientCapabilities`])) throw invalidParams('Missing or invalid client capabilities in params._meta', 400)
  const clientInfo = meta?.[`${META_PREFIX}clientInfo`]
  if (clientInfo !== undefined) validateClientInfo(clientInfo, 400)

  if (nameMethods.has(method)) {
    const value = method === 'resources/read' ? params.uri : params.name
    if (typeof value !== 'string' || !value) throw invalidParams('Missing resource URI or name')
    if (value !== decodeNameHeader(request.headers.get('Mcp-Name'))) throw headerMismatch('Mcp-Name')
  }
  if (params.requestState !== undefined || params.inputResponses !== undefined) {
    throw invalidParams('This request does not have a pending input round')
  }
}

function validateClientInfo(value: unknown, status = 200) {
  const client = asRecord(value)
  if (typeof client?.name !== 'string' || typeof client.version !== 'string') {
    throw invalidParams('Client info requires a name and version', status)
  }
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function skillEntry() {
  const bytes = new TextEncoder().encode(skillText)
  return {
    uri: SKILL_URI,
    frontmatter: skillFrontmatter,
    resources: [{ uri: SKILL_URI, digest: `sha256:${await sha256Hex(bytes)}`, size: bytes.byteLength }],
  }
}

function cacheHints(enabled: boolean, ttlMs: number) {
  return { ttlMs: enabled ? ttlMs : 0, cacheScope: 'private' }
}

function noCursor(cursor: unknown) {
  if (cursor !== undefined) throw invalidParams('Invalid cursor for this list')
}

async function listTools(options: McpOptions, cursor: unknown, modern: boolean) {
  const allowed = options.allowedTools && new Set(options.allowedTools)
  const definitions = tools.filter((tool) => !allowed || allowed.has(tool.name))
    .map(({ name, title, description, inputSchema, outputSchema, annotations }) => ({
      name, title, description, inputSchema, outputSchema, annotations,
    }))
  // Legacy clients commonly present a single page, so give them the full catalog.
  if (!modern || (cursor === undefined && definitions.length <= TOOLS_PER_PAGE)) {
    noCursor(cursor)
    return { tools: definitions }
  }

  const fingerprint = await sha256Hex(new TextEncoder().encode(JSON.stringify(definitions)))
  let start = 0
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || cursor.length > 128) throw invalidParams('Invalid tool cursor')
    const parts = /^([a-f0-9]{64})\.([1-9]\d*)$/.exec(cursor)
    start = Number(parts?.[2])
    if (parts?.[1] !== fingerprint || !Number.isSafeInteger(start) || start % TOOLS_PER_PAGE !== 0 || start >= definitions.length) {
      throw invalidParams('Invalid or expired tool cursor')
    }
  }

  const end = start + TOOLS_PER_PAGE
  return {
    tools: definitions.slice(start, end),
    nextCursor: end < definitions.length ? `${fingerprint}.${end}` : undefined,
  }
}

async function callMcpTool(options: McpOptions, params: RecordValue, signal: AbortSignal) {
  const { name } = params
  if (typeof name !== 'string' || !tools.some((tool) => tool.name === name) || (options.allowedTools && !options.allowedTools.includes(name))) {
    throw invalidParams('Unknown or unavailable tool. Use tools/list to see the tools this token can access.')
  }
  const args = params.arguments === undefined ? {} : asRecord(params.arguments)
  if (!args) throw invalidParams('Tool arguments must be an object')
  try {
    const data = await options.callTool(name, args, signal)
    return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }], isError: false }
  } catch (error) {
    if (error instanceof McpToolError || error instanceof RequestValidationError) {
      return { content: [{ type: 'text', text: error.message }], isError: true }
    }
    throw error
  }
}

function eventInput(params: RecordValue): McpEventInput {
  const { cursor, maxAgeMs, maxEvents } = params
  const args = asRecord(params.arguments)
  const location = args?.location
  if (typeof location !== 'string' || !location || location.length > 80 || Object.keys(args ?? {}).length !== 1) {
    throw invalidParams('Provide one location as longitude,latitude')
  }
  if (cursor !== undefined && cursor !== null && (typeof cursor !== 'string' || cursor.length > 512)) {
    throw invalidParams('Invalid event cursor')
  }
  if (maxAgeMs !== undefined && (typeof maxAgeMs !== 'number' || !Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0)) {
    throw invalidParams('maxAgeMs must be a nonnegative integer')
  }
  if (maxEvents !== undefined && (typeof maxEvents !== 'number' || !Number.isSafeInteger(maxEvents) || maxEvents < 1)) {
    throw invalidParams('maxEvents must be a positive integer')
  }
  return { location, cursor: cursor ?? null, maxAgeMs, maxEvents }
}

async function dispatch(request: Request, method: string, params: RecordValue, options: McpOptions, modern: boolean): Promise<RecordValue> {
  const canReadAlerts = !options.allowedTools || options.allowedTools.includes('get_weather_alerts')
  const events = modern && canReadAlerts ? options.events : undefined
  const listCache = modern ? cacheHints(options.cacheEnabled, 30_000) : {}
  const skillCache = modern ? cacheHints(options.cacheEnabled, 300_000) : {}

  switch (method) {
    case 'initialize': {
      if (modern) throw methodNotFound(modern)
      const offered = params.protocolVersion
      if (typeof offered !== 'string' || !asRecord(params.capabilities)) throw invalidParams('Invalid initialize parameters')
      validateClientInfo(params.clientInfo)
      return {
        protocolVersion: LEGACY_VERSIONS.includes(offered) ? offered : LEGACY_VERSIONS[0],
        serverInfo: SERVER_INFO,
        capabilities: { tools: {}, resources: {} },
        instructions: INSTRUCTIONS,
      }
    }
    case 'server/discover': {
      if (!modern) throw methodNotFound(modern)
      return {
        supportedVersions: SUPPORTED_VERSIONS,
        capabilities: {
          tools: {},
          resources: {},
          extensions: { [SKILLS_EXTENSION]: { directoryRead: true }, ...(events ? { [EVENTS_EXTENSION]: {} } : {}) },
        },
        instructions: INSTRUCTIONS,
        ...listCache,
      }
    }
    case 'ping':
      if (modern) throw methodNotFound(modern)
      return {}
    case 'tools/list': return { ...await listTools(options, params.cursor, modern), ...listCache }
    case 'tools/call': return callMcpTool(options, params, request.signal)
    case 'resources/list':
      noCursor(params.cursor)
      return { resources: [skillResource], ...skillCache }
    case 'resources/templates/list':
      noCursor(params.cursor)
      return { resourceTemplates: [], ...skillCache }
    case 'resources/read':
      if (params.uri !== SKILL_URI) {
        if (!modern) throw new RpcError(-32002, 'Resource not found', 200)
        throw invalidParams('Resource not found')
      }
      return { contents: [{ uri: SKILL_URI, mimeType: skillResource.mimeType, text: skillText }], ...skillCache }
    case 'resources/directory/read':
      if (!modern) throw methodNotFound(modern)
      if (params.uri !== SKILL_DIRECTORY_URI) throw invalidParams('Skill directory not found')
      noCursor(params.cursor)
      return { resources: [skillResource], ...skillCache }
    case 'skills/list':
      if (!modern) throw methodNotFound(modern)
      noCursor(params.cursor)
      return { skills: [await skillEntry()], ...skillCache }
    case 'skills/get':
      if (!modern) throw methodNotFound(modern)
      if (params.uri !== SKILL_URI) throw invalidParams('Skill not found')
      return { skill: await skillEntry(), ...skillCache }
    case 'events/list':
      if (!events) throw methodNotFound(modern)
      noCursor(params.cursor)
      return { events: [eventDefinition] }
    case 'events/poll':
    case 'events/stream':
    case 'events/subscribe':
    case 'events/unsubscribe':
      if (!modern || !options.events) throw methodNotFound(modern)
      if (!canReadAlerts) throw new McpEventError(-32024, 'Access to weather alert events is required')
      if (params.name !== MCP_WEATHER_ALERT_EVENT) throw new McpEventError(-32023, 'Event not found', { kind: 'event' })
      if (method !== 'events/poll') {
        const value = method === 'events/stream' ? 'push' : 'webhook'
        throw new McpEventError(-32026, 'Unsupported event delivery mode', { feature: 'deliveryMode', value })
      }
      return options.events(eventInput(params))
    default: throw methodNotFound(modern)
  }
}

export async function handleMcp(request: Request, options: McpOptions) {
  if (!validateMcpOrigin(request)) return jsonResponse({ error: 'Origin is not allowed' }, 403)
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'no-store' } })
  }
  const accept = request.headers.get('Accept')
  if (accept && !accept.split(',').some((type) => /^(application\/(?:json|\*)|\*\/\*)\s*$/i.test(type.trim().split(';')[0]))) {
    return jsonResponse({ error: 'Accept must allow application/json' }, 406)
  }
  const contentType = request.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase()
  if (contentType !== 'application/json') return jsonResponse({ error: 'Content-Type must be application/json' }, 415)

  let id: RpcId | undefined
  let modern = request.headers.has('Mcp-Method') || request.headers.get('MCP-Protocol-Version') === MODERN_VERSION
  try {
    const body = asRecord(await readRpcBody(request))
    id = isRpcId(body?.id) ? body.id : undefined
    if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string' || !body.method || (Object.hasOwn(body, 'id') && id === undefined)) {
      throw new RpcError(-32600, 'Invalid JSON-RPC request', 400)
    }
    const method = body.method
    const params = body.params === undefined ? {} : asRecord(body.params)
    if (!params) throw invalidParams('JSON-RPC params must be an object', 400)
    const versionHeader = request.headers.get('MCP-Protocol-Version')
    modern ||= Boolean(versionHeader && !LEGACY_VERSIONS.includes(versionHeader))
      || Object.hasOwn(asRecord(params._meta) ?? {}, `${META_PREFIX}protocolVersion`)
      || method === 'server/discover'

    if (id === undefined) {
      if (!modern && ['notifications/initialized', 'notifications/cancelled'].includes(method)) {
        return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } })
      }
      throw new RpcError(-32600, 'Unsupported notification or missing request ID', 400)
    }
    if (modern) validateModernRequest(request, method, params)

    const value = await dispatch(request, method, params, options, modern)
    const result = modern ? {
      resultType: 'complete',
      ...value,
      _meta: { [`${META_PREFIX}serverInfo`]: SERVER_INFO },
    } : value
    return jsonResponse({ jsonrpc: '2.0', id, result })
  } catch (error) {
    return errorResponse(error instanceof RpcError ? error : new RpcError(-32603, 'Internal error', 200), id, !modern)
  }
}
