type Scalar = string | number | boolean

export interface JsonSchema {
  type: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean'
  description?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  additionalProperties?: boolean
  items?: JsonSchema
  enum?: readonly Scalar[]
  pattern?: string
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
  minItems?: number
  maxItems?: number
  uniqueItems?: boolean
  default?: Scalar
  examples?: Scalar[]
}

type Category = 'geoapi' | 'weather' | 'minutely' | 'warning' | 'indices'
  | 'air-quality' | 'time-machine' | 'tropical-cyclone' | 'ocean' | 'solar-radiation' | 'astronomy'

interface Parameter {
  schema: JsonSchema
  required?: boolean
  wireName?: string
  pathSuffix?: string
  validate?: (value: string) => string | undefined
}

type Parameters = Record<string, Parameter>

export interface ApiEndpoint {
  id: string
  title: string
  category: Category
  path: string
  docs: string
  ttl: number
  parameters: Parameters
  coordinatePath?: boolean
  forecastBoundary?: 'day' | 'hour'
}

export interface ToolDefinition {
  name: string
  title: string
  description: string
  category: Category
  inputSchema: JsonSchema & { type: 'object' }
  outputSchema: JsonSchema & { type: 'object' }
  annotations: {
    title: string
    readOnlyHint: true
    destructiveHint: false
    idempotentHint: true
    openWorldHint: true
  }
}

export interface ResolvedRequest {
  endpoint: ApiEndpoint
  path: string
  query: URLSearchParams
}

export class RequestValidationError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'RequestValidationError'
    this.status = status
  }
}

const coordinatePattern = /^(-?\d{1,3}(?:\.\d+)?),\s*(-?\d{1,2}(?:\.\d+)?)$/u
const locationIdPattern = /^[a-z0-9]+$/iu

function decimalCoordinate(value: number) {
  return String(Number(value.toFixed(2)))
}

function coordinates(value: string) {
  const match = coordinatePattern.exec(value)
  if (!match) return
  const longitude = Number(match[1])
  const latitude = Number(match[2])
  if (Math.abs(longitude) > 180 || Math.abs(latitude) > 90) return
  return [decimalCoordinate(longitude), decimalCoordinate(latitude)] as const
}

function coordinateValue(value: string) {
  return coordinates(value)?.join(',')
}

function calendarDate(value: string) {
  const iso = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
  const date = new Date(`${iso}T00:00:00Z`)
  if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso) return value
}

function stringParameter(description: string, required = false, schema: Partial<JsonSchema> = {}): Parameter {
  return {
    schema: { type: 'string', description, minLength: 1, maxLength: 160, ...schema },
    required,
  }
}

function integerParameter(description: string, minimum: number, maximum: number, defaultValue?: number): Parameter {
  return { schema: { type: 'integer', description, minimum, maximum, default: defaultValue } }
}

function pathPeriod(description: string, values: number[], pathSuffix: string, defaultValue: number): Parameter {
  return {
    schema: { type: 'integer', description, enum: values, default: defaultValue },
    pathSuffix,
  }
}

function dateParameter(description: string): Parameter {
  return {
    ...stringParameter(description, true, { maxLength: 8, pattern: '^\\d{8}$', examples: ['20261201'] }),
    validate: calendarDate,
  }
}

function arrayParameter(description: string, items: JsonSchema, maxItems: number, required = false): Parameter {
  return { schema: { type: 'array', description, items, minItems: 1, maxItems, uniqueItems: true }, required }
}

