/** The whole map as one function of the app state. Every mode, theme and overlay comes out of here, so switching never loses anything. */
import type { DataDrivenPropertyValueSpecification as DD, ExpressionSpecification as Ex, FilterSpecification, LayerSpecification, SourceSpecification, StyleSpecification } from 'maplibre-gl'
import { circle } from '@turf/turf'
import { IMAGERY, PROVIDERS, type Imagery } from '../config/providers.ts'
import type { State } from '../app/store.ts'
import type { Activity, Colors, LngLat } from '../types/index.ts'
import { DETAIL_ZOOM, RUNS } from '../config/features.ts'
import { HALF_WIDTH, ONE_WAY } from './streets.ts'
import { isNight, isPhoto, THEMES } from './themes.ts'

/** The standard map turns into a lifelike ground up close. */
export const realGround = (s: Pick<State, 'mode' | 'settings'>) => s.mode === 'standard' && s.settings.realGround && s.settings.show.roads && s.settings.detailedBuildings && s.settings.quality !== 'low'
/** Drawn colours blend into the lifelike ones, so distant ground matches what is close by. */
const REAL: Partial<Colors> = { land: '#bdb29d', park: '#76854a', wood: '#5c6b37', sand: '#e6d8bd', ocean: '#1d6f8e', water: '#4b7f86', road: '#8b8781', major: '#8b8781', motorway: '#8b8781', coast: '#a9d3cf' }

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
const NAME = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']] as unknown as Ex
const BOLD = ['Noto Sans Bold'], REGULAR = ['Noto Sans Regular'], ITALIC = ['Noto Sans Italic']
const zoom = (...stops: number[]) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops] as unknown as DD<number>
const is = (key: string, ...values: string[]) => ['in', ['get', key], ['literal', values]] as unknown as FilterSpecification
const both = (...f: unknown[]) => ['all', ...f] as unknown as FilterSpecification

export const SPORT_COLOR: Record<Activity['kind'], string> = { run: '#2f7bff', ride: '#e8590c', walk: '#2f9e44', event: '#c2255c', group: '#7048e8' }

export function activeColors(s: Pick<State, 'mode' | 'colors'>): Colors { return { ...THEMES[s.mode], ...s.colors[s.mode] } }

export function activeImagery(s: Pick<State, 'mode' | 'imageryId' | 'customImagery'>): Imagery | null {
  if (!isPhoto(s.mode)) return null
  if (s.imageryId === 'custom') return s.customImagery ? { id: 'custom', name: 'Custom', note: '', tiles: s.customImagery, maxzoom: 19, attribution: 'Custom imagery' } : null
  const found = IMAGERY.find((i) => i.id === s.imageryId)
  return found && !found.needs ? found : null
}

export const visibleActivities = (s: State): Activity[] => {
  if (!RUNS) return []
  const all = [...s.activities, ...(s.demo ? s.demoActivities : [])]
  return s.tab === 'group' ? all.filter((a) => a.kind === 'group') : s.tab === 'live' ? all.filter((a) => a.live) : all
}

const line = (coordinates: LngLat[], properties: Record<string, unknown> = {}): GeoJSON.Feature => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } })
const point = (coordinates: LngLat, properties: Record<string, unknown> = {}): GeoJSON.Feature => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates } })
const collection = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features })

function overlays(s: State) {
  const { show } = s.settings
  const routes = RUNS && show.routes ? s.routes.filter((r) => r.line.length > 1) : []
  const active = routes.find((r) => r.id === s.routeId)
  const lines = routes.map((r) => line(r.line, { id: r.id, color: r.color, on: r.id === s.routeId }))
  const heat = s.heat.source === 'mine'
    ? s.routes.flatMap((r) => (s.heat.sports.includes(r.sport) ? r.line.map((p) => point(p, { w: 1 })) : []))
    : s.heat.source === 'demo' ? s.demoHeat.filter((d) => s.heat.sports.includes(d[2])).map((d) => point([d[0], d[1]], { w: 1 })) : []
  const ends = active ? [point(active.line[0], { icon: 'start' }), point(active.line.at(-1)!, { icon: 'finish' })] : []
  return {
    routes: collection(lines),
    active: collection(active ? [line(active.line, { color: active.color, straight: !active.routed })] : []),
    recording: collection(s.recording && s.recording.line.length > 1 ? [line(s.recording.line)] : []),
    ends: collection(ends),
    activities: collection(show.events ? visibleActivities(s).map((a) => point(a.at, { id: a.id, title: a.title, color: SPORT_COLOR[a.kind], icon: `pin:${a.kind}:${SPORT_COLOR[a.kind]}` })) : []),
    pins: collection(show.markers ? s.pins.map((p) => point(p.at, { id: p.id, title: p.title, color: p.color })) : []),
    heat: s.heat.on ? collection(heat) : EMPTY,
  }
}

