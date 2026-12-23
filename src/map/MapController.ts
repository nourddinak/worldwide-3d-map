/** Owns the one MapLibre map: turns app state into what is drawn, and map gestures into app state. */
import 'maplibre-gl/dist/maplibre-gl.css'
import type { GeoJSONSource, LngLatBoundsLike, Map as MapLibre, MapMouseEvent, Marker, VectorTileSource } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { bbox } from '@turf/turf'
import { makeDemo } from '../activities/demo.ts'
import { get, set, subscribe, toast, type Selection, type State } from '../app/store.ts'
import { DETAIL_ZOOM, RUNS } from '../config/features.ts'
import { metresBetween } from '../geographic/coords.ts'
import type { ThreeMapLayer, ThreeOptions } from '../three/ThreeMapLayer.ts'
import type { LngLat, Place } from '../types/index.ts'
import { PROVIDERS } from '../config/providers.ts'
import { findExtraBuildings, knownExtraBuildings } from '../services/overture.ts'
import { weatherAt } from '../services/weather.ts'
import { drawIcon } from './icons.tsx'
import { activeImagery, buildStyle, realGround } from './MapStyles.ts'
import { Stars } from './stars.ts'
import { isNight } from './themes.ts'

type Library = typeof import('maplibre-gl')
let library: Library
let map: MapLibre
let three: ThreeMapLayer | null = null
let threeBroken = false
let stars: Stars | null = null

export const getMap = () => map
/** The detailed 3D, started now if it is not running yet; null when this device cannot show it. */
export const startThree = async () => { await addThree(true); return three }
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
// A narrow window on a computer is not a phone.
const small = matchMedia('(max-width: 760px) and (pointer: coarse)')
const plain = (p: { lng: number; lat: number }): LngLat => [p.lng, p.lat]

/** Phones and low-memory machines draw fewer building tiles and softer roof photos. */
function quality(s: State) {
  const q = s.settings.quality
  const weak = small.matches || (navigator.hardwareConcurrency ?? 8) <= 4 || ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4
  return q === 'high' || (q === 'auto' && !weak)
}

/** Address of the gap-filling buildings. */
let extraBuildings: string | undefined = knownExtraBuildings

function threeOptions(s: State): ThreeOptions {
  const { settings: o } = s, high = quality(s), imagery = activeImagery(s)
  // Whole towns are missing without these, so weak devices get them too, just for fewer tiles.
  const fill = o.fillGaps && o.quality !== 'low'
  const active = RUNS && s.routes.find((r) => r.id === s.routeId)
  return {
    floor: realGround(s), waves: o.animate && !reduced.matches,
    buildings: o.show.buildings && o.detailedBuildings, trees: o.show.trees, shadows: o.show.shadows, models: o.show.models,
    estimate: o.estimateHeights, extra: fill ? extraBuildings : undefined, detected: fill ? PROVIDERS.detected.tiles : undefined, roofs: fill ? PROVIDERS.roofs.tiles : undefined, usual: PROVIDERS.roofs.heights, canopy: PROVIDERS.canopy.tiles, roofStyle: o.roofStyle, night: isNight(s.mode) && (s.mode === 'dark' ? 'neutral' : 'blue'), tint: o.tint, tintStrength: o.tintStrength, opacity: o.buildingOpacity,
    imagery: imagery && o.roofPhoto && !s.imageryDown ? imagery : null,
    placed: s.placed, byKind: s.modelByKind, keepShape: s.keepShape, pins: o.show.markers ? s.pins : [],
    route: active && o.animate && !reduced.matches && o.show.routes ? active : null,
    maxTiles: high ? 12 : 4, maxRatio: high ? 2 : 1.5, sharpPhotos: high, adaptive: o.quality === 'auto', still: reduced.matches,
  }
}

