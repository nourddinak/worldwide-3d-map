/** Builds the 3D buildings and trees of one map tile, away from the main thread. */
import { classifyRings, VectorTile, type VectorTileLayer } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { bytesOf } from '../services/bytes.ts'
import { HEIGHT_DOTS, latFromY, mercPerMetre, mercX, mercY, ROOF_DOTS } from '../geographic/coords.ts'
import { streetHalf } from '../map/streets.ts'
import type { RoofStyle } from '../types/index.ts'
import { addBuilding, addCanopy, CHUNK, classify, clip, CLOTH, estimateHeight, FACADE, fitBox, inset, inside, KINDS, Mesh, signedArea, SPLIT, stairs, STRIDE, type AutoRoof, type Box, type BuildingInput, type Entry, type P } from './buildingGeometry.ts'
import { roomAround, standFree } from './canopy.ts'
import type { DetectReply, DetectRequest } from './detect.worker.ts'
import { buildFloor, madeUpAisles, parkingBays, shoreDistance, SHORE, type Drive, type Floor, type Taken } from './floor.ts'
import { Stencil } from './stencil.ts'
import { addIronTower, EIFFEL } from './ironTower.ts'
import { comesOut, gatesOf, openStreets, placeHouses, Plots, shapesAt, shareOn, splitShape, StreetIndex, streetsThrough, withoutStrips, type Lots, type Street } from './plots.ts'
import { isPassage, isWalked, outlineOf, PAVEMENT, planStreets, readWays, type Streets } from './roads.ts'
import { cornerOf, ringOf } from './rounds.ts'

export interface TileRequest {
  key: string; z: number; x: number; y: number; url: string
  roofStyle: RoofStyle; trees: boolean; revision: number
  /** Draw a realistic ground instead of the plain map. */
  floor: boolean
  /** Building kinds and single spots (tile-local metres) drawn by custom models instead. */
  skipKinds: number[]; skipSpots: P[]
  imagery?: { tiles: string; zoom: number }
  /** Guess heights nobody recorded. */
  estimate: boolean
  /** Also build roof edges, balconies and rooftop units; only for tiles close to the viewer. */
  rich: boolean
  /** This tile is on screen already, so a rough first version would be a step back. */
  shown: boolean
  /** Where the buildings and tree heights found in satellite pictures are, if wanted. */
  detected?: string; canopy?: string
  /** Pictures of the whole Earth: how much of the ground lies under a roof, if wanted, and how tall buildings usually are. */
  roofs?: string; usual: string
  /** Archive with buildings OpenStreetMap does not have yet. */
  extra?: string
}

export interface TileResult {
  key: string; revision: number; size: number; error?: string
  /** Missing when nothing about them has changed since the last answer for this tile. */
  houses?: { solid: Shape; fine: Shape; chunks: Float32Array; buildings: Float32Array; labels: Map<number, Label> }
  /** x, z, size, a random number and the kind of tree, one after the other. */
  trees: Float32Array
  /** Missing when it has not changed either. */
  floor?: Floor
}
/** What the map calls a building and what it is used for, by its place in `buildings`. */
export interface Label { name?: string; use?: string }
export const TREE = { leafy: 0, conifer: 1, palm: 2, bush: 3 }
export const TREE_STRIDE = 5
/** Radius of each kind of crown in metres at size 1. */
const CROWN = [3.1, 2.3, 2.9, 1.4]
export type Shape = ReturnType<Mesh['pack']>
/** The aerial photo for the roofs follows later, so buildings never wait for it. */
export interface PhotoResult { key: string; revision: number; photo: ImageBitmap }

const EXTENT = 4096
type Rgb = [number, number, number]
const CREAM: Rgb[] = [[240, 234, 220], [232, 222, 202], [244, 241, 233], [226, 214, 194], [236, 228, 214], [222, 206, 178]]
const PAINT: Record<number, Rgb[]> = {
  [FACADE.classic]: [[233, 221, 197], [225, 210, 183], [241, 233, 216], [216, 202, 178], [229, 214, 186]],
  [FACADE.modern]: [[236, 234, 230], [212, 210, 206], [194, 199, 204], [228, 217, 200], [168, 174, 180], [222, 206, 188]],
  [FACADE.brick]: [[152, 82, 64], [168, 98, 76], [130, 76, 64], [180, 130, 100], [116, 68, 60], [196, 168, 136]],
  [FACADE.plaster]: [[243, 236, 224], [238, 226, 204], [226, 196, 164], [214, 170, 140], [232, 214, 186], [246, 243, 238], [224, 182, 154]],
  [FACADE.glass]: [[118, 142, 160], [96, 118, 136], [140, 156, 166], [88, 108, 118]],
  [FACADE.concrete]: [[200, 196, 188], [182, 178, 172], [212, 206, 196], [168, 166, 164]],
  [FACADE.hall]: [[208, 212, 216], [180, 190, 198], [226, 224, 218], [146, 164, 180]],
  [FACADE.stone]: [[222, 208, 180], [208, 198, 178], [214, 204, 190]],
}
const OCHRE: Rgb[] = [[232, 214, 184], [221, 199, 165], [240, 229, 208], [212, 184, 150], [228, 208, 180], [238, 219, 188], [204, 178, 150], [244, 240, 230]]
/** Fired-clay tiles on the flat roofs around the Mediterranean, with some grey and white ones. */
const TERRACOTTA: Rgb[] = [[208, 142, 114], [216, 158, 128], [198, 126, 102], [222, 174, 146], [204, 134, 116], [206, 188, 168], [214, 150, 118]]
const WHITE: Rgb[] = [[248, 247, 243], [240, 238, 232], [250, 246, 236]]
const TERRACE: Rgb[] = [[214, 206, 192], [200, 188, 172], [222, 216, 206], [196, 172, 152]]
const TILES: Rgb[] = [[158, 84, 62], [112, 72, 60], [88, 90, 96], [134, 96, 74], [104, 100, 98]]
const BRICKS: Rgb[] = [[152, 82, 64], [168, 98, 76], [130, 76, 64], [180, 130, 100], [140, 84, 70]]
const PALE_BRICKS: Rgb[] = [[176, 128, 104], [190, 150, 124], [164, 112, 92], [202, 172, 146], [182, 140, 116], [150, 96, 80]]
const STUCCO: Rgb[] = [[226, 210, 186], [214, 194, 166], [234, 222, 204], [206, 184, 156], [230, 214, 196]]
const RUBBLE: Rgb[] = [[186, 172, 150], [172, 160, 142], [198, 184, 160]]
const BOARDS: Rgb[] = [[236, 234, 228], [214, 208, 196], [176, 186, 192], [150, 164, 172], [196, 190, 172], [168, 176, 156], [226, 216, 196], [122, 134, 146], [240, 238, 234]]
const TIMBER: Rgb[] = [[124, 86, 56], [102, 70, 46], [142, 102, 66], [88, 62, 42]]
const NORDIC: Rgb[] = [[140, 54, 42], [152, 62, 46], [214, 180, 112], [236, 234, 226], [170, 176, 176], [128, 50, 40]]
const SHINGLES: Rgb[] = [[108, 102, 96], [126, 116, 106], [94, 92, 94], [136, 124, 108], [114, 102, 90], [84, 82, 84]]
const STONE_TILES: Rgb[] = [[92, 84, 78], [106, 96, 88], [84, 80, 80], [118, 84, 64]]
const GLAZED: Rgb[] = [[84, 92, 104], [104, 106, 110], [74, 78, 86], [118, 96, 82], [92, 84, 80]]
const METAL: Rgb[] = [[120, 124, 128], [150, 92, 72], [92, 94, 98], [166, 110, 86], [186, 186, 180]]
const CLAY: Rgb[] = [[194, 124, 94], [182, 112, 84], [204, 140, 108], [176, 120, 96]]
const SLATE: Rgb[] = [[96, 105, 118], [108, 116, 126], [84, 91, 104]]
const PARKING: Rgb[] = [[204, 199, 190], [190, 184, 174], [212, 205, 192], [172, 122, 98], [198, 188, 172]]
const CANOPY: Rgb[] = [[238, 238, 234], [226, 226, 222], [188, 58, 48], [52, 96, 150], [214, 212, 204]]
const FLAT: Rgb[] = [[168, 164, 158], [146, 144, 142], [186, 182, 174], [124, 122, 122], [176, 168, 154], [198, 194, 186]]

/**
 * What buildings usually look like here, as [facade, share] pairs, and the roofs that go with it.
 * shortcut: rough boxes on the globe, not real architecture data; recorded roof shapes, colours and types win where they exist.
 */
