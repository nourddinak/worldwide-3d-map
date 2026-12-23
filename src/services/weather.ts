import { PROVIDERS } from '../config/providers.ts'
import type { LngLat } from '../types/index.ts'
import { getJson } from './http.ts'

export interface WeatherNow { temp: number; code: number }
export async function weatherAt([lng, lat]: LngLat, signal: AbortSignal): Promise<WeatherNow> {
  const r = await getJson<{ current: { temperature_2m: number; weather_code: number } }>(
    `${PROVIDERS.weather}?latitude=${lat.toFixed(2)}&longitude=${lng.toFixed(2)}&current=temperature_2m,weather_code`, signal)
  return { temp: r.current.temperature_2m, code: r.current.weather_code }
}
