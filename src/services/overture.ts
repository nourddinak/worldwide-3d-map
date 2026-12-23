import { PROVIDERS } from '../config/providers.ts'
import { getJson } from './http.ts'

const { tiles, releases } = PROVIDERS.overture
const KEY = 'overture-release'
const remembered = () => { try { return localStorage.getItem(KEY) } catch { return null } }

/** The list to start with right away: the newest one seen on the last visit. */
export const knownExtraBuildings = tiles.replace('{release}', remembered() ?? '2026-12-16.0')

/** Old releases are deleted after a few weeks. Changing the list rebuilds every house, so it only happens when the known one is gone; a newer one waits for the next visit. */
export async function findExtraBuildings(): Promise<string | undefined> {
  if (!tiles.includes('{release}')) return tiles
  const newest = getJson<{ links: { rel: string; href: string }[] }>(releases).then(({ links }) => {
    const name = links.flatMap((l) => (l.rel === 'child' ? l.href.match(/\d{4}-\d\d-\d\d\.\d+/) ?? [] : [])).sort().at(-1)
    if (name) try { localStorage.setItem(KEY, name) } catch { /* it is looked up again next time */ }
    return name && tiles.replace('{release}', name)
  }).catch(() => undefined) // the map still has all OpenStreetMap buildings
  const { status } = await fetch(knownExtraBuildings, { headers: { Range: 'bytes=0-15' } }).catch(() => ({ status: 0 }))
  return status >= 400 && status < 500 ? newest : knownExtraBuildings
}