const TOWN: Lots = { front: 10, depth: 13, gap: 0.2, setback: 1 }
const SUBURB: Lots = { front: 12, depth: 10, gap: 7, setback: 5 }
const VILLAGE: Lots = { front: 10, depth: 10, gap: 3, setback: 2.5 }
/** One of CLOTH for the walls of a house, the share of houses that have it, and its colours. */
type Look = [number, number, Rgb[]]
/** `lots` is how houses stand where a satellite sees only whole rows or blocks, `homes` and `slopes` what single houses and their roofs are made of. */
interface Place { lots: Lots; mix: [number, number][]; walls?: Rgb[]; decks?: Rgb[]; tiles: Rgb[]; homes?: Look[]; slopes?: Rgb[]; garage?: boolean; timber?: boolean; flat: boolean; roof: (facade: number, height: number, depth: number, full: boolean) => AutoRoof }
const HOMES: Look[] = [[CLOTH.none, 0.6, CREAM], [CLOTH.brick, 0.25, BRICKS], [CLOTH.boards, 0.15, BOARDS]]
function placeAt(lng: number, lat: number): Place {
  const inBox = (w: number, s: number, e: number, n: number) => lng > w && lng < e && lat > s && lat < n
  const { classic, modern, brick, plaster, concrete } = FACADE
  const none = () => 'flat' as const
  if (inBox(-18, 10, 62, 36) || inBox(62, 6, 93, 33)) return { lots: TOWN, mix: [[plaster, 0.82], [modern, 0.18]], tiles: TERRACE, flat: true, roof: none }
  if (inBox(23.5, 34.7, 29, 38.3)) return { lots: TOWN, mix: [[plaster, 1]], walls: WHITE, tiles: TERRACE, flat: true, roof: none }
  // Mexico and the dry coast of Peru: flat roofs, unlike the rest of Latin America.
  if (inBox(-107, 15.5, -92.3, 24) || inBox(-92.3, 18, -86.6, 21.7) || inBox(-107, 24, -97.2, 25.9) || inBox(-107, 25.9, -102.7, 28.9) || inBox(-117.2, 22, -107, 31.3) || inBox(-81.5, -14.2, -76, -4) || inBox(-76, -18.4, -70, -15)) return { lots: TOWN, mix: [[plaster, 0.66], [modern, 0.34]], tiles: TERRACE, flat: true, roof: none }
  if (inBox(-118, -56, -34, 24)) return { lots: TOWN, mix: [[plaster, 0.62], [modern, 0.38]], tiles: CLAY, homes: [[CLOTH.none, 0.72, PAINT[plaster]], [CLOTH.brick, 0.28, PALE_BRICKS]], flat: false, roof: none }
  if (inBox(6.7, 45.75, 9.3, 46.95) || inBox(9.3, 46.2, 13.9, 47.65)) return { lots: VILLAGE, mix: [[plaster, 0.84], [modern, 0.16]], walls: CREAM, tiles: STONE_TILES, homes: [[CLOTH.timber, 0.66, TIMBER], [CLOTH.none, 0.34, CREAM]], timber: true, flat: false, roof: (_, h, d, full) => (full && d < 26 && h < 24 ? 'gabled' : 'flat') }
  if (inBox(-1.5, 43, 7.9, 50.9)) return { lots: SUBURB, mix: [[classic, 0.84], [modern, 0.16]], tiles: SLATE, homes: [[CLOTH.none, 0.72, CREAM], [CLOTH.rubble, 0.16, RUBBLE], [CLOTH.brick, 0.12, BRICKS]], slopes: lat < 45.6 ? CLAY : [...SLATE, [134, 92, 74], [150, 96, 74]], flat: false, roof: (f) => (f === classic ? 'mansard' : 'flat') }
  if (inBox(-11, 35.9, 3.3, 43.6) || inBox(7.4, 35.9, 30, 46.6)) return { lots: SUBURB, mix: [[plaster, 0.72], [classic, 0.12], [modern, 0.16]], walls: OCHRE, decks: TERRACOTTA, tiles: CLAY, homes: [[CLOTH.none, 0.88, OCHRE], [CLOTH.rubble, 0.12, RUBBLE]], flat: false, roof: (f, h, _, full) => (f !== modern && full && h < 13 ? 'hipped' : 'flat') }
  if (inBox(-11, 50.8, 7.4, 61)) return { lots: SUBURB, mix: [[brick, 0.62], [classic, 0.14], [modern, 0.24]], tiles: TILES, homes: [[CLOTH.brick, 0.68, BRICKS], [CLOTH.none, 0.32, CREAM]], flat: false, roof: (f, h, d, full) => (f !== modern && full && d < 14 && h < 18 ? 'gabled' : 'flat') }
  if (inBox(4.5, 57, 32, 71.5)) return { lots: SUBURB, mix: [[plaster, 0.42], [classic, 0.26], [modern, 0.32]], tiles: TILES, homes: [[CLOTH.boards, 0.8, NORDIC], [CLOTH.none, 0.2, CREAM]], flat: false, roof: (f, h, d, full) => (f !== modern && full && d < 20 && h < 26 ? 'gabled' : 'flat') }
  if (inBox(7.4, 45, 45, 71)) return { lots: SUBURB, mix: [[classic, 0.5], [plaster, 0.22], [modern, 0.28]], tiles: CLAY, homes: [[CLOTH.none, 0.86, CREAM], [CLOTH.brick, 0.14, BRICKS]], slopes: [[158, 84, 62], [172, 98, 72], [134, 72, 56], [96, 92, 92], [112, 72, 60]], flat: false, roof: (f, h, d, full) => (f !== modern && full && d < 20 && h < 26 ? 'hipped' : 'flat') }
  if (inBox(-170, 24, -50, 72)) {
    const homes: Look[] = inBox(-125, 24, -93, 37) ? [[CLOTH.brick, 0.6, PALE_BRICKS], [CLOTH.none, 0.4, STUCCO]] : inBox(-88, 24, -79.5, 31) ? [[CLOTH.none, 0.85, STUCCO], [CLOTH.brick, 0.15, PALE_BRICKS]] : [[CLOTH.boards, 0.68, BOARDS], [CLOTH.brick, 0.24, BRICKS], [CLOTH.none, 0.08, STUCCO]]
    return { lots: SUBURB, mix: [[brick, 0.46], [modern, 0.28], [concrete, 0.26]], tiles: TILES, homes, slopes: SHINGLES, garage: true, flat: false, roof: none }
  }
  if (inBox(112, -48, 180, -9)) return { lots: SUBURB, mix: [[modern, 0.5], [brick, 0.3], [concrete, 0.2]], tiles: TILES, homes: [[CLOTH.brick, 0.5, PALE_BRICKS], [CLOTH.boards, 0.3, BOARDS], [CLOTH.none, 0.2, STUCCO]], slopes: METAL, garage: true, flat: false, roof: none }
  if (inBox(93, -12, 150, 54)) return { lots: VILLAGE, mix: [[modern, 0.62], [concrete, 0.26], [brick, 0.12]], tiles: TILES, homes: [[CLOTH.none, 0.64, CREAM], [CLOTH.boards, 0.36, [[206, 200, 190], [150, 132, 114], [120, 116, 114], [232, 228, 220]]]], slopes: lat > 20 ? GLAZED : TILES, flat: false, roof: none }
  return { lots: VILLAGE, mix: [[modern, 0.48], [plaster, 0.3], [brick, 0.22]], tiles: TILES, flat: false, roof: none }
}
const ROOF: Record<string, AutoRoof> = { flat: 'flat', gabled: 'gabled', saltbox: 'gabled', skillion: 'flat', hipped: 'hipped', half_hipped: 'hipped', pyramidal: 'hipped', mansard: 'mansard', gambrel: 'mansard' }

const cache = new Map<string, Promise<ArrayBuffer>>()
const load = (url: string) => {
  let hit = cache.get(url)
  if (!hit) {
    hit = bytesOf(url)
    hit.catch(() => cache.delete(url))
    cache.set(url, hit)
    if (cache.size > 40) cache.delete(cache.keys().next().value!)
  }
  return hit
}

const noise = (a: number, b: number) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
  return s - Math.floor(s)
}
const pick = (list: Rgb[], seed: number) => list[Math.floor(seed * list.length) % list.length]

const paint = new OffscreenCanvas(1, 1).getContext('2d')!
/** OpenStreetMap colours are free text: "#aabbcc", "brown", or nonsense that has to be ignored. */
function parseColor(value: unknown): Rgb | null {
  if (typeof value !== 'string') return null
  paint.fillStyle = '#010203'
  paint.fillStyle = value
  const hex = String(paint.fillStyle)
  if (hex === '#010203' || hex.length !== 7) return null
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), middle = (Math.max(...rgb) + Math.min(...rgb)) / 2
  // People record "red" for brick and tiles; the pure colour would look like plastic.
  const calm = Math.min(1, 55 / Math.max(1, Math.max(...rgb) - middle))
  return rgb.map((v) => middle + (v - middle) * calm) as Rgb
}

/** Draws matching shapes of a layer; `at` turns the layer's own units into canvas pixels. */
const tracer = (at: (p: { x: number; y: number }, width: number) => P): Trace => (ctx, layer, accept, draw) => {
  for (let i = 0; layer && i < layer.length; i++) {
    const f = layer.feature(i)
    if (!accept(f.properties, f.type)) continue
    ctx.beginPath()
    for (const ring of f.loadGeometry()) ring.forEach((p, k) => (k ? ctx.lineTo(...at(p, ctx.canvas.width)) : ctx.moveTo(...at(p, ctx.canvas.width))))
    draw(f.properties)
  }
}

type Ground = Record<string, VectorTileLayer | undefined>
type Trace = (ctx: OffscreenCanvasRenderingContext2D, layer: VectorTileLayer | undefined, accept: (p: Record<string, unknown>, type: number) => boolean, draw: (p: Record<string, unknown>) => void) => void

/** Which trees grow here: the share of conifers and of palms. shortcut: rough boxes, recorded species win. */
function growth(lng: number, lat: number): [number, number] {
  const inBox = (w: number, s: number, e: number, n: number) => lng > w && lng < e && lat > s && lat < n
  const north = Math.abs(lat)
  if (inBox(5, 43.8, 16.5, 47.9) || inBox(-125, 37, -104, 60) || inBox(-2, 42.2, 3, 43.1) || inBox(20, 44.5, 27, 49.5) || inBox(70, 30, 97, 36)) return [0.82, 0]
  if (inBox(-6.6, 32.4, -3.6, 35.4)) return [0.4, 0] // cedar and oak of the Middle Atlas and the Rif
  if (inBox(-7.3, 20, 60, 32.4)) return [0.02, 0.8] // oases
  // Palms belong to dry and hot countries; the humid ones at the same latitude have pines and broadleaved trees.
  if (north > 30 && north < 36 && !inBox(-125, 30, -109, 36) && !inBox(-18, 30, 62, 36)) return [0.24, 0.02]
  return north > 57 ? [0.75, 0] : north > 48 ? [0.35, 0] : north > 36 ? (inBox(-10, 36, 20, 43.8) ? [0.14, 0.12] : [0.2, 0.02]) : north > 24 ? [0.08, 0.3] : [0.03, 0.3]
}

/** Where no trunk and no parked car can stand (streets, walls, water), and what crowns may hardly hang over (streets for cars and houses). */
interface Occupied extends Taken { crown: (x: number, z: number) => boolean; streets: Streets }
function occupied(tile: VectorTile, { outlines: houses, drives, roofs, covered }: Houses, parks: P[][], pools: P[][], size: number, local: (p: { x: number; y: number }) => P): Occupied {
  const TRUNK = 1, CROWN = 2, WALL = 4, WALK = 8, LOT = 16, map = new Stencil(size), rails: P[][] = []
  const ways = tile.layers.transportation, water = tile.layers.water
  for (let i = 0; ways && i < ways.length; i++) {
    const f = ways.feature(i), p = f.properties, foot = p.class === 'path' || p.class === 'track', rail = p.class === 'rail' || p.class === 'transit'
    if (f.type !== 2 || p.brunnel === 'tunnel' || !(foot || rail)) continue
    for (const raw of f.loadGeometry()) {
      const line = raw.map(local)
      map.line(line, streetHalf(p) + (foot ? 0.7 : 0.9), TRUNK)
      if (rail) map.line(line, streetHalf(p), CROWN)
      if (p.class === 'rail') rails.push(line) // trams share the street, trains do not
    }
  }
  for (const ring of houses) { map.fill([ring], TRUNK | CROWN | WALL); map.line([...ring, ring[0]], 0.9, TRUNK) }
  for (const ring of parks) map.fill([ring], LOT)
  for (const ring of roofs) map.fill([ring], CROWN)
  const streets = planStreets(readWays(tile, local, covered), rails, (x, z) => map.has(x, z, WALL), (x, z) => map.has(x, z, WALL | LOT), size / 2)
  for (const { line, half, way } of streets.pieces) {
    map.line(line, half + 0.9, TRUNK)
    map.line(line, half, CROWN)
    if (isWalked(way)) map.line(line, half + PAVEMENT, WALK)
  }
  for (const j of streets.joints) if (j.arms.length > 1) map.fill([outlineOf(j, 0.6)], TRUNK)
  for (const r of streets.rounds) {
    const ring = ringOf(r)
    map.line(ring, r.half + 0.9, TRUNK)
    map.line(ring, r.half, CROWN)
    for (const c of r.corners) { const corner = cornerOf(c, 0.6); if (corner) map.fill([corner.ring], TRUNK) }
  }
  for (let i = 0; water && i < water.length; i++) {
    const f = water.feature(i)
    if (f.type === 3) map.fill(f.loadGeometry().map((r) => r.map(local)), TRUNK)
  }
  for (const d of drives) map.line(d.line, d.half + 0.8, TRUNK)
  for (const ring of pools) { map.fill([ring], TRUNK | CROWN); map.line([...ring, ring[0]], 0.9, TRUNK) }
  return { streets, by: (x, z) => map.has(x, z, TRUNK), crown: (x, z) => map.has(x, z, CROWN), walk: (x, z) => map.has(x, z, WALK), take: (line) => map.line(line, 1.2, TRUNK) }
}

