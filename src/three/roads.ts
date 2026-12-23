/** Streets the way they are built: as wide as the houses leave room for, with rounded corners where they meet and side roads that end at a wall. Runs in the worker. */
import type { VectorTile } from '@mapbox/vector-tile'
import { streetHalf } from '../map/streets.ts'
import type { P } from './buildingGeometry.ts'
import { joinRounds, radiusAt, takeRounds, type Round } from './rounds.ts'

/** Metres of pavement on either side of a street, and half the width of a lane between parked cars. */
export const PAVEMENT = 2.4, AISLE = 3

export interface Way { line: P[]; half: number; kind: string; oneway: boolean; ramp: boolean; bridge: boolean; aisle: boolean }
/** A street leaving a junction; `reach` is how far along it the junction goes. A street that runs on past the mouth of a side road has no piece. */
export interface Arm { way: Way; dir: P; half: number; reach: number; end: 0 | 1; piece?: Piece }
/** `radii` belong to the corner between each arm and the next one; a `mouth` is where a side road meets a street, `round` where a street ends at a roundabout. */
export interface Joint { at: P; arms: Arm[]; radii: number[]; mouth: boolean; round?: boolean }
/** A stretch of street from one junction to the next. At a roundabout its pavement stops `bare` metres before the asphalt does. */
export interface Piece { way: Way; line: P[]; half: number; length: number; joints: [Joint | undefined, Joint | undefined]; clear: [number, number]; bare?: [number, number] }
export interface Streets { pieces: Piece[]; joints: Joint[]; rounds: Round[] }

const BIG = /^(motorway|trunk|primary|secondary|tertiary)$/
export const isBig = (w: Way) => BIG.test(w.kind)
export const isSide = (w: Way) => w.kind === 'service'
/** Streets with a pavement and crossings. */
export const isWalked = (w: Way) => !isSide(w) && w.kind !== 'motorway'
const dist = (a: P, b: P) => Math.hypot(b[0] - a[0], b[1] - a[1])
export const lengthOf = (line: P[]) => line.reduce((sum, p, i) => sum + (i ? dist(line[i - 1], p) : 0), 0)

/** Points every `step` metres along a line, with the direction it has there and the way walked so far. */
export function walk(line: P[], step: number) {
  const out: { at: P; dir: P; v: number }[] = []
  let next = step / 2, v = 0
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], l = dist(a, b)
    if (!l) continue
    const dir: P = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]
    for (; next < v + l; next += step) out.push({ at: [a[0] + dir[0] * (next - v), a[1] + dir[1] * (next - v)], dir, v: next })
    v += l
  }
  return out
}

/** The parts of a line that are not blocked, checked every metre. */
export function freeRuns(line: P[], blocked: (x: number, z: number) => boolean, least = 5): P[][] {
  const out: P[][] = []
  let run: P[] = []
  const stop = (end: P | undefined) => {
    if (run.length && end) run.push(end)
    if (run.length > 1 && lengthOf(run) >= least) out.push(run)
    run = []
  }
  let last: P | undefined
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], n = Math.ceil(dist(a, b)) || 1
    for (let t = i > 1 ? 1 : 0; t <= n; t++) {
      const p: P = [a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n]
      if (blocked(...p)) { stop(last); last = undefined; continue }
      if (!run.length) run.push(p)
      else if (t === n) run.push(p)
      else last = p
      if (t === n) last = undefined
    }
  }
  stop(undefined)
  return out
}

/** A short tunnel that lies inside a building is an archway: the road runs on at street level. */
export function isPassage(line: P[], covered: (x: number, z: number) => boolean) {
  const steps = walk(line, 2)
  return lengthOf(line) < 90 && steps.filter(({ at }) => covered(...at)).length > steps.length * 0.6
}

export function readWays(tile: VectorTile, local: (p: { x: number; y: number }) => P, covered: (x: number, z: number) => boolean = () => false): Way[] {
  const l = tile.layers.transportation, out: Way[] = []
  for (let i = 0; l && i < l.length; i++) {
    const f = l.feature(i), p = f.properties, kind = String(p.class).replace(/_construction$/, '')
    if (f.type !== 2 || !/^(motorway|trunk|primary|secondary|tertiary|minor|service|busway|bus_guideway|raceway)$/.test(kind)) continue
    const aisle = p.service === 'parking_aisle'
    for (const raw of f.loadGeometry()) {
      const line = raw.map(local).filter((q, k, all) => !k || dist(all[k - 1], q) > 0.05)
      if (p.oneway === -1) line.reverse()
      if (line.length > 1 && (p.brunnel !== 'tunnel' || isPassage(line, covered))) out.push({ line, half: aisle ? AISLE : streetHalf(p), kind, oneway: !!p.oneway, ramp: !!p.ramp, bridge: p.brunnel === 'bridge', aisle })
    }
  }
  return out
}

