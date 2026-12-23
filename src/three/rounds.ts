/** Roundabouts: finds the streets that form a ring and works out one clean shape for it, instead of a junction for every street that touches it. Runs in the worker. */
import { ONE_WAY } from '../map/streets.ts'
import type { P } from './buildingGeometry.ts'
import { isBig, isWalked, lengthOf, PAVEMENT, walk, type Streets, type Way } from './roads.ts'

/** How wide the ring is follows `half`; its middle line is `mean` metres from `at`, a little more or less where it is oval. */
export interface Round { at: P; mean: number; oval: P; half: number; way: Way; corners: Corner[] }
/** The rounded corner between the ring and one side of a street: its circle, and where the straight edges would meet. */
interface Corner { round: Round; from: P; dir: P; side: 1 | -1; half: number; soft: number; x: number; centre: P }

/** The largest ring, in metres; bigger ones are squares with streets of their own, like the one around the Arc de Triomphe. */
const MOST = 60, TURN = Math.PI * 2
const dist = (a: P, b: P) => Math.hypot(b[0] - a[0], b[1] - a[1])
const angleTo = (at: P, p: P) => Math.atan2(p[1] - at[1], p[0] - at[0])
/** The smallest turn from one direction to another. */
const turned = (a: number, b: number) => { const d = (b - a) % TURN; return d > Math.PI ? d - TURN : d < -Math.PI ? d + TURN : d }
export const radiusAt = (r: Pick<Round, 'mean' | 'oval'>, angle: number) => r.mean + r.oval[0] * Math.cos(2 * angle) + r.oval[1] * Math.sin(2 * angle)
/** How far a road's nodes may lie off the ideal shape. */
const slack = (mean: number) => Math.max(1.2, mean * 0.1)

type Shape = Pick<Round, 'at' | 'mean' | 'oval'>
/** The circle or slight oval that a closed line follows, if it does. */
export function roundShape(line: P[]): Shape | undefined {
  const v = line.slice(1)
  if (v.length < 5) return
  let area = 0, x = 0, z = 0
  const [ox, oz] = v[0]
  v.forEach((p, i) => {
    const q = v[(i + 1) % v.length], c = (p[0] - ox) * (q[1] - oz) - (q[0] - ox) * (p[1] - oz)
    area += c; x += (p[0] + q[0] - 2 * ox) * c; z += (p[1] + q[1] - 2 * oz) * c
  })
  if (Math.abs(area) < 20) return
  const at: P = [ox + x / (3 * area), oz + z / (3 * area)], way = Math.sign(area)
  // The average over all directions, wherever the nodes are.
  let mean = 0, c = 0, s = 0, all = 0
  for (let i = 0; i < v.length; i++) {
    const p = v[i], q = v[(i + 1) % v.length], a = angleTo(at, p), step = turned(a, angleTo(at, q))
    if (step * way < -0.02 || Math.abs(step) > 1.35) return
    const n = Math.max(1, Math.ceil(Math.abs(step) / 0.1)), d = dist(at, p), e = dist(at, q)
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, angle = a + step * t, r = d + (e - d) * t, w = Math.abs(step) / n
      mean += r * w; c += r * Math.cos(2 * angle) * w; s += r * Math.sin(2 * angle) * w; all += w
    }
  }
  if (Math.abs(all - TURN) > 0.1) return
  const shape: Shape = { at, mean: mean / all, oval: [(2 * c) / all, (2 * s) / all] }
  if (shape.mean < 3.5 || shape.mean > MOST || Math.hypot(...shape.oval) > shape.mean * 0.25) return
  return v.every((p) => Math.abs(dist(at, p) - radiusAt(shape, angleTo(at, p))) <= slack(shape.mean)) ? shape : undefined
}

/** The circle that an open line follows for almost half a turn or more: a roundabout cut off at the edge of the tile. */
export function arcShape(line: P[]): Shape | undefined {
  if (line.length < 5) return
  const n = line.length, mx = line.reduce((s, p) => s + p[0], 0) / n, mz = line.reduce((s, p) => s + p[1], 0) / n
  let xx = 0, zz = 0, xz = 0, xr = 0, zr = 0, rr = 0
  for (const p of line) { const x = p[0] - mx, z = p[1] - mz, r = x * x + z * z; xx += x * x; zz += z * z; xz += x * z; xr += x * r; zr += z * r; rr += r }
  const det = xx * zz - xz * xz
  if (det < 1) return
  const cx = (xr * zz - zr * xz) / det / 2, cz = (zr * xx - xr * xz) / det / 2, at: P = [mx + cx, mz + cz], mean = Math.sqrt(cx * cx + cz * cz + rr / n)
  const span = line.reduce((s, p, i) => s + (i ? turned(angleTo(at, line[i - 1]), angleTo(at, p)) : 0), 0)
  if (mean < 3.5 || mean > MOST || Math.abs(span) < 2.9) return
  return line.every((p) => Math.abs(dist(at, p) - mean) <= slack(mean) * 0.7) ? { at, mean, oval: [0, 0] } : undefined
}

