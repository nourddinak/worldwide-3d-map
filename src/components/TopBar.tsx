import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSun, LoaderCircle, MapPin, Search, Settings, Snowflake, Sun, X, User } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { get, set, useStore } from '../app/store.ts'
import { RUNS } from '../config/features.ts'
import { flyToPlace } from '../map/MapController.ts'
import { coordinatePlace, geocoder } from '../services/geocoding.ts'
import type { Place, Tab } from '../types/index.ts'

const TABS: { id: Tab; name: string }[] = [
  ...(RUNS ? [{ id: 'all', name: 'All' }, { id: 'live', name: 'Live' }, { id: 'group', name: 'Group runs' }] as const : []), { id: 'discover', name: 'Discover' }, { id: 'nearby', name: 'Nearby' },
]

export function choosePlace(place: Place) {
  flyToPlace(place)
  set({ selection: { type: 'place', place }, panel: null })
}

function SearchBox() {
  const [text, setText] = useState(''), [open, setOpen] = useState(false), [active, setActive] = useState(0)
  const [state, setState] = useState<{ items: Place[]; busy: boolean; note: string; q?: string }>({ items: [], busy: false, note: '' })
  const box = useRef<HTMLDivElement>(null), run = useRef<AbortController>(null)
  /** Enter was pressed before the results arrived: go to the best one when they do. */
  const eager = useRef(false)

  async function search(q: string) {
    run.current?.abort()
    const coords = coordinatePlace(q)
    if (coords) { setState({ items: [coords], busy: false, note: '', q }); if (eager.current) choose(coords); return }
    if (q.trim().length < 2) { setState({ items: [], busy: false, note: '' }); return }
    const stop = (run.current = new AbortController())
    setState((s) => ({ ...s, busy: true, note: '' }))
    try {
      const { view } = get()
      const items = await geocoder.search(q.trim(), { at: [view.lng, view.lat], zoom: view.zoom }, stop.signal)
      setState({ items, q, busy: false, note: items.length ? '' : `Nothing found for “${q.trim()}”. Try a city or a street name` })
      setActive(0)
      if (eager.current && items[0]) choose(items[0])
      eager.current = false
    } catch (e) {
      if (!stop.signal.aborted) setState({ items: [], busy: false, note: `Search is not working: ${(e as Error).message.toLowerCase()}` })
    }
  }
  useEffect(() => {
    if (!geocoder.suggests || !open) return
    const t = setTimeout(() => void search(text), 280)
    return () => clearTimeout(t)
  }, [text])
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    addEventListener('pointerdown', away)
    return () => removeEventListener('pointerdown', away)
  }, [])

  const choose = (p: Place) => { eager.current = false; choosePlace(p); setOpen(false); setText(p.name); (document.activeElement as HTMLElement)?.blur() }
  const list = open && (state.items.length > 0 || state.note)
  return (
    <div className="search" ref={box}>
      <div className="field glass">
        {state.busy ? <LoaderCircle size={18} className="spin" /> : <Search size={18} />}
        <input id="search" value={text} placeholder="Search the world" autoComplete="off" spellCheck={false}
          role="combobox" aria-label="Search the world" aria-expanded={!!list} aria-controls="results" aria-activedescendant={list && state.items.length ? `r${active}` : undefined}
          onFocus={(e) => { setOpen(true); e.target.select() }} onChange={(e) => { eager.current = false; setText(e.target.value); setOpen(true) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, Math.min(state.items.length - 1, a + (e.key === 'ArrowDown' ? 1 : -1)))) }
            if (e.key === 'Enter') { if (state.q === text && state.items[active]) choose(state.items[active]); else if (text.trim()) { eager.current = true; void search(text) } }
            if (e.key === 'Escape') { setOpen(false); e.currentTarget.blur() }
          }} />
        {text && <button className="icon" aria-label="Clear search" onClick={() => { setText(''); setState({ items: [], busy: false, note: '' }) }}><X size={16} /></button>}
      </div>
      {list && (
        <ul id="results" className="results glass" role="listbox">
          {state.items.map((p, i) => (
            <li key={p.id + i} id={`r${i}`} role="option" aria-selected={i === active} onPointerEnter={() => setActive(i)} onClick={() => choose(p)}>
              <MapPin size={16} /><span><b>{p.name}</b><small>{[p.category, p.detail].filter(Boolean).join(', ')}</small></span>
            </li>
          ))}
          {state.note && <li className="note">{state.note}</li>}
        </ul>
      )}
    </div>
  )
}

const SKY: [number, typeof Sun, string][] = [[0, Sun, 'Clear'], [2, CloudSun, 'Partly cloudy'], [3, Cloud, 'Cloudy'], [48, CloudFog, 'Fog'], [67, CloudRain, 'Rain'], [77, Snowflake, 'Snow'], [82, CloudRain, 'Showers'], [86, Snowflake, 'Snow showers'], [99, CloudLightning, 'Thunderstorm']]
function Weather() {
  const weather = useStore((s) => s.weather), miles = useStore((s) => s.settings.units === 'mi')
  if (!weather) return null
  const [, Icon, name] = SKY.find(([max]) => weather.code <= max) ?? SKY[2]
  return <div className="weather glass" title={`${name} at the middle of the map. Weather by Open-Meteo`}><Icon size={18} />{miles ? `${Math.round(weather.temp * 1.8 + 32)}°F` : `${Math.round(weather.temp)}°C`}</div>
}

export function Avatar({ size = 40 }: { size?: number }) {
  const { name, photo } = useStore((s) => s.profile)
  return <span className="avatar" style={{ width: size, height: size, backgroundImage: photo ? `url("${photo}")` : undefined }}>{photo ? '' : name.trim().charAt(0).toUpperCase() || <User size={size * 0.55} />}</span>
}

export function TopBar() {
  const tab = useStore((s) => s.tab), panel = useStore((s) => s.panel)
  return (
    <div className="top">
      <SearchBox />
      <nav className="tabs" aria-label="What to show">
        {TABS.map((t) => (
          <button key={t.id} className="glass" aria-pressed={tab === t.id && (RUNS || panel === 'explore')} onClick={() => set({ tab: t.id, panel: 'explore', selection: null })}>{t.name}</button>
        ))}
      </nav>
      <Weather />
      <button className={RUNS ? 'me-button' : 'round glass'} aria-label={RUNS ? 'Your profile' : 'Settings'} onClick={() => set({ panel: 'profile', selection: null })}>{RUNS ? <Avatar /> : <Settings size={20} />}</button>
    </div>
  )
}
