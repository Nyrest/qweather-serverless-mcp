import { checkAdminPassword, hasAdminSession, tokenPolicy } from './admin'
import type { AccessPolicy } from './admin'
import { waitUntil } from 'cloudflare:workers'
import { pruneExpired } from './events'
import { digest, equalDigest, randomToken } from './crypto'
import { asRecord, bodyJson, HttpError, isLocal, json, limitAuth, readText, requireMethod, requireSameOrigin } from './http'
import type { Env } from './http'

const scope = 'mcp'
const accessSeconds = 3600
const refreshSeconds = 30 * 24 * 3600
const authMethods = ['none', 'client_secret_basic', 'client_secret_post']
const protectedMetadataPath = '/.well-known/oauth-protected-resource/mcp'
const fullAccess: AccessPolicy = { id: 'admin', apiAccess: true, mcpAccess: true, tools: null }

interface Client { id: string; name: string; redirect_uris: string; auth_method: string; secret_digest: string | null }
interface Authorization {
  clientId: string; clientName: string; redirectUri: string; challenge: string; state: string; resource: string
}

function origin(request: Request) { return new URL(request.url).origin }
function audience(request: Request) { return `${origin(request)}/mcp` }

export function oauthChallenge(request: Request, status: number, invalid = false) {
  const error = status === 403 ? ', error="insufficient_scope"' : invalid ? ', error="invalid_token"' : ''
  return json({ error: status === 403 ? 'MCP access is disabled for this credential.' : 'A valid access token is required.' }, status, {
    'WWW-Authenticate': `Bearer resource_metadata="${origin(request)}${protectedMetadataPath}", scope="${scope}"${error}`,
  })
}

export function readApiToken(request: Request) {
  const header = request.headers.get('authorization')
  const key = request.headers.get('x-api-key')
  if (header && key) throw new HttpError(400, 'Use one authentication header.')
  return key ?? header?.match(/^Bearer ([A-Za-z0-9_-]+)$/i)?.[1] ?? null
}

export async function authorizeMcp(env: Env, request: Request, value: string): Promise<(AccessPolicy & {
  tokenId: string | null; oauthGrant: string | null
}) | null> {
  if (value.startsWith('qw_')) {
    const policy = await tokenPolicy(env, request, value)
    return policy ? { ...policy, tokenId: policy.id, oauthGrant: null } : null
  }
  if (!/^qwo_[\w-]{43}$/.test(value) || !request.headers.has('authorization')) return null
  const row = await env.DB.prepare('SELECT token_id, grant_id FROM oauth_tokens WHERE digest = ? AND resource = ? AND expires_at > ?')
    .bind(await digest(value), audience(request), Date.now()).first<{ token_id: string | null; grant_id: string }>()
  if (!row) return null
  const policy = row.token_id ? await tokenPolicy(env, request, row.token_id, true) : fullAccess
  return policy ? { ...policy, tokenId: row.token_id, oauthGrant: row.grant_id } : null
}

function oauthError(error: string, description: string, status = 400) {
  return json({ error, error_description: description }, status, status === 401 ? { 'WWW-Authenticate': 'Basic realm="QWeather MCP"' } : undefined)
}

function validRedirect(value: string) {
  try {
    const url = new URL(value)
    if (url.hash || url.username || url.password || url.href.length > 2048 || /[\s\\]/.test(value) ||
      !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])$/i.test(url.hostname)) return false
    return url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  } catch { return false }
}

function redirects(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.length > 0 && value.length <= 10 && value.every(uri => typeof uri === 'string' && validRedirect(uri)) ? value : undefined
}