const language = stringParameter(
  'QWeather language code for localized fields, for example en, zh-hans, or zh-hant. Defaults to the local language.',
  false,
  { maxLength: 15, pattern: '^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$' },
)
const localTime: Parameter = {
  schema: { type: 'boolean', description: 'Return timestamps in the location’s local time. Defaults to UTC.', default: false },
}
const unit = stringParameter(
  'Unit system: m for metric or i for imperial where the data has an imperial equivalent.',
  false,
  { enum: ['m', 'i'], default: 'm' },
)
const searchLocation = stringParameter(
  'Place name, LocationID, or longitude,latitude for reverse lookup. Prefer specific city and region names.',
  true,
  { examples: ['Singapore', '116.41,39.92'] },
)
const coordinateLocation: Parameter = {
  ...stringParameter(
    'Decimal longitude,latitude, in that order. Use search_cities when only a place name is available.',
    true,
    { maxLength: 40, pattern: coordinatePattern.source, examples: ['103.85,1.29'] },
  ),
  validate: coordinateValue,
}
const locationId: Parameter = {
  ...stringParameter('QWeather LocationID from search_cities, for example 101010100.', true, {
    maxLength: 32, pattern: locationIdPattern.source,
  }),
  validate: (value) => locationIdPattern.test(value) ? value : undefined,
}
const cityOrCoordinates: Parameter = {
  ...stringParameter('A QWeather LocationID from search_cities or decimal longitude,latitude.', true, {
    maxLength: 40, examples: ['101010100', '103.85,1.29'],
  }),
  validate: (value) => locationIdPattern.test(value) ? value : coordinateValue(value),
}
const range = stringParameter('Restrict the search to an ISO 3166-1 alpha-2 country or territory code.', false, {
  maxLength: 2, pattern: '^[a-zA-Z]{2}$', examples: ['CN', 'SG'],
})
const resultLimit = { ...integerParameter('Maximum results to return.', 1, 20, 10), wireName: 'number' }
const poiType = stringParameter('Point of interest type. Use scenic for attractions or TSTA for tide stations.', true, {
  enum: ['scenic', 'TSTA'],
})
const stormId = stringParameter('Storm ID from list_tropical_cyclones.', true, {
  maxLength: 32, pattern: '^[a-zA-Z0-9_-]+$', examples: ['NP_2018'],
})
const astronomicalDate = dateParameter('Local date in YYYYMMDD format, from today through the next 60 days.')
const dataArray: JsonSchema = { type: 'array', items: { type: 'object', additionalProperties: true } }
const openObject: JsonSchema = { type: 'object', additionalProperties: true }
const textValue: JsonSchema = { type: 'string' }
const places: JsonSchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'QWeather LocationID for tools that accept a city or station ID.' },
      name: textValue,
      lat: { type: 'string', description: 'Decimal latitude.' },
      lon: { type: 'string', description: 'Decimal longitude. Pass longitude before latitude to weather tools.' },
      adm1: textValue,
      adm2: textValue,
      country: textValue,
      tz: { type: 'string', description: 'IANA time zone, when available.' },
      utcOffset: textValue,
    },
    additionalProperties: true,
  },
}
const metadata: JsonSchema = {
  type: 'object',
  properties: {
    tag: { type: 'string', description: 'QWeather data batch identifier.' },
    zeroResult: { type: 'boolean', description: 'True when the request succeeded and there is no applicable data.' },
    attributions: {
      type: 'array',
      description: 'Display all QWeather attribution entries with the data.',
      items: textValue,
    },
  },
  additionalProperties: true,
}

interface Definition {
  id: string
  title: string
  category: Category
  description: string
  path: string
  doc: string
  ttl: number
  parameters: Parameters
  output: Record<string, JsonSchema>
  coordinatePath?: boolean
  forecastBoundary?: 'day' | 'hour'
}