/** Takes the roundabouts out of a list of streets. `reach` is half the side of the tile, beyond which lines are cut off. */
export function takeRounds(ways: Way[], reach = Infinity): { rounds: Round[]; rest: Way[] } {
  const rounds: Round[] = [], used = new Set<number>(), key = (p: P) => `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`
  const out = ([x, z]: P) => Math.max(Math.abs(x), Math.abs(z)) > reach
  const add = (shape: Shape, list: number[]) => {
    const way = list.map((w) => ways[w]).reduce((a, b) => (b.half > a.half ? b : a))
    // Everyone drives the same way round, but maps often leave that out.
    const half = Math.max(2.2, Math.min(way.half * (isBig(way) && !way.oneway ? ONE_WAY : 1), shape.mean * 0.55))
    rounds.push({ ...shape, half, way: { ...way, oneway: true }, corners: [] })
    for (const w of list) used.add(w)
  }
  const fits = ways.map((w) => !w.bridge && !w.aisle && !w.ramp && w.kind !== 'motorway' && lengthOf(w.line) < MOST * TURN * 1.1)
  const ends = new Map<string, number[]>()
  ways.forEach(({ line }, w) => {
    if (!fits[w]) return
    const a = key(line[0]), b = key(line[line.length - 1])
    if (a === b) { const shape = roundShape(line); if (shape) add(shape, [w]); return }
    for (const k of [a, b]) { const list = ends.get(k); if (list) list.push(w); else ends.set(k, [w]) }
  })
  // Others are mapped in several parts: follow the streets that keep turning the same way until they are back.
  const heading = (a: P, b: P) => Math.atan2(b[1] - a[1], b[0] - a[0])
  ways.forEach((_, first) => {
    if (!fits[first] || used.has(first)) return
    let tries = 60
    const go = (line: P[], list: number[], sense: number): boolean => {
      if (tries-- < 0) return false
      const start = line[0], end = line[line.length - 1]
      if (list.length > 1 && key(start) === key(end)) { const shape = roundShape(line); if (shape) add(shape, list); return !!shape }
      if (out(start) && out(end)) { const shape = arcShape(line); if (shape) add(shape, list); return !!shape }
      if (list.length > 14 || dist(start, end) > MOST * 2.3) return false
      const before = heading(line[line.length - 2], end)
      for (const w of ends.get(key(end)) ?? []) {
        if (used.has(w) || list.includes(w)) continue
        const next = key(ways[w].line[0]) === key(end) ? ways[w].line : [...ways[w].line].reverse(), turn = turned(before, heading(next[0], next[1]))
        if (Math.abs(turn) > 1.2 || turn * sense < -0.25) continue
        if (go([...line, ...next.slice(1)], [...list, w], sense || (Math.abs(turn) > 0.1 ? Math.sign(turn) : 0))) return true
      }
      return false
    }
    const { line } = ways[first], bent = line.length > 2 ? turned(heading(line[0], line[1]), heading(line[line.length - 2], line[line.length - 1])) : 0
    go(line, [first], Math.abs(bent) > 0.1 ? Math.sign(bent) : 0)
  })
  return { rounds, rest: ways.filter((_, w) => !used.has(w)) }
}

/** The ring as a closed line, `off` metres outside of its middle. It overlaps itself a little, so that no seam shows. */
export function ringOf(round: Round, off = 0, overlap = 2): P[] {
  const n = Math.max(24, Math.ceil((round.mean * TURN) / 2.5))
  return Array.from({ length: n + overlap }, (_, i): P => { const a = (i / n) * TURN, r = radiusAt(round, a) + off; return [round.at[0] + Math.cos(a) * r, round.at[1] + Math.sin(a) * r] })
}

