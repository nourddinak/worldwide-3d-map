/** Shapes on the ground: splitting what a satellite sees into houses, and keeping it all clear of the streets. */
import { clip, fitBox, inside, signedArea, type P } from './buildingGeometry.ts'

/** `side` roads are driveways, alleys and the like; `whole` is the way that a stretch belongs to. */
export interface Street { line: P[]; half: number; side?: boolean; whole?: P[] }
/** How big houses are here. Lengths in metres. */
export interface Lots { front: number; depth: number; gap: number; setback: number }

/** Spreads the cells that are `want` by `r` cells to every side. */
function spread(cells: Uint8Array, n: number, r: number, want: number) {
  const sweep = (from: Uint8Array, step: number, other: number) => {
    const to = new Uint8Array(n * n).fill(1 - want)
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) for (let k = Math.max(0, b - r); k <= Math.min(n - 1, b + r); k++) if (from[a * other + k * step] === want) { to[a * other + b * step] = want; break }
    return to
  }
  return sweep(sweep(cells, 1, n), n, 1)
}
const shrink = (cells: Uint8Array, n: number, r: number) => spread(cells, n, r, 0)
/** Removes whatever is narrower than about twice `r` cells: verges, traffic islands and other leftovers where no house fits. */
export const withoutStrips = (cells: Uint8Array, n: number, r: number) => spread(shrink(cells, n, r), n, r, 1)

/** One cell per metre or so: 1 where a house may stand. */
export class Plots {
  readonly size: number
  readonly n: number
  readonly cells: Uint8Array
  constructor(size: number, n: number, cells: Uint8Array) { this.size = size; this.n = n; this.cells = cells }
  private each(a: P, u: P, v: P, w: number, d: number, edge: number, use: (cell: number) => boolean) {
    const k = this.n / this.size, step = 0.9 / k, nw = Math.max(1, Math.ceil((w - edge * 2) / step)), nd = Math.max(1, Math.ceil((d - edge * 2) / step))
    for (let i = 0; i <= nw; i++) for (let j = 0; j <= nd; j++) {
      const s = edge + ((w - edge * 2) * i) / nw, t = edge + ((d - edge * 2) * j) / nd
      const x = Math.floor((a[0] + u[0] * s + v[0] * t + this.size / 2) * k), z = Math.floor((a[1] + u[1] * s + v[1] * t + this.size / 2) * k)
      if (x < 0 || z < 0 || x >= this.n || z >= this.n || !use(z * this.n + x)) return false
    }
    return true
  }
  free(x: number, z: number) {
    const k = this.n / this.size, i = Math.floor((x + this.size / 2) * k), j = Math.floor((z + this.size / 2) * k)
    return i >= 0 && j >= 0 && i < this.n && j < this.n && this.cells[j * this.n + i] === 1
  }
  /** Free cells in the square of `side` metres around a spot, looking at every third one. */
  room(x: number, z: number, side: number) {
    const k = this.n / this.size, at = (v: number) => Math.max(0, Math.min(this.n, Math.floor((v + this.size / 2) * k)))
    let sum = 0
    for (let j = at(z - side / 2); j < at(z + side / 2); j += 3) for (let i = at(x - side / 2); i < at(x + side / 2); i += 3) sum += this.cells[j * this.n + i]
    return (sum * 9) / k / k
  }
  /** Claims the rectangle at `a` (w along u, d along v) when all of it is free. Neighbours may share a wall. */
  take(a: P, u: P, v: P, w: number, d: number) {
    // Most tries fail, and nearly all of those already at the middle or at a corner.
    const open = (s: number, t: number) => this.free(a[0] + u[0] * s + v[0] * t, a[1] + u[1] * s + v[1] * t)
    if (!open(w - 1, 1) || !open(w / 2, d / 2) || !open(w - 1, d - 1) || !open(1, d - 1)) return false
    if (!this.each(a, u, v, w, d, 0.8, (c) => this.cells[c] === 1)) return false
    this.each(a, u, v, w, d, 0, (c) => { this.cells[c] = 0; return true })
    return true
  }
}

