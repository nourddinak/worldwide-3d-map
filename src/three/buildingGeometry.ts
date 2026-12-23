/**
 * Turns any building footprint into a house, block, tower or hall of the right size.
 * Pure maths with no browser or Three.js dependency, so it runs in a worker and in tests.
 * Local space is metres: x east, y up, z south.
 */
import earcut from 'earcut'
import type { Kind, RoofStyle } from '../types/index.ts'

export type P = [number, number]
/** Oriented box around a footprint; `w` is the long side, lying along `angle`. */
export interface Box { x: number; z: number; w: number; d: number; angle: number }
/** Roof plane: height = a*x + b*z + c. */
type Plane = [number, number, number]

export const KINDS: Kind[] = ['shed', 'house', 'apartment', 'tower', 'hall']
const FLOOR = 3.1
/** Walls continue below ground so none float on a slope. */
const SKIRT = 4

export function signedArea(ring: P[]) {
  let s = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  return s / 2
}

/** Smallest rectangle around the footprint that is parallel to one of its walls. */
export function fitBox(ring: P[]): Box {
  let best: Box = { x: 0, z: 0, w: 0, d: 0, angle: 0 }
  let bestArea = Infinity
  // shortcut: samples at most 48 edges, enough unless a round building has hundreds of corners
  const step = Math.max(1, Math.floor(ring.length / 48))
  for (let i = 0; i < ring.length; i += step) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len < 0.3) continue
    const c = (b[0] - a[0]) / len, s = (b[1] - a[1]) / len
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
    for (const [x, z] of ring) {
      const u = x * c + z * s, v = z * c - x * s
      if (u < u0) u0 = u
      if (u > u1) u1 = u
      if (v < v0) v0 = v
      if (v > v1) v1 = v
    }
    const area = (u1 - u0) * (v1 - v0)
    if (area >= bestArea) continue
    bestArea = area
    const u = (u0 + u1) / 2, v = (v0 + v1) / 2
    const long = u1 - u0 >= v1 - v0
    best = {
      x: u * c - v * s, z: u * s + v * c,
      w: long ? u1 - u0 : v1 - v0, d: long ? v1 - v0 : u1 - u0,
      angle: Math.atan2(s, c) + (long ? 0 : Math.PI / 2),
    }
  }
  return best
}

/** `density` is the share of the surrounding ground that is built on: in a spread-out suburb a large footprint is still a house. */
export function classify(area: number, height: number, density = 1): Kind {
  if (height > 42) return 'tower'
  if (area > 1400 && height < 16) return 'hall'
  if (area < 22 && height < 7) return 'shed'
  if (area <= (density < 0.26 ? 560 : 320) && height <= 11) return 'house'
  return 'apartment'
}

/**
 * A believable height for a building nobody has measured. Real heights nearby decide when there are any;
 * otherwise tightly packed districts are taken to be taller than spread-out ones.
 * `density` is the share of the surrounding ground that is built on, `seed` varies neighbours a little.
 */
export function estimateHeight(area: number, density: number, seed: number, nearby?: number) {
  if (area < 22) return 2.7
  if (area > 1400) return 7 + seed * 3
  const vary = seed > 0.7 ? 1 : seed < 0.25 ? -1 : 0
  const usual = nearby ? nearby / FLOOR : density < 0.15 ? 1.6 : density < 0.24 ? 2 : density < 0.36 ? 3 : 4
  return Math.max(1.4, usual + vary * (usual > 2 ? 1 : 0.4) + (area > 320 && density >= 0.26 && !nearby ? 1 : 0)) * FLOOR + 0.6
}

export function inside(ring: P[], x: number, z: number) {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit
  }
  return hit
}

function planesFor(box: Box, height: number, rise: number, hipped: boolean): Plane[] {
  if (rise <= 0) return [[0, 0, height]]
  const c = Math.cos(box.angle), s = Math.sin(box.angle)
  const slope = rise / (box.d / 2)
  const eave = height - rise
  // Height grows with distance from the wall that lies `half` away in direction (nx, nz).
  const side = (nx: number, nz: number, half: number): Plane =>
    [-nx * slope, -nz * slope, eave + slope * (half + nx * box.x + nz * box.z)]
  const planes = [side(-s, c, box.d / 2), side(s, -c, box.d / 2)]
  if (hipped) planes.push(side(c, s, box.w / 2), side(-c, -s, box.w / 2))
  return planes
}

const at = (p: Plane, x: number, z: number) => p[0] * x + p[1] * z + p[2]

/** Keeps the part of a polygon where a*x + b*z + c <= 0. */
export function clip(ring: P[], a: number, b: number, c: number): P[] {
  const out: P[] = []
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const p = ring[j], q = ring[i]
    const fp = a * p[0] + b * p[1] + c, fq = a * q[0] + b * q[1] + c
    if (fp <= 0 !== fq <= 0) {
      const t = fp / (fp - fq)
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])
    }
    if (fq <= 0) out.push(q)
  }
  return out
}

export type AutoRoof = 'flat' | 'gabled' | 'hipped' | 'mansard'
export interface BuildingInput {
  /** Outer ring first, then courtyards; no repeated closing point. */
  rings: P[][]
  height: number
  minHeight: number
  /** 0..1, stable per building. */
  seed: number
  wall: Rgb
  roof: Rgb
  roofStyle: RoofStyle
  /** The roof used when the style is 'auto': the recorded one, or what is usual in this part of the world. */
  autoRoof?: AutoRoof
  /** Dry regions, where people use their flat roofs. */
  flatRegion: boolean
  /** One of FACADE; how the walls are drawn. */
  facade?: number
  /** One of CLOTH; what the walls are covered with. */
  cloth?: number
  /** Houses here have a garage in the front wall when there is room for one. */
  garage?: boolean
  /** Per outer wall: true when a neighbour stands directly against it. */
  shared?: boolean[]
  shop?: boolean
  /** Lived-in tiled roof terraces and stacked balconies, as around the Mediterranean. */
  terrace?: boolean
  /** Wooden water tanks on the roof, as in New York. */
  tank?: boolean
  /** Churches, temples and castles: steeper roofs, and small towers end in a point. */
  landmark?: boolean
  /** Unit vector from the building to the nearest road, when one is close. */
  street?: P
  /** South of the equator, where the midday sun stands in the north. */
  south?: boolean
  /** Raised so high that people see it from below: archways and roofs on posts. */
  open?: boolean
}
type Rgb = [number, number, number]
type V3 = [number, number, number]

/** `info` per vertex: surface, seed, floors, and door cell + 1 for houses or 1 for a shop on the ground floor. */
export class Mesh {
  vertices = 0
  indices = 0
  position = new Float32Array(3072)
  normal = new Int8Array(4096)
  uv = new Float32Array(2048)
  info = new Uint8Array(4096)
  color = new Uint8Array(4096)
  index = new Uint32Array(6144)

