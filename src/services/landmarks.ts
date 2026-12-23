import { PROVIDERS } from '../config/providers.ts'
import type { LngLat, Place } from '../types/index.ts'
import { getJson } from './http.ts'

/** Real places with photos around a point, from Wikipedia. Works anywhere people have written about. */
export async function landmarksNear([lng, lat]: LngLat, radius: number, signal: AbortSignal): Promise<Place[]> {
  const q = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', origin: '*', generator: 'geosearch',
    ggscoord: `${lat.toFixed(4)}|${lng.toFixed(4)}`, ggsradius: String(Math.round(Math.min(10000, Math.max(300, radius)))), ggslimit: '24',
    prop: 'pageimages|description|coordinates|info', inprop: 'url', piprop: 'thumbnail', pithumbsize: '320', pilimit: '24', colimit: '24',
  })
  interface Page { pageid: number; title: string; index: number; description?: string; fullurl: string; thumbnail?: { source: string }; coordinates?: { lat: number; lon: number }[] }
  const r = await getJson<{ query?: { pages: Page[] } }>(`${PROVIDERS.wikipedia}?${q}`, signal)
  return (r.query?.pages ?? []).filter((p) => p.coordinates?.length)
    .sort((a, b) => Number(!!b.thumbnail) - Number(!!a.thumbnail) || a.index - b.index)
    .map((p) => ({ id: `w${p.pageid}`, name: p.title, detail: p.description ?? '', at: [p.coordinates![0].lon, p.coordinates![0].lat], photo: p.thumbnail?.source, link: p.fullurl, zoom: 16.5 }))
}
