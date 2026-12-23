/** Invented activity around real places in view, so the live features can be tried. Always labelled as demo in the interface. */
import type { Map as MapLibre } from 'maplibre-gl'
import type { Activity, LngLat, Sport } from '../types/index.ts'
import { visiblePlaces } from './places.ts'

const NAMES = ['Amina', 'Kenji', 'Sofia', 'Lucas', 'Priya', 'Noah', 'Zanele', 'Mateo', 'Ingrid', 'Omar']
const SPORTS: Sport[] = ['run', 'ride', 'walk']

function random(seed: string) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}

export function makeDemo(map: MapLibre): { demoActivities: Activity[]; demoHeat: [number, number, Sport][] } {
  const c = map.getCenter(), at: LngLat = [c.lng, c.lat], z = map.getZoom()
  const parks = z >= 13.5 ? visiblePlaces(map, at, 'poi', 'nature', 8) : []
  const towns = visiblePlaces(map, at, 'place', undefined, 60)
  const demoActivities = [...parks, ...towns].slice(0, 14).map((p, i): Activity => {
    const r = random(p.id), kind = (['group', 'run', 'ride', 'walk', 'group'] as const)[i % 5]
    const km = 3 + Math.floor(r() * 12), who = NAMES[Math.floor(r() * NAMES.length)]
    const live = kind !== 'group' && i % 2 === 1
    return {
      id: `demo-${p.id}`, demo: true, kind, at: p.at, live, distance: km * 1000, people: kind === 'group' ? 4 + Math.floor(r() * 20) : 1,
      title: kind === 'group' ? `${p.name} group run` : live ? `${who} near ${p.name}` : `${p.name} ${kind}`,
      when: kind === 'group' ? `${['Tomorrow', 'Saturday', 'Sunday'][Math.floor(r() * 3)]}, ${6 + Math.floor(r() * 4)}:30` : undefined,
    }
  })
  // Clouds of points around each town, sized to what is on screen.
  const spread = 26 / 2 ** z
  const demoHeat = [...towns, ...parks].flatMap((p) => {
    const r = random(p.id)
    return Array.from({ length: 22 }, (_, i): [number, number, Sport] => {
      const a = r() * 6.283, d = spread * r() * r() * 1.6
      return [p.at[0] + Math.cos(a) * d, Math.max(-85, Math.min(85, p.at[1] + Math.sin(a) * d * 0.75)), SPORTS[i % 3]]
    })
  })
  return { demoActivities, demoHeat }
}