/** Real single trees where somebody mapped them; elsewhere trees inside mapped or satellite-detected woods, scrub, orchards and parks. */
function plantTrees(tile: VectorTile, ground: Ground, canopy: Float32Array | undefined, own: Trace, far: Trace, houses: P[][], hedges: P[][], size: number, local: (p: { x: number; y: number }) => P, lng: number, lat: number, parent: (p: { x: number; y: number }) => P, { by: noTrunk, crown: noCrown }: Occupied, coast?: (x: number, z: number) => number): Float32Array {
  const out: number[] = [], [wild, inland] = growth(lng, lat), half = size / 2
  // People plant far fewer conifers around their houses than grow in the woods.
  const homes = new Set<number>(), yard = (x: number, z: number) => Math.floor(x / 40) * 4099 + Math.floor(z / 40)
  for (const [[x, z]] of houses) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) homes.add(yard(x + i * 40, z + j * 40))
  const conifers = (x: number, z: number) => (homes.has(yard(x, z)) ? wild * 0.2 : wild)
  // Seafronts in warm countries are lined with palms.
  const palmsAt = (x: number, z: number) => (coast && Math.abs(lat) < 44 && Math.abs(x) < half && Math.abs(z) < half && coast(x, z) < 170 ? Math.max(inland, 0.95) : inland)
  const spot8 = (x: number, z: number) => (Math.floor(x / 5) & 7) * 8 + (Math.floor(z / 5) & 7)
  const single = new Set<number>(), cell = (x: number, z: number) => Math.floor(x / 40) * 4099 + Math.floor(z / 40)
  const kerb = new Set<number>()
  const add = (x: number, z: number, scale: number, r: number, kind: number) => {
    const at = standFree(x, z, noTrunk)
    if (!at || Math.abs(at[0]) > half || Math.abs(at[1]) > half) return
    if (at[0] !== x || at[1] !== z) {
      // Trees moved aside line up along the kerb; only one may take each spot there.
      const c = Math.floor(at[0] / 5) * 4099 + Math.floor(at[1] / 5)
      if (kerb.has(c)) return
      kerb.add(c)
    }
    out.push(at[0], at[1], Math.min(scale, Math.max(0.45, (roomAround(at[0], at[1], noCrown) + 1.5) / CROWN[kind])), r, kind)
  }
  const { land } = ground
  for (let i = 0; land && i < land.length; i++) {
    const f = land.feature(i)
    if (f.properties.subtype !== 'tree' || f.type === 3) continue
    const tags = String(f.properties.source_tags ?? ''), tall = Number(/"height":"([\d.]+)/.exec(tags)?.[1])
    const kind = /needle|pinus|picea|abies|cedrus|cupressus/i.test(tags) ? TREE.conifer : /palm|phoenix|washingtonia|arecaceae|cocos/i.test(tags) ? TREE.palm : -1
    const put = (x: number, z: number) => {
      const r = noise(Math.round(x * 5), Math.round(z * 5))
      single.add(cell(x, z)).add(cell(x, z) * 64 + spot8(x, z))
      add(x, z, tall > 1 ? Math.min(3.4, tall / 8.6) : 0.6 + r * 0.35, r, kind >= 0 ? kind : noise(r, 3) < palmsAt(x, z) * 0.8 ? TREE.palm : noise(r, 4) < conifers(x, z) * 0.4 ? TREE.conifer : TREE.leafy)
    }
    for (const line of f.loadGeometry()) {
      const points = line.map(parent)
      if (f.type === 1) points.forEach((p) => put(...p))
      else for (let k = 1; k < points.length; k++) {
        const [p, q] = [points[k - 1], points[k]], n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 8))
        for (let t = 0; t < n; t++) put(p[0] + ((q[0] - p[0]) * t) / n, p[1] + ((q[1] - p[1]) * t) / n)
      }
    }
  }

  // Clipped hedges: small bushes shoulder to shoulder.
  let clipped = 0
  for (const line of hedges) for (let k = 1; k < line.length; k++) {
    const [p, q] = [line[k - 1], line[k]], n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 1.3))
    for (let t = 0; t < n && clipped < 2500; t++) {
      const x = p[0] + ((q[0] - p[0]) * t) / n, z = p[1] + ((q[1] - p[1]) * t) / n
      if (Math.abs(x) < half && Math.abs(z) < half && !noTrunk(x, z)) { out.push(x, z, 0.62, 0.35 + noise(x, z) * 0.1, TREE.bush); clipped++ }
    }
  }

  // Measured tree heights beat every guess below.
  if (canopy) {
    for (let i = 0; i < canopy.length; i += 3) {
      const [x, z] = local({ x: canopy[i], y: canopy[i + 1] }), h = canopy[i + 2], r = noise(Math.round(x * 5), Math.round(z * 5))
      // Low things on a street are lorries, signs and lamps rather than trees.
      if (single.has(cell(x, z) * 64 + spot8(x, z)) || (h < 5 && noTrunk(x, z))) continue
      const kind = h < 3 ? TREE.bush : noise(r, 4) < conifers(x, z) ? TREE.conifer : h > 4 && h < 16 && noise(r, 3) < palmsAt(x, z) * (coast && coast(x, z) < 170 ? 0.8 : 0.5) ? TREE.palm : TREE.leafy
      add(x, z, kind === TREE.bush ? 1.1 + r * 0.6 : (h * (0.92 + r * 0.16)) / 8.4, r, kind)
    }
    return new Float32Array(out)
  }

  // The mask holds what grows in each spot: red for trees (weak in parks), green for bushes, blue for orchards.
  const N = 1024
  const ctx = new OffscreenCanvas(N, N).getContext('2d', { willReadFrequently: true })!
  const paint = (color: string, trace: Trace, layer: VectorTileLayer | undefined, accept: (p: Record<string, unknown>, type: number) => boolean) => {
    ctx.fillStyle = color
    trace(ctx, layer, (p, t) => t === 3 && accept(p, t), () => ctx.fill('evenodd'))
  }
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, N, N)
  const { park, landcover, landuse, water } = tile.layers
  paint('#00ff00', far, ground.land_cover, (p) => p.subtype === 'shrub' || p.subtype === 'moss')
  paint('#ff0000', far, ground.land_cover, (p) => p.subtype === 'forest' || p.subtype === 'mangrove')
  paint('#500000', own, park, () => true)
  paint('#500000', own, landcover, (p) => p.subclass === 'park' || p.subclass === 'garden')
  paint('#ff0000', own, landcover, (p) => p.class === 'wood')
  paint('#00ff00', far, land, (p) => p.subtype === 'shrub')
  paint('#000', own, landcover, (p) => p.class === 'farmland' || p.class === 'sand' || p.class === 'rock' || p.class === 'ice')
  paint('#0000ff', far, ground.land_use, (p) => p.class === 'orchard')
  paint('#000', own, landuse, (p) => p.class === 'pitch' || p.class === 'track' || p.class === 'cemetery')
  paint('#000', own, water, () => true)
  const mask = ctx.getImageData(0, 0, N, N).data
  let wood = 0, scrub = 0
  for (let i = 0; i < mask.length; i += 64) { if (mask[i] > 40) wood++; if (mask[i + 1] > 128) scrub++ }
  const share = (size * size) / (mask.length / 64)
  // Spacing widens in big forests so one tile never holds more than about 6000 trees and 2500 bushes.
  const grow = (gap: number, use: (x: number, z: number, m: number, i: number, j: number) => void, jitter: number) => {
    const n = Math.floor(size / gap)
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = (i + 0.5 + (noise(i + 0.5, j) - 0.5) * jitter) * gap, z = (j + 0.5 + (noise(j, i + 0.7) - 0.5) * jitter) * gap
      use(x - half, z - half, (Math.floor((z / size) * N) * N + Math.floor((x / size) * N)) * 4, i, j)
    }
  }
  if (wood) grow(Math.max(8.5, Math.sqrt((wood * share) / 6000)), (x, z, m, i, j) => {
    if (mask[m] <= 40 || (mask[m] < 160 && (noise(i, j) > 0.22 || single.has(cell(x, z))))) return
    const deep = mask[m] >= 160, r = noise(j, i + 0.7)
    add(x, z, 0.7 + noise(i + 0.5, j) * 0.7, r, noise(r, 4) < conifers(x, z) * (deep ? 1 : 0.4) ? TREE.conifer : !deep && noise(r, 3) < palmsAt(x, z) * 0.7 ? TREE.palm : TREE.leafy)
  }, 0.95)
  if (scrub) grow(Math.max(10, Math.sqrt((scrub * share) / 2500)), (x, z, m, i, j) => { if (mask[m + 1] > 128 && noise(i, j) < 0.75) add(x, z, 0.5 + noise(j, i) * 0.9, noise(i, j + 0.3), noise(j, i + 0.9) < 0.12 ? TREE.leafy : TREE.bush) }, 0.95)
  grow(7, (x, z, m, i, j) => { if (mask[m + 2] > 128) add(x, z, 0.42 + noise(i, j) * 0.1, noise(i, j), TREE.leafy) }, 0.08)
  return new Float32Array(out)
}

const wait = (ms: number) => new Promise<undefined>((r) => setTimeout(r, ms))

async function aerialPhoto(req: TileRequest): Promise<ImageBitmap | undefined> {
  if (!req.imagery) return
  const n = 2 ** (req.imagery.zoom - req.z)
  const canvas = new OffscreenCanvas(n * 256, n * 256)
  const ctx = canvas.getContext('2d')!
  let loaded = 0
  await Promise.all(Array.from({ length: n * n }, async (_, k) => {
    const i = k % n, j = Math.floor(k / n)
    const url = req.imagery!.tiles.replace('{z}', String(req.imagery!.zoom)).replace('{x}', String(req.x * n + i)).replace('{y}', String(req.y * n + j))
    try {
      const r = await fetch(url)
      if (!r.ok) return
      ctx.drawImage(await createImageBitmap(await r.blob()), i * 256, j * 256, 256, 256)
      loaded++
    } catch { /* a missing photo tile leaves the plain roof colour */ }
  }))
  return loaded === n * n ? canvas.transferToImageBitmap() : undefined
}

async function tileOf(url: string, z: number, x: number, y: number): Promise<Ground | undefined> {
  const bytes = await ask('tile', url, { z, x, y })
  return bytes?.length ? new VectorTile(new PbfReader(bytes as Uint8Array)).layers : undefined // the map's own buildings and parks are enough on their own
}
/** Buildings found in aerial photos by Microsoft and Google, for places volunteers have not mapped yet. */
const extraBuildings = async (req: TileRequest) => (req.extra ? (await tileOf(req.extra, req.z, req.x, req.y))?.building : undefined)
/** Land cover seen by satellites (10 m), single trees and land use. It lives next to the extra buildings and ends at zoom 13. */
async function groundOf(req: TileRequest): Promise<Ground | undefined> {
  const url = req.extra?.replace(/buildings\.pmtiles$/, 'base.pmtiles')
  return url && url !== req.extra ? tileOf(url, req.z - 1, req.x >> 1, req.y >> 1) : undefined
}