/** How far houses are looked for on either side of a street. */
const FAR = 17
/** Metres to the nearest wall on one side of a street. */
const room = ([x, z]: P, nx: number, nz: number, far: number, wall: (x: number, z: number) => boolean) => {
  let d = 0.5
  while (d < far && !wall(x + nx * d, z + nz * d)) d += 0.5
  return d < far ? d - 0.25 : far
}
const middle = (list: number[], share = 0.5) => list.sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))]

/** Gives every street the width that suits the space it has, the same all along. `beside` are railways, which need their own room. */
function fitWidths(ways: Way[], beside: P[][], edge: (x: number, z: number) => boolean) {
  // One street is often mapped as several ways in a row.
  const chain = ways.map((_, i) => i), root = (i: number): number => (chain[i] === i ? i : (chain[i] = root(chain[i])))
  const ends = new Map<string, { w: number; dir: P }[]>()
  ways.forEach(({ line }, w) => {
    if (isSide(ways[w])) return
    for (const [p, q] of [[line[0], line[1]], [line[line.length - 1], line[line.length - 2]]]) {
      const l = dist(p, q), dir: P = [(q[0] - p[0]) / l, (q[1] - p[1]) / l], key = `${Math.round(p[0])},${Math.round(p[1])}`, list = ends.get(key) ?? []
      for (const o of list) if (ways[o.w].kind === ways[w].kind && ways[o.w].oneway === ways[w].oneway && o.dir[0] * dir[0] + o.dir[1] * dir[1] < -0.9) chain[root(w)] = root(o.w)
      list.push({ w, dir })
      ends.set(key, list)
    }
  })
  // Lines running alongside: the other half of a divided road, a service road, a railway.
  const SIDE = 20, cell = (x: number, z: number) => Math.floor(x / SIDE) * 4099 + Math.floor(z / SIDE), lines = new Map<number, { at: P; dir: P; w: number; street: boolean }[]>()
  const put = (line: P[], w: number, street: boolean) => { for (const s of walk(line, 10)) { const c = cell(...s.at), list = lines.get(c), one = { ...s, w, street }; if (list) list.push(one); else lines.set(c, [one]) } }
  ways.forEach((way, w) => { if (!way.bridge) put(way.line, w, !isSide(way)) })
  for (const line of beside) put(line, -1, false)

  const seen = new Map<number, { between: number[]; next: number[]; all: number }>()
  ways.forEach((way, w) => {
    if (isSide(way) || way.bridge) return
    const c = root(w), sum = seen.get(c) ?? { between: [], next: [], all: 0 }
    seen.set(c, sum)
    for (const { at, dir } of walk(way.line, 10)) {
      sum.all++
      const left = room(at, -dir[1], dir[0], FAR, edge), right = room(at, dir[1], -dir[0], FAR, edge)
      if (left < FAR && right < FAR) sum.between.push(Math.min(left, right))
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of lines.get(cell(at[0] + i * SIDE, at[1] + j * SIDE)) ?? []) {
        if (o.w === w || Math.abs(o.dir[0] * dir[0] + o.dir[1] * dir[1]) < 0.94) continue
        const dx = o.at[0] - at[0], dz = o.at[1] - at[1], off = Math.abs(dz * dir[0] - dx * dir[1])
        if (Math.abs(dx * dir[0] + dz * dir[1]) < 6 && off > 3 && off < FAR * 1.5) sum.next.push(o.street ? off / 2 - 0.2 : off - 3.2)
      }
    }
  })
  ways.forEach((way, w) => {
    const sum = seen.get(root(w))
    if (isSide(way) || way.bridge || !sum) return
    // Two thirds of the space for cars, the rest for people, as long as enough of the street is lined on both sides.
    if (sum.between.length > 2 && sum.between.length > sum.all * 0.3) way.half = Math.max(way.half, Math.min(middle([...sum.between]) * 0.62, way.half * (way.oneway && isBig(way) ? 1.9 : 1.35)))
    if (sum.next.length > sum.all * 0.4) way.half = Math.min(way.half, Math.max(2.4, middle([...sum.next], 0.2)))
  })
}

