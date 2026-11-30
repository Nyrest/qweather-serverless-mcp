import { resolveTool } from '../shared/catalog'
import { parseEventLocation } from '../shared/event-location'
import { asRecord, HttpError } from './http'
import type { Env } from './http'
import { queryQweather, type QweatherCredential, type QweatherResult } from './qweather'

function readLocations(result: QweatherResult, field: 'location' | 'poi') {
  const { status, body } = result
  const values = body[field]
  if (body.code === 'no-such-location' || body.code === 'data-not-available' || body.code === '404' ||
    body.code === '204' || body.code === 204 || asRecord(body.metadata)?.zeroResult === true) return []
  if (status !== 200 || !Array.isArray(values)) return undefined

  return values.flatMap((value: unknown) => {
    const place = asRecord(value)
    if (!place) return []
    const { id, name, lon, lat, adm2, adm1, country } = place
    if (typeof id !== 'string' || !id || typeof name !== 'string' || !name.trim() ||
      (typeof lon !== 'string' && typeof lon !== 'number') || (typeof lat !== 'string' && typeof lat !== 'number')) return []
    const point = parseEventLocation(`${lon},${lat}`)
    if (!point) return []
    const areas = [adm2, adm1, country].flatMap(area => typeof area === 'string' && area.trim() ? [area.trim()] : [])
    const detail = [...new Set(areas)].filter(area => area !== name.trim()).join(' · ')
    const coordinate = point.map(value => value.toFixed(8).replace(/\.?0+$/u, '')).join(',')
    return [{ id, name: name.trim(), detail, coordinate }]
  })
}

function sourcesOf({ body }: QweatherResult) {
  return [asRecord(body.metadata)?.attributions, asRecord(body.refer)?.sources].flatMap(value =>
    Array.isArray(value) ? value.filter((item: unknown): item is string => typeof item === 'string' && Boolean(item.trim())) : [])
}

export async function searchLocations(env: Env, credentials: QweatherCredential[], params: URLSearchParams, signal: AbortSignal) {
  if (!credentials.length) throw new HttpError(503, 'Add a QWeather credential to search for locations.', 'location_search_unconfigured')
  const args = { location: params.get('q') ?? '', lang: params.get('lang')?.trim().toLowerCase(), limit: 6 }
  const cityRequest = resolveTool('search_cities', args)
  const scenicRequest = resolveTool('search_points_of_interest', { ...args, type: 'scenic' })
  const options = { credentials, signal }
  const [city, scenic] = await Promise.all([queryQweather(env, cityRequest, options), queryQweather(env, scenicRequest, options)])
  const cities = readLocations(city, 'location')
  const attractions = readLocations(scenic, 'poi')
  const locations = [...new Map([...(cities ?? []), ...(attractions ?? [])].map(location => [location.id, location])).values()]

  if (!locations.length && (!cities || !attractions)) {
    const status = city.status === 429 || scenic.status === 429 ? 429 : 502
    throw new HttpError(status, 'Location search is temporarily unavailable. Try again later.', 'location_search_failed')
  }

  const attributions = [...new Set([
    ...(cities?.length ? sourcesOf(city) : []),
    ...(attractions?.length ? sourcesOf(scenic) : []),
  ])]
  return { locations, ...(attributions.length ? { attributions } : {}) }
}