  private static grow<T extends Float32Array | Int8Array | Uint8Array | Uint32Array>(a: T): T {
    const b = new (a.constructor as new (n: number) => T)(a.length * 2)
    b.set(a)
    return b
  }
  /** `cells` is how many window columns the wall has, so the shader knows where it ends. */
  vertex(x: number, y: number, z: number, n: number[], u: number, v: number, info: number[], color: number[], cells = 0) {
    const i = this.vertices++, k = i * 4
    if (k + 4 > this.info.length) {
      this.position = Mesh.grow(this.position); this.normal = Mesh.grow(this.normal); this.uv = Mesh.grow(this.uv)
      this.info = Mesh.grow(this.info); this.color = Mesh.grow(this.color)
    }
    const { position, normal, uv, info: detail, color: paint } = this
    position[i * 3] = x; position[i * 3 + 1] = y; position[i * 3 + 2] = z
    normal[k] = n[0] * 127; normal[k + 1] = n[1] * 127; normal[k + 2] = n[2] * 127
    uv[i * 2] = u; uv[i * 2 + 1] = v
    detail[k] = info[0]; detail[k + 1] = info[1]; detail[k + 2] = info[2]; detail[k + 3] = info[3]
    paint[k] = color[0]; paint[k + 1] = color[1]; paint[k + 2] = color[2]; paint[k + 3] = Math.min(cells, 255)
    return i
  }
  /** Corners always run the same way round as seen from outside, so the graphics card can skip walls that face away. */
  tri(a: number, b: number, c: number) {
    const p = this.position, n = this.normal, i = a * 3, j = b * 3, k = c * 3
    const ux = p[j] - p[i], uy = p[j + 1] - p[i + 1], uz = p[j + 2] - p[i + 2], vx = p[k] - p[i], vy = p[k + 1] - p[i + 1], vz = p[k + 2] - p[i + 2]
    if ((uy * vz - uz * vy) * n[a * 4] + (uz * vx - ux * vz) * n[a * 4 + 1] + (ux * vy - uy * vx) * n[a * 4 + 2] < 0) [b, c] = [c, b]
    if (this.indices + 3 > this.index.length) this.index = Mesh.grow(this.index)
    this.index[this.indices++] = a; this.index[this.indices++] = b; this.index[this.indices++] = c
  }
  quad(a: V3, b: V3, c: V3, d: V3, n: number[], info: number[], color: number[], u = 1, v = 1, cells = 0) {
    const i = this.vertex(a[0], a[1], a[2], n, 0, 0, info, color, cells)
    this.vertex(b[0], b[1], b[2], n, u, 0, info, color, cells); this.vertex(c[0], c[1], c[2], n, u, v, info, color, cells); this.vertex(d[0], d[1], d[2], n, 0, v, info, color, cells)
    this.tri(i, i + 1, i + 2); this.tri(i, i + 2, i + 3)
  }
  /** Copies without the spare room at the end. */
  pack() {
    const n = this.vertices
    return {
      position: this.position.slice(0, n * 3), normal: this.normal.slice(0, n * 4), uv: this.uv.slice(0, n * 2),
      info: this.info.slice(0, n * 4), color: this.color.slice(0, n * 4), index: this.index.slice(0, this.indices),
    }
  }
  /** Upright shape with straight sides and a flat or pointed top. */
  prism(corners: P[], low: number, high: number, info: number[], color: number[], topColor = color, tip = 0) {
    const n = corners.length
    let cx = 0, cz = 0
    for (const p of corners) { cx += p[0] / n; cz += p[1] / n }
    corners.forEach((p, i) => {
      const q = corners[(i + 1) % n], mx = (p[0] + q[0]) / 2 - cx, mz = (p[1] + q[1]) / 2 - cz, l = Math.hypot(mx, mz) || 1
      this.quad([p[0], low, p[1]], [q[0], low, q[1]], [q[0], high, q[1]], [p[0], high, p[1]], [mx / l, 0, mz / l], info, color)
      if (n === 4 && !tip) return
      const top = tip ? [mx / l * 0.7, 0.7, mz / l * 0.7] : [0, 1, 0]
      const a = this.vertex(p[0], high, p[1], top, 0, 0, info, topColor)
      this.vertex(q[0], high, q[1], top, 0, 0, info, topColor); this.vertex(cx, high + tip, cz, top, 0, 0, info, topColor)
      this.tri(a, a + 1, a + 2)
    })
    if (n === 4 && !tip) { const [a, b, c, d] = corners; this.quad([a[0], high, a[1]], [b[0], high, b[1]], [c[0], high, c[1]], [d[0], high, d[1]], [0, 1, 0], info, topColor) }
  }
}

export const FACADE = { plain: 0, house: 1, classic: 2, modern: 3, brick: 4, plaster: 5, glass: 6, concrete: 7, hall: 8, stone: 9 }
/** What walls are covered with; added to the facade sixteen times over. */
export const CLOTH = { none: 0, boards: 1, brick: 2, timber: 3, rubble: 4, decks: 5 }
const SURFACE = { flatRoof: 10, pitchedRoof: 11, slate: 12, railing: 13, awning: 14, glass: 16, solar: 32, planks: 48 }
/** What flat roofs are covered with. */
const DECK = { felt: 0, sheets: 1, zinc: 2, tiles: 3, slabs: 4 }
/** Where a path or a driveway meets the wall, and the way it leaves. */
export interface Entry { at: P; out: P }
const USUAL: Record<Kind, number> = { shed: FACADE.plain, house: FACADE.house, apartment: FACADE.modern, tower: FACADE.glass, hall: FACADE.hall }
const AWNINGS: Rgb[] = [[164, 52, 44], [38, 84, 66], [36, 58, 98], [196, 138, 48], [92, 40, 54]]

/** Drops points that sit on top of each other; they have no direction and would break the roof edges. */
const tidy = (ring: P[]) => {
  const out = ring.filter((p, i) => { const q = ring[(i + 1) % ring.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.04 })
  return out.length > 2 ? out : ring
}

/**
 * Moves each wall of a ring towards the inside by its own distance (negative: outwards).
 * Returns null when the outline is too tight for that, which callers treat as "leave this detail out".
 */
export function inset(ring: P[], by: (edge: number) => number): P[] | null {
  const n = ring.length, dir = signedArea(ring) > 0 ? 1 : -1
  const normal = ring.map((p, i): P => {
    const q = ring[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1])
    return [(-(q[1] - p[1]) / l) * dir, ((q[0] - p[0]) / l) * dir]
  })
  const out = ring.map((p, i): P => {
    const e = (i + n - 1) % n, a = normal[e], b = normal[i], da = by(e), db = by(i)
    const det = a[0] * b[1] - a[1] * b[0]
    if (Math.abs(det) < 0.2) { const d = (da + db) / 2; return [p[0] + b[0] * d, p[1] + b[1] * d] }
    let x = (da * b[1] - db * a[1]) / det, z = (a[0] * db - b[0] * da) / det
    const l = Math.hypot(x, z), most = 2.4 * Math.max(Math.abs(da), Math.abs(db))
    if (l > most) { x *= most / l; z *= most / l }
    return [p[0] + x, p[1] + z]
  })
  for (let i = 0; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n], a = out[i], b = out[(i + 1) % n]
    if ((q[0] - p[0]) * (b[0] - a[0]) + (q[1] - p[1]) * (b[1] - a[1]) <= 0) return null
  }
  return out
}

/**
 * Adds one building to `mesh`. Everything needed to look right from afar goes there;
 * `fine` receives what only matters up close: roof edges, balconies, awnings, chimneys and rooftop units.
 */