/** Lets streets end at the rings, with rounded corners. Changes `streets` and fills in `corners`. */
export function joinRounds(streets: Streets, rounds: Round[]) {
  if (!rounds.length) return
  const touching = (p: P) => rounds.find((r) => { const d = dist(r.at, p); if (d > r.mean * 1.3 + r.half + 1) return false; const ring = radiusAt(r, angleTo(r.at, p)); return d > ring - slack(r.mean) - 0.5 && d < ring + r.half + 1 })
  // The ring covers the small junctions on it.
  streets.joints = streets.joints.filter((j) => !touching(j.at))
  for (const piece of streets.pieces) for (const e of [0, 1] as const) {
    let line = e ? [...piece.line].reverse() : piece.line
    const from = line[0], round = touching(from)
    if (!round) continue
    piece.joints[e] = { at: from, arms: [], radii: [], mouth: false, round: true }
    piece.clear[e] = 0
    const long = lengthOf(line), steps = walk(line, 0.5), to = steps.find((s) => s.v >= Math.min(8, long * 0.9))?.at
    if (!to || dist(round.at, to) < dist(round.at, from) + 0.8) continue
    const l = dist(from, to), dir: P = [(to[0] - from[0]) / l, (to[1] - from[1]) / l], ring = radiusAt(round, angleTo(round.at, from))
    /** Metres to leave out so that neither edge reaches into the island. */
    const island = ring - round.half + 0.3, short = (half: number) => {
      const clear = steps.find(({ at, dir: [x, z] }) => dist(round.at, [at[0] - z * half, at[1] + x * half]) > island && dist(round.at, [at[0] + z * half, at[1] - x * half]) > island)
      return Math.min(long * 0.6, Math.max(0, (clear?.v ?? 0) - 0.25))
    }
    const cx = (round.at[0] - from[0]) * dir[0] + (round.at[1] - from[1]) * dir[1]
    let reach = 0
    for (const side of [1, -1] as const) {
      const cn = side * ((round.at[1] - from[1]) * dir[0] - (round.at[0] - from[0]) * dir[1])
      const meet = (soft: number) => cx + Math.sqrt((ring + round.half + soft) ** 2 - (piece.half + soft - cn) ** 2)
      let soft = isBig(piece.way) ? 7 : 5
      // A slip road leaves almost along the ring; the thin wedge in between is asphalt as well.
      while (soft > 0.8 && !(meet(soft) < Math.min(soft > 1.7 ? 18 : 45, long * 0.75))) soft *= 0.7
      const x = meet(soft > 0.8 ? soft : 0)
      if (!(x > 0)) continue
      reach = Math.max(reach, Math.min(x, long * 0.75, 18))
      if (soft <= 0.8) continue
      const off = side * (piece.half + soft)
      round.corners.push({ round, from, dir, side, half: piece.half, soft, x, centre: [from[0] + dir[0] * x - dir[1] * off, from[1] + dir[1] * x + dir[0] * off] })
    }
    const cut = short(piece.half), foot = short(piece.half + (isWalked(piece.way) ? PAVEMENT : 0.2)), without = (metres: number) => {
      const k = steps.findIndex((s) => s.v > metres)
      if (metres <= 0 || k < 0) return line
      let v = 0
      const rest = line.filter((p, i) => { if (i) v += dist(line[i - 1], p); return v > steps[k].v + 0.05 })
      return [steps[k].at, ...rest]
    }
    const back = (l: P[]) => (e ? [...l].reverse() : l)
    ;(piece.bare ??= [0, 0])[e] = Math.max(0, foot - cut)
    line = without(cut)
    piece.line = back(line)
    piece.length = lengthOf(line)
    piece.clear[e] = Math.max(0, reach - cut)
  }
}

/** One rounded corner, `wider` metres outside of the asphalt: a point that sees all of it, and its outline. */
export function cornerOf({ round, from, dir, side, half, soft, x, centre }: Corner, wider: number): { at: P; ring: P[] } | undefined {
  const r = soft - wider
  if (r < 0.1) return
  const on = (along: number, off: number): P => [from[0] + dir[0] * along - dir[1] * off * side, from[1] + dir[1] * along + dir[0] * off * side]
  const d = dist(round.at, centre), towards = (p: P, by: number): P => { const l = dist(p, round.at); return [p[0] + ((round.at[0] - p[0]) / l) * by, p[1] + ((round.at[1] - p[1]) / l) * by] }
  const A: P = [centre[0] + ((round.at[0] - centre[0]) / d) * r, centre[1] + ((round.at[1] - centre[1]) / d) * r], B = on(x, half + wider), a = angleTo(centre, A), open = turned(a, angleTo(centre, B)), n = Math.max(2, Math.ceil(Math.abs(open) / 0.3))
  const arc = Array.from({ length: n + 1 }, (_, i): P => [centre[0] + Math.cos(a + (open * i) / n) * r, centre[1] + Math.sin(a + (open * i) / n) * r])
  // Where the two edges would meet, and a bit further in so that it overlaps both streets.
  const cx = (round.at[0] - from[0]) * dir[0] + (round.at[1] - from[1]) * dir[1], cn = side * ((round.at[1] - from[1]) * dir[0] - (round.at[0] - from[0]) * dir[1]), out = d - soft + wider
  const tip = cx + Math.sqrt(Math.max(0, out * out - (half + wider - cn) ** 2)), ring = [towards(A, 1), ...arc, on(x, half + wider - 1)]
  return { at: towards(on(tip, half + wider - 0.6), 0.6), ring: open * side > 0 ? ring : ring.reverse() }
}