/** Our own layers and the first map layer that has to lie above them. */
const OWN: Record<string, string[]> = { stars: ['three', 'active-ghost'], three: ['active-ghost'], 'three-ground': ['region', 'country', 'heat-cities', 'heat-points', 'route-edge'] }
const above = (id: string) => OWN[id].find((l) => map.getLayer(l))
/** Layers that come back with a new style are put right below the next one, which can be on top of ours: streets over the 3D ground, names over houses. */
function keepOrder() {
  for (const id of Object.keys(OWN)) if (map.getLayer(id)) {
    const order = map.getLayersOrder(), to = above(id)
    if (order.slice(order.indexOf(id) + 1, to ? order.indexOf(to) : undefined).some((l) => !(l in OWN))) map.moveLayer(id, to)
  }
}

function addStars() {
  if (!isNight(get().mode) || map.getLayer('stars') || map.getCanvas().getContext('webgl2')?.isContextLost()) return
  stars = new Stars()
  stars.on = true
  try { map.addLayer(stars, above('stars')) } catch (e) { console.warn(e) } // the map is complete without them
}

/** The 3D engine is half of the whole download, so it waits until the camera comes near a town, or something of the user's own needs it. */
let Engine: typeof ThreeMapLayer | undefined, loading: Promise<void> | undefined
function addThree(now = false): Promise<void> | undefined {
  // While the graphics context is lost nothing can be created; 'style.load' fires again once it is back.
  if (threeBroken || !styleReady || map.getLayer('three') || map.getCanvas().getContext('webgl2')?.isContextLost()) return
  if (!now && map.getZoom() < 9 && !get().pins.length && !get().placed.length) return
  if (!Engine) return loading ??= import('../three/ThreeMapLayer.ts').then((m) => { Engine = m.ThreeMapLayer; void addThree(true) }, (e) => { console.warn('Detailed 3D:', e); setTimeout(() => { loading = undefined }, 5000) })
  three = new Engine(threeOptions(get()), (detailReady) => { if (get().detailReady !== detailReady) set({ detailReady }) }, (m) => toast(m, true))
  try {
    map.addLayer(three, above('three'))
    map.addLayer({ id: 'three-ground', type: 'custom', renderingMode: '3d', render: (gl, args) => three?.renderGround(gl as WebGL2RenderingContext, args) }, above('three-ground'))
    giveSource()
  } catch (e) {
    console.warn('Detailed 3D:', e)
    // The plain MapLibre buildings take over.
    threeBroken = true
    three = null
    set({ detailReady: false })
    toast('Detailed 3D is not available on this device, so simple buildings are shown', true)
  }
}
const giveSource = () => {
  const url = (map.getSource('map') as VectorTileSource | undefined)?.tiles?.[0]
  if (url) three?.setSource(url)
}

let queued = 0
/** Changing a style that is still loading would throw it away and start over. */
let styleReady = false
function redraw() {
  if (queued || !styleReady) return
  queued = requestAnimationFrame(() => { queued = 0; applyStyle() })
}
/** How much the map enlarges things at this latitude, in steps small enough not to show. */
const stretchAt = (lat: number) => 1.08 ** Math.round(Math.log(1 / Math.cos((lat * Math.PI) / 180)) / Math.log(1.08))
let stretch = 1
function applyStyle() {
  map.setStyle(buildStyle(get(), stretch), { diff: true })
  addStars()
  void addThree()
  keepOrder()
  three?.setOptions(threeOptions(get()))
  if (stars) stars.on = isNight(get().mode)
}

const DRAWN: (keyof State)[] = ['mode', 'imageryId', 'customImagery', 'colors', 'settings', 'routes', 'pins', 'activities', 'placed', 'modelByKind', 'keepShape',
  'heat', 'demo', 'demoActivities', 'demoHeat', 'routeId', 'recording', 'fix', 'tab', 'detailReady', 'imageryDown']

