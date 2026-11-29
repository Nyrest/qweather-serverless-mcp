import type { Env } from './http'

export const utf8 = new TextEncoder()
const localKey = 'local development credential encryption: configure a Worker secret for deployments'

export function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64url(input: string) {
  return Uint8Array.from(atob(input.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))
}

export function randomToken() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)))
}

export async function digest(value: string) {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(value))))
}

export function equalDigest(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index++) diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return diff === 0
}

export async function passwordHash(password: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', salt: fromBase64url(salt), iterations: 100_000, hash: 'SHA-256',
  }, key, 256)
  return base64url(new Uint8Array(bits))
}

async function storageKey(env: Env) {
  const key = await crypto.subtle.importKey('raw', utf8.encode(env.DATA_ENCRYPTION_KEY ?? env.SETUP_KEY ?? localKey), 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: utf8.encode('qweather-mcp:v1'), info: utf8.encode('upstream credentials'),
  }, key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function seal(env: Env, id: string, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(id) }, await storageKey(env), utf8.encode(value))
  return `${base64url(iv)}.${base64url(new Uint8Array(ciphertext))}`
}

export async function unseal(env: Env, id: string, value: string) {
  const [iv, ciphertext] = value.split('.')
  return new TextDecoder().decode(await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: fromBase64url(iv), additionalData: utf8.encode(id),
  }, await storageKey(env), fromBase64url(ciphertext)))
}

export async function signCursor(env: Env, value: string) {
  const key = await crypto.subtle.importKey('raw', utf8.encode(env.DATA_ENCRYPTION_KEY ?? env.SETUP_KEY ?? localKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8.encode(`events:v1:${value}`))))
}