/** The whole building that a drawn part belongs to. */
interface Whole { box: Box; area: number; mx: number; my: number }
/** `deck` is a car park with several floors, `roof` one that stands on posts; `span` marks what was raised to let a road through. */
interface Found { use?: 'deck' | 'roof'; span?: boolean; gates?: Entry[]; rings: P[][]; area: number; height: number; minHeight: number; known: boolean; cut: boolean; mx: number; my: number; more: Record<string, unknown>; origin?: number; iron?: boolean; seen?: boolean; whole?: Whole }

/** Metres of room above a street that runs through a building. */
const ARCH = 5.2, GATEWAY = 3.8

/** What cameras in the sky take for a building here are cars, lorries and slabs of concrete. */
const OPEN = /^(parking|parking_space|pitch|track|playground|pedestrian|plaza|construction|runway|taxiway|apron|helipad|bridge|platform|swimming_pool)$/
/** Answers whether a spot lies on such an area of the wider ground tile. */
function areaAt(ground: Ground | undefined, at: (p: { x: number; y: number }) => P, accept: (kind: string, tags: string) => boolean) {
  const outer: P[][] = [], holes: P[][] = []
  for (const name of ['land_use', 'infrastructure']) for (let i = 0, layer = ground?.[name]; layer && i < layer.length; i++) {
    const f = layer.feature(i)
    if (f.type !== 3 || !accept(String(f.properties.class), String(f.properties.source_tags ?? ''))) continue
    for (const raw of f.loadGeometry()) {
      const ring = raw.slice(0, -1).map(at)
      if (ring.length > 2) (signedArea(ring) > 0 ? outer : holes).push(ring)
    }
  }
  const on = shapesAt(outer), off = shapesAt(holes)
  return (x: number, z: number) => on(x, z).length > off(x, z).length
}
/** Turns a building into a roof on posts. */
const onPosts = (b: Found): Found => { const height = b.known ? Math.max(2.9, b.height) : b.area > 900 ? 6.5 : 4.3; return { ...b, use: 'roof', height, minHeight: height - 0.55 } }

/** For every outer wall: does a neighbour of similar height stand against it? Those walls have no windows. */
function partyWalls(found: Found[], heights: number[]): boolean[][] {
  const grid = new Map<number, number[]>(), walls: number[] = []
  const key = (x: number, z: number) => Math.floor(x / 12) * 4099 + Math.floor(z / 12)
  found.forEach((b, n) => {
    if (b.minHeight) return
    const ring = b.rings[0]
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]), id = walls.length
      if (len < 1) return
      walls.push(n, p[0], p[1], (q[0] - p[0]) / len, (q[1] - p[1]) / len, len)
      let last = NaN
      for (let t = 0, steps = Math.ceil(len / 3); t <= steps; t++) {
        const k = key(p[0] + ((q[0] - p[0]) * t) / steps, p[1] + ((q[1] - p[1]) * t) / steps)
        if (k === last) continue
        last = k
        const list = grid.get(k)
        if (list) list.push(id)
        else grid.set(k, [id])
      }
    })
  })
  return found.map((b, n) => b.rings[0].map((p, i) => {
    if (b.minHeight) return false
    const q = b.rings[0][(i + 1) % b.rings[0].length], len = Math.hypot(q[0] - p[0], q[1] - p[1])
    if (len < 1) return false
    const ux = (q[0] - p[0]) / len, uz = (q[1] - p[1]) / len
    // A long wall that a neighbour only touches somewhere keeps its windows.
    return (len > 14 ? [0.12, 0.5, 0.88] : [0.5]).every((t) => {
      const mx = p[0] + ux * len * t, mz = p[1] + uz * len * t
      return (grid.get(key(mx, mz)) ?? []).some((w) => {
        // A tower looks out over the roofs next door, so it only goes without windows beside another one.
        if (walls[w] === n || heights[walls[w]] < heights[n] * (heights[n] > 42 ? 0.9 : 0.45)) return false
        const dx = mx - walls[w + 1], dz = mz - walls[w + 2], along = dx * walls[w + 3] + dz * walls[w + 4]
        return along > 0 && along < walls[w + 5] && Math.abs(dx * walls[w + 4] - dz * walls[w + 3]) < 0.5 && Math.abs(ux * walls[w + 4] - uz * walls[w + 3]) < 0.15
      })
    })
  }))
}

/** Many buildings have a name but no type; often the name says it. */
function typeOf(q: Record<string, unknown>) {
  if (q.class) return String(q.class)
  const name = String(q['@name'] ?? '')
  return /\b(church|chapel|cathedral|église|iglesia|kirche|chiesa)\b/i.test(name) ? 'church' : /\b(mosque|mosquée|masjid|cami|camii)\b|مسجد|جامع/i.test(name) ? 'mosque' : /\bparking (garage|deck|structure|ramp)\b|\b(car park|parkhaus|avenue deck)\b/i.test(name) ? 'parking' : /\bh[oô]tel\b/i.test(name) ? 'hotel' : ''
}

const isLandmark = (q: Record<string, unknown>) => q.subtype === 'religious' || q.subtype === 'military' || /church|cathedral|chapel|mosque|temple|castle|monument|palace/.test(typeOf(q))

/**
 * Answers where buildings are missing from the map, by how much of the built-up land around a spot has any.
 * In packed towns houses fill every block, so a bare one next to mapped ones is a gap in the map; elsewhere it may well be a lawn or a yard, so only quarters without any houses count.
 */
function gapsIn(blocks: Uint8Array, n: number, found: Found[], lots: Lots, size: number) {
  const side = Math.ceil(size / 80), area = new Float32Array(side * side), houses = new Uint16Array(side * side), land = new Float32Array(side * side), known = new Float32Array(side * side)
  const index = (v: number) => Math.max(0, Math.min(side - 1, Math.floor((v / size + 0.5) * side)))
  const near = new Stencil(size)
  for (const b of found) {
    const ring = b.rings[0], box = fitBox(ring), c = index(box.z) * side + index(box.x)
    area[c] += Math.min(b.area, 900) // one mall or school says nothing about the houses around it
    if (b.area < 350) houses[c]++
    near.fill([ring], 1)
    near.line([...ring, ring[0]], 8, 1)
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (blocks[j * n + i]) {
    const x = ((i + 0.5) / n - 0.5) * size, z = ((j + 0.5) / n - 0.5) * size, c = index(z) * side + index(x)
    land[c]++
    if (near.has(x, z, 1)) known[c]++
  }
  const packed = lots.gap < 1, sum = (list: ArrayLike<number>, cx: number, cz: number, r: number) => { let all = 0; for (let i = Math.max(0, cx - r); i <= Math.min(side - 1, cx + r); i++) for (let j = Math.max(0, cz - r); j <= Math.min(side - 1, cz + r); j++) all += list[j * side + i]; return all }
  const answers = new Map<number, boolean>()
  return (x: number, z: number) => {
    const cx = index(x), cz = index(z), at = cz * side + cx
    let answer = answers.get(at)
    if (answer === undefined) {
      const cells = (Math.min(side - 1, cx + 1) - Math.max(0, cx - 1) + 1) * (Math.min(side - 1, cz + 1) - Math.max(0, cz - 1) + 1)
      // The quarter and the whole town around it: in a town that is mapped, what is left bare are squares, walls and gardens.
      const bare = (r: number, most: number) => sum(known, cx, cz, r) < sum(land, cx, cz, r) * most
      const empty = sum(houses, cx, cz, 1) < 15 && sum(area, cx, cz, 1) / (cells * 6400) < 0.1
      answer = packed ? empty || (bare(2, 0.75) && bare(8, 0.6)) : empty && bare(8, 0.3)
      answers.set(at, answer)
    }
    return answer
  }
}

/**
 * Houses for blocks that no list of buildings has. Satellites do tell there, for every ten metres, how much of the ground is roof;
 * what the map knows to be a road, a park, a pitch or a school yard is taken out, and only what is then still wide enough gets houses.
 */
function missingHouses(tile: VectorTile, ground: Ground, roofs: Float32Array, found: Found[], lots: Lots, size: number, local: (p: { x: number; y: number }) => P, own: Trace, far: Trace): P[][] {
  const { transportation: roads, water, landuse, park, aeroway } = tile.layers
  if (!roads) return []
  const sheet = (n: number) => { const c = new OffscreenCanvas(n, n), ctx = c.getContext('2d', { willReadFrequently: true })!; ctx.imageSmoothingQuality = 'high'; return { c, ctx, read: () => ctx.getImageData(0, 0, n, n) } }
  // Bright where at least a good third of the ground is roof; stretching the picture blurs the ten-metre steps away.
  const shares = sheet(ROOF_DOTS), dots = shares.ctx.createImageData(ROOF_DOTS, ROOF_DOTS)
  for (let i = 0; i < roofs.length; i++) { dots.data.fill(Math.min(255, (roofs[i] * 128) / 38), i * 4, i * 4 + 3); dots.data[i * 4 + 3] = 255 }
  shares.ctx.putImageData(dots, 0, 0)
  // Schools, parks, pitches, cemeteries, car parks and so on stay open.
  const clear = (ctx: OffscreenCanvasRenderingContext2D) => {
    ctx.fillStyle = ctx.strokeStyle = '#000'
    far(ctx, ground.land_use, (p, t) => t === 3 && p.subtype !== 'residential' && p.subtype !== 'protected', () => ctx.fill('evenodd'))
    far(ctx, ground.infrastructure, (_, t) => t === 3, () => ctx.fill('evenodd'))
    own(ctx, landuse, (p, t) => t === 3 && !/residential|suburb|quarter|neighbourhood/.test(String(p.class)), () => ctx.fill('evenodd'))
    for (const layer of [park, aeroway]) own(ctx, layer, (_, t) => t === 3, () => ctx.fill('evenodd'))
  }
  const K = 512, rough = sheet(K)
  rough.ctx.drawImage(shares.c, 0, 0, K, K)
  clear(rough.ctx)
  const bright = rough.read().data, mask = new Uint8Array(K * K)
  for (let i = 0; i < mask.length; i++) if (bright[i * 4] > 128) mask[i] = 1
  const blocks = withoutStrips(mask, K, 1)
  const unknown = gapsIn(blocks, K, found, lots, size)

  const N = 2048, metre = N / size, { ctx, read } = sheet(N)
  ctx.drawImage(shares.c, 0, 0, N, N)
  clear(ctx)
  ctx.lineWidth = 6 * metre
  own(ctx, water, () => true, () => { ctx.stroke(); ctx.fill('evenodd') })
  own(ctx, roads, () => true, (p) => { ctx.lineWidth = (streetHalf(p) * 2 + 1) * metre; ctx.stroke() })
  ctx.lineWidth = 4 * metre
  ctx.beginPath()
  for (const b of found) { b.rings[0].forEach((p, i) => { const x = (p[0] / size + 0.5) * N, y = (p[1] / size + 0.5) * N; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y) }); ctx.closePath() }
  ctx.stroke()
  ctx.fill('nonzero')
  const streets: (Street & { rank: number })[] = [], order = ['minor', 'tertiary', 'secondary', 'primary', 'service', 'track', 'path']
  for (let i = 0; i < roads.length; i++) {
    const f = roads.feature(i), rank = order.indexOf(String(f.properties.class))
    if (f.type !== 2 || rank < 0 || f.properties.brunnel) continue
    for (const line of f.loadGeometry()) if (line.length > 1) streets.push({ line: line.map(local), half: streetHalf(f.properties), rank })
  }
  // Every house can be reached; roofs far from any street are barns and greenhouses.
  const reach = sheet(N)
  reach.ctx.lineCap = reach.ctx.lineJoin = 'round'
  own(reach.ctx, roads, (p, t) => t === 2 && order.includes(String(p.class)) && !p.brunnel, (p) => { reach.ctx.lineWidth = (streetHalf(p) + 70) * 2 * metre; reach.ctx.stroke() })
  ctx.globalCompositeOperation = 'destination-in'
  ctx.drawImage(reach.c, 0, 0)
  const pixels = read().data, cells = new Uint8Array(N * N)
  for (let i = 0; i < cells.length; i++) if (pixels[i * 4] > 128) cells[i] = 1
  return placeHouses(streets.sort((a, b) => a.rank - b.rank), new Plots(size, N, cells), lots, unknown, noise)
}