/** The streets of a tile, fitted between its houses and, where given, its car parks. */
export function planStreets(ways: Way[], rails: P[][], wall: (x: number, z: number) => boolean, edge = wall, reach = Infinity): Streets {
  const { rounds, rest } = takeRounds(ways, reach)
  for (const r of rounds) for (let a = 0; a < 6.28; a += 0.3) {
    const x = Math.cos(a), z = Math.sin(a), at: P = [r.at[0] + x * radiusAt(r, a), r.at[1] + z * radiusAt(r, a)]
    r.half = Math.max(2, Math.min(r.half, room(at, x, z, r.half + 1, wall) - 0.9))
  }
  const open = rest.flatMap((w) => (isSide(w) && !w.bridge ? freeRuns(w.line, wall).map((line) => ({ ...w, line })) : [w]))
  fitWidths(open, rails, edge)
  const streets = joinWays(open, wall)
  joinRounds(streets, rounds)
  return { ...streets, rounds }
}

/** Cuts streets where they meet and works out the shape of every junction. */
export function joinWays(ways: Way[], wall: (x: number, z: number) => boolean = () => false): Streets {
  const near = 1.5, grid = new Map<number, number[]>(), segs: { w: number; k: number; a: P; b: P }[] = []
  ways.forEach(({ line }, w) => {
    for (let k = 1; k < line.length; k++) {
      const a = line[k - 1], b = line[k], id = segs.push({ w, k: k - 1, a, b }) - 1, n = Math.ceil(dist(a, b) / 20) || 1, seen = new Set<number>()
      for (let t = 0; t <= n; t++) {
        const c = Math.floor((a[0] + ((b[0] - a[0]) * t) / n) / 40) * 4099 + Math.floor((a[1] + ((b[1] - a[1]) * t) / n) / 40)
        if (seen.has(c)) continue
        seen.add(c)
        const list = grid.get(c)
        if (list) list.push(id)
        else grid.set(c, [id])
      }
    }
  })
  const joints: Joint[] = [], spots = new Map<number, Joint[]>(), spot = (x: number, z: number) => Math.round(x / 4) * 4099 + Math.round(z / 4)
  const jointAt = (p: P, make: boolean, within = 1.7) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of spots.get(spot(p[0] + i * 4, p[1] + j * 4)) ?? []) if (dist(o.at, p) < within) return o
    if (!make) return
    const joint: Joint = { at: p, arms: [], radii: [], mouth: false }, c = spot(...p)
    joints.push(joint)
    spots.set(c, [...(spots.get(c) ?? []), joint])
    return joint
  }
  const cuts: { k: number; t: number; joint: Joint }[][] = ways.map(() => []), checked = new Set<number>()
  for (const list of grid.values()) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const s = segs[list[i]], o = segs[list[j]], pair = Math.min(list[i], list[j]) * segs.length + Math.max(list[i], list[j])
    if (s.w === o.w || checked.has(pair)) continue
    checked.add(pair)
    const ux = s.b[0] - s.a[0], uz = s.b[1] - s.a[1], vx = o.b[0] - o.a[0], vz = o.b[1] - o.a[1], l = Math.hypot(ux, uz), m = Math.hypot(vx, vz), det = ux * vz - uz * vx
    if (Math.abs(det) < l * m * 0.17) continue // nearly parallel: the same street going on, or its other side
    const wx = o.a[0] - s.a[0], wz = o.a[1] - s.a[1], t = (wx * vz - wz * vx) / det, q = (wx * uz - wz * ux) / det
    if (t < -near / l || t > 1 + near / l || q < -near / m || q > 1 + near / m) continue
    const S = ways[s.w], O = ways[o.w]
    const last = (w: Way, k: number, at: number, long: number) => (k === 0 && at * long < near) || (k === w.line.length - 2 && (1 - at) * long < near)
    // A bridge only passes over what lies below it.
    if (S.bridge !== O.bridge && !last(S, s.k, t, l) && !last(O, o.k, q, m)) continue
    const tt = Math.max(0, Math.min(1, t)), qq = Math.max(0, Math.min(1, q)), side = isSide(S), other = isSide(O)
    const at: P = side && !other ? [o.a[0] + vx * qq, o.a[1] + vz * qq] : [s.a[0] + ux * tt, s.a[1] + uz * tt], joint = jointAt(at, true)!
    // A side road ends at a street, but the street runs on.
    if (side || !other) cuts[s.w].push({ k: s.k, t: tt, joint })
    if (other || !side) cuts[o.w].push({ k: o.k, t: qq, joint })
    if (side !== other) {
      const [way, dx, dz, k, along, long] = side ? [O, vx / m, vz / m, o.k, qq, m] : [S, ux / l, uz / l, s.k, tt, l]
      for (const f of [1, -1]) {
        const dir: P = [dx * f, dz * f]
        if ((f > 0 ? k === way.line.length - 2 && (1 - along) * long < near : k === 0 && along * long < near) || joint.arms.some((a) => a.way === way && a.dir[0] * dir[0] + a.dir[1] * dir[1] > 0.7)) continue
        joint.arms.push({ way, dir, half: way.half, reach: 0, end: 0 })
      }
    }
  }

  const pieces: Piece[] = []
  ways.forEach((way, w) => {
    const { line } = way, stops = cuts[w].sort((a, b) => a.k + a.t - b.k - b.t)
    let run: P[] = [line[0]], from: Joint | undefined, k = 0
    const end = (to: Joint | undefined) => {
      const length = lengthOf(run)
      if (length <= 1) return false
      // The tightest spot decides how wide this stretch can be.
      let half = way.half
      if (!way.bridge) for (const { at, dir } of walk(run, 4)) half = Math.min(half, room(at, -dir[1], dir[0], way.half + 1, wall) - 0.9, room(at, dir[1], -dir[0], way.half + 1, wall) - 0.9)
      pieces.push({ way, line: run, half: Math.max(isBig(way) ? 1.6 : 1, half), length, joints: [from, to], clear: [0, 0] })
      return true
    }
    for (const c of stops) {
      while (k < c.k) run.push(line[++k])
      const a = line[c.k], b = line[c.k + 1], p: P = [a[0] + (b[0] - a[0]) * c.t, a[1] + (b[1] - a[1]) * c.t]
      if (dist(run[run.length - 1], p) > 0.05) run.push(p)
      if (run.length > 1 && end(c.joint)) run = [p]
      from = c.joint
    }
    while (k < line.length - 1) run.push(line[++k])
    end(undefined)
  })
  for (const piece of pieces) for (const e of [0, 1] as const) {
    const line = e ? [...piece.line].reverse() : piece.line, joint = (piece.joints[e] ??= jointAt(line[0], false, 0.6))
    if (!joint) continue
    // The direction a few metres on, because the first metres are often crooked.
    let v = 0, i = 1
    while (i < line.length - 1 && v + dist(line[i - 1], line[i]) < 8) { v += dist(line[i - 1], line[i]); i++ }
    const a = line[i - 1], b = line[i], l = dist(a, b), t = Math.min(1, (8 - v) / l), p: P = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], d = dist(joint.at, p) || 1
    joint.arms.push({ way: piece.way, dir: [(p[0] - joint.at[0]) / d, (p[1] - joint.at[1]) / d], half: piece.half, reach: 0, end: e, piece })
  }

  const angle = (a: Arm) => Math.atan2(a.dir[1], a.dir[0])
  for (const joint of joints) {
    // Where a street is cut by another one, it is there as pieces already.
    const real = new Set(joint.arms.filter((a) => a.piece).map((a) => a.way))
    joint.arms = joint.arms.filter((a) => a.piece || !real.has(a.way)).sort((a, b) => angle(a) - angle(b))
    const { arms } = joint, streets = arms.filter((a) => a.piece && !isSide(a.way)).length
    joint.mouth = !streets && arms.some((a) => !a.piece)
    const space = (a: Arm) => (a.piece ? Math.min(30, a.piece.length / (a.piece.joints[1 - a.end] ? 2 : 1)) : 12)
    joint.radii = arms.map((a, i) => {
      const b = arms[(i + 1) % arms.length], turn = turnOf(a, b)
      if (turn > Math.PI - 0.2) { if (turn < Math.PI + 0.2 && Math.abs(a.half - b.half) > 0.3) for (const o of [a, b]) o.reach = Math.max(o.reach, Math.min(space(o), 2 + Math.abs(a.half - b.half) * 2)); return 0 }
      const [t, s] = meet(a.half, b.half, turn), tan = Math.tan(turn / 2)
      let r = isSide(a.way) || isSide(b.way) ? 2.5 : isBig(a.way) && isBig(b.way) ? 5 : 4
      r = turn < 0.45 ? 0 : Math.max(0, Math.min(r, Math.min(space(a) - t, space(b) - s, 9) * tan))
      // The rounding stays clear of the house on the corner.
      const bx = a.dir[0] + b.dir[0], bz = a.dir[1] + b.dir[1], bl = Math.hypot(bx, bz) || 1
      for (; r > 0.4; r *= 0.6) {
        const deep = r / Math.sin(turn / 2) - r + 0.9, x = joint.at[0] + a.dir[0] * t - a.dir[1] * a.half + (bx / bl) * deep, z = joint.at[1] + a.dir[1] * t + a.dir[0] * a.half + (bz / bl) * deep
        if (!wall(x, z)) break
      }
      if (r <= 0.4) r = 0
      const paved = isWalked(a.way) && isWalked(b.way) ? PAVEMENT : 0.2
      a.reach = Math.max(a.reach, Math.min(t + Math.max(r, paved) / tan, space(a)))
      b.reach = Math.max(b.reach, Math.min(s + Math.max(r, paved) / tan, space(b)))
      return r
    })
    for (const a of arms) if (a.piece) a.piece.clear[a.end] = a.reach
  }
  return { pieces, joints, rounds: [] }
}

