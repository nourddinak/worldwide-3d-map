/** Real places in the current view, read from the map tiles that are already loaded. */
import type { Map as MapLibre } from 'maplibre-gl'
import { metresBetween } from '../geographic/coords.ts'
import type { LngLat, Place } from '../types/index.ts'

export const CATEGORIES: { id: string; name: string; classes: string[] }[] = [
  { id: 'food', name: 'Food', classes: ['restaurant', 'fast_food', 'food_court', 'bar', 'beer', 'ice_cream'] },
  { id: 'cafe', name: 'Cafés', classes: ['cafe', 'bakery'] },
  { id: 'nature', name: 'Parks', classes: ['park', 'garden', 'campsite', 'picnic_site', 'playground', 'zoo', 'dog_park'] },
  { id: 'sport', name: 'Sport', classes: ['stadium', 'pitch', 'swimming', 'sports_centre', 'golf', 'cycling', 'running', 'fitness', 'sports'] },
  { id: 'culture', name: 'Culture', classes: ['attraction', 'museum', 'castle', 'art_gallery', 'theatre', 'monument', 'library', 'place_of_worship', 'cinema'] },
  { id: 'shop', name: 'Shops', classes: ['shop', 'grocery', 'clothing_store', 'supermarket', 'mall'] },
]

export function visiblePlaces(map: MapLibre, from: LngLat, layer: 'poi' | 'place', category?: string, limit = 40): Place[] {
  const box = map.getBounds(), out = new Map<string, Place & { d: number; rank: number }>()
  const classes = CATEGORIES.find((c) => c.id === category)?.classes
  if (!map.getSource('map')) return []
  for (const f of map.querySourceFeatures('map', { sourceLayer: layer })) {
    if (f.geometry.type !== 'Point') continue
    const p = f.properties, at = f.geometry.coordinates as LngLat
    const name = p['name:en'] || p['name:latin'] || p.name
    if (!name || !box.contains(at)) continue
    if (layer === 'place' && !['city', 'town', 'village', 'suburb'].includes(p.class)) continue
    if (classes && !classes.includes(p.class) && !classes.includes(p.subclass)) continue
    // Neighbouring tiles repeat places along their shared edge.
    const id = `${name}@${at[0].toFixed(3)},${at[1].toFixed(3)}`
    if (!out.has(id)) out.set(id, { id, name, detail: '', category: String(p.subclass || p.class).replaceAll('_', ' '), at, zoom: layer === 'poi' ? 17 : p.class === 'city' ? 12 : 14, d: metresBetween(from, at), rank: Number(p.rank) || 99 })
  }
  return [...out.values()].sort((a, b) => (layer === 'place' ? a.rank - b.rank || a.d - b.d : a.d - b.d)).slice(0, limit)
}