const definitions: Definition[] = [
  {
    id: 'search_cities', title: 'Find cities', category: 'geoapi',
    description: 'Resolve a city name or coordinates into candidate cities and their coordinates and LocationIDs. Disambiguate cities with administrative region or country before requesting weather.',
    path: '/geo/v2/city/lookup', doc: 'city-lookup', ttl: 0,
    parameters: { location: searchLocation, adm: stringParameter('Restrict results to this parent administrative area.'), range, limit: resultLimit, lang: language },
    output: { location: places },
  },
  {
    id: 'list_top_cities', title: 'List popular cities', category: 'geoapi',
    description: 'Get a ranked list of popular cities and their coordinates and LocationIDs. Optionally restrict the countries represented.',
    path: '/geo/v2/city/top', doc: 'top-city', ttl: 0,
    parameters: { range, limit: resultLimit, lang: language }, output: { topCityList: places },
  },
  {
    id: 'search_points_of_interest', title: 'Find points of interest', category: 'geoapi',
    description: 'Find scenic attractions or tide stations by name or location. Use the tide station LocationID with get_tides.',
    path: '/geo/v2/poi/lookup', doc: 'poi-lookup', ttl: 0,
    parameters: {
      location: searchLocation, type: poiType,
      city: stringParameter('Optional exact city name or LocationID. A LocationID gives more reliable matches.'),
      limit: resultLimit, lang: language,
    },
    output: { poi: places },
  },
  {
    id: 'find_nearby_points_of_interest', title: 'Find nearby points of interest', category: 'geoapi',
    description: 'Find scenic attractions or tide stations within a distance of coordinates. Use for nearby searches.',
    path: '/geo/v2/poi/range', doc: 'poi-range', ttl: 0,
    parameters: {
      location: coordinateLocation, type: poiType,
      radius: { schema: { type: 'number', description: 'Search radius in kilometers.', minimum: 1, maximum: 50, default: 5 } },
      limit: resultLimit, lang: language,
    },
    output: { poi: places },
  },
  {
    id: 'get_current_weather', title: 'Get current weather', category: 'weather',
    description: 'Get current conditions, temperature, feels-like temperature, precipitation, wind, humidity, and visibility at coordinates worldwide. Values include units where applicable.',
    path: '/weather/v1/current/{latitude}/{longitude}', doc: 'weather-current', ttl: 600, coordinatePath: true,
    parameters: { location: coordinateLocation, localTime, lang: language },
    output: { validTime: textValue, condition: openObject, temperature: openObject, feelsLike: openObject, wind: openObject, precipitation: openObject },
  },
  {
    id: 'get_daily_forecast', title: 'Get daily forecast', category: 'weather',
    description: 'Get one to ten days of daily weather at coordinates worldwide. Use for date-level planning, temperature ranges, conditions, and daily precipitation summaries.',
    path: '/weather/v1/daily/{latitude}/{longitude}', doc: 'weather-daily-forecast',
    ttl: 3600, coordinatePath: true, forecastBoundary: 'day',
    parameters: { location: coordinateLocation, days: integerParameter('Days to forecast, including the current day.', 1, 10, 7), localTime, lang: language },
    output: { days: dataArray },
  },
  {
    id: 'get_hourly_forecast', title: 'Get hourly forecast', category: 'weather',
    description: 'Get hourly weather at coordinates worldwide for the next one to 240 hours. Request the shortest useful horizon for precipitation probability, wind, or temperature by hour.',
    path: '/weather/v1/hourly/{latitude}/{longitude}', doc: 'weather-hourly-forecast',
    ttl: 1800, coordinatePath: true, forecastBoundary: 'hour',
    parameters: { location: coordinateLocation, hours: integerParameter('Number of hours to forecast.', 1, 240, 24), localTime, lang: language },
    output: { hours: dataArray },
  },
  {
    id: 'get_city_current_weather', title: 'Get city current weather', category: 'weather',
    description: 'Get current weather using a QWeather LocationID from search_cities. For coordinate-based current weather, use get_current_weather.',
    path: '/v7/weather/now', doc: 'weather-now-webapi-v7', ttl: 600,
    parameters: { location: cityOrCoordinates, lang: language, unit }, output: { now: openObject },
  },
  {
    id: 'get_city_daily_forecast', title: 'Get city daily forecast', category: 'weather',
    description: 'Get daily weather for a QWeather LocationID or coordinates, including extended 15- and 30-day horizons. For a specific horizon up to ten days, use get_daily_forecast.',
    path: '/v7/weather/{days}', doc: 'weather-daily-forecast-webapi-v7', ttl: 3600, forecastBoundary: 'day',
    parameters: { location: cityOrCoordinates, days: pathPeriod('City forecast horizon in days.', [3, 7, 10, 15, 30], 'd', 7), lang: language, unit },
    output: { daily: dataArray },
  },
  {
    id: 'get_city_hourly_forecast', title: 'Get city hourly forecast', category: 'weather',
    description: 'Get 24, 72, or 168 hourly city forecasts using a QWeather LocationID. For a specific number of hours or the global coordinate API, use get_hourly_forecast.',
    path: '/v7/weather/{hours}', doc: 'weather-hourly-forecast-webapi-v7', ttl: 1800, forecastBoundary: 'hour',
    parameters: { location: cityOrCoordinates, hours: pathPeriod('City forecast horizon in hours.', [24, 72, 168], 'h', 24), lang: language, unit },
    output: { hourly: dataArray },
  },
  {
    id: 'get_minutely_precipitation', title: 'Get two-hour precipitation', category: 'minutely',
    description: 'Get rain or snow nowcast for the next two hours at coordinates in China in five-minute steps. Use to identify likely start and stop times for nearby precipitation.',
    path: '/v7/minutely/5m', doc: 'minutely-precipitation', ttl: 300,
    parameters: { location: coordinateLocation, lang: language }, output: { summary: textValue, minutely: dataArray },
  },
  {
    id: 'get_weather_alerts', title: 'Get active weather alerts', category: 'warning',
    description: 'Get active official weather alerts for coordinates, including issuing agency, severity, timing, and guidance. A successful response can be empty when there are no alerts. Preserve the original guidance and attribution.',
    path: '/weatheralert/v1/current/{latitude}/{longitude}', doc: 'weather-alert', ttl: 300, coordinatePath: true,
    parameters: { location: coordinateLocation, localTime, lang: language }, output: { alerts: dataArray },
  },
  {
    id: 'get_weather_indices', title: 'Get lifestyle weather indices', category: 'indices',
    description: 'Get category-specific weather suitability ratings for one or three days, such as exercise, clothing, fishing, and UV. Index availability depends on region.',
    path: '/v7/indices/{days}', doc: 'indices-forecast', ttl: 21600, forecastBoundary: 'day',
    parameters: {
      location: cityOrCoordinates, days: pathPeriod('Forecast period in days.', [1, 3], 'd', 1),
      types: {
        ...arrayParameter(
          'Index IDs: 0 all, 1 sports, 2 car wash, 3 clothing, 4 fishing, 5 UV, 6 travel, 7 pollen allergy, 8 comfort, 9 cold risk, 10 air pollution dispersion, 11 air conditioning, 12 sunglasses, 13 makeup, 14 drying, 15 traffic, 16 sunscreen. Use 0 alone.',
          { type: 'integer', minimum: 0, maximum: 16 }, 16, true,
        ),
        wireName: 'type',
      },
      lang: language,
    },
    output: { daily: dataArray },
  },
  {
    id: 'get_current_air_quality', title: 'Get current air quality', category: 'air-quality',
    description: 'Get the current air quality index, pollutants, and health guidance at coordinates. Identify the AQI standard when presenting a score because scales differ.',
    path: '/airquality/v1/current/{latitude}/{longitude}', doc: 'air-current', ttl: 1800, coordinatePath: true,
    parameters: { location: coordinateLocation, lang: language }, output: { indexes: dataArray, pollutants: dataArray, stations: dataArray },
  },
  {
    id: 'get_hourly_air_quality', title: 'Get hourly air quality forecast', category: 'air-quality',
    description: 'Get 24 hours of air quality, pollutant, and health guidance forecasts at coordinates. Use for choosing a time for outdoor activity.',
    path: '/airquality/v1/hourly/{latitude}/{longitude}', doc: 'air-hourly-forecast',
    ttl: 1800, coordinatePath: true, forecastBoundary: 'hour',
    parameters: { location: coordinateLocation, lang: language }, output: { hours: dataArray },
  },
  {
    id: 'get_daily_air_quality', title: 'Get daily air quality forecast', category: 'air-quality',
    description: 'Get three days of daily air quality, pollutants, and health guidance at coordinates.',
    path: '/airquality/v1/daily/{latitude}/{longitude}', doc: 'air-daily-forecast',
    ttl: 28800, coordinatePath: true, forecastBoundary: 'day',
    parameters: { location: coordinateLocation, lang: language }, output: { days: dataArray },
  },
  {
    id: 'get_historical_weather', title: 'Get recent historical weather', category: 'time-machine',
    description: 'Get daily and hourly weather observations for a city on one of the preceding ten days, excluding today. Use search_cities first to obtain a LocationID.',
    path: '/v7/historical/weather', doc: 'time-machine-weather', ttl: 21600,
    parameters: {
      location: locationId, date: dateParameter('Local date from the preceding ten days, in YYYYMMDD format.'),
      lang: language, unit,
    },
    output: { weatherDaily: openObject, weatherHourly: dataArray },
  },
  {
    id: 'get_tropical_cyclone_forecast', title: 'Get tropical cyclone forecast', category: 'tropical-cyclone',
    description: 'Get forecast track and intensity for a tropical cyclone in supported waters near China. Find a storm ID using list_tropical_cyclones.',
    path: '/v7/tropical/storm-forecast', doc: 'storm-forecast', ttl: 1200,
    parameters: { stormid: stormId }, output: { forecast: dataArray },
  },
  {
    id: 'get_tropical_cyclone_track', title: 'Get observed tropical cyclone track', category: 'tropical-cyclone',
    description: 'Get the observed track and current or last recorded state of a tropical cyclone in supported waters near China. Find a storm ID using list_tropical_cyclones.',
    path: '/v7/tropical/storm-track', doc: 'storm-track', ttl: 1200,
    parameters: { stormid: stormId }, output: { track: dataArray, isActive: textValue },
  },
  {
    id: 'list_tropical_cyclones', title: 'List tropical cyclones', category: 'tropical-cyclone',
    description: 'List storms and their IDs for the current or preceding calendar year in the Northwest Pacific near China. Use a storm ID for detailed track or forecast queries.',
    path: '/v7/tropical/storm-list', doc: 'storm-list', ttl: 1200,
    parameters: {
      basin: stringParameter('Northwest Pacific basin, currently the only supported basin.', true, { enum: ['NP'] }),
      year: { ...integerParameter('Current or previous four-digit Gregorian year.', 1900, 9999), required: true },
    },
    output: { storm: dataArray },
  },
  {
    id: 'get_tides', title: 'Get tide forecast', category: 'ocean',
    description: 'Get high and low tides and hourly tide heights at a tide station for a day. Find the station using a point-of-interest search with type TSTA.',
    path: '/v7/ocean/tide', doc: 'tide', ttl: 28800,
    parameters: {
      location: { ...locationId, schema: { ...locationId.schema, description: 'Tide station LocationID from a TSTA search, for example P66981.' } },
      date: dateParameter('Local date in YYYYMMDD format, from today through the next ten days.'),
    },
    output: { tideTable: dataArray, tideHourly: dataArray },
  },
  {
    id: 'get_solar_radiation_forecast', title: 'Get solar radiation forecast', category: 'solar-radiation',
    description: 'Get direct, diffuse, and global solar irradiance for coordinates. Optionally request weather or photovoltaic plane-of-array data. Supply tilt and azimuth for POA.',
    path: '/solarradiation/v1/forecast/{latitude}/{longitude}', doc: 'solar-radiation-forecast', ttl: 21600, coordinatePath: true,
    parameters: {
      location: coordinateLocation, hours: integerParameter('Forecast horizon in hours.', 1, 72, 24),
      interval: { schema: { type: 'integer', description: 'Time step in minutes.', enum: [15, 30, 60], default: 60 } },
      extra: arrayParameter('Optional additions, basic weather and/or plane-of-array irradiance.', { type: 'string', enum: ['weather', 'poa'] }, 2),
      tilt: integerParameter('Panel tilt from horizontal in degrees. Required for poa.', 0, 90),
      azimuth: integerParameter('Panel azimuth in degrees, clockwise from north. Required for poa.', 0, 359),
      localTime,
    },
    output: { forecasts: dataArray },
  },
  {
    id: 'get_sunrise_sunset', title: 'Get sunrise and sunset', category: 'astronomy',
    description: 'Get sunrise and sunset for a location and local date. At high latitudes a sunrise or sunset may be absent.',
    path: '/v7/astronomy/sun', doc: 'sunrise-sunset', ttl: 86400,
    parameters: { location: cityOrCoordinates, date: astronomicalDate }, output: { sunrise: textValue, sunset: textValue },
  },
  {
    id: 'get_moonrise_moonset', title: 'Get moonrise, moonset, and phase', category: 'astronomy',
    description: 'Get moonrise, moonset, and lunar phase for a location and local date.',
    path: '/v7/astronomy/moon', doc: 'moon-and-moon-phase', ttl: 86400,
    parameters: { location: cityOrCoordinates, date: astronomicalDate, lang: language },
    output: { moonrise: textValue, moonset: textValue, moonPhase: dataArray },
  },
  {
    id: 'get_solar_elevation', title: 'Get solar elevation and azimuth', category: 'astronomy',
    description: 'Calculate the sun’s elevation and azimuth at coordinates, local date and time, UTC offset, and altitude.',
    path: '/v7/astronomy/solar-elevation-angle', doc: 'solar-elevation-angle', ttl: 86400,
    parameters: {
      location: coordinateLocation, date: dateParameter('Local date in YYYYMMDD format.'),
      time: stringParameter('Local 24-hour time in HHmm format.', true, { maxLength: 4, pattern: '^(?:[01]\\d|2[0-3])[0-5]\\d$', examples: ['1230'] }),
      tz: stringParameter('UTC offset in HHmm, -HHmm, or +HHmm form, for example 0800 or -0530.', true, {
        maxLength: 5, pattern: '^[+-]?(?:0\\d|1[0-4])[0-5]\\d$', examples: ['0800', '-0530'],
      }),
      alt: { required: true, schema: { type: 'number', description: 'Altitude above sea level in meters.' } },
    },
    output: { solarElevationAngle: textValue, solarAzimuthAngle: textValue, solarHour: textValue, hourAngle: textValue },
  },
]

