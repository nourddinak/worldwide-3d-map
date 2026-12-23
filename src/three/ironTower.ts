/** The Eiffel Tower as real iron beams. Maps store it as a pile of solid boxes, which no automatic façade can rescue. */
import type { Box, Mesh, P } from './buildingGeometry.ts'

export const EIFFEL = { lng: 2.29448, lat: 48.85826, height: 330, side: 125 }
const IRON = [122, 104, 80], INFO = [15, 0, 0, 0]
type V3 = [number, number, number]

const along = (stops: number[][], h: number) => {
  const i = Math.max(1, stops.findIndex((s) => s[0] >= h)), [h0, a] = stops[i - 1], [h1, b] = stops[i]
  return a + ((b - a) * (h - h0)) / (h1 - h0)
}
/** Metres from the middle to the outside of a leg, and how thick the leg is, by height. */
const outer = (h: number) => along([[0, 62.5], [20, 51], [40, 41.5], [57, 35.3], [80, 28], [100, 23], [116, 20], [140, 16], [170, 12.5], [200, 10], [240, 7.8], [276, 6.2]], h)
const thick = (h: number) => along([[0, 25], [57, 16.5], [116, 11.5], [276, 6]], h)

export function addIronTower(mesh: Mesh, box: Box) {
  const c = Math.cos(box.angle), s = Math.sin(box.angle)
  const put = (u: number, h: number, v: number): V3 => [box.x + u * c - v * s, h, box.z + u * s + v * c]
  const beam = (a: V3, b: V3, t: number) => {
    const d = b.map((q, i) => q - a[i]), l = Math.hypot(...d) || 1, [x, y, z] = d.map((q) => q / l)
    const flat = Math.hypot(x, z), e: V3 = flat > 0.01 ? [-z / flat, 0, x / flat] : [1, 0, 0], f: V3 = [y * e[2] - z * e[1], z * e[0] - x * e[2], x * e[1] - y * e[0]]
    for (const [n, m] of [[e, f], [f, e], [e.map((q) => -q), f], [f.map((q) => -q), e]] as V3[][]) {
      const at = (p: V3, k: number) => p.map((q, i) => q + (n[i] + m[i] * k) * t * 0.5) as V3
      mesh.quad(at(a, -1), at(b, -1), at(b, 1), at(a, 1), n, INFO, IRON)
    }
  }
  /** One storey of a square column: four posts, a ring, and crossed braces on every side. */
  const storey = (low: V3[], high: V3[], t: number) => low.forEach((p, i) => {
    const j = (i + 1) % 4
    beam(p, high[i], t); beam(high[i], high[j], t * 0.55); beam(p, high[j], t * 0.42); beam(low[j], high[i], t * 0.42)
  })
  const floors = [0, 9, 18, 27, 36, 46, 57, 66, 75, 84, 92, 100, 108, 116]
  floors.slice(1).forEach((h1, n) => {
    for (const [i, j] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) {
      const leg = (h: number) => { const o = outer(h), k = o - thick(h); return [put(i * o, h, j * o), put(i * k, h, j * o), put(i * k, h, j * k), put(i * o, h, j * k)] }
      storey(leg(floors[n]), leg(h1), 2.1 - n * 0.07)
    }
  })
  const shaft = (h: number) => { const o = outer(h); return [put(o, h, o), put(-o, h, o), put(-o, h, -o), put(o, h, -o)] }
  for (let h = 116; h < 275; h += 10) storey(shaft(h), shaft(Math.min(276, h + 10)), 1.5 - (h - 116) * 0.003)
  // The great arch under each side of the first floor.
  for (let side = 0; side < 4; side++) {
    const turn = (u: number, h: number) => { const v = outer(h) - 1; return side === 0 ? put(u, h, v) : side === 1 ? put(v, h, -u) : side === 2 ? put(-u, h, -v) : put(-v, h, u) }
    const arc = (r: number, k: number) => { const a = (k / 14) * Math.PI; return turn(-Math.cos(a) * r, 12 + Math.sin(a) * r) }
    for (let k = 0; k < 14; k++) { beam(arc(36, k), arc(36, k + 1), 1.1); beam(arc(40, k), arc(40, k + 1), 0.8); beam(arc(36, k), arc(40, k + 1), 0.5) }
  }
  const deck = (low: number, high: number, o: number, tip = 0) => mesh.prism([[o, o], [-o, o], [-o, -o], [o, -o]].map(([u, v]): P => { const p = put(u, 0, v); return [p[0], p[2]] }), low, high, INFO, IRON, IRON, tip)
  deck(57, 62.5, 36.5); deck(115, 120, 21.5); deck(275, 281, 8.5); deck(281, 296, 5.2, 6); deck(296, EIFFEL.height, 0.9)
}
