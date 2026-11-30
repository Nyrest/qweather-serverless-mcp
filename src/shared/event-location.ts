export function parseEventLocation(input: string) {
  const match = input.trim().match(/^(-?\d{1,3}(?:\.\d{1,8})?)\s*,\s*(-?\d{1,2}(?:\.\d{1,8})?)$/)
  if (!match) return null
  const longitude = Number(match[1])
  const latitude = Number(match[2])
  if (Math.abs(longitude) > 180 || Math.abs(latitude) > 90) return null
  return [longitude, latitude] as const
}

export function canonicalLocation(input: string) {
  const point = parseEventLocation(input)
  return point ? point.map(value => Number(value.toFixed(2))).join(',') : null
}