/** Streets get a row of houses on both sides, and the inside of a block is filled with rows that run the same way, with a lane behind every second one. */
export function placeHouses(streets: Street[], plots: Plots, lots: Lots, wanted: (x: number, z: number) => boolean, noise: (a: number, b: number) => number): P[][] {
  const out: P[][] = [], packed = lots.gap < 1, step = packed ? 1 : 3
  const put = (a: P, u: P, v: P, w: number, depth = lots.depth) => {
    // Some plots stay empty, as in any town.
    if (!wanted(a[0] + (u[0] * w + v[0] * depth) / 2, a[1] + (u[1] * w + v[1] * depth) / 2) || noise(Math.round(a[1]), Math.round(a[0])) < (packed ? 0.01 : 0.05)) return false
    const d = [depth, depth - 3].find((d) => plots.take(a, u, v, w, d))
    if (!d) return false
    const b: P = [a[0] + u[0] * w, a[1] + u[1] * w]
    out.push([a, b, [b[0] + v[0] * d, b[1] + v[1] * d], [a[0] + v[0] * d, a[1] + v[1] * d]])
    return true
  }
  /** Whether the first corner is free: tells for most spots that nothing fits, before anything is worked out. */
  const corner = (x: number, z: number, u: P, v: P) => plots.free(x + u[0] + v[0], z + u[1] + v[1])
  const width = (a: number, b: number) => lots.front * (0.8 + 0.4 * noise(a, b))
  for (const { line, half } of streets) for (let i = 1; i < line.length; i++) {
    const [p, q] = [line[i - 1], line[i]], long = Math.hypot(q[0] - p[0], q[1] - p[1]), u: P = [(q[0] - p[0]) / (long || 1), (q[1] - p[1]) / (long || 1)]
    // Wide roads have a verge or a parking lane before the first wall; the houses of a row keep the same distance.
    for (const side of [1, -1]) for (let s = 0.5, back = 0, v: P = [-u[1] * side, u[0] * side]; ;) {
      const at: P = [p[0] + u[0] * s, p[1] + u[1] * s], w = width(Math.round(at[0] * 3), Math.round(at[1] * 3) + side), off = half + lots.setback
      const fits = (more: number) => { const x = at[0] + v[0] * (off + more), z = at[1] + v[1] * (off + more); return corner(x, z, u, v) && put([x, z], u, v, w) }
      if (s + w > long) break
      const found = (packed ? [back, 0, 2, 4, 6, 8, 10, 12] : [0]).find(fits)
      back = found ?? 0
      s += found === undefined ? step : w + lots.gap
    }
  }

  const BLOCK = 90, LANE = 6, ACROSS = 64, reach = BLOCK * 0.75, side = Math.ceil(plots.size / BLOCK)
  const parts = streets.flatMap(({ line }) => line.slice(1).map((q, i) => ({ x: (q[0] + line[i][0]) / 2, z: (q[1] + line[i][1]) / 2, long: Math.hypot(q[0] - line[i][0], q[1] - line[i][1]), turn: Math.atan2(q[1] - line[i][1], q[0] - line[i][0]) * 4 })))
  const turns = new Map<number, number | undefined>()
  const turnAt = (x: number, z: number) => {
    let c = 0, s = 0
    for (const p of parts) { const d = Math.hypot(p.x - x, p.z - z), near = d < 250 ? p.long / (30 + d) : 0; c += Math.cos(p.turn) * near; s += Math.sin(p.turn) * near }
    return c || s ? Math.atan2(s, c) / 4 : undefined
  }
  // Smaller houses then take the corners that were left over.
  for (const k of packed ? [1, 0.75, 0.55] : [1]) for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) {
    const depth = lots.depth * k, pitch = depth * 2 + LANE, x = (i + 0.5) * BLOCK - plots.size / 2, z = (j + 0.5) * BLOCK - plots.size / 2
    if (plots.room(x, z, BLOCK + depth) < lots.front * k * depth * 0.8) continue
    if (!turns.has(i * side + j)) turns.set(i * side + j, turnAt(x, z))
    const turn = turns.get(i * side + j)
    if (turn === undefined) continue
    const u: P = [Math.cos(turn), Math.sin(turn)], v: P = [-u[1], u[0]], along = x * u[0] + z * u[1], over = x * v[0] + z * v[1]
    for (let row = Math.floor((over - reach) / pitch); row * pitch < over + reach; row++) for (const back of [0, depth]) for (let t = along - reach; t < along + reach;) {
      const a: P = [u[0] * t + v[0] * (row * pitch + back), u[1] * t + v[1] * (row * pitch + back)]
      if (!corner(a[0], a[1], u, v)) { t += step; continue }
      const w = width(Math.round(t), row * 2 + (back ? 1 : 0)) * k, rest = ACROSS - (((t % ACROSS) + ACROSS) % ACROSS)
      if (rest < w + LANE) t += rest
      else t += Math.max(Math.abs(a[0] - x), Math.abs(a[1] - z)) <= BLOCK / 2 && put(a, u, v, w, depth) ? w + lots.gap : step
    }
  }
  return out
}

