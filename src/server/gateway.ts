import { env as bindings, waitUntil } from 'cloudflare:workers'
import { RequestValidationError, resolveProxy, resolveTool } from '../shared/catalog'
import { getSettings, poolCredentials, tokenPolicy } from './admin'
import { pollWeatherEvents } from './events'
import { HttpError, json, requestIp, requireMethod } from './http'
import type { Env } from './http'
import { handleMcp } from './mcp'
import { McpToolError } from './mcp-tools'
import { authorizeMcp, oauthChallenge, readApiToken } from './oauth'
import { queryQweather } from './qweather'
import { subscribeWeatherWebhook, unsubscribeWeatherWebhook, webhookEnabled } from './weather-webhooks'

export function endpoint(handler: (request: Request, env: Env, path: string) => Promise<Response>) {
  return async ({ request }: { request: Request }) => {
    try {
      return await handler(request, bindings as Env, new URL(request.url).pathname)
    } catch (error) {
      if (error instanceof HttpError || error instanceof RequestValidationError) {
        return json({ error: error.message, code: error instanceof HttpError ? error.code : undefined }, error.status,
          error.status === 429 ? { 'Retry-After': '60' } : undefined)
      }
      console.error('Gateway request failed.', error instanceof Error ? error.name : 'UnknownError')
      return json({ error: 'The gateway is temporarily unavailable.' }, 500)
    }
  }
}

async function limitRequests(request: Request, env: Env, id: string) {
  if (!(await env.REQUEST_LIMIT.limit({ key: `${new URL(request.url).hostname}:${id}` })).success) throw new HttpError(429, 'Request limit reached. Try again in a minute.')
}

export async function mcp(request: Request, env: Env) {
  const origin = request.headers.get('Origin')
  if (origin !== null && origin !== new URL(request.url).origin) return json({ error: 'Invalid MCP request origin.' }, 403)
  const key = readApiToken(request)
  if (!key) return oauthChallenge(request, 401)
  const policy = await authorizeMcp(env, request, key)
  if (!policy) return oauthChallenge(request, 401, true)
  if (!policy.mcpAccess) return oauthChallenge(request, 403)
  await limitRequests(request, env, policy.id)
  const settings = await getSettings(env)
  const resource = new URL('/mcp', request.url).href
  const owner = { principal: JSON.stringify([resource, policy.id, policy.oauthGrant]), resource,
    tokenId: policy.tokenId, oauthGrant: policy.oauthGrant, sourceIp: requestIp(request) }
  return handleMcp(request, {
    allowedTools: policy.tools,
    cacheEnabled: settings.cacheEnabled,
    events: settings.eventsEnabled ? input => pollWeatherEvents(env, policy.id, settings.eventLocations, settings.eventInterval, input) : undefined,
    webhook: settings.eventsEnabled && settings.eventLocations.length > 0 && webhookEnabled(env) ? {
      locations: settings.eventLocations,
      subscribe: (location, url, secret, ttlMs) => subscribeWeatherWebhook(env, owner, location, url, secret, ttlMs),
      unsubscribe: (location, url) => unsubscribeWeatherWebhook(env, owner, location, url),
    } : undefined,
    callTool: async (name, args, signal) => {
      const resolved = resolveTool(name, args)
      const result = await queryQweather(env, resolved, {
        credentials: await poolCredentials(env), cacheEnabled: settings.cacheEnabled, signal,
        waitUntil,
      })
      if (result.status >= 400) {
        const upstream = [result.body.detail, result.body.error, result.body.title].find(value => typeof value === 'string')
        const retry = result.retryAfter ? ` Retry after ${result.retryAfter} seconds.` : ''
        throw new McpToolError(`${upstream ?? `QWeather request failed (${result.status}).`}${retry}`)
      }
      return result.body
    },
  })
}

export async function proxy(request: Request, env: Env, path: string) {
  requireMethod(request, 'GET', 'HEAD')
  const key = readApiToken(request)
  const policy = key ? await tokenPolicy(env, request, key) : null
  if (!policy) return json({ error: 'A valid API access token is required.' }, 401, { 'WWW-Authenticate': 'Bearer' })
  if (!policy.apiAccess) throw new HttpError(403, 'API access is disabled for this token.')
  await limitRequests(request, env, policy.id)
  const settings = await getSettings(env)
  const result = await queryQweather(env, resolveProxy(path.slice('/api'.length), new URL(request.url).searchParams), {
    credentials: await poolCredentials(env), cacheEnabled: settings.cacheEnabled, signal: request.signal,
    waitUntil,
  })
  const headers = new Headers({ Vary: 'Authorization, X-API-Key', 'X-QWeather-Cache': result.cacheHit ? 'HIT' : 'MISS' })
  if (result.ttl > 0 && settings.cacheEnabled && result.status === 200) headers.set('Cache-Control', `private, max-age=${result.ttl}`)
  if (result.retryAfter) headers.set('Retry-After', String(result.retryAfter))
  const response = json(result.body, result.status, headers)
  return request.method === 'HEAD' ? new Response(null, response) : response
}