export function initMap(container: HTMLElement, lib: Library) {
  library = lib
  library.setWorkerUrl(workerUrl)
  const s = get(), cam = s.settings.camera
  map = new library.Map({
    container, style: buildStyle(s, stretch), hash: true, maxPitch: 80, attributionControl: false,
    // Without a saved position, show the side of the planet the device's clock is on. No location is asked for.
    center: [-new Date().getTimezoneOffset() / 4, 20], zoom: cam.zoom, bearing: cam.bearing,
    canvasContextAttributes: { antialias: devicePixelRatio < 2 }, pixelRatio: Math.min(devicePixelRatio, 2), // tiny pixels need no smoothing
    maxTileCacheZoomLevels: 6, cancelPendingTileRequestsWhileZooming: true,
  })
  // The detailed 3D reads these by itself, so MapLibre does not know that they need a credit.
  map.addControl(new library.AttributionControl({ compact: true, customAttribution: [PROVIDERS.overture, PROVIDERS.detected, PROVIDERS.roofs, PROVIDERS.canopy].map((p) => p.attribution) }), 'bottom-right')
  // Credits stay readable for a while, then fold into their button so they do not cover the map.
  setTimeout(() => container.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show'), 8000)
  map.addControl(new library.ScaleControl({ maxWidth: 90, unit: s.settings.units === 'mi' ? 'imperial' : 'metric' }), 'bottom-right')
  map.setMissingStyleImageResolver((id) => drawIcon(map, id))
  let lost = false
  map.on('style.load', () => {
    styleReady = true
    // MapLibre keeps the terrain's buffers from before a graphics reset, which then fail on every frame. Build them again.
    const terrain = map.getTerrain()
    if (lost && terrain) { map.setTerrain(null); map.setTerrain(terrain) }
    lost = false
    redraw()
  })

  const stop = subscribe((next, prev) => {
    if (DRAWN.some((k) => next[k] !== prev[k]) || crossed(prev.view.zoom, next.view.zoom)) redraw()
    if (next.fix !== prev.fix || next.profile !== prev.profile || next.follow !== prev.follow || next.settings !== prev.settings) syncMe(next, prev)
    if (next.settings.camera.orbit !== prev.settings.camera.orbit || next.recording !== prev.recording) animate()
    if (next.demo !== prev.demo || (next.demo && next.heat !== prev.heat)) refreshDemo()
    if (next.imageryId !== prev.imageryId || next.mode !== prev.mode || next.customImagery !== prev.customImagery) { imageryErrors = 0; lastPhoto = performance.now(); if (next.imageryDown) set({ imageryDown: false }) }
  })

  const readView = () => {
    const c = map.getCenter()
    return { lng: c.lng, lat: c.lat, zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() }
  }
  set({ view: readView() })
  map.on('move', () => {
    const view = readView()
    // Readouts only need a few updates a second.
    if (performance.now() - lastView > 120 || crossed(get().view.zoom, view.zoom)) { lastView = performance.now(); set({ view }); void addThree() }
  })
  map.on('moveend', () => {
    set({ view: readView() })
    const now = stretchAt(map.getCenter().lat)
    if (now !== stretch && map.getZoom() > 13) { stretch = now; redraw() }
    three?.update()
    updateWeather()
  })
  map.on('sourcedata', (e) => {
    if (e.sourceId === 'map' && e.sourceDataType === 'metadata') giveSource()
    if (e.sourceId === 'dem' && e.tile) terrainChanged = true
  })
  map.on('idle', () => {
    if (terrainChanged) { terrainChanged = false; three?.settleAll() }
    if (get().demo) refreshDemo()
  })
  map.on('terrain', () => { terrainChanged = true })
  map.on('error', (e) => onError(e as unknown as MapProblem))
  map.on('sourcedata', (e) => {
    const tile = e.tile as FailedTile | undefined
    if (tile?.state !== 'loaded') return
    retries.delete(tileKey(e.sourceId, tile))
    if (e.sourceId !== 'imagery') return
    // One photo that does load proves the provider works.
    lastPhoto = performance.now()
    imageryErrors = 0
    if (get().imageryDown) set({ imageryDown: false })
  })
  map.on('click', onClick)
  map.on('contextmenu', (e) => { if (!get().tool) whatIsHere(plain(e.lngLat)) })
  map.on('dragstart', () => { if (get().follow) set({ follow: false }) })
  let lastLook = 0
  map.on('mousemove', (e) => {
    if (map.isMoving() || performance.now() - lastLook < 60) return // looking up what is under the mouse is slow
    lastLook = performance.now()
    map.getCanvas().style.cursor = get().tool ? 'crosshair' : map.queryRenderedFeatures(e.point, { layers: hitLayers() }).length ? 'pointer' : ''
  })
  // MapLibre restores its own layers after a lost graphics context, but not custom ones.
  map.on('webglcontextlost', () => { lost = true; styleReady = false; three = null; set({ detailReady: false }) })
  const net = () => { set({ online: navigator.onLine }); if (navigator.onLine) { set({ imageryDown: false }); map.triggerRepaint() } }
  addEventListener('online', net)
  addEventListener('offline', net)
  if (import.meta.env.DEV) Object.assign(window, { map, state: get, setState: set, three: () => three })
  animate()
  void findExtraBuildings().then((url) => { if (url !== extraBuildings) { extraBuildings = url; redraw() } })

  return () => {
    stop()
    removeEventListener('online', net)
    removeEventListener('offline', net)
    cancelAnimationFrame(frame)
    frame = 0
    three = null
    styleReady = false
    map.remove()
  }
}
let lastView = 0
let terrainChanged = false
const crossed = (a: number, b: number) => (a >= DETAIL_ZOOM) !== (b >= DETAIL_ZOOM)

// ---- Problems -------------------------------------------------------------------------------

let imageryErrors = 0
let lastPhoto = 0
interface FailedTile { state: string; tileID: { canonical: { x: number; y: number; z: number } } }
interface MapProblem { error: Error & { status?: number }; sourceId?: string; tile?: FailedTile }

/** Servers drop the odd request in a burst, and MapLibre never asks again by itself, which would leave a hole. */
const retries = new Map<string, number>()
const failed = new Map<string, FailedTile[]>()
let retryTimer = 0
const tileKey = (source: string | undefined, { tileID: { canonical: c } }: FailedTile) => `${source}/${c.z}/${c.x}/${c.y}`
/** Small towns often have no photos this sharp, and Esri then answers in a way the browser reports as a network failure. */
const deep = (tile: FailedTile) => tile.tileID.canonical.z > 17
function retryLater(source: string, tile: FailedTile) {
  const key = tileKey(source, tile), n = (retries.get(key) ?? 0) + 1
  retries.set(key, n)
  if (n > (deep(tile) ? 1 : 4)) return
  failed.set(source, [...(failed.get(source) ?? []), tile])
  retryTimer ||= window.setTimeout(() => {
    retryTimer = 0
    // Without this MapLibre would treat the empty tile as an outdated one and try to draw it.
    for (const t of [...failed.values()].flat()) if (t.state === 'errored') t.state = 'loading'
    if (styleReady) for (const [id, tiles] of failed) if (map.getSource(id)) map.refreshTiles(id, tiles.map((t) => t.tileID.canonical))
    failed.clear()
  }, 2500)
}
function onError(e: MapProblem) {
  const status = e.error?.status
  // A missing tile is normal: open sea has no terrain, and sharp photos stop somewhere. MapLibre keeps the coarser tile.
  if (status === 404 || e.error?.name === 'AbortError') return
  if (e.sourceId && e.tile && navigator.onLine) retryLater(e.sourceId, e.tile)
  if (e.sourceId === 'imagery-far') return // only a stand-in for the sharp photos, which report their own problems
  if (e.sourceId === 'imagery') {
    if (e.tile && deep(e.tile)) return
    if (++imageryErrors > 5 && navigator.onLine && !get().imageryDown && performance.now() - lastPhoto > 9000) {
      set({ imageryDown: true })
      toast('Satellite photos are not loading, so the standard map is shown underneath', true)
    }
    return
  }
  if (!navigator.onLine) return
  console.warn('Map:', e.error?.message ?? e)
  if (e.sourceId === 'map') toast('Part of the map could not be loaded. It will be tried again shortly', true)
}

// ---- Camera ---------------------------------------------------------------------------------

const pace = () => get().settings.camera.speed
/** Keeps targets clear of the side panel on wide screens and the sheet on phones. */
function padding() {
  const open = get().panel || get().selection
  return small.matches ? { top: 110, bottom: open ? innerHeight * 0.45 : 110, left: 24, right: 24 } : { top: 90, bottom: 110, left: open ? 400 : 60, right: 90 }
}

const prepare = (at: LngLat) => { void Promise.resolve(addThree(true)).then(() => three?.prepare(at)) }
export function flyTo(at: LngLat, zoom = 15.5, pitch?: number) {
  if (zoom > DETAIL_ZOOM) prepare(at)
  set({ follow: false })
  map.flyTo({ center: at, zoom, pitch: pitch ?? (zoom >= 14 ? get().settings.camera.pitch : map.getPitch()), speed: 1.2 * pace(), curve: 1.5, maxDuration: 9000 / pace() })
}
export function flyToPlace(p: Place) {
  const [w, s, e, n] = p.bbox ?? [0, 0, 0, 0]
  const size = Math.max(e - w, n - s)
  if (p.bbox && size > 0.02 && size < 300) {
    set({ follow: false })
    map.fitBounds([[w, s], [e, n]], { padding: small.matches ? 40 : 80, speed: 1.2 * pace(), maxDuration: 9000 / pace(), pitch: 0, maxZoom: 16 })
  } else flyTo(p.at, p.zoom ?? 16)
  set((st) => ({ visited: {
    places: st.visited.places + 1,
    continents: [...new Set([...st.visited.continents, continentOf(p.at)])],
  } }))
}
export function fitLine(line: LngLat[]) {
  if (line.length < 2) return
  const b = bbox({ type: 'LineString', coordinates: line })
  set({ follow: false })
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]] as LngLatBoundsLike, { padding: padding(), maxZoom: 17, pitch: Math.min(50, get().settings.camera.pitch), duration: 1600 / pace() })
}
export const zoomBy = (d: number) => map.easeTo({ zoom: map.getZoom() + d, duration: 300 / pace() })
export const faceNorth = () => map.easeTo({ bearing: 0, duration: 500 / pace() })
export const setPitch = (pitch: number) => map.easeTo({ pitch, duration: 700 / pace() })
export const setBearing = (bearing: number) => map.jumpTo({ bearing })
export const toggle3D = () => setPitch(map.getPitch() > 5 ? 0 : get().settings.camera.pitch)
export function resetCamera() {
  const c = get().settings.camera
  set({ follow: false })
  map.flyTo({ zoom: c.zoom, pitch: 0, bearing: c.bearing, speed: 1.4 * pace(), maxDuration: 7000 / pace() })
}

