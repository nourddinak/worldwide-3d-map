/** What the ground of a tile looks like: a mask of materials, streets with their markings, sports courts, parked cars and how far the sea is. Runs in the worker. */
import type { VectorTile } from '@mapbox/vector-tile'
import earcut from 'earcut'
import { streetHalf } from '../map/streets.ts'
import { classify, clip, fitBox, inside, signedArea, type P } from './buildingGeometry.ts'
import { AISLE, isBig, isSide, isWalked, outlineOf, lengthOf, PAVEMENT, walk, type Joint, type Streets } from './roads.ts'
import { cornerOf, ringOf } from './rounds.ts'

/** Numbers per corner of a street or court: x, z, across, along, kind, half width, clear start (of a pavement: where its kerb is), clear end, length, MARKS. */
export const LANE_STRIDE = 10
/** The ground of a tile is a net of this many squares each way. */
export const GRID = 48
export const LANE = { path: 0, pavement: 1, asphalt: 2, rail: 3, tennis: 4, football: 5, ball: 6, drive: 7, bays: 8, pool: 9 }
/** x, z, direction, random number, metres above the ground, and the spot whose height counts. */
export const CAR_STRIDE = 7
const MOST_CARS = 5000
/** Side of the grid of sea distances, including one spare square around the tile. */
export const SHORE = 258
/** `open` is how much of the sky each spot sees between the buildings. */
export interface Floor { mask: ImageBitmap; open: ImageBitmap; lanes: Float32Array; laneIndex: Uint32Array; cars: Float32Array; shore?: Uint8Array; sea: boolean; dry: boolean; lat: number }

/** What the last number of a street says: how many lanes, and which of these apply. */
export const MARKS = { oneway: 8, crossingAtStart: 16, crossingAtEnd: 32, margin: 64, shoulder: 128 }
/** Metres beside the lanes for parked cars, or for the hard shoulder of a motorway. */
export const MARGIN = 2.2

/** Flat shapes on the ground. They are painted in the order of their layers, because two of them in the same place cannot hide each other in any other way. */
class Lanes {
  data: number[] = []
  private layers = new Map<number, number[]>()
  private point(x: number, z: number, u: number, v: number, rest: number[]) { return this.data.push(x, z, u, v, ...rest) / LANE_STRIDE - 1 }
  private index(layer: number) {
    let list = this.layers.get(layer)
    if (!list) this.layers.set(layer, list = [])
    return list
  }
  order() { return new Uint32Array([...this.layers].sort((a, b) => a[0] - b[0]).flatMap((l) => l[1])) }
  /** `along` is how far down its street a line begins that was cut at the edge of the tile. */
  ribbon(line: P[], half: number, layer: number, kind: number, from = -1, to = -1, lanes = 0, length = 0, along = 0) {
    const rest = [kind, half, from, to, length, lanes], index = this.index(layer)
    let v = along, before = -1
    line.forEach((p, i) => {
      const a = line[i - 1] ?? p, b = line[i + 1] ?? p, l = dist(a, p) || 1, m = dist(p, b) || 1
      let nx = -(p[1] - a[1]) / l - (b[1] - p[1]) / m, nz = (p[0] - a[0]) / l + (b[0] - p[0]) / m
      const n = Math.hypot(nx, nz) || 1
      nx /= n; nz /= n
      const [ex, ez] = i ? [-(p[1] - a[1]) / l, (p[0] - a[0]) / l] : [-(b[1] - p[1]) / m, (b[0] - p[0]) / m]
      const w = half / Math.max(0.5, nx * ex + nz * ez)
      if (i) v += dist(a, p)
      const left = this.point(p[0] + nx * w, p[1] + nz * w, half, v, rest)
      this.point(p[0] - nx * w, p[1] - nz * w, -half, v, rest)
      if (before >= 0) index.push(before, before + 1, left, left, before + 1, left + 1)
      before = left
    })
  }
  /** A shape every corner of which can be seen from `at`. `kerb` paints all of it as a kerb. */
  fan([x, z]: P, ring: P[], layer: number, kind: number, kerb = false) {
    const rest = [kind, 99, kerb ? 0.3 : 98, -1, 0, 0], index = this.index(layer), middle = this.point(x, z, 0.4, 0, rest)
    ring.forEach((p, i) => { this.point(...p, 0.4, 0, rest); index.push(middle, middle + 1 + i, middle + 1 + ((i + 1) % ring.length)) })
  }
  /** Rounds off the end of a street. */
  cap(at: P, half: number, layer: number, kind: number, kerb = false) {
    this.fan(at, Array.from({ length: 10 }, (_, i): P => [at[0] + Math.cos(i * 0.6283) * half, at[1] + Math.sin(i * 0.6283) * half]), layer, kind, kerb)
  }
  /** A flat shape without any pattern of its own. */
  patch(ring: P[], layer: number, kind: number) {
    const rest = [kind, 99, 98, -1, 0, 0], first = this.data.length / LANE_STRIDE, index = this.index(layer)
    for (const p of ring) this.point(p[0], p[1], 0.4, 0, rest)
    for (const i of earcut(ring.flat())) index.push(first + i)
  }
  court(x: number, z: number, w: number, d: number, angle: number, kind: number) {
    const c = Math.cos(angle), s = Math.sin(angle), rest = [kind, w / 2, d / 2, 0, 0, 0]
    const [a, b, e, f] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => this.point(x + (i * w * c) / 2 - (j * d * s) / 2, z + (i * w * s) / 2 + (j * d * c) / 2, (i * w) / 2, (j * d) / 2, rest))
    this.index(2.5).push(a, b, e, a, e, f)
  }
}