/**
 * From space a row of houses looks like one long building with frayed edges. This turns such a shape into the houses it is made of:
 * a small one becomes one straight house, a large one is cut into plots along its own direction. `whole` keeps halls and schools in one piece.
 */
export function splitShape(ring: P[], lots: Lots, whole: boolean): P[][] {
  const area = Math.abs(signedArea(ring)), box = fitBox(ring), full = area / (box.w * box.d || 1)
  const c = Math.cos(box.angle), s = Math.sin(box.angle)
  const house = (u0: number, v0: number, u1: number, v1: number) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]): P => [box.x + u * c - v * s, box.z + u * s + v * c])
  const front = lots.front, deep = lots.depth - 1
  if (whole || area < front * deep * 1.7 || (full > 0.8 && area > 4500)) {
    if (full < 0.62 && ring.length > 4 && area > 60) return [ring] // an L or a U, worth keeping
    const k = Math.sqrt(full), w = (box.w * k) / 2, d = (box.d * k) / 2
    return [house(-w, -d, w, d)]
  }
  const columns = Math.max(1, Math.round(box.w / front)), rows = Math.max(1, Math.round(box.d / deep)), w = box.w / columns, d = box.d / rows, out: P[][] = []
  for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) {
    const u = i * w - box.w / 2, v = j * d - box.d / 2
    let hits = 0
    for (let a = 0.1; a < 1; a += 0.2) for (let b = 0.1; b < 1; b += 0.2) {
      const x = u + a * w, y = v + b * d
      if (inside(ring, box.x + x * c - y * s, box.z + x * s + y * c)) hits++
    }
    if (hits >= 14) out.push(house(u, v, u + w, v + d))
  }
  return out.length ? out : [ring]
}

const area = (ring: P[]) => (ring.length < 3 ? 0 : Math.abs(signedArea(ring)))
/** Opens a shape where streets run through it, because from space a quarter with narrow streets looks like one roof. Leftovers too thin for a house go; what was above the street lands in `over`. */
export function openStreets(ring: P[], streets: Street[], over: P[][] = []): P[][] {
  let pieces = [ring]
  for (const { line, half } of streets) for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], long = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (long < 0.5) continue
    const u: P = [(b[0] - a[0]) / long, (b[1] - a[1]) / long], along = a[0] * u[0] + a[1] * u[1], across = a[1] * u[0] - a[0] * u[1]
    pieces = pieces.flatMap((piece) => {
      const left = (p: P[], at: number) => clip(p, -u[1], u[0], -at), right = (p: P[], at: number) => clip(p, u[1], -u[0], at)
      const beside = clip(clip(piece, -u[0], -u[1], along), u[0], u[1], -along - long)
      if (area(right(left(beside, across + half), across - half)) < 3) return [piece]
      over.push(right(left(piece, across + half), across - half))
      return [left(piece, across - half), right(piece, across + half)].filter((p) => { if (area(p) < 22) return false; const box = fitBox(p); return Math.min(box.w, box.d) > 3.5 })
    })
  }
  return pieces
}

/** Answers which shapes hold a point. */
export function shapesAt(shapes: P[][]) {
  const S = 40, cells = new Map<number, { n: number; box: number[] }[]>()
  shapes.forEach((ring, n) => {
    const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]), box = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
    for (let x = Math.floor(box[0] / S); x <= Math.floor(box[1] / S); x++) for (let z = Math.floor(box[2] / S); z <= Math.floor(box[3] / S); z++) {
      const list = cells.get(x * 4099 + z)
      if (list) list.push({ n, box })
      else cells.set(x * 4099 + z, [{ n, box }])
    }
  })
  return (x: number, z: number): number[] => (cells.get(Math.floor(x / S) * 4099 + Math.floor(z / S)) ?? []).filter(({ n, box }) => x > box[0] && x < box[1] && z > box[2] && z < box[3] && inside(shapes[n], x, z)).map((c) => c.n)
}