let detector: MessagePort | null = null
const questions = new Map<number, (data?: Float32Array | Uint8Array) => void>()
let asked = 0
function ask(what: DetectRequest['what'], url: string, { z, x, y }: Pick<TileRequest, 'z' | 'x' | 'y'>): Promise<Float32Array | Uint8Array | undefined> {
  if (!detector) return Promise.resolve(undefined)
  const id = ++asked
  detector.postMessage({ id, what, url, z, x, y } satisfies DetectRequest)
  return Promise.race([new Promise<Float32Array | Uint8Array | undefined>((done) => questions.set(id, done)), wait(45000)]).finally(() => questions.delete(id))
}

/** Is this tile emptier than its built-up land suggests? Only then are detected buildings worth their megabytes. */
function sparse(req: TileRequest, tile: VectorTile, extra: VectorTileLayer | undefined, ground: Ground | undefined) {
  const N = 64, ctx = new OffscreenCanvas(N, N).getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#fff'
  const at = (v: number, side: number, n: number) => ((v * 2) / EXTENT - (side & 1)) * n
  tracer((p, n) => [at(p.x, req.x, n), at(p.y, req.y, n)])(ctx, ground?.land_cover, (p, t) => t === 3 && p.subtype === 'urban', () => ctx.fill('evenodd'))
  const pixels = ctx.getImageData(0, 0, N, N).data
  let urban = 0
  for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 128) urban++
  const km = 1 / 2 ** req.z / mercPerMetre(latFromY((req.y + 0.5) / 2 ** req.z)) / 1000
  let mapped = tile.layers.building?.length ?? 0
  for (let i = 0; extra && i < extra.length; i++) if (!String(extra.feature(i).properties['@geometry_source']).startsWith('OpenStreetMap')) mapped++
  return mapped < 60 + (urban / (N * N)) * km * km * 550
}

/** Detected shapes that are not on the map yet, straightened and cut into single buildings. `large` is for well-mapped towns: only big ones that touch nothing mapped, and everything in quarters nobody has drawn. */
function detectedHouses(data: Float32Array, tile: VectorTile, found: Found[], lots: Lots, size: number, local: (p: { x: number; y: number }) => P, open: (x: number, z: number) => boolean, least: number, large = false) {
  const N = 1024, ctx = new OffscreenCanvas(N, N).getContext('2d', { willReadFrequently: true })!
  ctx.beginPath()
  for (const b of found) { b.rings[0].forEach((p, i) => { const x = (p[0] / size + 0.5) * N, y = (p[1] / size + 0.5) * N; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y) }); ctx.closePath() }
  ctx.fill('nonzero')
  const mask = ctx.getImageData(0, 0, N, N).data
  const mapped = ([x, z]: P) => { const a = Math.floor((x / size + 0.5) * N), b = Math.floor((z / size + 0.5) * N); return a >= 0 && b >= 0 && a < N && b < N && mask[(b * N + a) * 4 + 3] > 128 }
  const drawn = new Map<number, P>(), square = (x: number, z: number) => Math.floor(x / 60) * 4099 + Math.floor(z / 60)
  for (const b of found) { const box = fitBox(b.rings[0]), c = square(box.x, box.z), [n, area] = drawn.get(c) ?? [0, 0]; drawn.set(c, [n + 1, area + b.area]) }
  // A quarter with a few big buildings is as well mapped as one with many small ones.
  const blank = (x: number, z: number) => {
    let n = 0, area = 0
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const [m, a] = drawn.get(square(x + i * 60, z + j * 60)) ?? [0, 0]; n += m; area += a }
    return n < 4 && area < 2600
  }
  const halls: P[][] = [], use = tile.layers.landuse
  for (let i = 0; use && i < use.length; i++) {
    const f = use.feature(i)
    if (f.type === 3 && /industrial|commercial|retail|school|university|college|hospital|military|stadium|railway/.test(String(f.properties.class))) for (const ring of f.loadGeometry()) halls.push(ring.map(local))
  }
  const streets = new StreetIndex(), roads = tile.layers.transportation
  for (let i = 0; roads && i < roads.length; i++) {
    const f = roads.feature(i)
    if (f.type === 2 && !f.properties.brunnel && f.properties.class !== 'ferry') for (const line of f.loadGeometry()) streets.add(line.map(local), streetHalf(f.properties))
  }
  const out: { ring: P[]; height: number }[] = []
  for (let i = 0; i < data.length;) {
    const height = data[i], corners = data[i + 1], ring: P[] = []
    for (let k = 0; k < corners; k++) ring.push(local({ x: data[i + 2 + k * 2], y: data[i + 3 + k * 2] }))
    i += 2 + corners * 2
    const mx = ring.reduce((s, p) => s + p[0], 0) / corners, mz = ring.reduce((s, p) => s + p[1], 0) / corners
    const strict = large && !blank(mx, mz), area = Math.abs(signedArea(ring))
    if (area < (strict ? 300 : Math.max(14, large ? least : 0)) || shareOn(ring, open) > 0.5) continue
    // Nobody builds rows of little houses fifteen metres high: that is one big building.
    for (const part of splitShape(ring, lots, strict || (height > 15 && area > 350) || halls.some((h) => inside(h, mx, mz)))) {
      const cx = part.reduce((s, p) => s + p[0], 0) / part.length, cz = part.reduce((s, p) => s + p[1], 0) / part.length
      if ([[cx, cz] as P, ...part.map((p): P => [(p[0] + cx) / 2, (p[1] + cz) / 2])].filter(mapped).length < (strict ? 1 : 2)) for (const piece of openStreets(part, streets.near(part))) out.push({ ring: piece, height })
    }
  }
  return out
}

interface Sources { extra?: VectorTileLayer; ground?: Ground; detected?: Float32Array; canopy?: Float32Array; large?: boolean; roofs?: Float32Array; usual?: Float32Array; shore?: Uint8Array }

/** Where things are in a tile, in metres from its middle. */
function frame(req: TileRequest) {
  const lat = latFromY((req.y + 0.5) / 2 ** req.z)
  const size = 1 / 2 ** req.z / mercPerMetre(lat)
  const unit = size / EXTENT
  const local = (p: { x: number; y: number }): P => [p.x * unit - size / 2, p.y * unit - size / 2]

  // The ground tile covers four of ours.
  const parent = (p: { x: number; y: number }): P => local({ x: p.x * 2 - (req.x & 1) * EXTENT, y: p.y * 2 - (req.y & 1) * EXTENT })
  const own = tracer((p, n) => [(p.x * n) / EXTENT, (p.y * n) / EXTENT])
  const far = tracer((p, n) => { const q = parent(p); return [(q[0] / size + 0.5) * n, (q[1] / size + 0.5) * n] })
  return { lat, size, unit, local, parent, own, far }
}