const dist = (a: P, b: P) => Math.hypot(b[0] - a[0], b[1] - a[1])

/** Adds points so that long straight streets follow the hills. */
export const bend = (line: P[], size: number) => line.flatMap((p, i): P[] => {
  if (!i) return [p]
  const a = line[i - 1], cell = size / GRID, at = [1]
  // The ground is made of triangles, whose edges run along x, along z and from one corner to the other.
  for (const [from, to] of [[a[0], p[0]], [a[1], p[1]], [a[0] + a[1], p[0] + p[1]]]) for (let k = Math.ceil(Math.min(from, to) / cell); k * cell <= Math.max(from, to); k++) {
    const t = (k * cell - from) / (to - from)
    if (t > 0.001 && t < 0.999) at.push(t)
  }
  return at.sort((x, y) => x - y).map((t): P => [a[0] + (p[0] - a[0]) * t, a[1] + (p[1] - a[1]) * t])
})

/** Cuts a shape where the ground under it folds. */
function pave(ring: P[], size: number): P[][] {
  const cell = size / GRID, half = size / 2, xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]), out: P[][] = [], first = (list: number[]) => Math.floor(Math.max(-half, Math.min(...list)) / cell), last = (list: number[]) => Math.ceil(Math.min(half, Math.max(...list)) / cell)
  for (let i = first(xs); i < last(xs); i++) for (let j = first(zs); j < last(zs); j++) {
    const square = clip(clip(clip(clip(ring, 1, 0, -(i + 1) * cell), -1, 0, i * cell), 0, 1, -(j + 1) * cell), 0, -1, j * cell), fold = (i + j + 1) * cell
    if (square.length > 2) out.push(...[clip(square, 1, 1, -fold), clip(square, -1, -1, fold)].filter((r) => r.length > 2))
  }
  return out
}

/** The parts of a line inside a square of this half side. */
export const within = (line: P[], half: number): P[][] => partsWithin(line, half).map((p) => p.line)
/** The same, with how far along the line each part begins. */
function partsWithin(line: P[], half: number): { line: P[]; along: number }[] {
  const out: { line: P[]; along: number }[] = []
  let v = 0, along = 0, now: P[] = []
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], d = [b[0] - a[0], b[1] - a[1]]
    let t0 = 0, t1 = 1
    for (const k of [0, 1]) {
      if (Math.abs(d[k]) < 1e-9) { if (Math.abs(a[k]) > half) t1 = -1; continue }
      const p = (-half - a[k]) / d[k], q = (half - a[k]) / d[k]
      t0 = Math.max(t0, Math.min(p, q)); t1 = Math.min(t1, Math.max(p, q))
    }
    const long = Math.hypot(d[0], d[1]), start = v
    v += long
    if (t0 >= t1) { if (now.length > 1) out.push({ line: now, along }); now = []; continue }
    const at = (t: number): P => [a[0] + d[0] * t, a[1] + d[1] * t]
    if (t0 > 0 || !now.length) { if (now.length > 1) out.push({ line: now, along }); now = [at(t0)]; along = start + t0 * long }
    now.push(at(t1))
    if (t1 < 1) { out.push({ line: now, along }); now = [] }
  }
  if (now.length > 1) out.push({ line: now, along })
  return out
}

