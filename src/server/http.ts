export interface Env {
  DB: D1Database
  CACHE: KVNamespace
  AUTH_LIMIT: RateLimit
  REQUEST_LIMIT: RateLimit
  SCHEDULER: DurableObjectNamespace<import('./scheduler').EventScheduler>
  SETUP_KEY?: string
  DATA_ENCRYPTION_KEY?: string
  OAUTH_CLIENT_METADATA_URLS?: string
  DOTS_WEBHOOK_ORIGINS?: string
}

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message)
  }
}

export function json(data: unknown, status = 200, headers?: HeadersInit) {
  const responseHeaders = new Headers(headers)
  if (!responseHeaders.has('Cache-Control')) responseHeaders.set('Cache-Control', 'no-store')
  responseHeaders.set('X-Content-Type-Options', 'nosniff')
  return Response.json(data, { status, headers: responseHeaders })
}

export function requireMethod(request: Request, ...methods: string[]) {
  if (!methods.includes(request.method)) throw new HttpError(405, 'Method not allowed.')
}

export function requireSameOrigin(request: Request) {
  const origin = request.headers.get('origin')
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
    throw new HttpError(403, 'Cross-origin request denied.')
  }
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

export async function readText(message: Request | Response, maxBytes = 32_768) {
  const reader = message.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let result = ''
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return result + decoder.decode()
      size += value.byteLength
      if (size > maxBytes) throw new HttpError(413, 'Request body is too large.')
      result += decoder.decode(value, { stream: true })
    }
  } finally {
    void reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

export async function bodyJson(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'Expected application/json.')
  }
  const raw = await readText(request)
  try {
    const body = asRecord(JSON.parse(raw))
    if (body) return body
  } catch { /* Report malformed JSON below. */ }
  throw new HttpError(400, 'Expected a JSON object.')
}

export function isLocal(request: Request) {
  const { hostname } = new URL(request.url)
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

export function requestIp(request: Request) {
  return request.headers.get('CF-Connecting-IP') ?? (isLocal(request) ? '127.0.0.1' : '')
}

export async function limitAuth(env: Env, request: Request, action: string) {
  if (!(await env.AUTH_LIMIT.limit({ key: `${new URL(request.url).hostname}:${action}:${requestIp(request)}` })).success) {
    throw new HttpError(429, 'Too many requests. Try again in a minute.', 'rate_limited')
  }
}