/** `kept` is what stands and runs where, for as long as neither the houses nor the `ground` change. */
interface Houses { shown: TileResult['houses']; outlines: P[][]; heights: number[]; drives: Drive[]; roofs: P[][]; cars: number[]; covered: (x: number, z: number) => boolean; kept?: { ground?: Ground; parks: P[][]; pools: P[][]; taken: Occupied } }
/** The houses made up for a tile: the close-up detail and the usual heights arrive later, but do not move them. */
const placed = new WeakMap<VectorTile, { from: unknown[]; rings: P[][] }>()
function raiseHouses(req: TileRequest, tile: VectorTile, { extra, ground, detected, large, roofs, usual }: Sources): Houses {
  const { lat, size, unit, local, parent, own, far } = frame(req)
  // Road points in 32 m cells, to find which side of a building faces the street.
  const roads = new Map<number, [number, number, number][]>(), through: Street[] = [], tunnels: Street[] = [], edges = new StreetIndex()
  const cell = (x: number, z: number) => Math.floor(x / 32) * 4099 + Math.floor(z / 32)
  const street = tile.layers.transportation
  for (let i = 0; street && i < street.length; i++) {
    const f = street.feature(i)
    if (f.type !== 2 || /rail|transit|ferry|path|pier/.test(String(f.properties.class))) continue
    const wide = streetHalf(f.properties), side = f.properties.class === 'service', tunnel = f.properties.brunnel === 'tunnel'
    for (const raw of f.loadGeometry()) {
      const line = raw.map(local)
      if (line.length > 1) (tunnel ? tunnels : through).push({ line, half: wide, side })
      if (!tunnel) edges.add(line, wide)
    }
    if (f.properties.class === 'motorway') continue
    for (const line of f.loadGeometry()) for (let k = 1; k < line.length; k++) {
      const a = local(line[k - 1]), b = local(line[k])
      const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6)
      for (let t = 0; t <= steps; t++) {
        const p: [number, number, number] = [a[0] + ((b[0] - a[0]) * t) / (steps || 1), a[1] + ((b[1] - a[1]) * t) / (steps || 1), wide]
        const c = cell(p[0], p[1]), list = roads.get(c)
        if (list) list.push(p)
        else roads.set(c, [p])
      }
    }
  }
  const toStreet = (x: number, z: number): P | undefined => {
    let best: P | undefined, dist = 45
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of roads.get(cell(x + i * 32, z + j * 32)) ?? []) {
      const d = Math.hypot(p[0] - x, p[1] - z)
      if (d < dist && d > 0.5) { dist = d; best = [(p[0] - x) / d, (p[1] - z) / d] }
    }
    return best
  }

  /** The way from a door or garage straight ahead to the street, when there is one within reach. */
  const drives: Drive[] = []
  const lead = ({ at: [x, z], out: [ox, oz] }: Entry, half: number) => {
    for (let t = 1; t < 30; t++) {
      const px = x + ox * t, pz = z + oz * t
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of roads.get(cell(px + i * 32, pz + j * 32)) ?? []) if (Math.hypot(p[0] - px, p[1] - pz) < p[2] + 0.5) {
        if (t > 2) drives.push({ line: [[x, z], [px, pz]], half })
        return
      }
    }
  }
  const mesh = new Mesh(), fine = new Mesh()
  const list: number[] = []
  const place = placeAt(((req.x + 0.5) / 2 ** req.z) * 360 - 180, lat)
  const half = size / 2
  const found: Found[] = []
  const known = new Map<number, Record<string, unknown>>()
  // Landmarks are often drawn in many parts; each part inside the outline belongs to it.
  const landmarks: P[][] = [], outlines: P[][] = [], wholes: Whole[] = []
  const spot = (mx: number, my: number) => Math.round(mx / 3) * 8191 + Math.round(my / 3)
  const collect = (layer: VectorTileLayer | undefined, own: boolean) => {
    for (let i = 0; layer && i < layer.length; i++) {
      const f = layer.feature(i), q = f.properties
      if (f.type !== 3 || q.is_underground) continue
      const inOsm = !own && String(q['@geometry_source']).startsWith('OpenStreetMap')
      const height = own ? Number(q.render_height) || 0 : Number(q.height) || (Number(q.num_floors) || 0) * 3.1 || 5
      const minHeight = Number(own ? q.render_min_height : q.min_height) || 0
      if (height - minHeight < 0.5) continue
      // The tiles say exactly 5 m when there is neither a height nor a number of floors.
      const measured = height !== 5 || minHeight > 0
      for (const polygon of classifyRings(f.loadGeometry())) {
        const outer = polygon[0]
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
        for (const p of outer) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y) }
        const cut = x0 <= -63 || y0 <= -63 || x1 >= EXTENT + 63 || y1 >= EXTENT + 63
        // A building near the edge is in two tiles: the one holding its middle draws it.
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2
        // An outline drawn around the parts of a building.
        if (q.hide_3d) { const ring = outer.slice(0, -1).map(local); if (!cut && ring.length > 2) { outlines.push(ring); wholes.push({ box: fitBox(ring), area: Math.abs(signedArea(ring)), mx, my }) } continue }
        // OpenStreetMap buildings are already in the map tile; from here they only add their type, roof and colours.
        if (inOsm) { known.set(spot(mx, my), q); if (isLandmark(q)) landmarks.push(polygon[0].map(local)); continue }
        if (!cut && (mx < 0 || my < 0 || mx >= EXTENT || my >= EXTENT)) continue
        let rings = polygon.map((r) => r.slice(0, -1).map(local))
        // A building too big for the overlap was cut by the tile: trim it at the exact edge so both halves meet.
        if (cut) rings = rings.map((r) => clip(clip(clip(clip(r, 1, 0, -half), -1, 0, -half), 0, 1, -half), 0, -1, -half))
        rings = rings.filter((r) => r.length > 2)
        const area = rings.length ? Math.abs(signedArea(rings[0])) : 0, around = rings.length ? rings[0].reduce((sum, p, i, r) => sum + Math.hypot(p[0] - r[(i || r.length) - 1][0], p[1] - r[(i || r.length) - 1][1]), 0) : 0
        // Slivers left over from drawing parts of a building would stand there like a blade, tall ones even when they are a little wider.
        if (area >= 1.5 && area / around > (height > 12 && around * around > area * 40 ? 1.3 : 0.4)) found.push({ rings, area, height, minHeight, known: measured, cut, mx, my, more: q, seen: !own })
      }
    }
  }
  collect(tile.layers.building, true)
  // Parts of one building get one look.
  const holding = shapesAt(outlines)
  if (outlines.length) for (const b of found) { const c = b.rings[0].reduce((s, p) => [s[0] + p[0] / b.rings[0].length, s[1] + p[1] / b.rings[0].length], [0, 0]); b.whole = wholes[holding(c[0], c[1])[0]] }
  collect(extra, false)

  const n = 2 ** req.z, ex = (mercX(EIFFEL.lng) * n - req.x) * EXTENT, ey = (mercY(EIFFEL.lat) * n - req.y) * EXTENT
  if (ex > 0 && ey > 0 && ex < EXTENT && ey < EXTENT) {
    const part = (b: Found) => b.height > 20 && Math.hypot(b.mx - ex, b.my - ey) * unit < 80
    const all = found.filter(part), floor = all.find((b) => b.area > 4000)
    if (floor) {
      const { x, z, angle } = fitBox(floor.rings[0]), r = EIFFEL.side / 2, c = Math.cos(angle) * r, s = Math.sin(angle) * r
      found.splice(0, found.length, ...found.filter((b) => !part(b)), { ...floor, rings: [[[x + c - s, z + s + c], [x - c - s, z - s + c], [x - c + s, z - s - c], [x + c + s, z + s - c]]], area: 1000, height: EIFFEL.height, minHeight: 0, iron: true })
    }
  }

  const told = found.filter((b) => b.whole && b.known), described = new Set(told.map((b) => b.whole)), parts = shapesAt(told.map((b) => b.rings[0]))
  for (const b of found) {
    const more = known.get(spot(b.mx, b.my))
    if (!more) {
      const all = b.whole && known.get(spot(b.whole.mx, b.whole.my))
      if (all) b.more = { class: all.class, subtype: all.subtype, ...b.more }
      continue
    }
    b.more = { ...more, ...b.more }
    const height = Number(more.height) || (Number(more.num_floors) || 0) * 3.1
    // The height on record is that of the highest part.
    if (!b.known && height > 2 && !described.has(b.whole)) { b.height = height; b.known = true }
  }

  // What stands here according to the map: a building, a car park with several floors, a roof on posts, or nothing at all.
  const sizes = found.filter((b) => !b.seen).map((b) => b.area).sort((a, b) => a - b), least = sizes.length > 150 ? Math.min(300, sizes[sizes.length >> 1] * 0.4) : 0
  const open = areaAt(ground, parent, (kind, tags) => OPEN.test(kind) && !/multi-storey|underground|rooftop|"building"/.test(tags))
  const stacked = areaAt(ground, parent, (kind, tags) => kind === 'parking' && /multi-storey/.test(tags)), lot = areaAt(ground, parent, (kind, tags) => kind === 'parking' && /"parking":"surface"/.test(tags))
  found.splice(0, found.length, ...found.flatMap((b): Found[] => {
    const type = typeOf(b.more), ring = b.rings[0]
    // In a well-mapped town, small things that only a satellite has noticed are containers and lorries.
    if (b.seen && /Microsoft|Google|doi/.test(String(b.more['@geometry_source'])) && (b.area < least || (b.known && b.height < 2.4) || shareOn(ring, open) > 0.5)) return []
    // An outline whose parts are all there would only hide them.
    if (!b.known && described.has(b.whole) && shareOn(ring, (x, z) => parts(x, z).length > 0) > 0.85) return []
    if (b.iron || b.minHeight > 2) return [b]
    if (/^(roof|carport)$/.test(type)) return [onPosts(b)]
    if (b.area < 350 || (type && type !== 'parking')) return [b]
    // Some people draw a car park at ground level as a building.
    if (!b.known && shareOn(ring, lot) > 0.8) return []
    if ((type === 'parking' || shareOn(ring, stacked) > 0.6) && fitBox(ring).d > 13) return [{ ...b, use: 'deck', height: b.known ? Math.max(3.6, b.height) : 10.2 + Math.floor(noise(b.area, 11) * 3) * 3.1 }]
    return [b]
  }))

  // No building stands on a road: footbridges and blocks with an archway span it, and shapes only seen from above give way.
  const within = shapesAt(found.filter((b) => b.minHeight < 3).map((b) => b.rings[0])), covered = (x: number, z: number) => within(x, z).length > 0
  through.push(...tunnels.filter((t) => isPassage(t.line, covered)))
  const inTheWay = streetsThrough(found.map((b) => b.rings[0]), through)
  found.splice(0, found.length, ...found.flatMap((b, n): Found[] => {
    if (b.minHeight > 3 || b.iron || b.use === 'roof') return [b]
    const outline = b.rings[0], box = fitBox(outline), whole = b.whole ?? { box, area: b.area, mx: b.mx, my: b.my }
    const part = (ring: P[]): Found => ({ ...b, whole, area: Math.abs(signedArea(ring)), rings: [ring, ...b.rings.slice(1).filter((hole) => hole.every((p) => inside(ring, ...p)))] })
    if (b.seen) { const rest = openStreets(outline, edges.near(outline)); return rest[0] === outline ? [b] : rest.map(part) }
    const all = inTheWay.get(n) ?? [], streets = all.filter((s) => !s.side || (b.use !== 'deck' && comesOut(outline, s.whole!)))
    if (!streets.length) return [all.length ? { ...b, gates: [...new Set(all.map((s) => s.whole!))].flatMap((line) => gatesOf(outline, line)) } : b]
    const low = streets.every((s) => s.side)
    if (low && b.area < 130) return [onPosts(b)]
    if (b.area < 40) return []
    const room = low ? GATEWAY : ARCH, raised = { span: true, minHeight: room, height: Math.max(b.height, room + (low ? 2.6 : 3.4)) }
    const over: P[][] = [], beside = openStreets(outline, streets.map((s) => ({ ...s, half: s.half + 1 })), over)
    if (box.d < 9 && box.w > box.d * 2.2 && (!low || over.reduce((sum, r) => sum + Math.abs(signedArea(r)), 0) > b.area * 0.45)) return [{ ...b, ...raised }]
    return [...beside.map(part), ...over.map((ring) => ({ ...part(ring), ...raised }))]
  }))

  // Heights measured from space are blurry: whole floors, now and then one more or less, look like the real street.
  if (detected) for (const { ring, height } of detectedHouses(detected, tile, found, place.lots, size, local, open, least, large)) {
    const r = noise(Math.round(ring[0][0]), Math.round(ring[0][1])), floors = Math.max(1, Math.round(height / 3.1) + (height > 5 ? (r > 0.8 ? 1 : r < 0.2 ? -1 : 0) : 0))
    const x = ring.reduce((s, p) => s + p[0], 0) / ring.length, z = ring.reduce((s, p) => s + p[1], 0) / ring.length
    found.push({ rings: [ring], area: Math.abs(signedArea(ring)), height: floors * 3.1 + 0.5, minHeight: 0, known: true, cut: false, mx: (x + half) / unit, my: (z + half) / unit, more: {}, origin: 3 })
  }
  const from = [extra, ground, detected, large, roofs]
  let filled = placed.get(tile)
  if (ground && roofs && !filled?.from.every((v, i) => v === from[i])) placed.set(tile, filled = { from, rings: missingHouses(tile, ground, roofs, found, place.lots, size, local, own, far) })
  if (ground && roofs) for (const ring of filled!.rings) {
    const x = ring.reduce((s, p) => s + p[0], 0) / ring.length, z = ring.reduce((s, p) => s + p[1], 0) / ring.length
    found.push({ rings: [ring], area: Math.abs(signedArea(ring)), height: 6.2, minHeight: 0, known: false, cut: false, mx: (x + half) / unit, my: (z + half) / unit, more: {}, origin: 2 })
  }

  // How built-up each 80 m square is, and the real heights measured there.
  const blocks = new Map<string, { area: number; heights: number[] }>()
  const block = (b: Found, i = 0, j = 0) => `${Math.floor((b.mx * unit) / 80) + i},${Math.floor((b.my * unit) / 80) + j}`
  for (const b of found) {
    if (b.minHeight) continue
    const at = block(b), cell = blocks.get(at) ?? { area: 0, heights: [] }
    cell.area += b.area
    if (b.known && b.area > 30 && b.height < 40) cell.heights.push(b.height)
    blocks.set(at, cell)
  }
  /** What satellites measured around here, when it is a sensible number for houses. */
  const measured = (x: number, y: number) => { const at = (v: number) => Math.max(0, Math.min(HEIGHT_DOTS - 1, Math.floor(v * HEIGHT_DOTS))), h = usual?.[at(y) * HEIGHT_DOTS + at(x)] ?? 0; return h > 2.5 && h < 40 ? h : undefined }
  const surroundings = new Map<string, { density: number; usual?: number }>()
  const around = (b: Found) => {
    const at = block(b), known = surroundings.get(at)
    if (known) return known
    let area = 0, cells = 0
    const heights: number[] = []
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const c = blocks.get(block(b, i, j))
      if (c) { area += c.area; cells++; heights.push(...c.heights) }
    }
    heights.sort((x, y) => x - y)
    // Where every house has a garage, houses are wide and low: a full suburb there is no dense town.
    const result = { density: (area / (Math.max(cells, 3) * 6400)) * (place.garage ? 0.6 : 1), usual: heights.length > 4 ? heights[heights.length >> 1] : measured((b.mx / EXTENT), b.my / EXTENT) }
    surroundings.set(at, result)
    return result
  }

  // Sorted into blocks, so whole blocks outside the view can be skipped while drawing.
  const chunkOf = (b: Found) => {
    const i = (v: number) => Math.max(0, Math.min(SPLIT - 1, Math.floor((v / EXTENT) * SPLIT)))
    return i(b.my) * SPLIT + i(b.mx)
  }
  found.sort((a, b) => chunkOf(a) - chunkOf(b))
  // Both halves of a building that lies in two tiles have to come out alike, although neither tile knows the other half.
  const seeds = found.map((b) => (b.cut ? noise(b.height, 3) : noise(Math.round((b.whole ?? b).mx), Math.round((b.whole ?? b).my))))
  const near = found.map(around)
  const heights = found.map((b, n) => (!b.known && !b.use && req.estimate ? b.cut ? 7.8 : estimateHeight((b.whole ?? b).area, near[n].density, seeds[n], near[n].usual) + (place.timber && b.area > 80 && seeds[n] > 0.35 ? 2.9 : 0) : b.height))
  found.forEach((b, n) => { if (b.span) heights[n] = Math.max(heights[n], b.minHeight + (b.minHeight < ARCH ? 2.6 : 3.4)) })
  const shared = partyWalls(found, heights), standing = found.map((_, n) => n).filter((n) => found[n].minHeight < 2.5)
  // A small building that touches nothing is a hut or a kiosk, not a slice of a city block.
  found.forEach((b, n) => {
    if (b.origin === 2) heights[n] = Math.min(heights[n], Math.max(3.7, Math.sqrt(b.area) * 1.05)) // nobody builds a tower on a small plot
    if (!b.known && !b.use && req.estimate && !b.cut && !b.whole && !shared[n].includes(true)) heights[n] = Math.min(heights[n], Math.max(3.2, Math.sqrt(b.area) * 1.3 * Math.min(1, b.area / 80)))
  })
  const chunks = new Float32Array(SPLIT * SPLIT * CHUNK)
  for (let i = 0; i < SPLIT * SPLIT; i++) {
    chunks[i * CHUNK + 4] = ((i % SPLIT) + 0.5 - SPLIT / 2) * (size / SPLIT)
    chunks[i * CHUNK + 5] = (Math.floor(i / SPLIT) + 0.5 - SPLIT / 2) * (size / SPLIT)
  }

  const labels = new Map<number, Label>(), cars: number[] = [], clear = (x: number, z: number) => edges.near([[x, z]]).every(({ line: [a, b], half }) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)))
    return Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) > half + 0.4
  })
  found.forEach((b, n) => {
    const { rings, area, minHeight, cut } = b, seed = seeds[n], height = heights[n], { density } = near[n]
    const estimated = !b.known && req.estimate
    const box = fitBox(rings[0]), whole = b.whole ?? { box, area, mx: b.mx, my: b.my }, main = area > whole.area * 0.45
    const sized = cut && height < 42 ? 'apartment' : classify(whole.area, height, density)
    const type = String(b.more.subtype ?? ''), civic = /education|medical|civic|entertainment/.test(type), factory = /industrial|warehouse|hangar|factory/.test(String(b.more.class ?? ''))
    // A big low building with a courtyard, in a tightly built centre, or no deeper than a row of houses is a palace, a block or a terrace, not a warehouse. Neither are schools and hospitals.
    const kind = b.use ? 'hall' : sized === 'hall' && !factory && (rings.length > 1 || density > 0.4 || civic || (whole.box.d < 22 && type !== 'industrial' && type !== 'agricultural')) ? 'apartment' : sized
    const small = kind === 'house' || kind === 'shed'
    const street = small && !main ? undefined : toStreet(box.x, box.z)
    const k = KINDS.indexOf(kind)

    // Streets tend to match, so the block counts as much as the building itself.
    const taste = cut ? noise(seed, 5) : (noise(Math.floor((whole.mx * unit) / 110), Math.floor((whole.my * unit) / 110)) + noise(seed, 5)) / 2
    let share = 0, facade = small ? (kind === 'shed' ? FACADE.plain : FACADE.house) : (place.mix.find(([, w]) => (share += w) >= taste) ?? place.mix[0])[0]
    if (civic && kind === 'apartment' && facade !== FACADE.classic) facade = noise(seed, 8) < 0.6 ? FACADE.modern : place.mix[0][0] === FACADE.brick ? FACADE.brick : FACADE.concrete
    if (kind === 'hall') facade = FACADE.hall
    if (kind === 'tower') facade = noise(seed, 8) < (whole.area < 350 && !cut ? 0.3 : 0.6) ? FACADE.glass : place.mix[0][0] === FACADE.brick && noise(seed, 7) < 0.6 ? FACADE.brick : FACADE.concrete
    const landmark = isLandmark(b.more) || landmarks.some((r) => inside(r, box.x, box.z))
    if (landmark) facade = FACADE.stone
    else if (factory && !small) facade = FACADE.hall
    else if (type === 'residential' && facade === FACADE.glass) facade = FACADE.concrete
    if (facade === FACADE.house && place.flat) facade = FACADE.plaster

    const recorded = ROOF[String(b.more.roof_shape)]
    const autoRoof = recorded ?? (landmark && !place.flat && box.w * box.d < 90 && height > 16 ? 'hipped' : landmark && !place.flat && box.w > box.d * 1.5 && box.d < 32 && area > box.w * box.d * 0.72 ? 'gabled' : landmark ? 'flat' : small ? (place.flat || !main ? 'flat' : seed > (place.timber ? 0.93 : 0.62) ? 'hipped' : 'gabled') : kind === 'apartment' ? place.roof(facade, height, box.d, main && area / (box.w * box.d) > 0.72) : 'flat')
    let part = 0
    const homes = place.homes ?? HOMES, look = small && !place.flat && !landmark ? homes.find(([, w]) => (part += w) >= noise(seed, 15)) ?? homes[0] : undefined
    const paint = look ? look[2] : place.walls && (facade === FACADE.plaster || (facade === FACADE.modern && place.decks)) ? place.walls : PAINT[facade] ?? CREAM
    // Alpine inns are timber above a white ground floor, like the houses around them.
    const timber = place.timber && kind === 'apartment' && facade === FACADE.plaster && height < 20 && noise(seed, 16) < 0.6
    const skipped = !cut && !minHeight && (req.skipKinds.includes(k) || req.skipSpots.some((p) => Math.hypot(p[0] - box.x, p[1] - box.z) < 2))
    const first = mesh.vertices, fineFirst = fine.vertices, index = mesh.indices, fineIndex = fine.indices
    const input: BuildingInput = {
      open: b.span, rings, height, minHeight, seed, street, facade, cloth: timber ? CLOTH.timber : look?.[0], garage: place.garage && area > 90, south: lat < 0, shared: shared[n], flatRegion: place.flat, roofStyle: cut ? 'flat' : req.roofStyle, autoRoof,
      landmark, shop: kind === 'apartment' && !civic && !minHeight && density > 0.26 && facade !== FACADE.stone && noise(seed, 12) < 0.55,
      tank: place.mix[0][0] === FACADE.brick && place.tiles === TILES && lat > 24 && lat < 45 && facade === FACADE.brick && height > 18 && height < 80 && noise(seed, 14) < 0.5,
      wall: parseColor(b.more.colour ?? b.more.facade_color) ?? pick(timber ? TIMBER : paint, noise(seed, 6)),
      roof: parseColor(b.more.roof_color) ?? pick(autoRoof === 'mansard' || (landmark && !place.flat && !place.decks) ? SLATE : place.flat ? TERRACE : autoRoof === 'flat' || (req.roofStyle === 'flat' && place.decks) ? (kind === 'hall' || kind === 'tower' ? FLAT : place.decks ?? FLAT) : small ? place.slopes ?? place.tiles : place.tiles, noise(seed, 9)),
      terrace: !!place.decks && kind === 'apartment',
    }, close = req.rich && !cut ? fine : undefined
    if (b.use === 'deck') Object.assign(input, { facade: FACADE.hall, cloth: CLOTH.decks, roofStyle: 'flat', autoRoof: 'flat', wall: parseColor(b.more.colour ?? b.more.facade_color) ?? pick(PARKING, noise(seed, 6)), roof: [150, 149, 145] })
    if (b.use === 'roof') Object.assign(input, { wall: parseColor(b.more.roof_color) ?? pick(CANOPY, noise(seed, 6)), roof: parseColor(b.more.roof_color) ?? pick(FLAT, noise(seed, 9)) })
    const made = skipped ? undefined : b.iron ? void addIronTower(mesh, box) : b.use === 'roof' ? void addCanopy(mesh, input, clear, box) : addBuilding(mesh, input, box, kind, close)
    if (close && !skipped && !small && !minHeight) for (const { at: [x, z], out: [ox, oz] } of b.gates ?? []) {
      const high = Math.min(3.1, height - 0.5), on = (u: number, y: number, off: number): [number, number, number] => [x - oz * u + ox * off, y, z + ox * u + oz * off]
      const panel = (u: number, low: number, top: number, off: number, color: Rgb) => close.quad(on(-u, low, off), on(u, low, off), on(u, top, off), on(-u, top, off), [ox, 0, oz], [FACADE.plain, 0, 0, 0], color)
      panel(2.6, -3, high + 0.25, 0.07, [206, 202, 194])
      panel(2.35, -3, high, 0.11, b.use ? [30, 30, 32] : [112, 116, 120])
      if (b.use) panel(2.35, high - 0.3, high, 0.15, [222, 172, 44])
    }
    if (b.use === 'deck' && close && !skipped) {
      // Bays and cars on the top floor, laid out like those of any other car park.
      const edge = inset(rings[0], () => 1) ?? rings[0], rooms = [stairs(box, 1), stairs(box, -1)], top = height - 0.8
      const free = (x: number, z: number) => inside(edge, x, z) && ![...rings.slice(1), ...rooms].some((r) => inside(r, x, z))
      for (const aisle of madeUpAisles(rings[0])) for (const [x, z, turn] of parkingBays(aisle, free).bays) {
        const dx = Math.sin(turn), dz = Math.cos(turn), r = noise(Math.round(x * 3), Math.round(z * 3))
        const at = (u: number, v: number): [number, number, number] => [x + dz * u + dx * v, top + 0.05, z - dx * u + dz * v]
        close.quad(at(1.2, -2.4), at(1.3, -2.4), at(1.3, 2.4), at(1.2, 2.4), [0, 1, 0], [FACADE.plain, 0, 0, 0], [232, 230, 222])
        if (r < 0.42) cars.push(x, z, turn + (r < 0.2 ? Math.PI : 0), noise(Math.round(z * 3) + 5, Math.round(x * 3)), top, box.x, box.z)
      }
    }
    if (made?.gate) lead(made.gate, 2.5)
    if (made?.door && density < 0.34) lead(made.door, 0.65)
    const at = chunkOf(b) * CHUNK
    if (!chunks[at + 1]) chunks[at] = index
    if (!chunks[at + 3]) chunks[at + 2] = fineIndex
    chunks[at + 1] += mesh.indices - index
    chunks[at + 3] += fine.indices - fineIndex
    chunks[at + 6] = Math.max(chunks[at + 6], height + 5)
    // Front is whichever of the four sides looks at the street.
    const c = Math.cos(box.angle), s = Math.sin(box.angle)
    const sides: [P, number, number][] = [[[-s, c], box.w, box.d], [[s, -c], box.w, box.d], [[c, s], box.d, box.w], [[-c, -s], box.d, box.w]]
    const to = street ?? sides[0][0]
    const front = sides.reduce((a, b) => (b[0][0] * to[0] + b[0][1] * to[1] > a[0][0] * to[0] + a[0][1] * to[1] + 0.05 ? b : a))
    const row = [box.x, box.z, front[0][0], front[0][1], front[1], front[2], height, minHeight, k, first, mesh.vertices - first, area, (skipped ? 1 : 0) + (b.use === 'deck' ? 2 : b.use === 'roof' ? 4 : 0), b.origin ?? (estimated ? 1 : 0), fineFirst, fine.vertices - fineFirst]
    const use = typeOf(b.more) || String(b.more.subtype ?? ''), name = b.more['@name']
    if (use || name) labels.set(list.length / STRIDE, { name: name ? String(name) : undefined, use })
    if (row.length !== STRIDE) throw new Error('Building row does not match STRIDE')
    list.push(...row)
  })
  return { shown: { solid: mesh.pack(), fine: fine.pack(), chunks, buildings: new Float32Array(list), labels }, outlines: standing.map((n) => found[n].rings[0]), heights: standing.map((n) => heights[n]), drives, cars, covered, roofs: found.filter((b) => b.use === 'roof').map((b) => b.rings[0]) }
}