/** Leaves out so many metres at the start and at the end of a line. */
function shorten(line: P[], start: number, end: number): P[] {
  const stop = lengthOf(line) - end, out: P[] = []
  let v = 0
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], l = dist(a, b), from = Math.max(start, v), to = Math.min(stop, v + l), at = (t: number): P => [a[0] + ((b[0] - a[0]) * (t - v)) / l, a[1] + ((b[1] - a[1]) * (t - v)) / l]
    if (to > from) { if (!out.length) out.push(at(from)); out.push(at(to)) }
    v += l
  }
  return out
}

const BAY = 2.5, DEEP = 5
/** Parking bays along both sides of an aisle, wherever `free` allows one: the rows as short lines through their middle, and each bay with the way it faces. */
export function parkingBays(aisle: P[], free: (x: number, z: number) => boolean) {
  const rows: P[][] = [], bays: [number, number, number][] = []
  for (const side of [-1, 1]) for (let i = 1; i < aisle.length; i++) {
    const a = aisle[i - 1], b = aisle[i], l = dist(a, b), ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l
    const at = (t: number, off: number): P => [a[0] + ux * t - uz * side * off, a[1] + uz * t + ux * side * off]
    let from = -1
    for (let t = 0; ; t += BAY) {
      const fits = t + BAY <= l && [AISLE + 0.8, AISLE + DEEP / 2, AISLE + DEEP - 0.3].every((off) => free(...at(t + BAY / 2, off)))
      if (fits) { if (from < 0) from = t; bays.push([...at(t + BAY / 2, AISLE + DEEP / 2), Math.atan2(-uz * side, ux * side)]) }
      else if (from >= 0) { rows.push([at(from, AISLE + DEEP / 2), at(t, AISLE + DEEP / 2)]); from = -1 }
      if (t + BAY > l) break
    }
  }
  return { rows, bays }
}
/** Aisles for a car park nobody drew any in, side by side along its longer side. */
export function madeUpAisles(lot: P[]): P[][] {
  const { x, z, w, d, angle } = fitBox(lot), c = Math.cos(angle), s = Math.sin(angle), module = AISLE * 2 + DEEP * 2
  if (d < AISLE * 2 + DEEP || w < 12) return []
  const many = Math.max(1, Math.floor(d / module + 0.05))
  return Array.from({ length: many }, (_, i) => {
    // With room for one row only, the aisle lies along the edge.
    const v = d < module ? d / 2 - AISLE : ((i + 0.5) / many - 0.5) * d, u = w / 2 - 0.5
    return [[x - u * c - v * s, z - u * s + v * c], [x + u * c - v * s, z + u * s + v * c]] as P[]
  })
}

type Shapes = (ctx: OffscreenCanvasRenderingContext2D, layer: 'land_cover' | 'land_use' | 'land', accept: (p: Record<string, unknown>) => boolean) => void
/** Three channels make eight materials; the shader reads them back the same way. */
const PAVED = '#000', GRASS = '#f00', SAND = '#0f0', WATER = '#00f', EARTH = '#ff0', WOOD = '#f0f', ROCK = '#0ff', SNOW = '#fff'