export const apiEndpoints: readonly ApiEndpoint[] = definitions.map((entry) => ({
  id: entry.id,
  title: entry.title,
  category: entry.category,
  path: entry.path,
  docs: `https://dev.qweather.com/docs/api/${entry.category}/${entry.doc}/`,
  ttl: entry.ttl,
  parameters: entry.path.startsWith('/v7/') ? { ...entry.parameters, unit } : entry.parameters,
  coordinatePath: entry.coordinatePath,
  forecastBoundary: entry.forecastBoundary,
}))

export const tools: readonly ToolDefinition[] = definitions.map((entry, index) => {
  const parameters = Object.entries(apiEndpoints[index]!.parameters)
  return {
    name: entry.id,
    title: entry.title,
    description: entry.description,
    category: entry.category,
    inputSchema: {
      type: 'object',
      properties: Object.fromEntries(parameters.map(([name, parameter]) => [name, parameter.schema])),
      required: parameters.filter(([, parameter]) => parameter.required).map(([name]) => name),
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: { ...entry.output, metadata, refer: openObject },
      additionalProperties: true,
    },
    annotations: {
      title: entry.title,
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  }
})

function invalidParameter(name: string): never {
  throw new RequestValidationError(400, `Invalid ${name}. Consult the operation’s parameter description.`)
}

function validateValue(name: string, schema: JsonSchema, value: unknown): Scalar | Scalar[] {
  switch (schema.type) {
    case 'string': {
      if (typeof value !== 'string') return invalidParameter(name)
      const trimmed = value.trim()
      if (trimmed.length < (schema.minLength ?? 0)
        || trimmed.length > (schema.maxLength ?? Infinity)
        || /[\u0000-\u001f\u007f]/u.test(trimmed)
        || (schema.pattern && !new RegExp(schema.pattern, 'iu').test(trimmed))) return invalidParameter(name)
      value = trimmed
      break
    }
    case 'integer':
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)
        || (schema.type === 'integer' && !Number.isSafeInteger(value))
        || value < (schema.minimum ?? -Infinity)
        || value > (schema.maximum ?? Infinity)) return invalidParameter(name)
      break
    case 'boolean':
      if (typeof value !== 'boolean') return invalidParameter(name)
      break
    case 'array': {
      if (!Array.isArray(value) || !schema.items || value.length < (schema.minItems ?? 0)
        || value.length > (schema.maxItems ?? Infinity)) return invalidParameter(name)
      const itemSchema = schema.items
      const items = value.map((item: unknown) => validateValue(name, itemSchema, item) as Scalar)
      if (schema.uniqueItems && new Set(items).size !== items.length) return invalidParameter(name)
      return items
    }
    case 'object':
      return invalidParameter(name)
  }
  const scalar = value as Scalar
  if (schema.enum && !schema.enum.includes(scalar)) return invalidParameter(name)
  return scalar
}