/** The ground and the trees around the houses. */
function layOut(req: TileRequest, tile: VectorTile, houses: Houses, { ground, canopy, shore }: Sources): Pick<TileResult, 'floor' | 'trees'> {
  const { lat, size, local, parent, own, far } = frame(req), lng = ((req.x + 0.5) / 2 ** req.z) * 360 - 180
  /** Shapes from the wider ground tile that reach into this one. */
  const shapes = (layer: string, type: 2 | 3, accept: (p: Record<string, unknown>) => boolean) => {
    const from = ground?.[layer], out: P[][] = [], edge = size / 2
    for (let i = 0; from && i < from.length; i++) {
      const f = from.feature(i)
      if (f.type !== type || !accept(f.properties)) continue
      for (const raw of f.loadGeometry()) {
        const ring = raw.map(parent)
        if (type === 3) ring.pop()
        // Holes run the other way round.
        if ((type === 2 || (ring.length > 2 && signedArea(ring) > 0)) && ring.some((p) => Math.max(Math.abs(p[0]), Math.abs(p[1])) < edge)) out.push(ring)
      }
    }
    return out
  }
  const { outlines, heights, drives } = houses
  // Parking bays claim their place, so a new ground starts afresh.
  if (!houses.kept || houses.kept.ground !== ground || req.floor) {
    const pools = shapes('water', 3, (p) => p.class === 'swimming_pool'), parks = shapes('infrastructure', 3, (p) => p.class === 'parking' && !/underground|multi-storey|street_side|"lane"|rooftop|sheds|carports/.test(String(p.source_tags ?? '')))
    houses.kept = { ground, parks, pools, taken: occupied(tile, houses, parks, pools, size, local) }
  }
  const { parks, pools, taken } = houses.kept
  const floor = req.floor ? buildFloor({
    tile, far: (ctx, layer, accept) => far(ctx, ground?.[layer], (p, t) => t === 3 && accept(p), () => ctx.fill('evenodd')), houses: outlines, tall: heights,
    parks, pools, drives, streets: taken.streets, taken, above: houses.cars,
    size, lat, dry: placeAt(lng, lat).flat, rich: req.rich, shore, random: noise,
  }) : undefined
  /** Metres from the sea. */
  const coast = shore && ((x: number, z: number) => (128 - shore[(1 + Math.floor((z / size + 0.5) * 256)) * SHORE + 1 + Math.floor((x / size + 0.5) * 256)]) * 2)
  return { floor, trees: req.trees ? plantTrees(tile, ground ?? {}, canopy, own, far, outlines, shapes('infrastructure', 2, (p) => p.class === 'hedge'), size, local, lng, lat, parent, taken, coast) : new Float32Array() }
}

