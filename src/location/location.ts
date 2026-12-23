/** The device's real position, following it, and recording a run from it. */
import { get, set, toast, type Fix } from '../app/store.ts'
import { lineLength, metresBetween } from '../geographic/coords.ts'
import type { LngLat, Route, Sport } from '../types/index.ts'
import { SPORT_COLOR } from '../map/MapStyles.ts'

let watch: number | null = null
let compass: number | null = null

const onTurn = (e: DeviceOrientationEvent & { webkitCompassHeading?: number }) => {
  const h = e.webkitCompassHeading ?? (e.absolute && e.alpha !== null ? 360 - e.alpha : null)
  if (h === null || Math.abs((compass ?? -99) - h) < 3) return
  compass = h
  const { fix } = get()
  if (fix && !(fix.speed && fix.speed > 1)) set({ fix: { ...fix, heading: h } })
}

export function startLocation(follow = true) {
  if (!('geolocation' in navigator)) { set({ tracking: 'unavailable' }); toast('This browser cannot share a location', true); return }
  if (watch !== null) { set({ follow }); return }
  set({ tracking: 'waiting', follow })
  watch = navigator.geolocation.watchPosition(onFix, onFail, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 })
  addEventListener('deviceorientationabsolute' as 'deviceorientation', onTurn)
  addEventListener('deviceorientation', onTurn)
}

export function stopLocation() {
  if (watch !== null) navigator.geolocation.clearWatch(watch)
  watch = null
  removeEventListener('deviceorientationabsolute' as 'deviceorientation', onTurn)
  removeEventListener('deviceorientation', onTurn)
  set({ tracking: 'off', follow: false, fix: null })
}

function onFix({ coords }: GeolocationPosition) {
  const fix: Fix = {
    at: [coords.longitude, coords.latitude], accuracy: coords.accuracy, speed: coords.speed,
    heading: coords.heading !== null && !Number.isNaN(coords.heading) ? coords.heading : compass,
  }
  const r = get().recording
  let recording = r
  // Poor fixes and standing still would add distance that never happened.
  if (r && r.pausedAt === null && fix.accuracy <= 50) {
    const last = r.line.at(-1), step = last ? metresBetween(last, fix.at) : 0
    if (!last || step > Math.max(3, fix.accuracy * 0.3)) recording = { ...r, line: [...r.line, fix.at], distance: r.distance + (r.resumed ? 0 : step), resumed: false }
  }
  set({ fix, tracking: 'on', recording })
}

function onFail(e: GeolocationPositionError) {
  if (e.code === e.PERMISSION_DENIED) {
    stopLocation()
    set({ tracking: 'denied' })
    toast('Location is blocked. Allow it for this site in your browser, then try again', true)
  } else if (!get().fix) {
    if (e.code === e.POSITION_UNAVAILABLE) { stopLocation(); set({ tracking: 'unavailable' }) }
    toast(e.code === e.TIMEOUT ? 'Still looking for your location. It is usually faster outdoors' : 'Your device could not find its location', true)
  }
}

export function startRecording(sport: Sport, routeId?: string) {
  startLocation(true)
  set({ recording: { sport, startedAt: Date.now(), pausedAt: null, pausedFor: 0, line: [], distance: 0, routeId }, panel: 'activity', selection: null })
}
export function pauseRecording() {
  const r = get().recording
  if (!r) return
  if (r.pausedAt === null) set({ recording: { ...r, pausedAt: Date.now() } })
  else {
    // The gap walked while paused must not count, so a resumed run starts from the next fix.
    set({ recording: { ...r, resumed: true, pausedAt: null, pausedFor: r.pausedFor + Date.now() - r.pausedAt } })
    startLocation(get().follow)
  }
}
export const elapsed = (r: NonNullable<ReturnType<typeof get>['recording']>, now = Date.now()) => ((r.pausedAt ?? now) - r.startedAt - r.pausedFor) / 1000

export function finishRecording() {
  const r = get().recording
  if (!r) return
  if (r.line.length < 2) { set({ recording: null }); toast('Nothing was saved because you did not move'); return }
  const day = new Date(r.startedAt)
  const route: Route = {
    id: crypto.randomUUID(), sport: r.sport, color: SPORT_COLOR[r.sport], line: r.line as LngLat[], waypoints: [], routed: true,
    name: `${{ run: 'Run', ride: 'Ride', walk: 'Walk' }[r.sport]} on ${day.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`,
    distance: r.distance || lineLength(r.line), duration: elapsed(r), recordedAt: day.toISOString(),
  }
  set((s) => ({ recording: null, routes: [route, ...s.routes], routeId: route.id, selection: { type: 'route', id: route.id } }))
  toast('Activity saved')
}
