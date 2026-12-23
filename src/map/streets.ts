/** Half the usual width of each kind of street, in metres; maps rarely record the real one. The drawn streets and everything kept clear of them share these numbers. */
export const HALF_WIDTH: Record<string, number> = { motorway: 13, trunk: 10, primary: 8, secondary: 6.5, tertiary: 5, minor: 3.5, busway: 3.5, service: 2.5, track: 2.2, path: 1.6, rail: 2.5, transit: 2.5 }
/** One side of a divided road is mapped as its own line, and slip roads have a single lane. */
export const ONE_WAY = 0.62
const WIDE = /^(motorway|trunk|primary|secondary|tertiary)$/
export function streetHalf(p: Record<string, unknown>): number {
  const kind = String(p.class).replace(/_construction$/, '')
  if (p.ramp && WIDE.test(kind)) return HALF_WIDTH.minor
  return (HALF_WIDTH[kind] ?? 3) * (p.oneway && WIDE.test(kind) ? ONE_WAY : 1)
}