/** Rough boxes, only used to count how many continents someone has explored. */
export function continentOf([lng, lat]: LngLat) {
  if (lat < -60) return 'Antarctica'
  if (lng < -30) return lat > 12 || (lng < -77 && lat > 7) ? 'North America' : 'South America'
  if (lat < 37 && lng < 52 && !(lng > 34 && lat > 12 && lng > 43 - (lat - 12) * 0.38)) return 'Africa'
  if (lng > 110 && lat < -10) return 'Oceania'
  if (lat > 36 && lng < 45 && !(lng > 27 && lat < 41)) return 'Europe'
  return 'Asia'
}

// ---- Animation ------------------------------------------------------------------------------

let frame = 0, lastPulse = 0
function animate() {
  if (!frame) frame = requestAnimationFrame(tick)
}
function tick(now: number) {
  const s = get(), o = s.settings
  frame = requestAnimationFrame(tick)
  if (document.hidden) return
  if (o.camera.orbit && !map.isMoving()) map.jumpTo({ bearing: map.getBearing() + 0.08 * o.camera.speed })
  if (now - lastPulse < 40 || !o.animate || reduced.matches || !map.getLayer('active-pulse')) return
  lastPulse = now
  if (RUNS && s.routeId && o.show.routes) {
    const t = (now / 2600) % 1.25 - 0.12, w = 0.1
    const at = (v: number) => Math.max(0, Math.min(1, v))
    // Stops must strictly increase, so anything pushed past an end is dropped.
    const stops = [[0, 0], [at(t - w), 0], [at(t), t > 0 && t < 1 ? 0.95 : 0], [at(t + 0.015), 0], [1, 0]].filter((p, i, all) => !i || p[0] > all[i - 1][0])
    map.setPaintProperty('active-pulse', 'line-gradient', ['interpolate', ['linear'], ['line-progress'], ...stops.flatMap(([p, a]) => [p, `rgba(255,255,255,${a})`])])
    map.triggerRepaint()
  }
  if (s.heat.on && s.heat.animate) for (const id of ['heat-cities', 'heat-venues', 'heat-points'])
    if (map.getLayer(id)) map.setPaintProperty(id, 'heatmap-intensity', s.heat.intensity * (1 + 0.28 * Math.sin(now / 600)))
}