const turnOf = (a: Arm, b: Arm) => { const t = Math.atan2(a.dir[0] * b.dir[1] - a.dir[1] * b.dir[0], a.dir[0] * b.dir[0] + a.dir[1] * b.dir[1]); return t > 1e-6 ? t : t + Math.PI * 2 }
/** Where the facing edges of two streets meet, measured along either street. */
const meet = (a: number, b: number, turn: number): [number, number] => [(b + a * Math.cos(turn)) / Math.sin(turn), (a + b * Math.cos(turn)) / Math.sin(turn)]

/** The outline of a junction, `wider` metres outside of the asphalt; streets without a pavement keep their width. */
export function outlineOf({ at, arms, radii }: Joint, wider: number): P[] {
  const out: P[] = [], more = (a: Arm) => a.half + (wider > 0.5 && !isWalked(a.way) ? 0 : wider)
  // Streets at a very sharp angle still overlap where the junction ends; their own surface covers that corner.
  const corners = arms.map((a, i) => { const b = arms[(i + 1) % arms.length], turn = turnOf(a, b), [t, s] = meet(more(a), more(b), turn); return { t, s, turn, apart: turn > Math.PI - 0.2 || (t <= a.reach + 0.05 && s <= b.reach + 0.05) } })
  arms.forEach((a, i) => {
    const b = arms[(i + 1) % arms.length], ha = more(a), hb = more(b), { t, s, turn, apart } = corners[i], r = Math.max(0, radii[i] - wider)
    const on = (o: Arm, t: number, side: number): P => [at[0] + o.dir[0] * t - o.dir[1] * side, at[1] + o.dir[1] * t + o.dir[0] * side]
    if (corners[(i || arms.length) - 1].apart) out.push(on(a, a.reach, -ha))
    if (!apart) return
    out.push(on(a, a.reach, ha))
    if (Math.abs(turn - Math.PI) < 0.2) return
    if (turn > Math.PI) { if (Math.abs(t) < 3 * ha + 3) out.push(on(a, t, ha)); return }
    if (r < 0.1) { out.push(on(a, t, ha)); return }
    const long = r / Math.tan(turn / 2), A = on(a, t + long, ha), B = on(b, s + long, -hb), q = on(a, t, ha), bx = a.dir[0] + b.dir[0], bz = a.dir[1] + b.dir[1], bl = Math.hypot(bx, bz)
    const deep = r / Math.sin(turn / 2), c: P = [q[0] + (bx / bl) * deep, q[1] + (bz / bl) * deep], open = Math.PI - turn, steps = Math.max(2, Math.ceil(open / 0.4))
    for (let k = 0; k <= steps; k++) {
      const f = Math.sin((1 - k / steps) * open) / Math.sin(open), g = Math.sin((k / steps) * open) / Math.sin(open)
      out.push([c[0] + (A[0] - c[0]) * f + (B[0] - c[0]) * g, c[1] + (A[1] - c[1]) * f + (B[1] - c[1]) * g])
    }
  })
  return out
}
