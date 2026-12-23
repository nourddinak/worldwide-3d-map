/** Turns a map of tree heights (one byte per square, whole metres) into single trees. */

const jitter = (a: number, b: number) => { const v = Math.sin(a * 12.99 + b * 78.23) * 43758.5; return v - Math.floor(v) - 0.5 }

/** Tallest first: each tree claims the ground under its crown, so a wood fills up and a lone tree stays alone. Gives x, y (0 to 1) and height for each. */
export function pickTrees(heights: Uint8Array, n: number, metre: number, max: number): Float32Array {
  // Sort the squares by height; below 2 m the data is mostly grass and noise.
  const from = new Uint32Array(257)
  for (let i = 0; i < heights.length; i++) if (heights[i] > 1) from[256 - heights[i]]++
  const crown = (h: number) => Math.max(1.7, 1.2 + h * 0.24)
  // How many trees would stand here at natural spacing? Big forests are thinned to stay drawable.
  let expected = 0
  for (let k = 0; k < 256; k++) expected += (from[k] * metre * metre) / (1.2 * crown(256 - k) ** 2)
  const thin = Math.max(1, Math.sqrt(expected / max))
  let sum = 0
  for (let k = 0; k < 257; k++) { const c = from[k]; from[k] = sum; sum += c }
  const order = new Uint32Array(sum)
  for (let i = 0; i < heights.length; i++) if (heights[i] > 1) order[from[256 - heights[i]]++] = i

  const taken = new Uint8Array(heights.length), out: number[] = []
  for (const i of order) {
    if (taken[i]) continue
    const h = heights[i], x = i % n, y = (i - x) / n, r = (crown(h) * thin) / metre, reach = Math.ceil(r)
    for (let b = Math.max(0, y - reach); b <= Math.min(n - 1, y + reach); b++) for (let a = Math.max(0, x - reach); a <= Math.min(n - 1, x + reach); a++)
      if ((a - x) ** 2 + (b - y) ** 2 <= r * r) taken[b * n + a] = 1
    // Equal heights are visited row by row, which would plant woods in straight lines.
    const px = Math.round(x + jitter(x, y) * r * 0.9), py = Math.round(y + jitter(y, x) * r * 0.9)
    const ok = px >= 0 && py >= 0 && px < n && py < n && heights[py * n + px] > 1
    out.push(((ok ? px : x) + 0.5) / n, ((ok ? py : y) + 0.5) / n, h)
  }
  return new Float32Array(out)
}

type Blocked = (x: number, z: number) => boolean
/** The nearest spot within `reach` metres where a trunk can stand. A crown seen over a street belongs to a tree at its edge. */
export function standFree(x: number, z: number, blocked: Blocked, reach = 9): [number, number] | undefined {
  if (!blocked(x, z)) return [x, z]
  for (let r = 1; r <= reach; r++) for (let k = 0; k < 16; k++) {
    const a = x + Math.cos(k * Math.PI / 8) * r, b = z + Math.sin(k * Math.PI / 8) * r
    if (!blocked(a, b)) return [a, b]
  }
}
/** Metres around a trunk that are free of streets and walls. */
export function roomAround(x: number, z: number, blocked: Blocked, most = 7): number {
  for (let r = 1; r <= most; r++) for (let k = 0; k < 8; k++) if (blocked(x + Math.cos(k * Math.PI / 4) * r, z + Math.sin(k * Math.PI / 4) * r)) return r - 1
  return most
}