// ---- Clicking the map -----------------------------------------------------------------------

const hitLayers = () => ['cluster', 'activity', 'pin', 'pin-name', 'poi', 'peak', 'park-name', 'airport-name', 'city', 'town', 'village', 'country-name', 'active-ghost', 'route'].filter((l) => map.getLayer(l))

export function pickBuilding(e: { x: number; y: number }) { return three?.pick(e.x, e.y) ?? null }

async function onClick(e: MapMouseEvent) {
  const s = get(), at = plain(e.lngLat.wrap())
  if (s.tool === 'model' && s.toolModel) {
    const b = pickBuilding(e.point)
    const id = crypto.randomUUID()
    const size = s.models.find((m) => m.id === s.toolModel)?.size ?? [10, 10, 10]
    // Files saved in centimetres or arbitrary units come out tiny or enormous; bring those to about house size.
    const longest = Math.max(...size), scale = longest < 1 || longest > 150 ? 12 / longest : 1
    set({ placed: [...s.placed, b ? { id, modelId: s.toolModel, at: b.at, fit: true, scale: 1, turn: 0 } : { id, modelId: s.toolModel, at, fit: false, scale, turn: 0 }], tool: null, selection: { type: 'model', id } })
    return
  }
  if (s.tool && s.tool !== 'model') { set({ selection: { type: 'new', kind: s.tool, at }, tool: null }); return }

  const near = 6, box: [[number, number], [number, number]] = [[e.point.x - near, e.point.y - near], [e.point.x + near, e.point.y + near]]
  const hits = map.queryRenderedFeatures(box, { layers: hitLayers() })
  const hit = hits[0]
  const select = (selection: Selection, more: Partial<State> = {}) => set({ selection, ...more })
  if (hit) {
    const p = hit.properties, spot = hit.geometry.type === 'Point' ? hit.geometry.coordinates as LngLat : at
    if (hit.layer.id === 'cluster') {
      const zoom = await (map.getSource('activities') as GeoJSONSource).getClusterExpansionZoom(p.cluster_id)
      map.easeTo({ center: spot, zoom: zoom + 0.3 })
      return
    }
    if (hit.layer.id === 'activity') return select({ type: 'activity', id: p.id })
    if (hit.layer.id === 'pin' || hit.layer.id === 'pin-name') return select({ type: 'pin', id: p.id })
    if (hit.layer.id === 'route') return select({ type: 'route', id: p.id }, { routeId: p.id })
    if (hit.layer.id === 'active-ghost' && s.routeId) return select({ type: 'route', id: s.routeId })
    if (hit.source === 'map') {
      const name = p['name:en'] || p['name:latin'] || p.name
      const kind = String(p.subclass || p.class || (hit.layer.id === 'peak' ? 'peak' : '')).replaceAll('_', ' ')
      if (name) return select({ type: 'place', place: { id: `${name}${spot}`, name, detail: p.ele ? `${p.ele} m high` : '', category: kind, at: spot } })
    }
  }
  const spot = s.placed.find((m) => !m.fit && metresBetween(m.at, at) < Math.max(4, 14 * 2 ** (17 - map.getZoom())))
  if (spot) return select({ type: 'model', id: spot.id })
  const building = pickBuilding(e.point)
  if (building) {
    const m = s.placed.find((p) => p.fit && metresBetween(p.at, building.at) < 2)
    return select(m ? { type: 'model', id: m.id } : { type: 'building', building })
  }
  if (s.heat.on) {
    const radius = (40 * 40075016 * Math.cos((at[1] * Math.PI) / 180)) / 2 ** (map.getZoom() + 9)
    const count = heatPoints(s).filter((p) => metresBetween(p, at) < radius).length
    if (count) return select({ type: 'heat', at, count, radius })
  }
  if (s.selection) set({ selection: null, routeId: s.selection.type === 'route' ? null : s.routeId })
}