export function addBuilding(mesh: Mesh, b: BuildingInput, box = fitBox(b.rings[0]), kind = classify(Math.abs(signedArea(b.rings[0])), b.height), fine?: Mesh): { box: Box; kind: Kind; eave: number; door?: Entry; gate?: Entry } {
  const rings = b.rings.map(tidy), outer = rings[0], shared = outer.length === b.rings[0].length ? b.shared : undefined
  const seed = Math.floor(b.seed * 255), facade = b.facade ?? USUAL[kind]
  const isPart = b.minHeight > 0
  const small = kind === 'house' || kind === 'shed'
  const usual = b.autoRoof ?? (small && !b.flatRegion ? (b.seed > 0.62 ? 'hipped' : 'gabled') : 'flat')
  const shape = b.roofStyle === 'auto' || (b.roofStyle !== 'flat' && !small) ? usual : b.roofStyle
  // Courtyards and raised parts keep a flat roof: a ridge across a hole would be wrong.
  const pitched = (shape === 'gabled' || shape === 'hipped') && (!isPart || b.landmark) && rings.length === 1 && box.d > 2
  const rise = pitched ? b.landmark ? Math.min(box.d * (box.w * box.d > 90 ? 0.55 : b.height > box.d * 6 ? 6 : 1.6), isPart ? (b.height - b.minHeight) * 0.9 : b.height * 0.4) : (small ? Math.min(box.d * 0.36, b.height * 0.44) : Math.min(box.d * 0.3, 5, b.height * 0.3)) : 0

  // Steep slate storey under a flat top. Sides against a neighbour stay upright.
  let tops: P[][] | null = null
  if (shape === 'mansard' && !isPart && b.height > 9) for (const by of [1.5, 0.9]) {
    const all = rings.map((r, k) => inset(r, (i) => (!k && shared?.[i] ? 0 : k ? -by : by)))
    if (all.every((r) => r)) { tops = all as P[][]; break }
  }
  const steep = tops ? Math.min(3, b.height * 0.24) : 0
  const area = Math.abs(signedArea(outer)), rand = (k: number) => { const v = Math.sin((b.seed + 1.7) * 91.7 * (k + 1.3)) * 43758.5; return v - Math.floor(v) }
  // The top floor of some newer blocks steps back behind a terrace.
  if (kind === 'apartment' && (facade === FACADE.modern || facade === FACADE.plaster) && !pitched && !tops && !isPart && rings.length === 1 && b.height > 14 && area > 190 && rand(80) < 0.42) {
    const back = inset(outer, (i) => (shared?.[i] ? 0 : 2.3))
    if (back && Math.abs(signedArea(back)) > area * 0.45) {
      addBuilding(mesh, { ...b, rings: [back], minHeight: b.height - FLOOR - 0.8 }, undefined, kind)
      b = { ...b, height: b.height - FLOOR }
    }
  }
  // Flat roofs sit a little below the top of the walls, which leaves a low wall around the edge.
  const rim = !pitched && !tops && !isPart && b.height > 3.4 && box.d > 4 ? 0.8 : 0
  const planes = planesFor(box, b.height - rim, rise, shape === 'hipped')
  const roofAt = (x: number, z: number) => Math.min(...planes.map((p) => at(p, x, z)))
  const top = (x: number, z: number) => roofAt(x, z) + rim - steep
  const eave = b.height - rise - rim - steep
  const wallTop = eave + rim

  // Roof: cut the footprint into triangles, then give each roof plane the part where it is the lowest.
  // Slicing triangles instead of the whole outline stays exact when a ridge runs along an inner wall.
  const flat: number[] = [], holes: number[] = []
  ;(tops ?? rings).forEach((r, k) => {
    if (k) holes.push(flat.length / 2)
    for (const p of r) flat.push(p[0], p[1])
  })
  const tris = earcut(flat, holes)
  const c = Math.cos(box.angle), s = Math.sin(box.angle), slope = rise / (box.d / 2)
  const roofInfo = pitched ? [SURFACE.pitchedRoof, seed, Math.min(255, Math.hypot(rise, box.d / 2) * 8), 0] : [SURFACE.flatRoof, seed, Math.min(255, box.w / 2), Math.min(255, box.d / 2)]
  const parking = b.cloth === CLOTH.decks
  const deck = tops ? DECK.zinc : pitched ? 0 : parking ? DECK.slabs : facade === FACADE.hall ? DECK.sheets : b.terrace || b.flatRegion ? DECK.tiles : DECK.felt
  // The flat top of a mansard roof is pale zinc, not the dark slate of its sides.
  const roofPaint = tops ? b.roof.map((v) => v * 0.5 + 92) : b.roof
  const roofVertex = (m: Mesh, pl: Plane, x: number, z: number) => {
    const len = Math.hypot(pl[0], 1, pl[1]), run = Math.hypot(pl[0], pl[1])
    // Sloping roofs are measured along the gutter and up from it, flat ones from the middle of the building.
    const u = run ? (z * pl[0] - x * pl[1]) / run : (x - box.x) * c + (z - box.z) * s, v = run ? ((at(pl, x, z) - eave) * len) / run : (z - box.z) * c - (x - box.x) * s
    return m.vertex(x, at(pl, x, z), z, [-pl[0] / len, 1 / len, -pl[1] / len], u, v, roofInfo, roofPaint, deck)
  }
  if (b.open) {
    const first = mesh.vertices, info = [FACADE.plain, seed, 0, 0]
    for (let k = 0; k < flat.length; k += 2) mesh.vertex(flat[k], b.minHeight, flat[k + 1], [0, -1, 0], 0, 0, info, b.wall)
    for (let k = 0; k < tris.length; k += 3) mesh.tri(first + tris[k], first + tris[k + 1], first + tris[k + 2])
  }
  /** Lines where two slopes meet. */
  const crests: [P, P][] = []
  planes.forEach((pl, i) => {
    if (planes.length === 1) {
      const first = mesh.vertices
      for (let k = 0; k < flat.length; k += 2) roofVertex(mesh, pl, flat[k], flat[k + 1])
      for (let k = 0; k < tris.length; k += 3) mesh.tri(first + tris[k], first + tris[k + 1], first + tris[k + 2])
      return
    }
    for (let k = 0; k < tris.length; k += 3) {
      let piece = [0, 1, 2].map((o): P => [flat[tris[k + o] * 2], flat[tris[k + o] * 2 + 1]])
      planes.forEach((o, j) => { if (j !== i) piece = clip(piece, pl[0] - o[0], pl[1] - o[1], pl[2] - o[2]) })
      if (piece.length < 3) continue
      if (fine) piece.forEach((p, v) => {
        const q = piece[(v + 1) % piece.length]
        for (let j = i + 1; j < planes.length; j++) if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.2 && Math.abs(at(pl, ...p) - at(planes[j], ...p)) < 0.01 && Math.abs(at(pl, ...q) - at(planes[j], ...q)) < 0.01) crests.push([p, q])
      })
      const first = roofVertex(mesh, pl, ...piece[0])
      for (let v = 1; v < piece.length; v++) if (roofVertex(mesh, pl, ...piece[v]) > first + 1) mesh.tri(first, first + v - 1, first + v)
    }
  })

  // Walls
  const ground = Math.max(b.minHeight, 0), base = isPart ? b.minHeight : -Math.min(16, SKIRT + Math.hypot(box.w, box.d) * 0.16) // big buildings on a slope reach further down
  const wallHeight = Math.max(eave, wallTop) - ground
  const floors = Math.max(1, Math.round(wallHeight / FLOOR))
  const cell = kind === 'tower' ? 1.6 : kind === 'hall' ? 6 : facade === FACADE.classic ? 2.4 : 2.8

  // The door goes in the wall that faces the street.
  let doorWall = -1, bestFacing = 0.3
  const sign = signedArea(outer) > 0 ? 1 : -1
  const facing = (i: number) => {
    const p = outer[i], q = outer[(i + 1) % outer.length]
    return b.street ? (((q[1] - p[1]) * b.street[0] - (q[0] - p[0]) * b.street[1]) * sign) / Math.hypot(q[0] - p[0], q[1] - p[1]) : 0
  }
  if (kind === 'house' && b.street) outer.forEach((p, i) => {
    const q = outer[(i + 1) % outer.length], len = Math.hypot(q[0] - p[0], q[1] - p[1])
    if (len < 2.4 || shared?.[i]) return
    const f = facing(i) + Math.min(len, 12) * 0.01
    if (f > bestFacing) { bestFacing = f; doorWall = i }
  })
  const columns = (len: number) => Math.max(1, Math.round(len / cell))
  /** The garage takes two window columns at one end of the front wall, the door stands beside it. */
  let doorAt = 0, gateAt = -1
  if (doorWall >= 0) {
    const p = outer[doorWall], q = outer[(doorWall + 1) % outer.length], n = columns(Math.hypot(q[0] - p[0], q[1] - p[1])), wide = b.garage && n > 3 && n < 60
    gateAt = wide ? (b.seed < 0.5 ? 0 : n - 2) : -1
    doorAt = gateAt < 0 ? Math.floor(n / 2) : gateAt ? n - 3 : 2
  }
  // Split a wall where the roof above it changes plane, so gables meet the roof exactly.
  const splits = (p: P, q: P) => {
    const cuts = [0, 1]
    for (let j = 0; j < planes.length; j++) for (let k = j + 1; k < planes.length; k++) {
      const da = at(planes[j], ...p) - at(planes[k], ...p), db = at(planes[j], ...q) - at(planes[k], ...q), t = da / (da - db)
      if (t > 0.001 && t < 0.999) cuts.push(t)
    }
    return cuts.sort((x, y) => x - y)
  }

  rings.forEach((ring, r) => {
    const dir = (signedArea(ring) > 0 ? 1 : -1) * (r ? -1 : 1)
    ring.forEach((p, i) => {
      const next = (i + 1) % ring.length, q = ring[next]
      const dx = q[0] - p[0], dz = q[1] - p[1]
      const len = Math.hypot(dx, dz)
      if (len < 0.04) return
      const n = [(dz / len) * dir, 0, (-dx / len) * dir]
      const blank = r === 0 && !!shared?.[i]
      const cells = len < 1.7 || blank ? 0 : columns(len), wide = cells || len // walls without windows are measured in metres
      const door = facade === FACADE.house ? (r === 0 && i === doorWall ? Math.min(63, doorAt + 1) + (gateAt < 0 ? 0 : gateAt ? 64 : 128) : 0) : b.shop && r === 0 && facing(i) > 0.5 ? 1 : 0
      const info = [facade + 16 * (b.cloth ?? 0), seed, Math.min(floors, 255), door]
      let prev = -1
      for (const t of splits(p, q)) {
        const x = p[0] + dx * t, z = p[1] + dz * t, y = top(x, z)
        const v = (h: number) => ((h - ground) / wallHeight) * floors
        const low = mesh.vertex(x, base, z, n, t * wide, v(base), info, b.wall, cells)
        mesh.vertex(x, y, z, n, t * wide, v(y), info, b.wall, cells)
        if (prev >= 0) { mesh.tri(prev, low, low + 1); mesh.tri(prev, low + 1, prev + 1) }
        prev = low
      }
      if (tops) {
        const a = tops[r][i], c = tops[r][next], low = b.height - steep
        const lean = Math.hypot(a[0] - p[0], a[1] - p[1]) > 0.1 && !blank, l = Math.hypot(steep, 1.2)
        const slope = lean ? [(n[0] * steep) / l, 1.2 / l, (n[2] * steep) / l] : n
        const look = [lean ? SURFACE.slate : FACADE.plain, seed, 1, 0], paint = lean ? b.roof : b.wall
        const first = mesh.vertex(p[0], low, p[1], slope, 0, 0, look, paint, cells)
        mesh.vertex(q[0], low, q[1], slope, cells, 0, look, paint, cells)
        mesh.vertex(c[0], b.height, c[1], slope, cells, 1, look, paint, cells); mesh.vertex(a[0], b.height, a[1], slope, 0, 1, look, paint, cells)
        mesh.tri(first, first + 1, first + 2); mesh.tri(first, first + 2, first + 3)
      }
    })
  })

  const spot = (u: number, v: number, w: number, d: number, within = (tops ?? rings)[0]): P[] | null => {
    const corners = ([[-w, -d], [w, -d], [w, d], [-w, d]] as P[]).map(([i, j]): P => [box.x + (u + i / 2) * c - (v + j / 2) * s, box.z + (u + i / 2) * s + (v + j / 2) * c])
    const holes = rings.slice(1)
    return corners.every((p) => inside(within, ...p) && !holes.some((h) => inside(h, ...p))) ? corners : null
  }
  const plain = [FACADE.plain, seed, 0, 0]
  const entry = (column: number): Entry | undefined => {
    if (doorWall < 0 || column < 0) return
    const p = outer[doorWall], q = outer[(doorWall + 1) % outer.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]), t = column / columns(len)
    return { at: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], out: [((q[1] - p[1]) / len) * sign, (-(q[0] - p[0]) / len) * sign] }
  }
  const done = { box, kind, eave, door: entry(doorAt + 0.5), gate: entry(gateAt < 0 ? -1 : gateAt + 1) }
  // Machinery on top of towers, lifts on top of blocks.
  if (parking && rim) for (const m of [1, -1]) {
    // Stairs and lifts in two opposite corners.
    const room = stairs(box, m), glass = room && box.d > 24
    if (room.every((p) => inside(outer, ...p))) mesh.prism(room, b.height - rim, b.height + 2.4, plain, glass ? [150, 164, 172] : b.wall.map((v) => v * 0.8) as Rgb, [120, 120, 118])
  }
  const crown = kind === 'tower' && !isPart && rim && area > 260 ? inset(outer, () => Math.min(9, box.d * 0.24)) ?? spot(0, 0, box.w * 0.45, box.d * 0.45) : null
  if (crown) {
    addBuilding(mesh, { ...b, rings: [crown], minHeight: b.height - rim, height: b.height + 3.6, facade: FACADE.plain, cloth: CLOTH.none, shared: crown.map(() => true), shop: false, roofStyle: 'flat', wall: b.wall.map((v) => v * 0.4 + 74) as Rgb }, undefined, kind)
    // Cooling units side by side, each with its fan.
    const high = b.height + 3.6, size = Math.min(3.4, box.d * 0.12), gap = size * 1.5, across = Math.floor(box.w / gap / 2), down = Math.floor(box.d / gap / 2)
    if (fine) for (let i = -across; i <= across; i++) for (let j = -down; j <= down; j++) {
      const unit = rand(i * 7 + j * 31 + 300) < 0.62 && spot(i * gap, j * gap, size + 1.6, size + 1.6, crown) && spot(i * gap, j * gap, size, size, crown), fan = spot(i * gap, j * gap, size * 0.7, size * 0.7, crown)
      if (unit && fan) { fine.prism(unit, high, high + 1.7, plain, [190, 193, 194], [172, 175, 177]); fine.prism(fan, high + 1.7, high + 1.95, plain, [120, 124, 126], [52, 56, 60]) }
    }
  }
  if (kind === 'apartment' && rim && !b.terrace && !b.flatRegion && b.height > 13 && area > 160 && rand(83) < 0.62) {
    const lift = spot((rand(81) - 0.5) * box.w * 0.5, (rand(82) - 0.5) * box.d * 0.24, 3.2, Math.min(5, box.d * 0.4))
    if (lift) mesh.prism(lift, b.height - rim, b.height + 2.2, plain, b.wall.map((v) => v * 0.3 + 108), b.roof)
  }
  // Stair rooms lead to the roof terraces of dry regions.
  const lived = !!b.flatRegion && !b.terrace && !b.landmark && kind !== 'tower' && kind !== 'hall', roomAt = (b.seed - 0.5) * (box.w - 6)
  let climbs = false
  if ((b.terrace || (b.flatRegion && b.seed > 0.2)) && rim && kind !== 'tower' && kind !== 'hall' && box.d > 6.5) {
    const deep = b.terrace ? Math.min(5, box.d * 0.34) : 3
    const room = spot(roomAt, b.terrace ? (b.seed - 0.5) * box.d * 0.2 : 0, b.terrace ? 3.6 : 3, deep)
    climbs = !!room
    if (room) mesh.prism(room, b.height - rim, b.height + (b.terrace ? 2.1 : 1.7), plain, b.wall, b.terrace && b.seed > 0.4 ? b.roof : b.wall)
  }
  if (!fine || isPart || kind === 'shed') return done

  // ---- Close-up detail ------------------------------------------------------------------------

  const trim = b.wall.map((v) => Math.min(255, v * 0.6 + 104)) as Rgb
  const grand = facade === FACADE.classic || facade === FACADE.stone, ledge = grand ? 0.42 : facade === FACADE.brick ? 0.24 : 0
  const edges = (use: (r: number, i: number, p: P, q: P, n: V3, len: number) => void) => rings.forEach((ring, r) => {
    const dir = (signedArea(ring) > 0 ? 1 : -1) * (r ? -1 : 1)
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length], len = Math.hypot(q[0] - p[0], q[1] - p[1])
      if (!(r === 0 && shared?.[i])) use(r, i, p, q, [((q[1] - p[1]) / len) * dir, 0, (-(q[0] - p[0]) / len) * dir], len)
    })
  })
  const outward = (by: number) => rings.map((r, k) => inset(r, (i) => (!k && shared?.[i] ? 0 : k ? by : -by)))

  if (rim || tops) {
    const out = ledge ? outward(ledge) : rings, inn = rings.map((r, k) => inset(r, () => (k ? -0.3 : 0.3)))
    edges((r, i, p, q, n) => {
      const j = (i + 1) % rings[r].length, o = out[r], e = inn[r]
      const y = wallTop, a = o?.[i] ?? p, d = o?.[j] ?? q
      if (e && rim) {
        fine.quad([a[0], y, a[1]], [d[0], y, d[1]], [e[j][0], y, e[j][1]], [e[i][0], y, e[i][1]], [0, 1, 0], plain, trim)
        fine.quad([e[i][0], y - rim, e[i][1]], [e[j][0], y - rim, e[j][1]], [e[j][0], y, e[j][1]], [e[i][0], y, e[i][1]], [-n[0], 0, -n[2]], plain, b.wall)
      } else if (ledge && o) fine.quad([a[0], y, a[1]], [d[0], y, d[1]], [q[0], y, q[1]], [p[0], y, p[1]], [0, 1, 0], plain, trim)
      if (ledge && o) {
        fine.quad([a[0], y - 0.45, a[1]], [d[0], y - 0.45, d[1]], [d[0], y, d[1]], [a[0], y, a[1]], n, plain, trim)
        fine.quad([p[0], y - 0.45, p[1]], [q[0], y - 0.45, q[1]], [d[0], y - 0.45, d[1]], [a[0], y - 0.45, a[1]], [0, -1, 0], plain, trim)
      }
    })
  }

  if (pitched) {
    // The roof reaches past the walls, with a board along its edge.
    const out = outward(b.cloth === CLOTH.timber ? 1 : small ? 0.45 : 0.6)[0]
    if (out) edges((_, i, p, q, n) => {
      const j = (i + 1) % outer.length, a = out[i], d = out[j]
      const near = splits(p, q), far = splits(a, d)
      if (near.length !== far.length) return
      for (let k = 1; k < near.length; k++) {
        const on = (m: P, l: P, t: number): P => [m[0] + (l[0] - m[0]) * t, m[1] + (l[1] - m[1]) * t]
        const w0 = on(p, q, near[k - 1]), w1 = on(p, q, near[k]), e0 = on(a, d, far[k - 1]), e1 = on(a, d, far[k])
        const mid = on(e0, e1, 0.5)
        const pl = planes.reduce((x, y) => (at(y, ...mid) < at(x, ...mid) ? y : x))
        const first = roofVertex(fine, pl, ...w0)
        roofVertex(fine, pl, ...w1); roofVertex(fine, pl, ...e1); roofVertex(fine, pl, ...e0)
        fine.tri(first, first + 1, first + 2); fine.tri(first, first + 2, first + 3)
        const y0 = at(pl, ...e0), y1 = at(pl, ...e1)
        fine.quad([e0[0], y0 - 0.22, e0[1]], [e1[0], y1 - 0.22, e1[1]], [e1[0], y1, e1[1]], [e0[0], y0, e0[1]], n, plain, trim)
      }
    })
  }
  /** A chimney stack with its pots, along `ux, uz`. */
  const chimney = (x: number, z: number, ux: number, uz: number, long: number, low: number, high: number, paint: Rgb) => {
    const around = (px: number, pz: number, l: number, w: number) => ([[-l, -w], [l, -w], [l, w], [-l, w]] as P[]).map(([i, j]): P => [px + i * ux - j * uz, pz + i * uz + j * ux])
    fine.prism(around(x, z, long / 2, 0.36), low, high, plain, paint, [92, 84, 78])
    fine.prism(around(x, z, long / 2 + 0.08, 0.44), high - 0.22, high, plain, trim, [92, 84, 78])
    for (let k = 0, pots = Math.max(1, Math.min(6, Math.round(long / 0.62))); k < pots; k++) {
      const t = ((k + 0.5) / pots - 0.5) * long
      fine.prism(around(x + ux * t, z + uz * t, 0.13, 0.13), high, high + 0.5, plain, [176, 100, 70], [40, 34, 32])
    }
  }
  if (tops) {
    // Old city blocks carry their chimneys on the walls between two houses.
    let stacks = 0
    outer.forEach((p, i) => {
      const q = outer[(i + 1) % outer.length], len = Math.hypot(q[0] - p[0], q[1] - p[1])
      if (!shared?.[i] || len < 4.5 || stacks > 5) return
      stacks++
      const ux = (q[0] - p[0]) / len, uz = (q[1] - p[1]) / len, t = len * (0.3 + rand(i) * 0.4), x = p[0] + ux * t - uz * sign * 0.45, z = p[1] + uz * t + ux * sign * 0.45
      chimney(x, z, ux, uz, Math.min(4.2, len * 0.4), eave, b.height + 1.5, [205, 188, 160])
    })
    for (let k = 0; k < Math.min(4, area / 260); k++) {
      const u = (rand(k + 90) - 0.5) * box.w * 0.7, v = (rand(k + 95) - 0.5) * box.d * 0.5
      if (spot(u, v, 3.4, 1.4)) chimney(box.x + u * c - v * s, box.z + u * s + v * c, c, s, 2.4 + rand(k) * 1.6, eave, b.height + 1.4, [205, 188, 160])
    }
  } else if (pitched && !b.flatRegion && !b.landmark && b.seed > 0.24) {
    const u = (b.seed > 0.65 ? 0.29 : -0.29) * box.w, v = box.d * 0.05
    if (spot(u, v, 1.4, 1)) chimney(box.x + u * c - v * s, box.z + u * s + v * c, c, s, 0.7 + rand(3) * 0.6, eave, b.height + 0.9, b.cloth === CLOTH.brick ? b.wall : [168, 122, 100])
  }
  if (pitched) {
    // Capping tiles where two slopes meet.
    const cap = b.roof.map((v) => v * 0.8)
    for (const [p, q] of crests) {
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]), ox = (-(q[1] - p[1]) / l) * 0.17, oz = ((q[0] - p[0]) / l) * 0.17
      const y = (x: number, z: number) => roofAt(x, z) + 0.05, a: V3 = [p[0], y(...p) + 0.07, p[1]], d: V3 = [q[0], y(...q) + 0.07, q[1]]
      for (const m of [1, -1]) fine.quad(a, d, [q[0] + ox * m, y(q[0] + ox * m, q[1] + oz * m), q[1] + oz * m], [p[0] + ox * m, y(p[0] + ox * m, p[1] + oz * m), p[1] + oz * m], [ox * m * 3, 0.86, oz * m * 3], plain, cap)
    }
    /** A panel lying on one of the two long slopes, `t` metres down from the ridge; its lower edge comes first. */
    const slab = (side: number, u: number, t: number, wide: number, long: number, lift: number): V3[] | null => {
      const out: V3[] = []
      for (const [i, j] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
        const uu = u + (i * wide) / 2, tt = (t + (j * long) / 2) * (side ? -1 : 1), x = box.x + uu * c - tt * s, z = box.z + uu * s + tt * c, y = at(planes[side], x, z)
        if (!inside(outer, x, z) || y > roofAt(x, z) + 0.02) return null
        out.push([x, y + lift, z])
      }
      return out
    }
    const tilt = (side: number) => { const pl = planes[side], l = Math.hypot(pl[0], 1, pl[1]); return [-pl[0] / l, 1 / l, -pl[1] / l] }
    const lay = (p: V3[] | null, side: number, info: number[], color: number[], u = 1, v = 1) => { if (p) fine.quad(p[0], p[1], p[2], p[3], tilt(side), info, color, u, v) }
    const half = box.d / 2, busy = !b.landmark && half > 2.6
    // Panels go on the slope that looks at the midday sun.
    const sunny = c > 0 === (b.south ?? false) ? 1 : 0
    if (busy && rand(60) < 0.16) {
      const across = Math.max(2, Math.min(7, Math.floor((box.w * 0.5) / 1.06))), rows = half > 4.4 ? 2 : 1
      lay(slab(sunny, (rand(61) - 0.5) * box.w * 0.2, half * 0.5, across * 1.06, rows * 1.55, 0.12), sunny, [SURFACE.solar, seed, 0, 0], [40, 48, 70], across, rows)
    } else if (busy && kind === 'house' && rand(62) < 0.3 && slope > 0.42 && half > 3.4) {
      // Dormers: a small house front that runs back until it meets the slope.
      const high = 1.4, t = half * 0.66, deep = high / slope
      for (const u of box.w > 11 ? [-0.24, 0.24] : [0]) for (const side of [0, 1]) {
        const f = slab(side, u * box.w, t, 1.7, 0.02, 0), k = slab(side, u * box.w, t - deep, 1.7, 0.02, 0)
        if (!f || !k || t - deep < 0.15) continue
        const m = side ? -1 : 1, out = [-s * m, 0, c * m], up = (p: V3, by = high): V3 => [p[0], p[1] + by, p[2]], over = (p: V3): V3 => [p[0] + out[0] * 0.2, p[1] + high + 0.06, p[2] + out[2] * 0.2]
        fine.quad(f[0], f[1], up(f[1]), up(f[0]), out, [SURFACE.slate, seed, 1, 0], b.wall, 1, 1, 1)
        for (const e of [0, 1]) { const n = [e ? c : -c, 0, e ? s : -s], i = fine.vertex(...f[e], n, 0, 0, plain, b.wall); fine.vertex(...up(f[e]), n, 0, 0, plain, b.wall); fine.vertex(...k[e], n, 0, 0, plain, b.wall); fine.tri(i, i + 1, i + 2) }
        fine.quad(over(f[0]), over(f[1]), up(k[1], 0.1), up(k[0], 0.1), [0, 1, 0], plain, b.roof)
        fine.quad(up(f[0], high - 0.1), up(f[1], high - 0.1), over(f[1]), over(f[0]), out, plain, trim)
      }
    } else if (busy) for (let k = 0; k < 3; k++) {
      if (rand(k + 64) > 0.42) continue
      const side = k % 2, u = (rand(k + 66) - 0.5) * box.w * 0.7, t = half * (0.35 + rand(k + 68) * 0.25)
      if (!slab(side, u, t, 1, 1.3, 0)) continue
      lay(slab(side, u, t, 0.94, 1.2, 0.05), side, plain, [74, 76, 80])
      lay(slab(side, u, t, 0.76, 1.0, 0.09), side, [SURFACE.glass, seed, 0, 0], [60, 70, 80])
    }
  }
  if (done.door && facade === FACADE.house) {
    // A step and a small roof in front of the door.
    const { at: [x, z], out: [ox, oz] } = done.door, near = (wide: number, deep: number): P[] => [[x - oz * wide, z + ox * wide], [x + oz * wide, z - ox * wide], [x + oz * wide + ox * deep, z - ox * wide + oz * deep], [x - oz * wide + ox * deep, z + ox * wide + oz * deep]]
    fine.prism(near(0.9, 1.1), -1, 0.14, plain, [178, 172, 164])
    if (eave > 2.7) fine.prism(near(1.05, 1.2), 2.38, 2.52, plain, trim, b.cloth === CLOTH.timber ? [96, 70, 50] : b.roof)
  }

  if (rim || tops) {
    const deck = b.height - rim
    if (kind !== 'tower' && b.terrace && area > 45) {
      // Terraces divided by low walls, with sheds, tanks, awnings, air conditioners and rows of solar panels.
      const many = Math.min(12, 2 + area / 45)
      for (let k = 0; k < many; k++) {
        const u = (rand(k + 10) - 0.5) * box.w * 0.88, v = (rand(k + 20) - 0.5) * box.d * 0.82, what = rand(k + 50)
        if (what < 0.16) {
          for (let row = 0; row < 3; row++) {
            const p = spot(u, v + (row - 1) * 1.7, 5, 1)
            if (!p) continue
            const [a, d, e, f] = p, low = deck + 0.35, high = deck + 0.95
            fine.quad([a[0], high, a[1]], [d[0], high, d[1]], [e[0], low, e[1]], [f[0], low, f[1]], [-s * 0.5, 0.86, c * 0.5], plain, [34, 44, 70])
            fine.quad([a[0], deck, a[1]], [d[0], deck, d[1]], [d[0], high, d[1]], [a[0], high, a[1]], [s, 0, -c], plain, [120, 124, 130])
          }
        } else if (what < 0.36) {
          const wall = spot(u, 0, 0.22, box.d * 0.8)
          if (wall) fine.prism(wall, deck, deck + 1.1, plain, b.wall, trim)
        } else if (what < 0.56) {
          const shed = spot(u, v, 2 + rand(k) * 2, 2 + rand(k + 30) * 1.5)
          if (shed) fine.prism(shed, deck, deck + 2.3, plain, b.wall, rand(k + 60) > 0.5 ? [168, 164, 158] : b.roof)
        } else if (what < 0.68) {
          const shade = spot(u, v, 3.4, 2.6), cloth: Rgb = rand(k + 60) > 0.6 ? [92, 120, 92] : [222, 208, 180]
          if (shade) fine.quad([shade[0][0], deck + 2.4, shade[0][1]], [shade[1][0], deck + 2.4, shade[1][1]], [shade[2][0], deck + 2.1, shade[2][1]], [shade[3][0], deck + 2.1, shade[3][1]], [0, 1, 0], plain, cloth)
        } else {
          const unit = spot(u, v, 0.9 + rand(k) * 0.8, 0.8 + rand(k + 30) * 0.5)
          if (unit) fine.prism(unit, deck, deck + 0.8 + rand(k + 40) * 0.5, plain, [214, 214, 210], [196, 198, 198])
        }
      }
    } else if (lived && area > 34) {
      // Flat roofs in dry countries are lived on: dishes, water tanks, laundry, a shaded corner, a small room. Each keeps to its own square.
      const across = Math.max(1, Math.min(5, Math.round(box.w / 4.2))), down = Math.max(1, Math.min(5, Math.round(box.d / 4.2)))
      for (let k = 0; k < across * down; k++) {
        const u = (((k % across) + 0.35 + rand(k + 110) * 0.3) / across - 0.5) * (box.w - 0.8), v = ((Math.floor(k / across) + 0.35 + rand(k + 170) * 0.3) / down - 0.5) * (box.d - 0.8), what = rand(k + 50)
        if (what > 0.62 || (climbs && Math.abs(u - roomAt) < 3.2 && Math.abs(v) < 3.2)) continue
        const x = box.x + u * c - v * s, z = box.z + u * s + v * c, round = (r: number, n = 8) => Array.from({ length: n }, (_, i): P => [x + Math.cos((i * 2 * Math.PI) / n) * r, z + Math.sin((i * 2 * Math.PI) / n) * r])
        if (what < 0.24) {
          // A dish on its post. All of them look at the same satellites above the equator.
          if (!spot(u, v, 1.4, 1.4)) continue
          const face = b.south ? -1 : 1, n = [0.35, 0.62, 0.7 * face], r = 0.5, high = deck + 1.35, white: Rgb = [226, 226, 222]
          const at = (a: number): V3 => [x + Math.cos(a) * r, high + Math.sin(a) * r * 0.75, z - Math.sin(a) * r * 0.66 * face]
          fine.prism(round(0.05, 3), deck, high, plain, [120, 122, 122])
          for (const side of [1, -1]) {
            const m = n.map((q) => q * side), i = fine.vertex(x, high, z, m, 0, 0, plain, side > 0 ? white : [150, 150, 148])
            for (let a = 0; a <= 8; a++) fine.vertex(...at((a * Math.PI) / 4), m, 0, 0, plain, side > 0 ? white : [150, 150, 148])
            for (let a = 1; a <= 8; a++) fine.tri(i, i + a, i + a + 1)
          }
        } else if (what < 0.36) {
          if (spot(u, v, 1.6, 1.6)) fine.prism(round(0.62), deck, deck + 1.45, plain, rand(k + 60) > 0.55 ? [52, 74, 112] : rand(k + 60) > 0.25 ? [222, 222, 216] : [44, 46, 50])
        } else if (what < 0.45) {
          // Laundry on a line.
          const line = spot(u, v, 3.2, 0.05)
          if (!line) continue
          const [a, d] = line, at = (t: number, y: number): V3 => [a[0] + (d[0] - a[0]) * t, deck + y, a[1] + (d[1] - a[1]) * t]
          for (const t of [0, 1]) { const [px, , pz] = at(t, 0); fine.prism([[px - 0.05, pz - 0.05], [px + 0.05, pz - 0.05], [px + 0.05, pz + 0.05], [px - 0.05, pz + 0.05]], deck, deck + 1.8, plain, [128, 124, 118]) }
          for (let i = 0; i < 4; i++) {
            const t = 0.08 + i * 0.22, low = 0.75 + rand(k * 5 + i) * 0.5, cloth = ([[236, 234, 228], [150, 60, 56], [70, 100, 146], [214, 178, 96], [92, 130, 104]] as Rgb[])[Math.floor(rand(k * 7 + i + 9) * 5)]
            for (const m of [1, -1]) fine.quad(at(t, low), at(t + 0.17, low), at(t + 0.17, 1.7), at(t, 1.7), [-s * m, 0, c * m], plain, cloth)
          }
        } else if (what < 0.53) {
          const shade = spot(u, v, 3.2, 2.6), cloth: Rgb = rand(k + 60) > 0.5 ? [204, 184, 148] : [150, 108, 74]
          if (!shade) continue
          for (const [px, pz] of shade) fine.prism([[px - 0.06, pz - 0.06], [px + 0.06, pz - 0.06], [px + 0.06, pz + 0.06], [px - 0.06, pz + 0.06]], deck, deck + 2.2, plain, [110, 84, 60])
          fine.prism(shade, deck + 2.2, deck + 2.3, plain, cloth)
        } else {
          const shed = spot(u, v, 2 + rand(k) * 0.8, 1.8 + rand(k + 30) * 0.8)
          if (shed) fine.prism(shed, deck, deck + 1.9, plain, b.wall, [168, 162, 152])
        }
      }
    } else if (area > 70 && !parking) for (let k = 0, many = Math.min(48, Math.floor(3 + area / 150)), across = Math.max(1, Math.round(Math.sqrt((many * box.w) / box.d))), down = Math.ceil(many / across); k < many; k++) {
      // Loosely in rows, so nothing stands on top of something else. Zinc roofs only have skylights and pipes.
      const what = tops ? 0.42 + rand(k + 50) * 0.58 : rand(k + 50), u = (((k % across) + 0.25 + rand(k + 110) * 0.5) / across - 0.5) * box.w * 0.9, v = ((Math.floor(k / across) + 0.25 + rand(k + 170) * 0.5) / down - 0.5) * box.d * 0.84
      if (what < 0.42 && !tops) {
        // Air conditioning with a dark fan on top.
        const w = 1.2 + rand(k) * 1.6, d = 1 + rand(k + 30) * 0.8, high = deck + 0.9 + rand(k + 40) * 0.8, unit = spot(u, v, w, d), fan = spot(u, v, 0.75, 0.75)
        if (unit) fine.prism(unit, deck, high, plain, [200, 202, 202], [186, 189, 190])
        if (unit && fan) fine.prism(fan, high, high + 0.1, plain, [120, 124, 126], [58, 62, 66])
      } else if (what < 0.72) {
        // Skylights.
        const curb = spot(u, v, 1.5 + rand(k), 1.3), glass = spot(u, v, 1.3 + rand(k), 1.1)
        if (curb && glass) { fine.prism(curb, deck, deck + 0.34, plain, trim); fine.quad([glass[0][0], deck + 0.37, glass[0][1]], [glass[1][0], deck + 0.37, glass[1][1]], [glass[2][0], deck + 0.37, glass[2][1]], [glass[3][0], deck + 0.37, glass[3][1]], [0, 1, 0], [SURFACE.glass, seed, 0, 0], [60, 70, 80]) }
      } else if (what < 0.86 && !tops) {
        const duct = spot(u, v, 3 + rand(k) * 4, 0.55)
        if (duct) fine.prism(duct, deck + 0.2, deck + 0.75, plain, [190, 193, 194])
      } else {
        const pipe = spot(u, v, 0.3, 0.3)
        if (pipe) fine.prism(pipe, deck, deck + 1.1, plain, [150, 152, 152], [70, 72, 72])
      }
    }
    if (b.tank) {
      const u = (rand(5) - 0.5) * box.w * 0.6, v = (rand(6) - 0.5) * box.d * 0.5
      if (spot(u, v, 4, 4)) {
        const x = box.x + u * c - v * s, z = box.z + u * s + v * c
        const ring = (r: number) => Array.from({ length: 8 }, (_, k): P => [x + Math.cos(k * 0.785) * r, z + Math.sin(k * 0.785) * r])
        fine.prism(ring(1.1), deck, deck + 2.6, plain, [70, 62, 56])
        fine.prism(ring(1.8), deck + 2.6, deck + 6, plain, [132, 96, 66], [86, 74, 66], 1.3)
      }
    }
  }

  const step = wallHeight / floors
  const wood = b.cloth === CLOTH.timber && floors > 1
  const lined = facade === FACADE.classic, slabs = (facade === FACADE.modern ? b.seed >= 0.68 : facade === FACADE.plaster && !!b.terrace) && floors > 2 && kind !== 'tower'
  if ((lined && floors > 3) || slabs || wood) edges((r, i, p, q, n, len) => {
    // Alpine houses have theirs on the sunny side.
    if (wood ? r || len < 5 || n[2] < 0.7 : len < (b.terrace ? 4.5 : 6) || (r === 0 && b.street && facing(i) < (lined ? -0.4 : b.terrace ? 0.3 : -2)) || (r && b.terrace)) return
    const deep = lined ? 0.75 : 1.2, ux = (q[0] - p[0]) / len, uz = (q[1] - p[1]) / len
    // Whole-length balconies in old streets; stacks of separate ones on newer blocks.
    const runs: P[] = lined || wood ? [[0.25, len - 0.25]] : len > 15 ? [[len * 0.08, len * 0.4], [len * 0.6, len * 0.92]] : [[len * 0.15, len * 0.85]]
    for (let f = 1; f < Math.min(floors, 14); f++) {
      if (lined && f !== 2 && f !== floors - 1) continue
      const y = ground + f * step
      for (const [from, to] of runs) {
        const a: P = [p[0] + ux * from, p[1] + uz * from], d: P = [p[0] + ux * to, p[1] + uz * to]
        const e: P = [a[0] + n[0] * deep, a[1] + n[2] * deep], g: P = [d[0] + n[0] * deep, d[1] + n[2] * deep]
        const iron = lined || (b.terrace && b.seed > 0.3), rail = iron ? [SURFACE.railing, seed, 0, 0] : plain, paint: Rgb = iron ? b.wall : wood ? [104, 74, 48] : b.seed < 0.3 ? [150, 172, 182] : trim, slab = wood ? paint : trim
        fine.quad([a[0], y, a[1]], [d[0], y, d[1]], [g[0], y, g[1]], [e[0], y, e[1]], [0, 1, 0], plain, slab)
        fine.quad([a[0], y - 0.2, a[1]], [d[0], y - 0.2, d[1]], [g[0], y - 0.2, g[1]], [e[0], y - 0.2, e[1]], [0, -1, 0], plain, slab)
        fine.quad([e[0], y - 0.2, e[1]], [g[0], y - 0.2, g[1]], [g[0], y, g[1]], [e[0], y, e[1]], n, plain, slab)
        // Flower boxes along the rail.
        if (wood && b.seed > 0.3) for (let t = from + 0.3; t < to - 1.1; t += 1.6) {
          const off = deep + 0.12, l = [p[0] + ux * t + n[0] * off, p[1] + uz * t + n[2] * off], m = [l[0] + ux * 1.05, l[1] + uz * 1.05]
          fine.quad([l[0], y + 0.72, l[1]], [m[0], y + 0.72, m[1]], [m[0], y + 1.1, m[1]], [l[0], y + 1.1, l[1]], [n[0] * 0.8, 0.6, n[2] * 0.8], plain, b.seed > 0.75 ? [214, 96, 124] : [188, 44, 46])
        }
        fine.quad([e[0], y, e[1]], [g[0], y, g[1]], [g[0], y + 1, g[1]], [e[0], y + 1, e[1]], n, rail, paint, to - from)
        fine.quad([a[0], y - 0.2, a[1]], [e[0], y - 0.2, e[1]], [e[0], y + 1, e[1]], [a[0], y + 1, a[1]], [-ux, 0, -uz], rail, paint, deep)
        fine.quad([d[0], y - 0.2, d[1]], [g[0], y - 0.2, g[1]], [g[0], y + 1, g[1]], [d[0], y + 1, d[1]], [ux, 0, uz], rail, paint, deep)
      }
    }
  })
  if (b.shop && floors > 1) edges((r, i, p, q, n, len) => {
    if (r || len < 4 || facing(i) < 0.5) return
    // One shop after the other; not all of them have an awning, and hardly two the same.
    const y = ground + step * 0.96, shops = Math.max(1, Math.round(len / 7.5)), wide = len / shops
    for (let k = 0; k < shops; k++) {
      const own = rand(i * 37 + k + 700), at = (t: number, off: number): P => [p[0] + ((q[0] - p[0]) * t) / len + n[0] * off, p[1] + ((q[1] - p[1]) * t) / len + n[2] * off]
      if (own > (shops > 1 ? 0.62 : 0.8)) continue
      const from = k * wide + 0.35, to = (k + 1) * wide - 0.35, a = at(from, 0), d = at(to, 0), e = at(from, 1.4), g = at(to, 1.4)
      const paint = AWNINGS[Math.floor(own * 97) % AWNINGS.length], look = [SURFACE.awning, Math.floor(own * 1009) % 256, 0, 0]
      fine.quad([a[0], y, a[1]], [d[0], y, d[1]], [g[0], y - 0.55, g[1]], [e[0], y - 0.55, e[1]], [n[0] * 0.4, 0.9, n[2] * 0.4], look, paint, wide)
      fine.quad([e[0], y - 0.85, e[1]], [g[0], y - 0.85, g[1]], [g[0], y - 0.55, g[1]], [e[0], y - 0.55, e[1]], n, look, paint, wide)
    }
  })
  return done
}

