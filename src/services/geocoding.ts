import { PROVIDERS } from '../config/providers.ts'
import { isLngLat, parseCoords } from '../geographic/coords.ts'
import type { LngLat, Place } from '../types/index.ts'
import { getJson } from './http.ts'

export interface Geocoder {
  /** Whether the provider allows a request while the user is still typing. */
  suggests: boolean
  search(text: string, near: { at: LngLat; zoom: number }, signal?: AbortSignal): Promise<Place[]>
  reverse(at: LngLat, signal?: AbortSignal): Promise<Place | null>
}

const words = (s: unknown) => String(s ?? '').replaceAll('_', ' ')
const join = (...p: unknown[]) => [...new Set(p.filter(Boolean).map(String))].join(', ')

interface PhotonFeature { properties: Record<string, string | number | number[] | undefined>; geometry: { coordinates: LngLat } }
function fromPhoton(f: PhotonFeature): Place {
  const p = f.properties
  const street = join(p.street && `${p.housenumber ? `${p.housenumber} ` : ''}${p.street}`)
  const name = String(p.name || street || p.city || p.country || 'Unnamed place')
  const e = p.extent as number[] | undefined
  return {
    id: `${p.osm_type}${p.osm_id}`, name, category: words(p.osm_value === 'yes' ? p.osm_key : p.osm_value), at: f.geometry.coordinates,
    detail: join(...[street, p.district, p.city, p.state, p.country].filter((v) => v && v !== name)),
    bbox: e ? [e[0], e[3], e[2], e[1]] : undefined,
  }
}

const photon: Geocoder = {
  suggests: true,
  async search(text, near, signal) {
    const q = new URLSearchParams({ q: text, limit: '8', lang: 'en' })
    // Lean towards what is on screen only once the user has zoomed in somewhere.
    if (near.zoom > 6) { q.set('lon', near.at[0].toFixed(3)); q.set('lat', near.at[1].toFixed(3)); q.set('zoom', String(Math.round(near.zoom))) }
    const r = await getJson<{ features: PhotonFeature[] }>(`${PROVIDERS.photon}/api/?${q}`, signal)
    return r.features.filter((f) => isLngLat(f.geometry.coordinates)).map(fromPhoton)
  },
  async reverse(at, signal) {
    const r = await getJson<{ features: PhotonFeature[] }>(`${PROVIDERS.photon}/reverse?lon=${at[0]}&lat=${at[1]}&lang=en`, signal)
    return r.features[0] ? fromPhoton(r.features[0]) : null
  },
}

interface NominatimItem { osm_type: string; osm_id: number; lat: string; lon: string; name?: string; display_name: string; type: string; boundingbox: string[] }
const fromNominatim = (r: NominatimItem): Place => {
  const [s, n, w, e] = r.boundingbox.map(Number)
  return { id: `${r.osm_type}${r.osm_id}`, name: r.name || r.display_name.split(',')[0], detail: r.display_name, category: words(r.type), at: [Number(r.lon), Number(r.lat)], bbox: [w, s, e, n] }
}
const nominatim: Geocoder = {
  suggests: false,
  async search(text, _near, signal) {
    return (await getJson<NominatimItem[]>(`${PROVIDERS.nominatim}/search?${new URLSearchParams({ q: text, format: 'jsonv2', limit: '8', 'accept-language': 'en' })}`, signal)).map(fromNominatim)
  },
  async reverse(at, signal) {
    const r = await getJson<NominatimItem & { error?: string }>(`${PROVIDERS.nominatim}/reverse?lon=${at[0]}&lat=${at[1]}&format=jsonv2&accept-language=en`, signal)
    return r.error ? null : fromNominatim(r)
  },
}

export const geocoder: Geocoder = { photon, nominatim }[PROVIDERS.geocoder]

export function coordinatePlace(text: string): Place | null {
  const at = parseCoords(text)
  return at && { id: `at${at}`, name: `${at[1]}, ${at[0]}`, detail: 'Go to these coordinates', at, zoom: 16 }
}