function heatPoints(s: State): LngLat[] {
  if (s.heat.source === 'demo') return s.demoHeat.filter((d) => s.heat.sports.includes(d[2])).map((d) => [d[0], d[1]])
  if (s.heat.source === 'mine') return s.routes.filter((r) => s.heat.sports.includes(r.sport)).flatMap((r) => r.line)
  const seen = new Map<string, LngLat>()
  for (const f of map.querySourceFeatures('map', { sourceLayer: map.getZoom() < 12 ? 'place' : 'poi' }))
    if (f.geometry.type === 'Point') seen.set(String(f.geometry.coordinates), f.geometry.coordinates as LngLat)
  return [...seen.values()]
}

export function whatIsHere(at: LngLat) {
  set({ selection: { type: 'place', place: { id: `here${at}`, name: 'This spot', detail: '', at, category: 'here' } } })
}

// ---- The user's own avatar, which is easier as a page element ----------------------------------

let me: Marker | null = null
function syncMe(s: State, prev: State) {
  if (!s.fix || !s.settings.show.me) { me?.remove(); me = null; return }
  if (!me) {
    const el = document.createElement('div')
    el.className = 'me'
    el.innerHTML = '<i></i><span></span>'
    me = new library.Marker({ element: el, pitchAlignment: 'viewport' }).setLngLat(s.fix.at).addTo(map)
  }
  me.setLngLat(s.fix.at)
  const el = me.getElement(), face = el.querySelector('span')!, cone = el.querySelector('i')!
  face.style.backgroundImage = s.profile.photo ? `url("${s.profile.photo}")` : ''
  face.textContent = s.profile.photo ? '' : s.profile.name.trim().charAt(0).toUpperCase()
  cone.style.display = s.fix.heading === null ? 'none' : ''
  cone.style.transform = `rotate(${(s.fix.heading ?? 0) - map.getBearing()}deg)`
  if (!s.follow || (s.fix === prev.fix && s.follow === prev.follow)) return
  const first = !prev.fix || !prev.follow
  const course = s.recording && s.fix.heading !== null ? { bearing: s.fix.heading } : {}
  if (first) prepare(s.fix.at)
  if (first) map.flyTo({ center: s.fix.at, zoom: Math.max(map.getZoom(), 16), pitch: s.settings.camera.pitch, speed: 1.4 * pace(), maxDuration: 8000 / pace() })
  else if (!map.isZooming()) map.easeTo({ center: s.fix.at, duration: 900, easing: (t) => t, ...course })
}

