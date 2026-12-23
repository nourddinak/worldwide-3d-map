import { useSyncExternalStore } from 'react'
import { RUNS } from '../config/features.ts'
import { DEFAULTS, THEMES } from '../map/themes.ts'
import type {
  Activity, BuildingInfo, Colors, HeatSettings, Kind, LngLat, Mode, ModelInfo, Pin, Place, PlacedModel, Preset, Route, Settings, Sport, Tab,
} from '../types/index.ts'

export type PanelId = 'explore' | 'activity' | 'quests' | 'profile' | 'layers' | 'studio' | 'heat' | 'models' | null
export type Tool = 'marker' | 'event' | 'group' | 'model' | null
export type Selection =
  | { type: 'place'; place: Place } | { type: 'building'; building: BuildingInfo } | { type: 'activity'; id: string }
  | { type: 'pin'; id: string } | { type: 'route'; id: string } | { type: 'model'; id: string }
  | { type: 'heat'; at: LngLat; count: number; radius: number }
  | { type: 'new'; kind: Exclude<Tool, null | 'model'>; at: LngLat } | null

export interface Recording { sport: Sport; startedAt: number; pausedAt: number | null; pausedFor: number; line: LngLat[]; distance: number; routeId?: string; resumed?: boolean }
export interface Fix { at: LngLat; accuracy: number; heading: number | null; speed: number | null }

export interface State {
  mode: Mode; imageryId: string; customImagery: string
  colors: Partial<Record<Mode, Partial<Colors>>>; settings: Settings; presets: Preset[]
  routes: Route[]; pins: Pin[]; activities: Activity[]; models: ModelInfo[]; placed: PlacedModel[]
  modelByKind: Partial<Record<Kind, string>>; keepShape: boolean
  heat: HeatSettings; demo: boolean
  profile: { name: string; photo: string }
  visited: { places: number; continents: string[] }
  /** Drawn with a tool that no longer exists. Not shown, only kept in storage. */
  zones?: unknown

  tab: Tab; panel: PanelId; tool: Tool; toolModel: string | null; selection: Selection
  routeId: string | null
  recording: Recording | null
  tracking: 'off' | 'waiting' | 'on' | 'denied' | 'unavailable'; follow: boolean; fix: Fix | null
  view: { lng: number; lat: number; zoom: number; pitch: number; bearing: number }
  detailReady: boolean; demoActivities: Activity[]; demoHeat: [number, number, Sport][]
  weather: { temp: number; code: number } | null
  toasts: { id: number; text: string; bad?: boolean }[]
  imageryDown: boolean; online: boolean
}

const SAVED = ['mode', 'imageryId', 'customImagery', 'colors', 'settings', 'presets', 'routes', 'pins', 'zones', 'activities', 'models',
  'placed', 'modelByKind', 'keepShape', 'heat', 'demo', 'profile', 'visited', 'recording'] as const satisfies (keyof State)[]
const KEY = 'world-map-v1'

const initial: State = {
  mode: 'standard', imageryId: 'esri', customImagery: '', colors: {}, settings: DEFAULTS, presets: [],
  routes: [], pins: [], activities: [], models: [], placed: [], modelByKind: {}, keepShape: false,
  heat: { on: false, source: 'places', sports: ['run', 'ride', 'walk'], radius: 1, intensity: 1, opacity: 0.8, colors: ['#2f7bff', '#ffd23f', '#f0372b'], animate: false },
  demo: false, profile: { name: '', photo: '' }, visited: { places: 0, continents: [] },
  tab: RUNS ? 'all' : 'discover', panel: null, tool: null, toolModel: null, selection: null, routeId: null, recording: null,
  tracking: 'off', follow: false, fix: null, view: { lng: 0, lat: 20, zoom: 1.6, pitch: 0, bearing: 0 },
  detailReady: false, demoActivities: [], demoHeat: [], weather: null, toasts: [], imageryDown: false, online: navigator.onLine,
}

/** Fills gaps in saved settings, so data from an older version of the app still works. */
export function mergeSettings(saved: Partial<Settings> | undefined): Settings {
  return { ...DEFAULTS, ...saved, show: { ...DEFAULTS.show, ...saved?.show }, camera: { ...DEFAULTS.camera, ...saved?.camera } }
}

function restore(): State {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<State>
    // Map types that no longer exist become the standard map.
    const known = (m: Mode | undefined) => (m && m in THEMES ? m : 'standard')
    const heat = { ...initial.heat, ...saved.heat }
    return {
      ...initial, ...saved, mode: known(saved.mode), presets: (saved.presets ?? []).map((p) => ({ ...p, mode: known(p.mode) })), settings: mergeSettings(saved.settings),
      heat: RUNS ? heat : { ...heat, sports: initial.heat.sports, source: 'places' }, demo: RUNS && !!saved.demo,
    }
  } catch {
    return initial
  }
}

let state = restore()
const listeners = new Set<(s: State, prev: State) => void>()
let saving = 0

function save() {
  clearTimeout(saving)
  saving = 0
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(SAVED.map((k) => [k, state[k]]))))
  } catch {
    toast('This browser is out of storage, so new changes will be lost on reload', true)
  }
}
addEventListener('pagehide', () => { if (saving) save() })

export const get = () => state
export function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const prev = state
  const p = typeof patch === 'function' ? patch(state) : patch
  state = { ...state, ...p }
  if (SAVED.some((k) => state[k] !== prev[k]) && !saving) saving = window.setTimeout(save, 400)
  for (const l of [...listeners]) l(state, prev)
}
export function subscribe(l: (s: State, prev: State) => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
export const useStore = <T,>(select: (s: State) => T): T => useSyncExternalStore(subscribe, () => select(state))

export const setSettings = (p: Partial<Settings>) => set((s) => ({ settings: { ...s.settings, ...p } }))
export const setShow = (key: keyof Settings['show'], on: boolean) => set((s) => ({ settings: { ...s.settings, show: { ...s.settings.show, [key]: on } } }))
export const setCamera = (p: Partial<Settings['camera']>) => set((s) => ({ settings: { ...s.settings, camera: { ...s.settings.camera, ...p } } }))
export const setHeat = (p: Partial<HeatSettings>) => set((s) => ({ heat: { ...s.heat, ...p } }))

let toastId = 0
export function toast(text: string, bad = false) {
  if (state.toasts.some((t) => t.text === text)) return
  const id = ++toastId
  set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, bad }] }))
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), bad ? 7000 : 3500)
}

/** Personal data for backup; models stay in the browser because they can be very large. */
export const exportAll = () => JSON.stringify(Object.fromEntries(SAVED.filter((k) => k !== 'models' && k !== 'placed' && k !== 'modelByKind' && k !== 'recording').map((k) => [k, state[k]])), null, 2)