function resolve(endpoint: ApiEndpoint, args: Record<string, unknown>): ResolvedRequest {
  let path = endpoint.path
  const query = new URLSearchParams()
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(endpoint.parameters, key)) {
      throw new RequestValidationError(400, 'An unknown query parameter was supplied.')
    }
  }
  for (const [name, parameter] of Object.entries(endpoint.parameters)) {
    const value = args[name]
    if (value === undefined) {
      if (parameter.required) throw new RequestValidationError(400, `Missing required parameter ${name}.`)
      if (parameter.pathSuffix) path = path.replace(`{${name}}`, `${parameter.schema.default}${parameter.pathSuffix}`)
      continue
    }

    const validated = validateValue(name, parameter.schema, value)
    let encoded = String(validated)
    if (parameter.validate) {
      const normalized = parameter.validate(encoded)
      if (normalized === undefined) return invalidParameter(name)
      encoded = normalized
    }
    if (parameter.pathSuffix) {
      path = path.replace(`{${name}}`, `${encoded}${parameter.pathSuffix}`)
    } else if (name === 'location' && endpoint.coordinatePath) {
      const [longitude, latitude] = encoded.split(',')
      path = path.replace('{latitude}', latitude!).replace('{longitude}', longitude!)
    } else if (validated !== parameter.schema.default) {
      query.set(parameter.wireName ?? name, encoded)
    }
  }
  if (endpoint.category === 'indices' && query.get('type')?.split(',').includes('0') && query.get('type') !== '0') {
    throw new RequestValidationError(400, 'Use weather index 0 by itself.')
  }
  if (query.get('extra')?.split(',').includes('poa') && (!query.has('tilt') || !query.has('azimuth'))) {
    throw new RequestValidationError(400, 'Tilt and azimuth are required for plane-of-array irradiance.')
  }
  query.sort()
  return { endpoint, query, path }
}