// ---- Background data ------------------------------------------------------------------------

let demoFor = ''
function refreshDemo() {
  const s = get(), c = map.getCenter()
  if (!s.demo) { demoFor = ''; if (s.demoActivities.length) set({ demoActivities: [], demoHeat: [] }); return }
  const key = `${Math.round(map.getZoom() * 2)}:${(c.lng * 2 ** map.getZoom() / 90).toFixed(0)}:${(c.lat * 2 ** map.getZoom() / 90).toFixed(0)}`
  if (key === demoFor) return
  const demo = makeDemo(map)
  if (!demo.demoActivities.length) return // tiles are still loading; the next idle tries again
  demoFor = key
  set(demo)
}

let weatherTimer = 0, weatherStop: AbortController | null = null, weatherFor = ''
function updateWeather() {
  clearTimeout(weatherTimer)
  if (map.getZoom() < 7) { weatherFor = ''; if (get().weather) set({ weather: null }); return }
  weatherTimer = window.setTimeout(async () => {
    const c = map.getCenter().wrap(), key = `${c.lng.toFixed(1)},${c.lat.toFixed(1)}`
    if (key === weatherFor) return
    weatherStop?.abort()
    weatherStop = new AbortController()
    try {
      const weather = await weatherAt(plain(c), weatherStop.signal)
      weatherFor = key
      set({ weather })
    } catch { set({ weather: null }) } // the chip simply hides when the forecast is not available
  }, 900)
}