/** Where something already stands or drives, and where people walk along a street. */
export interface Taken { by: (x: number, z: number) => boolean; walk: (x: number, z: number) => boolean; take: (line: P[]) => void }
export interface Drive { line: P[]; half: number }
interface Plan {
  tile: VectorTile
  /** Draws the satellite land cover. */
  far: Shapes
  /** Outlines and heights of all buildings. */
  houses: P[][]; tall: number[]
  /** Mapped car parks and swimming pools, and ways from front doors and garages to the street. */
  parks: P[][]; pools: P[][]; drives: Drive[]; streets: Streets; taken: Taken
  /** Cars on top of buildings. */
  above: number[]
  size: number; lat: number; dry: boolean; rich: boolean; shore: Uint8Array | undefined; random: (a: number, b: number) => number
}
export function buildFloor({ tile, far, houses, tall, parks, pools, drives, streets, taken, above, size, lat, dry, rich, shore, random }: Plan): Floor {
  const N = rich ? 2048 : 1024, half = size / 2, canvas = new OffscreenCanvas(N, N)
  let ctx = canvas.getContext('2d')!
  const extent = 4096, unit = size / extent, local = (p: { x: number; y: number }): P => [p.x * unit - half, p.y * unit - half]
  const trace = (layer: string, accept: (p: Record<string, unknown>) => boolean, color: string | ((p: Record<string, unknown>) => string), type = 3, width: (p: Record<string, unknown>) => number = () => 1) => {
    const l = tile.layers[layer]
    for (let i = 0; l && i < l.length; i++) {
      const f = l.feature(i)
      if (f.type !== type || !accept(f.properties)) continue
      ctx.beginPath()
      for (const ring of f.loadGeometry()) ring.forEach((p, k) => (k ? ctx.lineTo((p.x * N) / extent, (p.y * N) / extent) : ctx.moveTo((p.x * N) / extent, (p.y * N) / extent)))
      ctx.fillStyle = ctx.strokeStyle = typeof color === 'string' ? color : color(f.properties)
      if (type === 3) ctx.fill('evenodd')
      else { ctx.lineWidth = (width(f.properties) * N) / size; ctx.stroke() }
    }
  }
  const outline = (ring: P[]) => { ring.forEach((p, i) => { const x = (p[0] / size + 0.5) * N, y = (p[1] / size + 0.5) * N; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y) }); ctx.closePath() }
  // How much of each 60 m square and its neighbours is built on.
  const D = Math.max(4, Math.round(size / 60)), square = (v: number) => Math.max(0, Math.min(D - 1, Math.floor((v / size + 0.5) * D))), squareOf = ([x, z]: P) => square(z) * D + square(x)
  const share = (counts: (n: number) => boolean) => {
    const built = new Float32Array(D * D), out = new Float32Array(D * D)
    houses.forEach((r, n) => { if (counts(n)) built[squareOf(r[0])] += Math.abs(signedArea(r)) / (size / D) ** 2 })
    for (let j = 0; j < D; j++) for (let i = 0; i < D; i++) {
      let sum = 0, n = 0
      for (let b = Math.max(0, j - 1); b <= Math.min(D - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(D - 1, i + 1); a++) { sum += Math.min(1, built[b * D + a]); n++ }
      out[j * D + i] = sum / n
    }
    return out
  }
  const dense = share(() => true), kinds = houses.map((r, n) => classify(Math.abs(signedArea(r)), tall[n], dense[squareOf(r[0])])), blocks = share((n) => kinds[n] === 'apartment' || kinds[n] === 'tower')
  const housed = share((n) => kinds[n] !== 'hall') // big halls have a yard of their own
  const cottages = share((n) => kinds[n] === 'house' || kinds[n] === 'shed'), large = share((n) => kinds[n] !== 'house' && kinds[n] !== 'shed')
  const open = dry ? EARTH : GRASS
  const cover = (color: string, kinds: RegExp) => { ctx.fillStyle = color; far(ctx, 'land_cover', (p) => kinds.test(String(p.subtype))) }
  ctx.fillStyle = open
  ctx.fillRect(0, 0, N, N)
  cover(EARTH, /barren/)
  cover(WOOD, /forest|mangrove/)
  cover(SNOW, /snow/)
  const town = (color: string) => { cover(color, /urban/); trace('landuse', (p) => /residential|suburb|quarter|neighbourhood|school|university|college|hospital|military/.test(String(p.class)), color) }
  town(dry ? PAVED : GRASS)
  if (!dry) {
    // Gardens around loose houses, paving where they stand wall to wall; every neighbourhood decides for itself, with soft borders in between.
    const main = ctx, pave = (much: (i: number) => number, green: RegExp | null) => {
      const small = new OffscreenCanvas(D, D), pen = small.getContext('2d')!, dots = pen.createImageData(D, D), over = new OffscreenCanvas(N, N)
      for (let i = 0; i < D * D; i++) dots.data[i * 4 + 3] = Math.max(0, Math.min(255, (much(i) * 30 + 0.5) * 255))
      pen.putImageData(dots, 0, 0)
      ctx = over.getContext('2d')!
      town(PAVED)
      if (green) { ctx.globalCompositeOperation = 'destination-out'; trace('landuse', (p) => green.test(String(p.class)), PAVED) }
      ctx.globalCompositeOperation = 'destination-in'
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(small, 0, 0, N, N)
      ctx = main
      ctx.drawImage(over, 0, 0)
    }
    pave((i) => housed[i] - 0.29, null)
    // The middle of a city, with shops and offices and hardly a house, has yards and alleys between its buildings.
    pave((i) => (cottages[i] < large[i] * 0.3 ? large[i] - 0.15 : -1), /residential|school|university|college|hospital|military/)
    // Between blocks and their street there is pavement, not lawn. Parks are drawn over it again below.
    const ways = tile.layers.transportation
    ctx.strokeStyle = PAVED
    ctx.lineCap = 'round'
    for (let i = 0; ways && i < ways.length; i++) {
      const f = ways.feature(i)
      if (f.type !== 2 || f.properties.brunnel || !/^(minor|tertiary|secondary|primary)$/.test(String(f.properties.class))) continue
      ctx.beginPath()
      for (const raw of f.loadGeometry()) bend(raw.map(local), size).forEach((p, k, line) => {
        if (k && blocks[squareOf(p)] > 0.17) { ctx.moveTo((line[k - 1][0] / size + 0.5) * N, (line[k - 1][1] / size + 0.5) * N); ctx.lineTo((p[0] / size + 0.5) * N, (p[1] / size + 0.5) * N) }
      })
      ctx.lineWidth = ((streetHalf(f.properties) + 12) * 2 * N) / size
      ctx.stroke()
    }
  }
  trace('landuse', (p) => /commercial|retail|industrial|railway|bus_station/.test(String(p.class)), PAVED)
  ctx.fillStyle = SAND
  far(ctx, 'land', (p) => p.class === 'beach' || p.class === 'sand' || p.class === 'dune')
  ctx.fillStyle = ROCK
  far(ctx, 'land', (p) => /bare_rock|scree|cliff|rock/.test(String(p.class)))
  // The island of a roundabout is planted, unless the map says more about it.
  ctx.fillStyle = GRASS
  for (const r of streets.rounds) if (r.mean - r.half > 1.5) { ctx.beginPath(); outline(ringOf(r, -r.half, 0)); ctx.fill() }
  trace('landcover', () => true, (p) => ({ wood: WOOD, grass: GRASS, farmland: dry ? EARTH : GRASS, sand: SAND, rock: ROCK, ice: SNOW, wetland: GRASS } as Record<string, string>)[String(p.class)] ?? open)
  trace('landuse', (p) => /pitch|cemetery|garden|zoo|theme_park|stadium/.test(String(p.class)), GRASS)
  trace('landuse', (p) => p.class === 'playground', SAND)
  trace('aeroway', () => true, PAVED)
  // Blocks stand on paving and halls in a yard; only houses stand in a garden.
  ctx.fillStyle = ctx.strokeStyle = PAVED
  ctx.lineJoin = 'round'
  for (const [which, metres] of [['shed house', dry ? 1.5 : 0], ['apartment tower', 5], ['hall', 9]] as const) {
    ctx.beginPath()
    houses.forEach((r, n) => { if (metres && which.includes(kinds[n])) outline(r) })
    ctx.lineWidth = (metres * 2 * N) / size
    ctx.stroke()
  }
  ctx.beginPath()
  for (const r of parks) outline(r)
  ctx.fill('nonzero')
  ctx.lineWidth = (2.6 * N) / size
  ctx.beginPath()
  for (const r of pools) outline(r)
  ctx.stroke()
  trace('waterway', (p) => p.brunnel !== 'tunnel' && !p.intermittent, WATER, 2, (p) => (p.class === 'river' ? 9 : p.class === 'canal' ? 6 : 2))
  let sea = false
  trace('water', (p) => { if (p.brunnel === 'tunnel' || p.intermittent) return false; sea ||= p.class === 'ocean'; return true }, WATER)
  trace('transportation', () => true, PAVED) // squares, piers and pedestrian areas

  const lanes = new Lanes(), cars: number[] = []
  const lines = (layer: string, use: (line: P[], p: Record<string, unknown>) => void) => {
    const l = tile.layers[layer]
    for (let i = 0; l && i < l.length; i++) {
      const f = l.feature(i)
      if (f.type === 2 && f.properties.brunnel !== 'tunnel') for (const line of f.loadGeometry()) for (const part of within(line.map(local), half)) use(bend(part, size), f.properties)
    }
  }
  lines('transportation', (line, p) => {
    const kind = String(p.class)
    if (kind === 'path' || kind === 'track' || kind === 'pier') lanes.ribbon(line, streetHalf(p), 0, LANE.path, -1, -1, p.surface === 'paved' || /footway|steps|pedestrian|cycleway|platform/.test(String(p.subclass)) && p.surface !== 'unpaved' ? 1 : 0)
    // The rails show once more on top of any street they cross or run along.
    if (kind === 'rail' || kind === 'transit') { lanes.ribbon(line, 2.3, 0.5, LANE.rail); lanes.ribbon(line, 2.3, 2.3, LANE.rail, -1, -1, 1) }
  })
  lines('aeroway', (line, p) => lanes.ribbon(line, p.class === 'runway' ? 22 : 9, 1.9, LANE.asphalt))

  const homes = new Set<number>(), cell = (x: number, z: number) => Math.floor(x / 25) * 4099 + Math.floor(z / 25)
  for (const r of houses) for (const p of r) homes.add(cell(...p))
  const lived = (x: number, z: number) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (homes.has(cell(x + i * 25, z + j * 25))) return true; return false }
  const stand = (x: number, z: number, turn: number) => cars.push(x, z, turn, random(Math.round(z * 3) + 5, Math.round(x * 3)), 0, x, z)
  const outside = ([x, z]: P, by: number) => Math.max(Math.abs(x), Math.abs(z)) > half + by
  /** Streets that meet here, not counting side roads. */
  const meeting = (j: Joint) => j.arms.filter((a) => a.piece && !isSide(a.way)).length
  // People cross where a bigger street meets others in a place with houses.
  const crossings = new Set(streets.joints.filter((j) => meeting(j) > 2 && j.arms.some((a) => isBig(a.way)) && lived(...j.at)))
  for (const p of streets.pieces) if (isBig(p.way)) for (const j of p.joints) if (j?.round && lived(...j.at)) crossings.add(j)
  const mouths = new Map<number, P[]>()
  for (const j of streets.joints) {
    const up = j.arms.some((a) => a.way.bridge) ? 1.5 : 0, many = meeting(j)
    if (j.mouth) { const c = cell(...j.at); mouths.set(c, [...(mouths.get(c) ?? []), j.at]) }
    if (outside(j.at, 10) || (many < 2 && !j.mouth) || !j.arms.some((a) => a.reach > 0)) continue
    if (many > 1 && j.arms.some((a) => isWalked(a.way))) lanes.fan(j.at, outlineOf(j, PAVEMENT), 1.05 + up, LANE.pavement)
    lanes.fan(j.at, outlineOf(j, 0.2), (many > 1 ? 1.1 : 1.55) + up, LANE.pavement, true)
    lanes.fan(j.at, outlineOf(j, 0), (many > 1 ? 2.2 : 1.75) + up, LANE.asphalt)
  }
  for (const r of streets.rounds) {
    if (outside(r.at, r.mean * 1.3 + 20)) continue
    const w = r.half, walked = isWalked(r.way), paved = walked ? PAVEMENT : 0.2, middle = ringOf(r)
    const ring = (l: P[], broad: number, layer: number, kind: number, ...rest: number[]) => { for (const part of partsWithin(l, half)) lanes.ribbon(bend(part.line, size), broad, layer, kind, ...rest) }
    if (walked) ring(ringOf(r, w + paved / 2), paved / 2 + 0.1, 1.05, LANE.pavement, 98)
    ring(middle, w + 0.2, 1.12, LANE.pavement, w)
    ring(middle, w, 2.2, LANE.asphalt, -9, -9, (w >= 4.6 && isBig(r.way) ? 2 : 0) + MARKS.oneway, lengthOf(middle))
    for (const corner of r.corners) for (const [wider, layer, kind, kerb] of [[paved, 1.05, LANE.pavement, false], [0.2, 1.1, LANE.pavement, true], [0, 2.2, LANE.asphalt, false]] as const) {
      const c = outside(corner.centre, 10) ? undefined : cornerOf(corner, wider)
      if (c) lanes.fan(c.at, c.ring, layer, kind, kerb)
    }
  }
  for (const { way, line, half: w, length, joints, clear, bare = [0, 0] } of streets.pieces) {
    const up = way.bridge ? 1.5 : 0, side = isSide(way), walked = isWalked(way), parked = /^(minor|tertiary|secondary)$/.test(way.kind)
    const crossed = joints.map((j) => !!j && crossings.has(j) && walked && way.kind !== 'trunk' && length - clear[0] - clear[1] > 13)
    const shoulder = /^(motorway|trunk)$/.test(way.kind), margin = !way.ramp && w >= 4.6 && (parked || shoulder), drive = (w - (margin ? MARGIN : 0)) * 2
    const many = side || way.ramp ? 0 : way.oneway ? Math.min(6, Math.max(1, Math.round(drive / 3.5))) : drive > 11.5 ? 4 : isBig(way) || drive > 7.4 ? 2 : 0
    const marks = many + (way.oneway ? MARKS.oneway : 0) + (crossed[0] ? MARKS.crossingAtStart : 0) + (crossed[1] ? MARKS.crossingAtEnd : 0) + (margin ? MARKS.margin : 0) + (shoulder ? MARKS.shoulder : 0)
    for (const part of partsWithin(line, half)) {
      const l = bend(part.line, size)
      if (side) {
        if (!way.aisle) lanes.ribbon(l, w + 0.2, 1.5 + up, LANE.pavement, w)
        lanes.ribbon(l, w, (way.aisle ? 1.6 : 1.7) + up, LANE.asphalt)
        continue
      }
      const foot = bare[0] || bare[1] ? shorten(l, Math.max(0, bare[0] - part.along), Math.max(0, part.along + lengthOf(l) - length + bare[1])) : l
      if (foot.length > 1) lanes.ribbon(foot, w + (walked ? PAVEMENT : 0.2), 1 + up, LANE.pavement, w)
      lanes.ribbon(l, w, (isBig(way) ? 2.1 : 2) + up, LANE.asphalt, ...clear, marks, length, part.along)
    }
    for (const e of [0, 1]) {
      const end = line[e ? line.length - 1 : 0]
      if (joints[e] || way.aisle || outside(end, -0.1)) continue // the street goes on in the next tile
      if (walked) lanes.cap(end, w + PAVEMENT, 1, LANE.pavement)
      lanes.cap(end, w + 0.2, side ? 1.5 : 1.1, LANE.pavement, true)
      lanes.cap(end, w, side ? 1.7 : 2, LANE.asphalt)
    }
    if (!rich || !parked || way.bridge) continue
    for (const { at, dir: [ux, uz], v } of walk(line, 5.7)) {
      if (v < clear[0] + (crossed[0] ? 9 : 4) || length - v < clear[1] + (crossed[1] ? 9 : 4)) continue
      for (const s of way.oneway && w < 4.6 ? [1] : [-1, 1]) { // a narrow one-way street is often half of a divided road
        const x = at[0] - uz * s * (w - 1.05), z = at[1] + ux * s * (w - 1.05), r = random(Math.round(x * 3), Math.round(z * 3))
        // Around loose houses most cars stand on the driveway instead, and nobody blocks a side road.
        if (outside([x, z], 0) || r >= Math.min(0.5, dense[squareOf([x, z])] * 1.4 - 0.08) || !lived(x, z)) continue
        let blocks = false
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) blocks ||= (mouths.get(cell(x + i * 25, z + j * 25)) ?? []).some((m) => dist(m, [x, z]) < w + 6)
        if (!blocks) stand(x, z, Math.atan2(ux, uz) + (s > 0 ? Math.PI : 0))
      }
    }
  }

  for (const { line, half: w } of drives) {
    lanes.ribbon(line, w, 0.5, LANE.drive)
    const [a, b] = line, l = dist(a, b), r = random(Math.round(a[0] * 3), Math.round(a[1] * 3)), side = r < 0.3 ? 1.15 : -1.15
    if (rich && w > 2 && l > 6 && r < 0.62) stand(a[0] + ((b[0] - a[0]) * 3.4 - (b[1] - a[1]) * side) / l, a[1] + ((b[1] - a[1]) * 3.4 + (b[0] - a[0]) * side) / l, Math.atan2(b[0] - a[0], b[1] - a[1]))
  }
  // Car parks: a surface with bays beside the mapped aisles, and beside made-up ones where nobody mapped any.
  const bounds = parks.map((r) => ({ r, x0: Math.min(...r.map((p) => p[0])), x1: Math.max(...r.map((p) => p[0])), z0: Math.min(...r.map((p) => p[1])), z1: Math.max(...r.map((p) => p[1])), used: false }))
  for (const { r } of bounds) {
    for (const part of pave(r, size)) lanes.patch(part, 0.6, LANE.asphalt)
    for (const edge of within([...r, r[0]], half)) lanes.ribbon(bend(edge, size), 0.2, 0.62, LANE.pavement, 0)
  }
  const park = (line: P[], lot?: (typeof bounds)[number]) => {
    const middle = line[line.length >> 1]
    lot ??= bounds.find((b) => middle[0] > b.x0 && middle[0] < b.x1 && middle[1] > b.z0 && middle[1] < b.z1 && inside(b.r, ...middle))
    if (lot) lot.used = true
    const { rows, bays } = parkingBays(line, (x, z) => !outside([x, z], 0) && !taken.by(x, z) && !taken.walk(x, z) && (!lot || inside(lot.r, x, z)))
    for (const row of rows) lanes.ribbon(bend(row, size), DEEP / 2, 0.7, LANE.bays)
    for (const [x, z, turn] of bays) {
      const r = random(Math.round(x * 3), Math.round(z * 3))
      const dx = Math.sin(turn), dz = Math.cos(turn)
      taken.take([[x - dx, z - dz], [x + dx, z + dz]])
      if (rich && r < 0.5) stand(x, z, turn + (r < 0.25 ? Math.PI : 0))
    }
  }
  for (const p of streets.pieces) if (p.way.aisle) park(p.line)
  for (const lot of bounds) if (!lot.used) for (const line of madeUpAisles(lot.r)) if (line.some((p) => !outside(p, 0))) park(line, lot)
  for (const r of pools) {
    lanes.patch(r, 1.2, LANE.pool)
    lanes.ribbon([...r, r[0]], 0.3, 1.3, LANE.drive)
  }

  const use = tile.layers.landuse
  for (let i = 0; use && i < use.length; i++) {
    const f = use.feature(i)
    if (f.type !== 3 || f.properties.class !== 'pitch') continue
    for (const raw of f.loadGeometry()) {
      const ring = raw.slice(0, -1).map(local)
      if (ring.length < 4 || clip(ring, 1, 0, -half).length !== ring.length) continue
      const { x, z, w, d, angle } = fitBox(ring)
      // shortcut: the map does not say which sport is played, so the size decides; use the recorded sport once the tiles carry it.
      const kind = w > 60 && d > 35 ? LANE.football : w > 21 && w < 45 && d > 9 && d < 21 ? (w / d > 1.85 ? LANE.tennis : LANE.ball) : w > 30 && d > 15 ? LANE.football : w > 12 ? LANE.ball : -1
      if (kind < 0 || Math.max(Math.abs(x), Math.abs(z)) > half || Math.abs(signedArea(ring)) < w * d * 0.8) continue
      lanes.court(x, z, w, d, angle, kind)
    }
  }
  for (const v of above) cars.push(v)
  // Too many cars get thinned out evenly, never street by street.
  const keep = MOST_CARS / (cars.length / CAR_STRIDE)
  const parked = keep < 1 ? cars.filter((_, i) => { const k = i - (i % CAR_STRIDE); return random(Math.round(cars[k] * 7), Math.round(cars[k + 1] * 7)) < keep }) : cars
  return { mask: canvas.transferToImageBitmap(), open: openSky(houses, tall, size), lanes: new Float32Array(lanes.data), laneIndex: lanes.order(), cars: new Float32Array(parked), shore, sea, dry, lat }
}

