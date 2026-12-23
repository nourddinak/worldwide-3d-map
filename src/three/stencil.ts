import type { P } from './buildingGeometry.ts'

/** Dots per side of a tile, about one per metre. */
const M = 2048

/** Marks areas of a tile with bits. A canvas does the same, but reading it back takes far longer than drawing here. */
export class Stencil {
  private readonly dots = new Uint8Array(M * M)
  private readonly size: number
  constructor(size: number) { this.size = size }

  private row(z: number, x0: number, x1: number, bits: number) {
    const to = z * M + Math.min(M - 1, Math.floor(x1 - 0.5))
    for (let i = z * M + Math.max(0, Math.ceil(x0 - 0.5)); i <= to; i++) this.dots[i] |= bits
  }
  /** Outlines and their holes. */
  fill(rings: P[][], bits: number) {
    const k = M / this.size, edges: number[] = [], cuts: number[] = []
    let top = Infinity, end = -Infinity
    for (const r of rings) r.forEach((q, i) => {
      const p = r[i ? i - 1 : r.length - 1], az = p[1] * k + M / 2, bz = q[1] * k + M / 2
      top = Math.min(top, bz); end = Math.max(end, bz)
      if (az !== bz) edges.push(p[0] * k + M / 2, az, q[0] * k + M / 2, bz)
    })
    for (let z = Math.max(0, Math.ceil(top - 0.5)); z <= Math.min(M - 1, end - 0.5); z++) {
      cuts.length = 0
      for (let e = 0; e < edges.length; e += 4) if (edges[e + 1] <= z + 0.5 !== edges[e + 3] <= z + 0.5) cuts.push(edges[e] + ((z + 0.5 - edges[e + 1]) / (edges[e + 3] - edges[e + 1])) * (edges[e + 2] - edges[e]))
      cuts.sort((a, b) => a - b)
      for (let c = 1; c < cuts.length; c += 2) this.row(z, cuts[c - 1], cuts[c], bits)
    }
  }
  /** Everything within `reach` metres of a line. */
  line(line: P[], reach: number, bits: number) {
    const k = M / this.size, r = reach * k
    for (let i = 1; i < line.length; i++) {
      const ax = line[i - 1][0] * k + M / 2, az = line[i - 1][1] * k + M / 2, bx = line[i][0] * k + M / 2, bz = line[i][1] * k + M / 2
      const l = Math.hypot(bx - ax, bz - az) || 1, ux = (bx - ax) / l, uz = (bz - az) / l
      for (let z = Math.max(0, Math.ceil(Math.min(az, bz) - r - 0.5)); z <= Math.min(M - 1, Math.max(az, bz) + r - 0.5); z++) {
        const da = z + 0.5 - az, db = z + 0.5 - bz
        let x0 = Infinity, x1 = -Infinity
        // The round ends, then the straight part between them.
        if (Math.abs(da) < r) { const h = Math.sqrt(r * r - da * da); x0 = ax - h; x1 = ax + h }
        if (Math.abs(db) < r) { const h = Math.sqrt(r * r - db * db); x0 = Math.min(x0, bx - h); x1 = Math.max(x1, bx + h) }
        if (ax === bx && az === bz) { if (x0 <= x1) this.row(z, x0, x1, bits); continue }
        const wide = Math.abs(uz) > 1e-6 ? r / Math.abs(uz) : Math.abs(da) < r ? Infinity : -1, middle = wide === Infinity || wide < 0 ? 0 : (da * ux) / uz
        const s = ux ? (-da * uz) / ux : 0, e = ux ? (l - da * uz) / ux : 0, along = Math.abs(ux) > 1e-6 ? [Math.min(s, e), Math.max(s, e)] : da * uz >= 0 && da * uz <= l ? [-Infinity, Infinity] : [1, -1]
        const from = Math.max(middle - wide, along[0]), to = Math.min(middle + wide, along[1])
        if (from <= to) { x0 = Math.min(x0, ax + from); x1 = Math.max(x1, ax + to) }
        if (x0 <= x1) this.row(z, x0, x1, bits)
      }
    }
  }
  has(x: number, z: number, bits: number) {
    const a = Math.floor((x / this.size + 0.5) * M), b = Math.floor((z / this.size + 0.5) * M)
    return a >= 0 && b >= 0 && a < M && b < M && (this.dots[b * M + a] & bits) > 0
  }
}