const send = (r: TileResult) => self.postMessage(r, { transfer: [
  ...[...(r.houses ? [...Object.values(r.houses.solid), ...Object.values(r.houses.fine), r.houses.chunks, r.houses.buildings] : []), r.trees, ...(r.floor ? [r.floor.lanes, r.floor.laneIndex, r.floor.cars] : [])].map((a) => (a as Float32Array).buffer),
  ...(r.floor ? [r.floor.mask, r.floor.open] : []),
] })

/** The tiles around this one decide how far the sea is, so its colours run on across tile edges. */
async function findShore(req: TileRequest, tile: VectorTile): Promise<Uint8Array | undefined> {
  const ocean = (t: VectorTile) => { const l = t.layers.water; for (let i = 0; l && i < l.length; i++) if (l.feature(i).properties.class === 'ocean') return true; return false }
  if (!ocean(tile)) return
  const T = 256, ctx = new OffscreenCanvas(T * 3, T * 3).getContext('2d', { willReadFrequently: true })!, path = `/${req.z}/${/\/(\d+)\/\d+(?:\.\w+)?$/.exec(req.url)?.[1]}/${req.y}`, n = 2 ** req.z
  await Promise.all(Array.from({ length: 9 }, async (_, k) => {
    const i = (k % 3) - 1, j = Math.floor(k / 3) - 1
    let t = tile
    if (i || j) try { t = new VectorTile(new PbfReader(new Uint8Array(await load(req.url.replace(path, `/${req.z}/${(((req.x + i) % n) + n) % n}/${req.y + j}`))))) } catch { return }
    ctx.save()
    ctx.beginPath(); ctx.rect((i + 1) * T, (j + 1) * T, T, T); ctx.clip()
    tracer((p) => [(i + 1 + p.x / EXTENT) * T, (j + 1 + p.y / EXTENT) * T])(ctx, t.layers.water, (p, type) => type === 3 && p.class === 'ocean', () => ctx.fill('evenodd'))
    ctx.restore()
  }))
  const pixels = ctx.getImageData(0, 0, T * 3, T * 3).data
  return shoreDistance((i) => pixels[i * 4 + 3] > 128, T * 3, 1 / n / mercPerMetre(latFromY((req.y + 0.5) / n)) / T)
}

self.onmessage = async ({ data: req }: MessageEvent<TileRequest | MessagePort>) => {
  if (req instanceof MessagePort) {
    detector = req
    req.onmessage = ({ data }: MessageEvent<DetectReply>) => questions.get(data.id)?.(data.data)
    return
  }
  try {
    const photo = aerialPhoto(req), got: Sources = {}
    const trees = req.trees && req.canopy ? ask('trees', req.canopy, req).then((d) => { got.canopy = d as Float32Array }) : undefined
    const more = Promise.all([extraBuildings(req).then((l) => { got.extra = l }), groundOf(req).then((g) => { got.ground = g })])
    const tile = new VectorTile(new PbfReader(new Uint8Array(await load(req.url))))
    const find = async () => { if (req.detected) got.detected = await ask('buildings', req.detected, req) as Float32Array }
    // Hardly a building on the map, or close to the viewer: they are needed in any case, so ask without waiting for the others.
    const few = (tile.layers.building?.length ?? 0) < 150, early = few || req.rich ? find() : undefined
    const land = async () => { if (req.roofs && tile.layers.transportation) got.roofs = await ask('roofs', req.roofs, req) as Float32Array }
    const soil = few ? land() : undefined, tall = req.estimate ? ask('heights', req.usual, req).then((d) => { got.usual = d as Float32Array }) : undefined
    let decided = few, complete = false
    const houses = more.then(async () => {
      const empty = few || sparse(req, tile, got.extra, got.ground)
      decided = true
      if (empty) { await Promise.all([early ?? find(), soil ?? land()]); return }
      // A well-mapped city still misses the odd mall or school. Beside mapped houses, small shapes are courtyards and sheds, so only large ones count.
      got.large = true
      await early
    }).then(() => { complete = true })
    const coast = findShore(req, tile).then((d) => { got.shore = d })
    const all = Promise.all([trees, houses, coast, tall]).then(() => true)
    void photo.then((image) => { if (image) self.postMessage({ key: req.key, revision: req.revision, photo: image } satisfies PhotoResult, { transfer: [image] }) })
    // Show what the map tile has right away, then with its close-up detail, and add each slower source as it arrives.
    // Only what depends on a source that came in since the last answer is built again.
    let raised: Houses | undefined, seen: unknown[] = []
    const answer = (rich: boolean, s: Sources) => {
      const now = [rich, s.extra, s.detected, s.large, s.ground, s.roofs, s.usual, s.shore], old = raised && now.slice(0, 7).every((v, i) => v === seen[i]) ? raised : undefined
      raised = old ?? raiseHouses({ ...req, rich }, tile, s)
      const floor = req.floor && !(old && now.every((v, i) => v === seen[i]))
      seen = now
      send({ key: req.key, revision: req.revision, size: frame(req).size, houses: old ? undefined : raised.shown, ...layOut({ ...req, rich, floor }, tile, raised, s) })
    }
    let detailed = !req.rich
    for (let shown = -1; !(await Promise.race([all, wait(450)]));) {
      const ready = { ...got, detected: decided ? got.detected : undefined, roofs: got.detected && got.roofs }
      // Wait for the names and types of buildings; where the map hardly has any, for those seen from space.
      if (req.shown && !(few ? complete : decided)) continue
      const parts = Object.values({ ...ready, shore: undefined }).filter(Boolean).length
      if (parts !== shown || !detailed) {
        const rich = req.rich && (req.shown || shown >= 0)
        detailed ||= rich
        answer(rich, ready)
      }
      shown = parts
    }
    answer(req.rich, { ...got, roofs: got.detected && got.roofs })
    // The server may have been down for a moment; look once more later.
    if (req.detected && !got.detected && (req.rich || !got.large)) {
      await wait(15000)
      await find()
      if (got.detected || got.roofs) answer(req.rich, { ...got })
    }
  } catch (e) {
    self.postMessage({ key: req.key, revision: req.revision, error: e instanceof Error ? e.message : String(e) })
  }
}
