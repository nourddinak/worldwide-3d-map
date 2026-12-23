import type { LngLat } from '../types/index.ts'

const RAD = Math.PI / 180
/** Same mean radius MapLibre uses, so our metres match its metres. */
export const EARTH_RADIUS = 6371008.8

export const mercX = (lng: number) => (lng + 180) / 360
export const mercY = (lat: number) => (1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2
export const lngFromX = (x: number) => x * 360 - 180
export const latFromY = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD
/** Mercator units (0..1 across the world) covered by one metre at a latitude. */
export const mercPerMetre = (lat: number) => 1 / (2 * Math.PI * EARTH_RADIUS * Math.cos(lat * RAD))

export const wrapLng = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180

export const isLngLat = (v: unknown): v is LngLat =>
  Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Math.abs(v[0]) <= 180 && Math.abs(v[1]) <= 90

export function metresBetween(a: LngLat, b: LngLat) {
  const h = Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2 +
    Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function lineLength(line: LngLat[]) {
  let sum = 0
  for (let i = 1; i < line.length; i++) sum += metresBetween(line[i - 1], line[i])
  return sum
}

/** Typed coordinates, in the usual "latitude, longitude" order. */
export function parseCoords(text: string): LngLat | null {
  const m = text.trim().match(/^(-?\d{1,3}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/)
  if (!m) return null
  const p: LngLat = [Number(m[2]), Number(m[1])]
  return isLngLat(p) ? p : null
}

export function pointAlong(line: LngLat[], distance: number): { point: LngLat; heading: number } {
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], d = metresBetween(a, b)
    if (distance <= d || i === line.length - 1) {
      const t = d ? Math.min(1, distance / d) : 0
      const heading = Math.atan2(-(mercX(b[0]) - mercX(a[0])), -(mercY(b[1]) - mercY(a[1])))
      return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], heading }
    }
    distance -= d
  }
  return { point: line[0], heading: 0 }
}

/** Metres on the Mollweide map of the world, which shows every area at its true size. */
export function mollweide(lng: number, lat: number): [number, number] {
  const R = 6378137, want = Math.PI * Math.sin((lat * Math.PI) / 180)
  let t = (lat * Math.PI) / 180
  for (let i = 0; i < 12 && Math.abs(lat) < 89.9; i++) t -= (2 * t + Math.sin(2 * t) - want) / (2 + 2 * Math.cos(2 * t))
  return [((2 * Math.SQRT2) / Math.PI) * R * ((lng * Math.PI) / 180) * Math.cos(t), Math.SQRT2 * R * Math.sin(t)]
}
/** Numbers per side of a tile read from pictures of the whole globe: the share of roofs, and usual heights. */
export const ROOF_DOTS = 256, HEIGHT_DOTS = 32
