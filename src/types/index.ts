export type LngLat = [number, number]
export type Mode = 'standard' | 'satellite' | 'hybrid' | 'dark' | 'night' | 'starlight'
export type Tab = 'all' | 'live' | 'group' | 'discover' | 'nearby'
export type Kind = 'shed' | 'house' | 'apartment' | 'tower' | 'hall'
export type RoofStyle = 'auto' | 'gabled' | 'hipped' | 'flat'
export type Sport = 'run' | 'ride' | 'walk'

export interface Colors {
  land: string; ocean: string; water: string; coast: string; park: string; wood: string; sand: string; ice: string
  building: string; road: string; major: string; motorway: string; rail: string; border: string
  label: string; halo: string; waterLabel: string; shadow: string; highlight: string
}

export interface Settings {
  show: Record<'labels' | 'pois' | 'roads' | 'borders' | 'coast' | 'buildings' | 'trees' | 'terrain' | 'shadows' | 'routes' | 'markers' | 'events' | 'me' | 'models', boolean>
  detailedBuildings: boolean
  estimateHeights: boolean
  /** Lifelike ground, sea and streets up close in the standard look. */
  realGround: boolean
  fillGaps: boolean
  roofStyle: RoofStyle
  roofPhoto: boolean
  tint: string
  tintStrength: number
  buildingOpacity: number
  exaggeration: number
  imageryOpacity: number
  camera: { zoom: number; pitch: number; bearing: number; speed: number; orbit: boolean; globe: boolean }
  quality: 'auto' | 'high' | 'low'
  units: 'km' | 'mi'
  animate: boolean
}

export interface Preset { name: string; mode: Mode; colors: Partial<Colors>; settings: Settings }

export interface HeatSettings {
  on: boolean; source: 'places' | 'mine' | 'demo'; sports: Sport[]
  radius: number; intensity: number; opacity: number; colors: [string, string, string]; animate: boolean
}

export interface Activity {
  id: string; kind: Sport | 'event' | 'group'; title: string; at: LngLat
  when?: string; distance?: number; people?: number; live?: boolean; demo?: boolean
}
export interface Pin { id: string; title: string; at: LngLat; color: string }

export interface Route {
  id: string; name: string; sport: Sport; color: string
  line: LngLat[]; waypoints: LngLat[]; distance: number; duration: number | null
  /** False when the line is straight between points instead of following real paths. */
  routed: boolean
  elevation?: number[]; recordedAt?: string
}

export interface PlacedModel {
  id: string; modelId: string; at: LngLat; scale: number; turn: number
  /** When set, the model replaces the building standing here and is fitted to its footprint. */
  fit: boolean
}
export interface ModelInfo { id: string; name: string; size: [number, number, number] }

export interface Place {
  id: string; name: string; detail: string; at: LngLat; category?: string
  photo?: string; link?: string; bbox?: [number, number, number, number]; zoom?: number
}

export interface BuildingInfo {
  at: LngLat; kind: Kind; height: number; minHeight: number; heightKnown: boolean; estimated: boolean; /** 2: placed by the app in a block that satellites see as built-up, 3: found in satellite pictures. */ origin: number; width: number; depth: number; area: number
  /** What the map calls it and what it is used for. */
  name?: string; use?: string
}