async function clientFor(env: Env, id: string): Promise<Client | null> {
  if (/^qwc_[\w-]{43}$/.test(id)) return env.DB.prepare('SELECT * FROM oauth_clients WHERE id = ?').bind(id).first<Client>()
  // Only fetch documents explicitly allowed by the deployment owner.
  if (!env.OAUTH_CLIENT_METADATA_URLS?.split(/\s*,\s*/).includes(id)) return null
  try {
    const url = new URL(id)
    if (url.protocol !== 'https:' || url.pathname === '/' || url.username || url.password || url.port || url.hash || !/[a-z]/i.test(url.hostname) || !url.hostname.includes('.')) return null
    const response = await fetch(url, { headers: { Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(5_000) })
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if (!response.ok || (contentType !== 'application/json' && contentType !== 'application/oauth-client-metadata+json')) return null
    const document = asRecord(JSON.parse(await readText(response, 16_384)))
    const allowed = redirects(document?.redirect_uris)
    const methods = document?.token_endpoint_auth_methods_supported
    const method = document?.token_endpoint_auth_method
    if (document?.client_id !== id || !allowed || (method !== undefined && method !== 'none') ||
      (methods !== undefined && (!Array.isArray(methods) || !methods.includes('none')))) return null
    return { id, name: typeof document.client_name === 'string' ? document.client_name.slice(0, 100) : url.hostname,
      redirect_uris: JSON.stringify(allowed), auth_method: 'none', secret_digest: null }
  } catch { return null }
}

async function register(request: Request, env: Env) {
  requireMethod(request, 'POST')
  await limitAuth(env, request, 'oauth-register')
  const payload = await bodyJson(request)
  const allowed = redirects(payload.redirect_uris)
  const method = payload.token_endpoint_auth_method ?? 'client_secret_basic'
  const grants = payload.grant_types ?? ['authorization_code']
  const responses = payload.response_types ?? ['code']
  if (!allowed) return oauthError('invalid_redirect_uri', 'Register at least one valid HTTPS or loopback redirect URI.')
  if (typeof method !== 'string' || !authMethods.includes(method) || !Array.isArray(grants) || !grants.includes('authorization_code') ||
    grants.some(value => value !== 'authorization_code' && value !== 'refresh_token') || !Array.isArray(responses) || responses.length !== 1 || responses[0] !== 'code') {
    return oauthError('invalid_client_metadata', 'Use authorization code, optional refresh tokens, and a supported client authentication method.')
  }
  const name = typeof payload.client_name === 'string' && payload.client_name.trim() ? payload.client_name.trim().slice(0, 100) : new URL(allowed[0]).hostname
  const id = `qwc_${randomToken()}`
  const secret = method === 'none' ? null : randomToken()
  await env.DB.prepare('INSERT INTO oauth_clients VALUES (?,?,?,?,?)').bind(id, name, JSON.stringify(allowed), method, secret ? await digest(secret) : null).run()
  return json({ client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    client_name: name, redirect_uris: allowed, token_endpoint_auth_method: method, grant_types: grants, response_types: ['code'], scope }, 201)
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)

const copy = {
  en: ['Authorize access', 'requests access to QWeather MCP.', 'Continue with your admin account for full access, or enter an access token to grant its MCP permissions.', 'Username', 'Password', 'Access token', 'Allow', 'Deny', 'Signed in as the administrator.', 'The credentials could not be verified.'],
  'zh-CN': ['授权访问', '请求访问 QWeather MCP。', '使用管理员账号授予完整权限，或输入访问令牌以授予该令牌的 MCP 权限。', '用户名', '密码', '访问令牌', '允许', '拒绝', '已使用管理员账号登录。', '无法验证所提供的凭据。'],
  'zh-TW': ['授權存取', '要求存取 QWeather MCP。', '使用管理員帳號授予完整權限，或輸入存取權杖以授予該權杖的 MCP 權限。', '使用者名稱', '密碼', '存取權杖', '允許', '拒絕', '已使用管理員帳號登入。', '無法驗證提供的憑證。'],
}

const consentMark = '<svg viewBox="0 0 40 40" width="44" height="44"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4b7bff"/><stop offset="1" stop-color="#1fc3ec"/></linearGradient></defs><rect width="40" height="40" rx="12" fill="url(#g)"/><circle cx="15" cy="15" r="5.2" fill="#ffd66b"/><path d="M13.5 30.5h14.2a5.3 5.3 0 0 0 .6-10.56 7.2 7.2 0 0 0-13.6 1.7 4.45 4.45 0 0 0-1.2 8.86z" fill="#fff"/></svg>'

const consentCss = `:root{color-scheme:light dark;--bg:light-dark(#eef3fb,#060a16);--ink:light-dark(#0e1a33,#e9eefb);--ink2:light-dark(#4a5a78,#a5b2cc);--line:light-dark(#0e1a3324,#ffffff21);--card:light-dark(#ffffffcc,#111a2ed9);--field:light-dark(#fff,#080c1a8c);--accent:light-dark(#3a66f5,#7c9cff);--bad:light-dark(#d23a4f,#ff8b99);--good:light-dark(#0b8a5f,#4ee0a6)}
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--ink);font:15px/1.55 "Inter","Segoe UI","PingFang SC","Microsoft YaHei UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.sky{position:fixed;inset:0;z-index:-1;overflow:hidden}.sky i{position:absolute;border-radius:50%;filter:blur(70px);opacity:.6;animation:d 26s ease-in-out infinite alternate}.sky i:first-child{width:60vmax;height:60vmax;left:-20vmax;top:-25vmax;background:light-dark(#a9c6ff,#23307a)}.sky i:last-child{width:46vmax;height:46vmax;right:-16vmax;bottom:-20vmax;background:light-dark(#a5ecf7,#0f4e63);animation-duration:32s}
@keyframes d{to{transform:translate(6vmax,5vmax) scale(1.08)}}@keyframes r{from{opacity:0;transform:translateY(12px) scale(.98)}}
main{width:min(440px,100%);padding:clamp(24px,5vw,36px);border-radius:28px;background:var(--card);border:1px solid var(--line);backdrop-filter:saturate(170%) blur(22px);box-shadow:0 30px 80px -20px light-dark(#14286e59,#000b);animation:r .6s cubic-bezier(.2,.8,.2,1)}
.mark{filter:drop-shadow(0 8px 16px #2864ff59);margin-bottom:16px}.eyebrow{color:var(--accent);font-size:.72rem;font-weight:700;letter-spacing:.09em;text-transform:uppercase}h1{margin:4px 0 16px;font-size:1.7rem;letter-spacing:-.03em;line-height:1.15}
.client{display:flex;gap:12px;align-items:flex-start;padding:12px;border-radius:14px;background:light-dark(#0e1a330a,#ffffff0d);border:1px solid var(--line)}.client small{display:block;color:var(--ink2);font-size:.78rem;overflow-wrap:anywhere;margin-top:2px;font-family:ui-monospace,Consolas,monospace}
.avatar{flex:none;display:grid;place-items:center;width:38px;height:38px;border-radius:12px;color:#fff;font-weight:750;background:linear-gradient(135deg,#7457f5,#3a66f5)}
.help{color:var(--ink2);font-size:.9rem;margin:16px 0}.alert{padding:10px 12px;border-radius:12px;color:var(--bad);background:color-mix(in oklab,var(--bad) 10%,transparent);border:1px solid color-mix(in oklab,var(--bad) 25%,transparent);font-size:.88rem}.ok{color:var(--good);font-weight:600}
label{display:grid;gap:6px;margin:12px 0;font-weight:600;font-size:.86rem}input{width:100%;min-height:44px;padding:10px 13px;border-radius:12px;border:1px solid var(--line);background:var(--field);color:var(--ink);font:inherit;outline:0;transition:border-color .15s,box-shadow .2s}input:focus{border-color:var(--accent);box-shadow:0 0 0 4px color-mix(in oklab,var(--accent) 16%,transparent)}
.or{display:flex;align-items:center;gap:10px;color:var(--ink2);font-size:.75rem;text-transform:uppercase;letter-spacing:.08em;margin:16px 0 4px}.or::before,.or::after{content:"";flex:1;height:1px;background:var(--line)}
.actions{display:grid;grid-template-columns:1fr 1.4fr;gap:10px;margin-top:20px}button{min-height:46px;border-radius:13px;font:inherit;font-weight:650;cursor:pointer;border:1px solid var(--line);background:transparent;color:var(--ink);transition:transform .15s,filter .15s}button:hover{transform:translateY(-1px)}button:active{transform:scale(.98)}
button[value=deny]{order:-1}button[value=allow]{border:0;color:#fff;background:linear-gradient(135deg,#3a66f5,#2a9fe6);box-shadow:0 8px 20px -8px #3a66f5}button[value=allow]:hover{filter:brightness(1.07)}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}`

function consent(request: Request, pending: string, authorization: Authorization, session: boolean, retry = false) {
  const language = request.headers.get('accept-language')?.split(',')[0].toLowerCase() ?? ''
  const locale = /^zh-(tw|hk|mo|hant)/.test(language) ? 'zh-TW' : language.startsWith('zh') ? 'zh-CN' : 'en'
  const [title, wants, help, username, password, key, allow, deny, signedIn, error] = copy[locale]
  const document = `<!doctype html><html lang="${locale}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · QWeather MCP</title>
  <style>${consentCss}</style>
  <div class="sky" aria-hidden="true"><i></i><i></i></div>
  <main><div class="mark" aria-hidden="true">${consentMark}</div><span class="eyebrow">QWeather MCP</span><h1>${title}</h1>
  <div class="client"><span class="avatar">${escapeHtml(authorization.clientName.slice(0, 1).toUpperCase())}</span><div><strong>${escapeHtml(authorization.clientName)}</strong> ${wants}<small>${escapeHtml(authorization.redirectUri)}</small></div></div>
  <p class="help">${help}</p>
  ${retry ? `<p class="alert" role="alert">${error}</p>` : ''}<form action="/oauth/authorize" method="post"><input type="hidden" name="pending" value="${pending}">
  ${session ? `<p class="ok">${signedIn}</p>` : `<label>${username}<input name="username" autocomplete="username" maxlength="80"></label><label>${password}<input name="password" type="password" autocomplete="current-password" maxlength="256"></label><div class="or"><span>or</span></div>`}
  <label>${key}<input name="access_token" type="password" autocomplete="off" maxlength="48" placeholder="qw_…"></label>
  <div class="actions"><button name="decision" value="allow">${allow}</button><button name="decision" value="deny">${deny}</button></div></form></main></html>`
  // A no-referrer policy would give the same-origin form submission an opaque Origin.
  return new Response(document, { status: retry ? 401 : 200, headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${new URL(authorization.redirectUri).origin}; frame-ancestors 'none'; base-uri 'none'`,
  } })
}

function callback(request: Request, authorization: Authorization, key: string, value: string) {
  const url = new URL(authorization.redirectUri)
  url.searchParams.delete('code')
  url.searchParams.delete('error')
  url.searchParams.set(key, value)
  url.searchParams.set('iss', origin(request))
  if (authorization.state) url.searchParams.set('state', authorization.state)
  return new Response(null, { status: 303, headers: { Location: url.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
}

async function form(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/x-www-form-urlencoded') {
    throw new HttpError(415, 'Expected application/x-www-form-urlencoded.')
  }
  const params = new URLSearchParams(await readText(request, 10_000))
  if ([...params.keys()].some(key => params.getAll(key).length !== 1)) throw new HttpError(400, 'Duplicate form parameters.')
  return params
}

async function authorize(request: Request, env: Env) {
  requireMethod(request, 'GET', 'POST')
  if (request.method === 'GET') {
    await limitAuth(env, request, 'oauth-authorize')
    const params = new URL(request.url).searchParams
    if ([...params.keys()].some(key => params.getAll(key).length !== 1)) return oauthError('invalid_request', 'Duplicate authorization parameters.')
    const client = await clientFor(env, params.get('client_id') ?? '')
    const redirectUri = params.get('redirect_uri') ?? ''
    if (!client || !(JSON.parse(client.redirect_uris) as string[]).includes(redirectUri)) return oauthError('invalid_request', 'Unknown client or redirect URI.')
    const resource = params.get('resource') ?? audience(request)
    const challenge = params.get('code_challenge') ?? ''
    const state = params.get('state') ?? ''
    const authorization = { clientId: client.id, clientName: client.name, redirectUri, challenge, state, resource }
    if (state.length > 2048 || params.get('response_type') !== 'code' || params.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(challenge)) {
      return callback(request, authorization, 'error', 'invalid_request')
    }
    if (resource !== audience(request)) return callback(request, authorization, 'error', 'invalid_target')
    if (params.get('scope') && params.get('scope') !== scope) return callback(request, authorization, 'error', 'invalid_scope')
    waitUntil(pruneExpired(env))
    const pending = randomToken()
    const [session] = await Promise.all([hasAdminSession(env, request), env.DB.prepare('INSERT INTO oauth_pending VALUES (?,?,?)')
      .bind(await digest(pending), Date.now() + 600_000, JSON.stringify(authorization)).run()])
    return consent(request, pending, authorization, session)
  }
  requireSameOrigin(request)
  if (request.headers.get('origin') !== origin(request) && !isLocal(request)) throw new HttpError(403, 'Authorization form origin mismatch.')
  await limitAuth(env, request, 'oauth-consent')
  const params = await form(request)
  const pending = params.get('pending') ?? ''
  const row = await env.DB.prepare('SELECT request_json FROM oauth_pending WHERE id = ? AND expires_at > ?')
    .bind(await digest(pending), Date.now()).first<{ request_json: string }>()
  if (!row) return oauthError('invalid_request', 'The authorization request expired. Start again from your MCP client.')
  const authorization = JSON.parse(row.request_json) as Authorization
  const decision = params.get('decision')
  if (decision === 'deny') {
    await env.DB.prepare('DELETE FROM oauth_pending WHERE id = ?').bind(await digest(pending)).run()
    return callback(request, authorization, 'error', 'access_denied')
  }
  if (decision !== 'allow' || authorization.resource !== audience(request)) return oauthError('invalid_request', 'Invalid authorization decision.')
  const supplied = params.get('access_token') ?? ''
  const session = await hasAdminSession(env, request)
  const username = params.get('username')?.trim() ?? ''
  const password = params.get('password') ?? ''
  const adminApproved = !supplied && (session || (username.length > 0 && username.length <= 80 && password.length <= 256 &&
    await checkAdminPassword(env, username, password)))
  const policy = supplied ? await tokenPolicy(env, request, supplied) : adminApproved ? fullAccess : null
  if (!policy?.mcpAccess) return consent(request, pending, authorization, session, true)
  const code = randomToken()
  const pendingDigest = await digest(pending)
  const now = Date.now()
  const [insert] = await env.DB.batch([
    env.DB.prepare('INSERT INTO oauth_codes SELECT ?, ?, ?, ?, ?, ?, ? FROM oauth_pending WHERE id = ? AND expires_at > ?')
      .bind(await digest(code), now + 120_000, authorization.clientId, authorization.redirectUri, authorization.challenge, authorization.resource,
        policy.id === 'admin' ? null : policy.id, pendingDigest, now),
    env.DB.prepare('DELETE FROM oauth_pending WHERE id = ?').bind(pendingDigest),
  ])
  return insert.meta.changes ? callback(request, authorization, 'code', code) : oauthError('invalid_request', 'The authorization request expired.')
}

async function authenticateClient(request: Request, env: Env, params: URLSearchParams) {
  let id = params.get('client_id') ?? ''
  let secret = params.get('client_secret') ?? ''
  let method = params.has('client_secret') ? 'client_secret_post' : 'none'
  const header = request.headers.get('authorization')
  if (header) {
    const encoded = header.match(/^Basic ([A-Za-z0-9+/=]+)$/i)?.[1]
    if (!encoded || params.has('client_secret')) return null
    try {
      const [basicId, basicSecret, extra] = atob(encoded).split(':')
      if (!basicId || !basicSecret || extra !== undefined) return null
      const decodedId = decodeURIComponent(basicId.replace(/\+/g, ' '))
      if (id && id !== decodedId) return null
      id = decodedId
      secret = decodeURIComponent(basicSecret.replace(/\+/g, ' '))
      method = 'client_secret_basic'
    } catch { return null }
  }
  const client = await clientFor(env, id)
  if (!client || method !== client.auth_method || (client.secret_digest && !equalDigest(await digest(secret), client.secret_digest))) return null
  return client
}

async function token(request: Request, env: Env, revoke = false) {
  requireMethod(request, 'POST')
  await limitAuth(env, request, revoke ? 'oauth-revoke' : 'oauth-token')
  waitUntil(pruneExpired(env))
  const params = await form(request)
  const client = await authenticateClient(request, env, params)
  if (!client) return oauthError('invalid_client', 'OAuth client authentication failed.', 401)
  if (revoke) {
    const value = await digest(params.get('token') ?? '')
    await env.DB.prepare('DELETE FROM oauth_tokens WHERE client_id = ? AND (digest = ? OR refresh_digest = ?)').bind(client.id, value, value).run()
    return json({})
  }
  const resource = params.get('resource') ?? audience(request)
  if (resource !== audience(request)) return oauthError('invalid_target', 'This authorization server only issues tokens for its MCP endpoint.')
  if (params.get('scope') && params.get('scope') !== scope) return oauthError('invalid_scope', 'The supported scope is mcp.')
  const access = `qwo_${randomToken()}`
  const refresh = `qwr_${randomToken()}`
  const [accessHash, refreshHash] = await Promise.all([digest(access), digest(refresh)])
  const now = Date.now()
  let changes = 0
  if (params.get('grant_type') === 'authorization_code') {
    const verifier = params.get('code_verifier') ?? ''
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return oauthError('invalid_grant', 'A valid PKCE verifier is required.')
    const match = 'digest = ? AND client_id = ? AND redirect_uri = ? AND challenge = ? AND resource = ? AND expires_at > ?'
    const constraints = [await digest(params.get('code') ?? ''), client.id, params.get('redirect_uri') ?? '', await digest(verifier), resource, now]
    const [insert] = await env.DB.batch([
      env.DB.prepare(`INSERT INTO oauth_tokens (digest, refresh_digest, expires_at, refresh_expires_at, client_id, resource, token_id, grant_id)
        SELECT ?, ?, ?, ?, client_id, resource, token_id, ? FROM oauth_codes WHERE ${match}`)
        .bind(accessHash, refreshHash, now + accessSeconds * 1000, now + refreshSeconds * 1000, crypto.randomUUID(), ...constraints),
      env.DB.prepare(`DELETE FROM oauth_codes WHERE ${match}`).bind(...constraints),
    ])
    changes = insert.meta.changes
  } else if (params.get('grant_type') === 'refresh_token') {
    const previous = await digest(params.get('refresh_token') ?? '')
    const match = 'refresh_digest = ? AND client_id = ? AND resource = ? AND refresh_expires_at > ?'
    const constraints = [previous, client.id, resource, now]
    const [, , update] = await env.DB.batch([
      env.DB.prepare(`DELETE FROM oauth_tokens WHERE client_id = ? AND resource = ? AND grant_id =
        (SELECT grant_id FROM oauth_used_refresh WHERE refresh_digest = ?)`).bind(client.id, resource, previous),
      env.DB.prepare(`INSERT INTO oauth_used_refresh SELECT refresh_digest, grant_id FROM oauth_tokens WHERE ${match}`).bind(...constraints),
      env.DB.prepare(`UPDATE oauth_tokens SET digest = ?, refresh_digest = ?, expires_at = MIN(?, refresh_expires_at) WHERE ${match}`)
        .bind(accessHash, refreshHash, now + accessSeconds * 1000, ...constraints),
    ])
    changes = update.meta.changes
  } else return oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token.')
  return changes ? json({ access_token: access, refresh_token: refresh, expires_in: accessSeconds, token_type: 'Bearer', scope })
    : oauthError('invalid_grant', 'The authorization code or refresh token is invalid, expired, or already used.')
}

export async function handleOAuth(request: Request, env: Env, path: string) {
  if (path === protectedMetadataPath || path === '/.well-known/oauth-protected-resource') {
    requireMethod(request, 'GET')
    return json({ resource: audience(request), authorization_servers: [origin(request)], bearer_methods_supported: ['header'], scopes_supported: [scope], resource_name: 'QWeather MCP' })
  }
  if (path === '/.well-known/oauth-authorization-server') {
    requireMethod(request, 'GET')
    const issuer = origin(request)
    return json({ issuer, authorization_endpoint: `${issuer}/oauth/authorize`, token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`, revocation_endpoint: `${issuer}/oauth/revoke`, scopes_supported: [scope],
      response_types_supported: ['code'], response_modes_supported: ['query'], grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: authMethods, revocation_endpoint_auth_methods_supported: authMethods,
      code_challenge_methods_supported: ['S256'], authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: Boolean(env.OAUTH_CLIENT_METADATA_URLS),
    })
  }
  try {
    if (path === '/oauth/register') return await register(request, env)
    if (path === '/oauth/authorize') return await authorize(request, env)
    if (path === '/oauth/token' || path === '/oauth/revoke') return await token(request, env, path === '/oauth/revoke')
  } catch (error) {
    if (error instanceof HttpError) return oauthError('invalid_request', error.message, error.status)
    throw error
  }
  return json({ error: 'Endpoint not found.' }, 404)
}