const endpointById = new Map(apiEndpoints.map((endpoint) => [endpoint.id, endpoint]))

export function resolveTool(name: string, args: unknown): ResolvedRequest {
  const endpoint = endpointById.get(name)
  if (!endpoint) throw new RequestValidationError(404, 'Unknown QWeather tool.')
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new RequestValidationError(400, 'Tool arguments must be a JSON object.')
  }
  return resolve(endpoint, args as Record<string, unknown>)
}

function parseWire(value: string, schema: JsonSchema): unknown {
  switch (schema.type) {
    case 'integer':
    case 'number':
      return /^-?\d+(?:\.\d+)?$/u.test(value) ? Number(value) : value
    case 'boolean':
      return value === 'true' ? true : value === 'false' ? false : value
    case 'array':
      return value.split(',').map((item) => parseWire(item.trim(), schema.items!))
    default:
      return value
  }
}

const proxyRoutes = apiEndpoints.map((endpoint) => ({
  endpoint,
  pattern: new RegExp(`^${endpoint.path.replace(/\{(\w+)\}/gu, (_, name: string) => {
    if (name === 'latitude' || name === 'longitude') return `(?<${name}>-?\\d{1,3}(?:\\.\\d+)?)`
    const param = endpoint.parameters[name]!
    return `(?<${name}>${param.schema.enum?.join('|')})${param.pathSuffix}`
  })}$`, 'u'),
}))

export function resolveProxy(path: string, search: URLSearchParams): ResolvedRequest {
  for (const { endpoint, pattern } of proxyRoutes) {
    const match = pattern.exec(path)
    if (!match) continue
    const args: Record<string, unknown> = Object.create(null)
    if (endpoint.coordinatePath) args.location = `${match.groups?.longitude},${match.groups?.latitude}`
    const queryParams = new Map<string, [string, Parameter]>()
    for (const [name, parameter] of Object.entries(endpoint.parameters)) {
      if (parameter.pathSuffix) args[name] = Number(match.groups?.[name])
      else if (name !== 'location' || !endpoint.coordinatePath) queryParams.set(parameter.wireName ?? name, [name, parameter])
    }
    for (const [wireName, value] of search) {
      const matchParam = queryParams.get(wireName)
      if (!matchParam) throw new RequestValidationError(400, 'An unknown query parameter was supplied.')
      const [name, parameter] = matchParam
      if (Object.hasOwn(args, name)) throw new RequestValidationError(400, `Duplicate ${wireName} query parameter.`)
      args[name] = parseWire(value, parameter.schema)
    }
    return resolve(endpoint, args)
  }
  throw new RequestValidationError(404, 'Unknown QWeather API endpoint.')
}