const hex = (c: string, alpha: number) => `rgba(${[1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).join(',')},${alpha})`

export function heatColor([low, mid, high]: [string, string, string]) {
  return ['interpolate', ['linear'], ['heatmap-density'], 0, hex(low, 0), 0.12, hex(low, 0.55), 0.35, '#3ecf8e', 0.6, mid, 1, high] as unknown as Ex
}

/** streetHalf as a map expression, in pixels at zoom 16. `stretch` is how much the map enlarges things at this latitude. */
function streetWidth(stretch: number, times: number): Ex {
  const kinds = Object.entries(HALF_WIDTH), side = ['*', ['match', ['get', 'class'], ...kinds.flat(), 3],
    ['case', ['all', ['==', ['get', 'oneway'], 1], is('class', 'motorway', 'trunk', 'primary', 'secondary', 'tertiary')], ONE_WAY, 1]]
  return ['*', (times * 2 * stretch) / 1.194, ['case', ['==', ['get', 'ramp'], 1], HALF_WIDTH.minor, side]] as unknown as Ex
}

export function buildStyle(s: State, stretch: number): StyleSpecification {
  const plain = activeColors(s), real = realGround(s), c = real ? { ...plain, ...Object.fromEntries(Object.entries(REAL).map(([k, v]) => [k, s.view.zoom >= DETAIL_ZOOM && !s.colors[s.mode]?.[k as keyof Colors] ? v : plain[k as keyof Colors]])) } as Colors : plain, { settings: o } = s, { show } = o
  const photo = isPhoto(s.mode), imagery = activeImagery(s), night = isNight(s.mode)
  // With no working imagery the plain map stays underneath, so the screen is never empty.
  const over = photo && !!imagery && !s.imageryDown
  const base = !over || o.imageryOpacity < 1
  const roads = show.roads && s.mode !== 'satellite', labels = show.labels && s.mode !== 'satellite'
  const data = overlays(s)
  const layers: LayerSpecification[] = []
  const add = (on: boolean, ...l: LayerSpecification[]) => { if (on) layers.push(...l) }
  const v = { source: 'map' } as const

  add(true, { id: 'land', type: 'background', paint: { 'background-color': base ? c.land : night ? '#0b1020' : '#59635a' } })
  add(base,
    { id: 'landcover', type: 'fill', ...v, 'source-layer': 'landcover', paint: { 'fill-antialias': false,
      'fill-color': ['match', ['get', 'class'], 'wood', c.wood, 'grass', c.park, 'sand', c.sand, 'ice', c.ice, 'wetland', c.park, 'farmland', c.land, c.land],
      'fill-opacity': ['match', ['get', 'class'], 'grass', 0.6, 'wetland', 0.5, 0.85] } },
    { id: 'landuse', type: 'fill', ...v, 'source-layer': 'landuse', filter: is('class', 'cemetery', 'pitch', 'stadium', 'zoo', 'theme_park', 'garden'), paint: { 'fill-color': c.park, 'fill-opacity': 0.7 } },
    { id: 'park', type: 'fill', ...v, 'source-layer': 'park', paint: { 'fill-color': c.park, 'fill-opacity': zoom(5, 0.35, 12, 0.6) } },
    { id: 'ocean', type: 'fill', ...v, 'source-layer': 'water', filter: is('class', 'ocean'), paint: { 'fill-color': c.ocean } },
    { id: 'water', type: 'fill', ...v, 'source-layer': 'water', filter: ['!=', ['get', 'class'], 'ocean'], paint: { 'fill-color': c.water } },
    { id: 'river', type: 'line', ...v, 'source-layer': 'waterway', paint: { 'line-color': c.water, 'line-width': zoom(8, 0.5, 14, 2, 18, 8) } },
    { id: 'airport', type: 'fill', ...v, 'source-layer': 'aeroway', minzoom: 10, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': c.rail, 'fill-opacity': 0.35 } },
  )
  // The coarse copy needs only a few tiles, so the ground has its real colours while the sharp photo loads.
  const moon = night ? { 'raster-brightness-max': 0.5, 'raster-saturation': -0.45, 'raster-contrast': 0.12 } : { 'raster-brightness-max': 1, 'raster-saturation': 0, 'raster-contrast': 0 }
  if (imagery) layers.push({ id: 'imagery-far', type: 'raster', source: 'imagery-far', minzoom: 14, paint: { ...moon, 'raster-opacity': o.imageryOpacity, 'raster-fade-duration': 0 } })
  if (imagery) layers.push({ id: 'imagery', type: 'raster', source: 'imagery', paint: { ...moon, 'raster-opacity': o.imageryOpacity, 'raster-fade-duration': 200 } })
  // Moonlight is blue, which photo settings alone cannot do.
  add(night && over, { id: 'moonlight', type: 'background', paint: { 'background-color': '#0a1b45', 'background-opacity': 0.4 } })
  add(night, { id: 'night', type: 'raster', source: 'night', maxzoom: 7, paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 3.5, 0.92, 6.5, 0], 'raster-contrast': 0.15 } })
  add(show.terrain && !photo, { id: 'hills', type: 'hillshade', source: 'hills', paint: {
    'hillshade-shadow-color': c.shadow, 'hillshade-highlight-color': c.highlight, 'hillshade-accent-color': c.shadow,
    'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 3, 0.25, 9, 0.45, 15, 0.3] } })
  add(show.coast, { id: 'coast', type: 'line', ...v, 'source-layer': 'water', filter: is('class', 'ocean'), paint: { 'line-color': c.coast, 'line-width': zoom(2, 0.4, 12, 1.2), 'line-opacity': photo ? 0.35 : 0.8 } })

  // Photos show the street itself; on a drawn map it gets its real width up close.
  const wide = (times: number, stops: number[]) => {
    if (photo) return zoom(...stops.map((w, i) => (i % 2 ? w * times + (times > 1 ? 1 : 0) : w)))
    const near = streetWidth(stretch, times), low = stops.slice(0, stops.indexOf(14) + 2).map((w, i) => (i % 2 ? w * times + (times > 1 ? 1 : 0) : w))
    return ['interpolate', ['exponential', 2], ['zoom'], ...low, 16, near, 22, ['*', 64, near]] as unknown as DD<number>
  }
  if (roads) {
    const road = (id: string, filter: FilterSpecification, color: string, width: number[], minzoom = 4): LayerSpecification[] => {
      const layout = { 'line-cap': 'round', 'line-join': 'round' } as const
      const f = both(filter, ['!=', ['get', 'brunnel'], 'tunnel'])
      const casing: LayerSpecification = { id: `${id}-edge`, type: 'line', ...v, 'source-layer': 'transportation', minzoom: Math.max(minzoom, 11), filter: f, layout,
        paint: { 'line-color': photo ? '#10151d' : c.shadow, 'line-opacity': photo ? 0.35 : night ? 0.5 : 0.18, 'line-width': wide(1.18, width) } }
      return [casing, { id, type: 'line', ...v, 'source-layer': 'transportation', minzoom, filter: f, layout,
        paint: { 'line-color': color, 'line-width': wide(1, width), 'line-opacity': photo ? (night ? 0.4 : 0.72) : 1 } }]
    }
    const streets = [
      road('street', is('class', 'minor', 'service', 'tertiary', 'busway'), c.road, [11, 0.3, 14, 2, 18, 16, 20, 40], 11),
      road('main', is('class', 'primary', 'secondary', 'trunk'), c.major, [6, 0.4, 11, 1.4, 14, 4, 18, 22, 20, 52], 6),
      road('motorway', is('class', 'motorway'), c.motorway, [4, 0.4, 9, 1.6, 14, 6, 18, 26, 20, 58], 4),
    ]
    layers.push(
      { id: 'tunnel', type: 'line', ...v, 'source-layer': 'transportation', minzoom: 13, filter: both(['==', ['get', 'brunnel'], 'tunnel'], is('class', 'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor')), paint: { 'line-color': c.rail, 'line-opacity': 0.5, 'line-dasharray': [2, 2], 'line-width': zoom(13, 1.5, 18, 12) } },
      { id: 'path', type: 'line', ...v, 'source-layer': 'transportation', minzoom: 13, filter: is('class', 'path', 'track'), paint: { 'line-color': photo ? '#ffffff' : c.rail, 'line-dasharray': [2, 1.5], 'line-width': zoom(13, 0.6, 18, 3), 'line-opacity': 0.8 } },
      ...streets.map((r) => r[0]), ...streets.map((r) => r[1]),
      ...(photo ? [] : [{ id: 'lanes', type: 'line', ...v, 'source-layer': 'transportation', minzoom: 16.5, filter: both(is('class', 'motorway', 'trunk', 'primary', 'secondary', 'tertiary'), ['!=', ['get', 'ramp'], 1], ['!=', ['get', 'brunnel'], 'tunnel']),
        paint: { 'line-color': night ? c.label : ['match', ['get', 'class'], 'tertiary', '#c3c7ce', '#ffffff'], 'line-opacity': night ? 0.3 : 0.95, 'line-dasharray': [14, 20], 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 16, 0.24 * stretch, 22, 15.4 * stretch] } } satisfies LayerSpecification]),
      ...(night ? [{ id: 'street-light', type: 'line', ...v, 'source-layer': 'transportation', minzoom: 9, filter: is('class', 'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'), layout: { 'line-cap': 'round' }, paint: { 'line-color': s.mode === 'starlight' ? '#8c9cff' : '#ffab52', 'line-width': zoom(9, 1.5, 14, 9, 18, 44), 'line-blur': zoom(9, 1.5, 14, 9, 18, 44), 'line-opacity': ['match', ['get', 'class'], 'minor', 0.2, 0.42] } } satisfies LayerSpecification] : []),
      { id: 'rail', type: 'line', ...v, 'source-layer': 'transportation', minzoom: 9, filter: is('class', 'rail', 'transit'), paint: { 'line-color': c.rail, 'line-width': zoom(9, 0.5, 14, 1.4, 18, 4) } },
      { id: 'ferry', type: 'line', ...v, 'source-layer': 'transportation', minzoom: 7, filter: is('class', 'ferry'), paint: { 'line-color': c.waterLabel, 'line-dasharray': [3, 3], 'line-width': 1, 'line-opacity': 0.6 } },
      { id: 'runway', type: 'line', ...v, 'source-layer': 'aeroway', minzoom: 10, filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': c.road, 'line-width': zoom(10, 1, 14, 10, 18, 60), 'line-opacity': 0.8 } },
    )
  }
  add(show.borders,
    { id: 'region', type: 'line', ...v, 'source-layer': 'boundary', minzoom: 4, filter: both(['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]), paint: { 'line-color': c.border, 'line-dasharray': [3, 2], 'line-width': zoom(4, 0.4, 12, 1.4), 'line-opacity': 0.55 } },
    { id: 'country', type: 'line', ...v, 'source-layer': 'boundary', filter: both(['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1], ['!=', ['get', 'disputed'], 1]), layout: { 'line-join': 'round' }, paint: { 'line-color': c.border, 'line-width': zoom(1, 0.6, 6, 1.6, 12, 3), 'line-opacity': 0.9 } },
    { id: 'disputed', type: 'line', ...v, 'source-layer': 'boundary', filter: both(['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1], ['==', ['get', 'disputed'], 1]), paint: { 'line-color': c.border, 'line-dasharray': [2, 2], 'line-width': zoom(1, 0.6, 6, 1.4, 12, 2.6), 'line-opacity': 0.8 } },
  )

  if (s.heat.on) {
    const h = s.heat
    const paint = (r: number[]) => ({
      'heatmap-color': heatColor(h.colors), 'heatmap-opacity': h.opacity, 'heatmap-intensity': h.intensity,
      'heatmap-radius': zoom(...r.map((n, i) => (i % 2 ? n * h.radius : n))),
    })
    if (h.source === 'places') layers.push(
      { id: 'heat-cities', type: 'heatmap', ...v, 'source-layer': 'place', maxzoom: 12, filter: is('class', 'city', 'town', 'village', 'suburb', 'neighbourhood'), paint: { ...paint([0, 10, 4, 22, 8, 40, 12, 60]), 'heatmap-weight': ['interpolate', ['linear'], ['coalesce', ['get', 'rank'], 12], 1, 1, 14, 0.2] } },
      { id: 'heat-venues', type: 'heatmap', ...v, 'source-layer': 'poi', minzoom: 12, paint: { ...paint([12, 10, 14, 20, 17, 55]), 'heatmap-weight': 0.35 } },
    )
    else layers.push({ id: 'heat-points', type: 'heatmap', source: 'heat', paint: { ...paint([0, 8, 6, 20, 12, 26, 17, 48]), 'heatmap-weight': h.source === 'mine' ? 0.25 : 0.4 } })
  }

  const cased = { 'line-cap': 'round', 'line-join': 'round' } as const
  const routeWidth = zoom(6, 2.5, 14, 5, 19, 12)
  layers.push(
    { id: 'route-edge', type: 'line', source: 'routes', layout: cased, paint: { 'line-color': '#ffffff', 'line-width': zoom(6, 4, 14, 8.5, 19, 18), 'line-opacity': 0.85 } },
    { id: 'route', type: 'line', source: 'routes', layout: cased, paint: { 'line-color': ['get', 'color'], 'line-width': routeWidth } },
    { id: 'accuracy', type: 'fill', source: 'me', paint: { 'fill-color': '#2f7bff', 'fill-opacity': 0.14 } },
  )
  const text = (size: DD<number>, font: string[], color = c.label) => ({
    layout: { 'text-field': NAME, 'text-font': font, 'text-size': size, 'text-max-width': 8 },
    paint: { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': photo ? 1.6 : 1.3, 'text-halo-blur': 0.4 },
  })
  const waters = text(zoom(1, 10, 6, 14, 12, 15), ITALIC, c.waterLabel), street = text(zoom(13, 10, 18, 14), REGULAR)
  // Names that lie on the ground come before the buildings, which then stand on top of them.
  add(labels && roads, { id: 'street-name', type: 'symbol', ...v, 'source-layer': 'transportation_name', minzoom: 13, layout: { ...street.layout, 'symbol-placement': 'line', 'symbol-spacing': 420, 'text-rotation-alignment': 'map' }, paint: street.paint })
  add(labels, { id: 'river-name', type: 'symbol', ...v, 'source-layer': 'waterway', minzoom: 11, layout: { ...waters.layout, 'symbol-placement': 'line', 'symbol-spacing': 400 }, paint: waters.paint })
  const tall: Ex = ['coalesce', ['get', 'render_height'], 5]
  add(show.buildings, {
    id: 'buildings', type: 'fill-extrusion', ...v, 'source-layer': 'building', minzoom: 13, filter: ['!=', ['get', 'hide_3d'], true],
    // Detailed Three.js buildings take over once their tiles are ready; until then these stay visible.
    layout: { visibility: o.detailedBuildings && s.detailReady && s.view.zoom >= DETAIL_ZOOM ? 'none' : 'visible' },
    paint: {
      // Over photos the stand-ins take a pale stone colour, slightly cooler for tall ones, so they never look like dark slabs.
      'fill-extrusion-color': o.tint || (over && night ? '#2a3044' : over ? ['interpolate', ['linear'], tall, 4, '#d8cdbb', 25, '#cfc8bc', 90, '#b4bec6'] : c.building),
      'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13, 0, 13.6, o.estimateHeights ? ['case', ['==', tall, 5], 9, tall] : tall],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': Math.min(0.96, o.buildingOpacity),
    },
  })
  // The Three.js layer is inserted right here, before 'active-ghost' (see MapController).
  layers.push(
    // Fainter copy above the buildings, so the route stays readable behind a tower.
    { id: 'active-ghost', type: 'line', source: 'active', layout: cased, paint: { 'line-color': ['get', 'color'], 'line-width': routeWidth, 'line-opacity': 0.5 } },
    { id: 'active-pulse', type: 'line', source: 'active', layout: cased, paint: { 'line-width': zoom(6, 1, 14, 2.2, 19, 5), 'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, 'rgba(255,255,255,0)', 1, 'rgba(255,255,255,0)'] } },
    { id: 'active-straight', type: 'line', source: 'active', filter: ['==', ['get', 'straight'], true], paint: { 'line-color': '#ffffff', 'line-width': 2, 'line-dasharray': [1, 2] } },
    { id: 'recording', type: 'line', source: 'recording', layout: cased, paint: { 'line-color': '#f76707', 'line-width': routeWidth } },
  )

  if (labels) {
    const place = (id: string, classes: string[], minzoom: number, maxzoom: number, size: DD<number>, font: string[]): LayerSpecification => {
      const t = text(size, font)
      return { id, type: 'symbol', ...v, 'source-layer': 'place', minzoom, maxzoom, filter: is('class', ...classes), layout: { ...t.layout, 'symbol-sort-key': ['coalesce', ['get', 'rank'], 20], 'text-padding': 6 }, paint: t.paint }
    }
    const poi = text(11, REGULAR)
    layers.push(
      { id: 'water-name', type: 'symbol', ...v, 'source-layer': 'water_name', filter: ['==', ['geometry-type'], 'Point'], layout: { ...waters.layout, 'text-letter-spacing': 0.08 }, paint: waters.paint },
    )
    if (show.pois) layers.push(
      { id: 'poi', type: 'symbol', ...v, 'source-layer': 'poi', minzoom: 14.5, // Bus stops and minor places wait until there is room for them.
        filter: ['step', ['zoom'], both(['<=', ['get', 'rank'], 4], ['!=', ['get', 'class'], 'bus']), 16, both(['<=', ['get', 'rank'], 10], ['!=', ['get', 'class'], 'bus']), 17.3, both(['<=', ['get', 'rank'], 30], ['!=', ['get', 'class'], 'bus']), 18.3, true] as unknown as FilterSpecification,
        layout: { ...poi.layout, 'icon-image': ['concat', 'poi:', ['get', 'class']], 'icon-size': 0.72, 'icon-padding': 12, 'text-offset': [0, 0.9], 'text-anchor': 'top', 'text-optional': true, 'text-padding': 6, 'symbol-sort-key': ['get', 'rank'] }, paint: poi.paint },
      { id: 'peak', type: 'symbol', ...v, 'source-layer': 'mountain_peak', minzoom: 8, filter: ['has', 'name'], layout: { ...poi.layout, 'text-field': ['concat', '▲ ', NAME, ['case', ['has', 'ele'], ['concat', '\n', ['to-string', ['get', 'ele']], ' m'], '']], 'symbol-sort-key': ['get', 'rank'] }, paint: poi.paint },
      { id: 'airport-name', type: 'symbol', ...v, 'source-layer': 'aerodrome_label', minzoom: 9, filter: ['has', 'iata'], layout: { ...poi.layout, 'text-field': ['concat', '✈ ', NAME] }, paint: poi.paint },
      { id: 'park-name', type: 'symbol', ...v, 'source-layer': 'park', minzoom: 9, filter: both(['==', ['geometry-type'], 'Point'], ['<=', ['get', 'rank'], 3]), layout: poi.layout, paint: poi.paint },
    )
    layers.push(
      place('area', ['neighbourhood', 'suburb', 'quarter', 'hamlet', 'isolated_dwelling'], 12.5, 17, zoom(12, 10, 16, 14), REGULAR),
      place('village', ['village'], 9.5, 16, zoom(9, 10, 14, 15), REGULAR),
      place('island', ['island'], 7, 15, 12, ITALIC),
      place('town', ['town'], 7, 16, zoom(7, 10.5, 14, 18), REGULAR),
      place('state', ['state', 'province'], 4.2, 7.5, 11, ITALIC),
      place('city', ['city'], 3.4, 14.5, zoom(3, 11, 7, 15, 13, 24), BOLD),
      place('country-name', ['country'], 1.6, 7, zoom(1.6, 10, 5, 18), BOLD),
      place('continent', ['continent'], 0, 1.6, 13, BOLD),
    )
  }
  layers.push(
    { id: 'cluster', type: 'circle', source: 'activities', filter: ['has', 'point_count'], paint: { 'circle-color': '#1c2433', 'circle-radius': ['step', ['get', 'point_count'], 16, 10, 20, 50, 26], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } },
    { id: 'cluster-count', type: 'symbol', source: 'activities', filter: ['has', 'point_count'], layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': BOLD, 'text-size': 13, 'text-allow-overlap': true }, paint: { 'text-color': '#fff' } },
    { id: 'activity', type: 'symbol', source: 'activities', filter: ['!', ['has', 'point_count']], layout: { 'icon-image': ['get', 'icon'], 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'text-field': ['get', 'title'], 'text-font': BOLD, 'text-size': 12, 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 9 }, paint: { 'text-color': c.label, 'text-halo-color': c.halo, 'text-halo-width': 1.5 } },
    // From high up the 3D pins are too small to build, so a flat dot marks the spot.
    { id: 'pin', type: 'circle', source: 'pins', maxzoom: 12.2, paint: { 'circle-color': ['get', 'color'], 'circle-radius': 7, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } },
    { id: 'pin-name', type: 'symbol', source: 'pins', layout: { 'text-field': ['get', 'title'], 'text-font': BOLD, 'text-size': 12, 'text-anchor': 'top', 'text-offset': [0, 0.8] }, paint: { 'text-color': c.label, 'text-halo-color': c.halo, 'text-halo-width': 1.5 } },
    { id: 'end', type: 'symbol', source: 'ends', layout: { 'icon-image': ['get', 'icon'], 'icon-anchor': 'bottom', 'icon-allow-overlap': true } },
  )

  // MapLibre looks for the tiles of every source it draws from in every frame, even when there is nothing in it.
  const empty = new Set(Object.keys(data).filter((k) => !data[k as keyof typeof data].features.length))
  if (!s.fix || !show.me) empty.add('me')
  for (const l of layers) if ('source' in l && empty.has(l.source as string)) l.layout = { ...l.layout, visibility: 'none' } as typeof l.layout

  const dem: SourceSpecification = { type: 'raster-dem', tiles: [PROVIDERS.terrain.tiles], tileSize: PROVIDERS.terrain.tileSize, maxzoom: PROVIDERS.terrain.maxzoom, encoding: 'terrarium', attribution: PROVIDERS.terrain.attribution }
  const geo = (d: GeoJSON.GeoJSON, more = {}): SourceSpecification => ({ type: 'geojson', data: d, ...more })
  return {
    version: 8,
    // Over 3D terrain MapLibre keeps the ground as painted in the first frame of a fade, so a new look would keep the old ground.
    transition: { duration: 0, delay: 0 }, glyphs: PROVIDERS.vector.glyphs, projection: { type: o.camera.globe ? 'globe' : 'mercator' },
    sources: {
      map: { type: 'vector', url: PROVIDERS.vector.tilejson },
      ...(imagery && { imagery: { type: 'raster', tiles: [imagery.tiles], tileSize: 256, maxzoom: imagery.maxzoom, attribution: imagery.attribution, ...(imagery.bounds && { bounds: imagery.bounds }) } }),
      ...(imagery && { 'imagery-far': { type: 'raster', tiles: [imagery.tiles], tileSize: 256, maxzoom: Math.min(13, imagery.maxzoom), ...(imagery.bounds && { bounds: imagery.bounds }) } }),
      ...(night && { night: { type: 'raster', tiles: [PROVIDERS.night.tiles], tileSize: 256, maxzoom: PROVIDERS.night.maxzoom, attribution: PROVIDERS.night.attribution } }),
      ...(show.terrain && { dem, ...(!photo && { hills: dem }) }),
      routes: geo(data.routes), active: geo(data.active, { lineMetrics: true }), recording: geo(data.recording), ends: geo(data.ends),
      activities: geo(data.activities, { cluster: true, clusterRadius: 44, clusterMaxZoom: 13 }), pins: geo(data.pins), heat: geo(data.heat),
      me: geo(s.fix && show.me ? { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ringAround(s.fix.at, s.fix.accuracy)] } } : EMPTY),
    },
    ...(show.terrain && { terrain: { source: 'dem', exaggeration: o.exaggeration } }),
    sky: night
      ? { 'sky-color': '#060b18', 'horizon-color': '#1c2a49', 'fog-color': '#0c1322', 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.85, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.3, 6, 0.3, 8, 0] }
      : { 'sky-color': '#6fa9e0', 'horizon-color': '#dbe9f4', 'fog-color': '#dbe7ef', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.88, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 6, 0.9, 8, 0] },
    light: { anchor: 'map', position: [1.4, 230, 42], intensity: night ? 0.2 : 0.35, color: '#ffffff' },
    layers,
  }
}

/** Circle on the ground, as a closed ring. */
export const ringAround = (at: LngLat, radius: number) => circle(at, Math.max(radius, 1) / 1000, { steps: 64 }).geometry.coordinates[0] as LngLat[]
