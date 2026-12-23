import type { Settings } from '../types/index.ts'
type Units = Settings['units']
export const distance = (m: number, u: Units) => {
  const v = m / (u === 'mi' ? 1609.344 : 1000)
  return v < 0.1 ? (u === 'mi' ? `${Math.round(m * 3.28084)} ft` : `${Math.round(m)} m`) : `${v.toFixed(v < 100 ? 1 : 0)} ${u}`
}
export const height = (m: number, u: Units) => (u === 'mi' ? `${Math.round(m * 3.28084)} ft` : `${Math.round(m)} m`)
export const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), p = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${p(m)}:${p(t % 60)}` : `${m}:${p(t % 60)}`
}
export const time = (s: number) => {
  const m = Math.round(s / 60)
  return m < 60 ? `${Math.max(1, m)} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}
export const pace = (m: number, s: number, u: Units) => (m < 20 ? '–' : `${clock(s / (m / (u === 'mi' ? 1609.344 : 1000)))} /${u}`)
