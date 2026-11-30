import { messages, type Copy } from './i18n'

export type Status = {
  initialized: boolean
  authenticated: boolean
  username?: string
  setupKeyRequired: boolean
}

export type Credential = {
  id: string
  name: string
  kind: 'api-key' | 'jwt'
  host: string
  developerId?: string
  projectId?: string
  credentialId?: string
}

export type AccessToken = {
  id: string
  name: string
  prefix: string
  apiAccess: boolean
  mcpAccess: boolean
  tools: string[] | null
  ipWhitelist: string[]
  enabled: boolean
  createdAt: string
}

export type Settings = {
  cacheEnabled: boolean
  eventsEnabled: boolean
  eventLocations: string[]
  eventInterval: number
  eventAnchor: number
  eventTimezone: string
}

export type ScheduleStatus = {
  nextRunAt: number | null
  lastRun: { at: number; ok: boolean; durationMs: number; error?: string; locations?: number; failures?: number; inserted?: number; skipped?: string } | null
}

export type ToolInfo = { name: string; title: string; description: string; category: string }
export type ApiInfo = { id: string; title: string; category: string; path: string; docs: string }

export type Config = {
  credentials: Credential[]
  tokens: AccessToken[]
  settings: Settings
  schedule: ScheduleStatus | null
  tools: ToolInfo[]
  apis: ApiInfo[]
}

export class RequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message)
  }
}

export async function request<T = unknown>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method,
    signal,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    credentials: 'same-origin',
  })
  if (!response.ok) {
    const problem = await response.json().catch(() => null) as { error?: unknown; code?: unknown } | null
    throw new RequestError(
      typeof problem?.error === 'string' ? problem.error : '',
      response.status,
      typeof problem?.code === 'string' ? problem.code : undefined,
    )
  }
  return response.json() as Promise<T>
}

export function requestMessage(error: unknown, t: Copy) {
  if (!(error instanceof RequestError)) return t.genericError
  if (error.code && Object.hasOwn(t.errors, error.code)) return t.errors[error.code as keyof Copy['errors']]
  if (error.status === 401) return t.errors.session_expired
  if (t === messages.en && error.message) return error.message
  if (error.status === 400) return t.errors.invalid_input
  return t.genericError
}

export function nonEmptyLines(value: string) {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
}

function pem(bytes: ArrayBuffer, label: string) {
  const base64 = btoa(String.fromCharCode(...new Uint8Array(bytes)))
  const lines = base64.match(/.{1,64}/g) ?? []
  return [`-----BEGIN ${label}-----`, ...lines, `-----END ${label}-----`, ''].join('\n')
}

export async function generateEd25519() {
  const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']) as CryptoKeyPair
  const [spki, pkcs8] = await Promise.all([
    crypto.subtle.exportKey('spki', keys.publicKey),
    crypto.subtle.exportKey('pkcs8', keys.privateKey),
  ])
  return { publicKey: pem(spki, 'PUBLIC KEY'), privateKey: pem(pkcs8, 'PRIVATE KEY') }
}

export function downloadPem(value: string, filename: string) {
  const uri = URL.createObjectURL(new Blob([value], { type: 'application/x-pem-file' }))
  const element = document.createElement('a')
  element.href = uri
  element.download = filename
  element.click()
  setTimeout(() => URL.revokeObjectURL(uri), 1000)
}