/** Which shapes have the middle of a street running through them, and which stretches of street those are. */
export function streetsThrough(shapes: P[][], streets: Street[]): Map<number, Street[]> {
  const holding = shapesAt(shapes), out = new Map<number, Street[]>()
  for (const { line, half, side } of streets) for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], long = Math.hypot(b[0] - a[0], b[1] - a[1]), hits = new Map<number, number>()
    for (let d = 0.5; d < long; d++) {
      for (const n of holding(a[0] + ((b[0] - a[0]) * d) / long, a[1] + ((b[1] - a[1]) * d) / long)) hits.set(n, (hits.get(n) ?? 0) + 1)
    }
    for (const [n, metres] of hits) if (metres > 1) out.set(n, [...(out.get(n) ?? []), { line: [a, b], half, side, whole: line }])
  }
  return out
}

/** Does a road that runs through a shape come out of it again? Otherwise it leads to a garage in there. */
export const comesOut = (ring: P[], line: P[]) => [[line[1], line[0]], [line[line.length - 2], line[line.length - 1]]].every(([a, b]) => {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  return !inside(ring, b[0] + ((b[0] - a[0]) / l) * 2, b[1] + ((b[1] - a[1]) / l) * 2)
})

/** Where a road goes in or out through the walls of a shape, and which way each wall looks. */
export function gatesOf(ring: P[], line: P[]): { at: P; out: P }[] {
  const out: { at: P; out: P }[] = [], sign = signedArea(ring) > 0 ? 1 : -1
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], dx = q[0] - p[0], dz = q[1] - p[1], long = Math.hypot(dx, dz)
    if (long < 5.4) return
    for (let k = 1; k < line.length; k++) {
      const [a, b] = [line[k - 1], line[k]], ex = b[0] - a[0], ez = b[1] - a[1], det = dx * ez - dz * ex
      if (Math.abs(det) < 1e-6) continue
      const t = ((a[0] - p[0]) * ez - (a[1] - p[1]) * ex) / det, s = ((a[0] - p[0]) * dz - (a[1] - p[1]) * dx) / det
      if (t < 0 || t > 1 || s < 0 || s > 1) continue
      const along = Math.max(2.7, Math.min(long - 2.7, t * long)), at: P = [p[0] + (dx * along) / long, p[1] + (dz * along) / long]
      if (out.every((g) => Math.hypot(g.at[0] - at[0], g.at[1] - at[1]) > 6)) out.push({ at, out: [(dz / long) * sign, (-dx / long) * sign] })
    }
  })
  return out
}

/** How much of a shape lies on ground of some kind, judged by 25 spots in it. */
export function shareOn(ring: P[], on: (x: number, z: number) => boolean) {
  const { x, z, w, d, angle } = fitBox(ring), c = Math.cos(angle), s = Math.sin(angle)
  let all = 0, hits = 0
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
    const u = (i / 5) * w, v = (j / 5) * d, px = x + u * c - v * s, pz = z + u * s + v * c
    if (!inside(ring, px, pz)) continue
    all++
    if (on(px, pz)) hits++
  }
  return all ? hits / all : 0
}

/** Finds the streets near a shape. */
export class StreetIndex {
  private readonly cells = new Map<number, Street[]>()
  private static readonly SIDE = 40
  add(line: P[], half: number) {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]], piece = { line: [a, b], half }, steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10) || 1
      for (let t = 0, last = NaN; t <= steps; t++) {
        const key = this.key(a[0] + ((b[0] - a[0]) * t) / steps, a[1] + ((b[1] - a[1]) * t) / steps)
        if (key === last) continue
        last = key
        const list = this.cells.get(key)
        if (list) list.push(piece)
        else this.cells.set(key, [piece])
      }
    }
  }
  private key(x: number, z: number) { return Math.floor(x / StreetIndex.SIDE) * 4099 + Math.floor(z / StreetIndex.SIDE) }
  near(ring: P[]): Street[] {
    const found = new Set<Street>(), xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]), S = StreetIndex.SIDE, reach = 14
    for (let x = Math.min(...xs) - reach; x < Math.max(...xs) + reach + S; x += S) for (let z = Math.min(...zs) - reach; z < Math.max(...zs) + reach + S; z += S) for (const s of this.cells.get(this.key(x, z)) ?? []) found.add(s)
    return [...found]
  }
}