/** Darkens the ground around buildings, the further out the taller they are. */
function openSky(houses: P[][], tall: number[], size: number) {
  const N = 512, canvas = new OffscreenCanvas(N, N), ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, N, N)
  // Only the blurred copy of each outline lands on the picture, the outline itself is drawn far outside of it.
  ctx.shadowOffsetX = N * 3
  for (const [from, to, metres, dark] of [[0, 9, 7, 0.5], [9, 24, 15, 0.62], [24, 1e4, 34, 0.7]]) {
    ctx.beginPath()
    houses.forEach((ring, n) => {
      if (tall[n] < from || tall[n] >= to) return
      ring.forEach((p, i) => { const x = (p[0] / size - 2.5) * N, y = (p[1] / size + 0.5) * N; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y) })
      ctx.closePath()
    })
    ctx.shadowBlur = (metres * N) / size
    ctx.shadowColor = `rgba(0,0,0,${dark})`
    ctx.fill('nonzero')
  }
  return canvas.transferToImageBitmap()
}

/** Metres to the waterline for a grid of squares, below 128 on land and above it at sea, from a picture of the water in three by three tiles. */
export function shoreDistance(water: (i: number) => boolean, side: number, metre: number): Uint8Array {
  const third = side / 3, out = new Uint8Array(SHORE * SHORE)
  const reach = (from: boolean) => {
    const d = new Float32Array(side * side).fill(1e4)
    for (let i = 0; i < d.length; i++) if (water(i) === from) d[i] = 0
    const pass = (i: number, x: number, s: number) => {
      const up = i - s * side
      let v = d[i]
      if (x) v = Math.min(v, d[i - 1] + 1)
      if (x < side - 1) v = Math.min(v, d[i + 1] + 1)
      if (up >= 0 && up < d.length) v = Math.min(v, d[up] + 1, (x ? d[up - 1] : 1e4) + 1.41, (x < side - 1 ? d[up + 1] : 1e4) + 1.41)
      d[i] = v
    }
    for (let i = 0; i < d.length; i++) pass(i, i % side, 1)
    for (let i = d.length - 1; i >= 0; i--) pass(i, i % side, -1)
    return d
  }
  const toSea = reach(true), toLand = reach(false)
  for (let j = 0; j < SHORE; j++) for (let i = 0; i < SHORE; i++) {
    const at = (third - 1 + j) * side + third - 1 + i, d = water(at) ? toLand[at] - 0.5 : 0.5 - toSea[at]
    out[j * SHORE + i] = Math.max(0, Math.min(255, 128 + (d * metre) / 2))
  }
  return out
}