/** The ground plan of the stairs at one end of a car park. */
export function stairs({ x, z, w, d, angle }: Box, end: number): P[] {
  const c = Math.cos(angle), s = Math.sin(angle), u = end * (w / 2 - 3.6), v = end * (d / 2 - 2.8)
  return [[-3, -2.2], [3, -2.2], [3, 2.2], [-3, 2.2]].map(([i, j]): P => [x + (u + i) * c - (v + j) * s, z + (u + i) * s + (v + j) * c])
}

/** A roof on posts, as over petrol stations, bus stops and market halls. `free` says where a post can stand. */
export function addCanopy(mesh: Mesh, b: BuildingInput, free: (x: number, z: number) => boolean, box = fitBox(b.rings[0])) {
  addBuilding(mesh, { ...b, facade: FACADE.plain, cloth: CLOTH.none, shared: b.rings[0].map(() => true), roofStyle: 'flat', autoRoof: 'flat', open: true }, box, 'hall')
  const c = Math.cos(box.angle), s = Math.sin(box.angle), step = box.w * box.d > 2500 ? 13 : 7, along = Math.max(1, Math.round((box.w - 1.4) / step)), across = Math.max(1, Math.round((box.d - 1.4) / step))
  for (let i = 0; i <= along; i++) for (let j = 0; j <= across; j++) {
    const u = (i / along - 0.5) * Math.max(0.2, box.w - 1.4), v = (j / across - 0.5) * Math.max(0.2, box.d - 1.4), x = box.x + u * c - v * s, z = box.z + u * s + v * c, r = Math.min(0.22, box.d * 0.06)
    if (!inside(b.rings[0], x, z) || b.rings.slice(1).some((h) => inside(h, x, z)) || !free(x, z)) continue
    mesh.prism([[-r, -r], [r, -r], [r, r], [-r, r]].map(([p, q]): P => [x + p * c - q * s, z + p * s + q * c]), -2, b.minHeight, [FACADE.plain, 0, 0, 0], [176, 178, 180])
  }
}

/**
 * Numbers per building in a tile: x, z, frontX, frontZ, width across the front, depth, height, minHeight, kind,
 * first vertex, vertices, area, skipped, estimated height, first and number of close-up vertices.
 */
export const STRIDE = 16
/** Numbers per SPLIT x SPLIT block of a tile: index start and count, the same for close-up detail, centre x and z, tallest building. */
export const SPLIT = 5
export const CHUNK = 7
