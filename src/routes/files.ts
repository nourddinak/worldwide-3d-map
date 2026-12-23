/** GPX and GeoJSON in and out. */
import { isLngLat, lineLength } from '../geographic/coords.ts'
import { toWgs84 } from '../geographic/projections.ts'
import type { LngLat, Route } from '../types/index.ts'

const escape = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`)

export function toGpx(r: Route) {
  const pts = r.line.map(([lng, lat]) => `<trkpt lat="${lat}" lon="${lng}"/>`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="World map" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${escape(r.name)}</name><trkseg>${pts}</trkseg></trk></gpx>`
}
export const toGeoJson = (r: Route) => JSON.stringify({
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: { name: r.name, sport: r.sport, color: r.color, distance: r.distance, routed: r.routed }, geometry: { type: 'LineString', coordinates: r.line } }],
}, null, 2)

interface Found { name: string; line: LngLat[] }

function readGpx(text: string): Found[] {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('This GPX file is damaged and cannot be read')
  const read = (parent: Element, tag: string) => [...parent.getElementsByTagName(tag)].map((p): LngLat => [Number(p.getAttribute('lon')), Number(p.getAttribute('lat'))])
  const name = (e: Element) => [...e.children].find((c) => c.localName === 'name')?.textContent?.trim() || 'Imported route'
  return [
    ...[...doc.getElementsByTagName('trk')].flatMap((t) => [...t.getElementsByTagName('trkseg')].map((s) => ({ name: name(t), line: read(s, 'trkpt') }))),
    ...[...doc.getElementsByTagName('rte')].map((r) => ({ name: name(r), line: read(r, 'rtept') })),
  ]
}

function readGeoJson(text: string): Found[] {
  let data: { crs?: { properties?: { name?: string } } } & Record<string, unknown>
  try { data = JSON.parse(text) } catch { throw new Error('This GeoJSON file is damaged and cannot be read') }
  const epsg = data.crs?.properties?.name?.match(/EPSG:+(\d+)$/)?.[1]
  const fix = (p: number[]): LngLat => {
    if (!epsg || epsg === '4326') return [p[0], p[1]]
    const utm = epsg.match(/^32([67])(\d\d)$/)
    if (epsg !== '3857' && !utm) throw new Error(`Coordinates in EPSG:${epsg} are not supported. Export the file as WGS84`)
    return toWgs84(utm ? `+proj=utm +zone=${Number(utm[2])} ${utm[1] === '7' ? '+south ' : ''}+datum=WGS84 +units=m` : 'EPSG:3857', p)
  }
  const out: Found[] = []
  const walk = (g: any, name: string) => {
    if (!g) return
    if (g.type === 'FeatureCollection') g.features.forEach((f: unknown) => walk(f, name))
    else if (g.type === 'Feature') walk(g.geometry, g.properties?.name || name)
    else if (g.type === 'GeometryCollection') g.geometries.forEach((x: unknown) => walk(x, name))
    else if (g.type === 'LineString') out.push({ name, line: g.coordinates.map(fix) })
    else if (g.type === 'MultiLineString') g.coordinates.forEach((l: number[][]) => out.push({ name, line: l.map(fix) }))
    else if (g.type === 'Polygon') out.push({ name, line: g.coordinates[0].map(fix) })
  }
  walk(data, 'Imported route')
  return out
}

export async function readRoutes(file: File): Promise<Route[]> {
  if (file.size > 30 * 1024 * 1024) throw new Error('That file is over 30 MB')
  const text = await file.text()
  const found = (/\.gpx$/i.test(file.name) || /^\s*<(\?xml|gpx)/.test(text) ? readGpx(text) : readGeoJson(text)).filter((f) => f.line.length > 1)
  if (!found.length) throw new Error('No route was found in this file')
  if (found.some((f) => !f.line.every(isLngLat))) throw new Error('This file has coordinates outside the world')
  return found.map((f) => ({
    id: crypto.randomUUID(), name: f.name.slice(0, 80), sport: 'run', color: '#2f7bff', line: f.line, waypoints: [],
    // An imported track is its own geometry, not a guess between points.
    distance: lineLength(f.line), duration: null, routed: true,
  }))
}

export function download(name: string, text: string, type = 'application/json') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name.replace(/[\\/:*?"<>|]+/g, '-')
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
export const pickFile = (accept: string) => new Promise<File | null>((resolve) => {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept })
  input.onchange = () => resolve(input.files?.[0] ?? null)
  input.oncancel = () => resolve(null)
  input.click()
})
