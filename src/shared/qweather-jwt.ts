export interface QweatherJwtCredential {
  credentialId?: string
  developerId?: string
  projectId?: string
  privateKey?: string
}

export function qweatherBase64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '')
}

export async function importQweatherPrivateKey(pem: string) {
  const match = /^-----BEGIN PRIVATE KEY-----([a-zA-Z0-9+/=\s]+)-----END PRIVATE KEY-----$/u.exec(pem.trim())
  if (!match) throw new Error('An Ed25519 PKCS#8 PEM private key is required.')
  const bytes = Uint8Array.from(atob(match[1]!.replace(/\s/gu, '')), (character) => character.charCodeAt(0))
  return crypto.subtle.importKey('pkcs8', bytes, 'Ed25519', false, ['sign'])
}

export async function createQweatherJwt(credential: QweatherJwtCredential) {
  const { credentialId, developerId, projectId, privateKey } = credential
  if (!credentialId || !developerId || !projectId || !privateKey) throw new Error('Incomplete QWeather JWT credential.')
  const key = await importQweatherPrivateKey(privateKey)
  const now = Math.floor(Date.now() / 1000)
  const encoder = new TextEncoder()
  const header = qweatherBase64Url(encoder.encode(JSON.stringify({ alg: 'EdDSA', kid: credentialId })))
  const payload = qweatherBase64Url(encoder.encode(JSON.stringify({ iss: developerId, sub: projectId, iat: now - 30, exp: now + 540 })))
  const signingInput = `${header}.${payload}`
  const signature = await crypto.subtle.sign('Ed25519', key, encoder.encode(signingInput))
  return `${signingInput}.${qweatherBase64Url(new Uint8Array(signature))}`
}
