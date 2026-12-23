import { CalendarDays, Box, Compass, Flame, Footprints, Layers, LocateFixed, LocateOff, Map as MapIcon, MapPin, MapPinned, Minus, Moon, MoonStar, Navigation, Palette, Plus, Satellite, ScrollText, Sparkles, UserRound, Users, Activity as Pulse } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { set, setHeat, useStore, type PanelId, type Tool } from '../app/store.ts'
import { startLocation, startRecording, stopLocation } from '../location/location.ts'
import { RUNS } from '../config/features.ts'
import { faceNorth, toggle3D, zoomBy } from '../map/MapController.ts'
import { MODES } from '../map/themes.ts'
import type { Mode } from '../types/index.ts'

const open = (panel: PanelId) => set((s) => ({ panel: s.panel === panel ? null : panel, selection: null }))

export function locate(tracking: string, follow: boolean) {
  if (tracking === 'on' && follow) stopLocation()
  else startLocation(true)
}

export function MapControls() {
  const bearing = useStore((s) => Math.round(s.view.bearing)), tilted = useStore((s) => s.view.pitch > 5)
  const panel = useStore((s) => s.panel), heat = useStore((s) => s.heat.on), tracking = useStore((s) => s.tracking), follow = useStore((s) => s.follow)
  return (
    <div className="controls" role="toolbar" aria-label="Map controls" aria-orientation="vertical">
      <button className="round glass" onClick={faceNorth} aria-label="Face north" title="Face north (N)">
        <svg width="22" height="22" viewBox="0 0 24 24" style={{ transform: `rotate(${-bearing}deg)` }} aria-hidden><path d="M12 2l4 10H8z" fill="#f0443a" /><path d="M12 22l4-10H8z" fill="currentColor" /></svg>
      </button>
      <button className="round glass text" onClick={toggle3D} title="Switch between flat and tilted (T)">{tilted ? '2D' : '3D'}</button>
      <div className="stack glass">
        <button onClick={() => open('layers')} aria-pressed={panel === 'layers'} aria-label="Map type and layers" title="Map type and layers (L)"><Layers size={20} /></button>
        <button onClick={() => { if (!heat) setHeat({ on: true }); open('heat') }} aria-pressed={heat} aria-label="Heatmap" title="Heatmap (H)"><Flame size={20} /></button>
        <button onClick={() => open('models')} aria-pressed={panel === 'models'} aria-label="3D models" title="3D models (M)"><Box size={20} /></button>
        <button onClick={() => open('studio')} aria-pressed={panel === 'studio'} aria-label="Customise the map" title="Customise the map (C)"><Palette size={20} /></button>
      </div>
      <button className="round glass" onClick={() => locate(tracking, follow)} aria-pressed={follow} data-state={tracking}
        aria-label={tracking === 'on' ? (follow ? 'Stop showing my location' : 'Follow my location') : 'Show my location'} title="My location (G)">
        {tracking === 'denied' || tracking === 'unavailable' ? <LocateOff size={20} /> : follow ? <LocateFixed size={20} /> : <Navigation size={20} />}
      </button>
      <div className="stack glass">
        <button onClick={() => zoomBy(1)} aria-label="Zoom in"><Plus size={20} /></button>
        <button onClick={() => zoomBy(-1)} aria-label="Zoom out"><Minus size={20} /></button>
      </div>
    </div>
  )
}

const NAV = [['explore', 'Explore', Compass], ['activity', 'Activity', Pulse], ['quests', 'Quests', ScrollText], ['profile', 'Profile', UserRound]] as const

export function BottomNav() {
  const panel = useStore((s) => s.panel)
  return (
    <nav className="bottom glass" aria-label="Main">
      {NAV.map(([id, name, Icon]) => (
        <button key={id} onClick={() => open(id)} aria-current={panel === id ? 'page' : undefined}><Icon size={21} />{name}</button>
      ))}
    </nav>
  )
}

const MODE_ICON: Record<Mode, typeof Plus> = { standard: MapIcon, satellite: Satellite, hybrid: MapPinned, dark: Moon, night: MoonStar, starlight: Sparkles }

export function ModeBar() {
  const mode = useStore((s) => s.mode)
  return (
    <div className="bottom glass" role="radiogroup" aria-label="Map type">
      {MODES.map(({ id, name }) => { const Icon = MODE_ICON[id]; return <button key={id} role="radio" aria-checked={mode === id} onClick={() => set({ mode: id })}><Icon size={21} />{name}</button> })}
    </div>
  )
}

export const HINT: Record<Exclude<Tool, null>, string> = {
  marker: 'Tap the map where the marker goes', event: 'Tap the map where the event happens', group: 'Tap the map where the group meets',
  model: 'Tap a building to fit the model to it, or open ground to stand it there',
}

export function CreateButton() {
  const [shown, show] = useState(false), ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!shown) return
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) show(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') show(false) }
    addEventListener('pointerdown', away); addEventListener('keydown', esc)
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', esc) }
  }, [shown])
  const tool = (t: Tool) => set({ tool: t, panel: null, selection: null })
  const items: [string, typeof Plus, () => void][] = [
    ...(RUNS ? [['Record a run', Footprints, () => startRecording('run')], ['Group run', Users, () => tool('group')], ['Event', CalendarDays, () => tool('event')]] satisfies [string, typeof Plus, () => void][] : []),
    ['3D marker', MapPin, () => tool('marker')], ['3D model', Box, () => set({ panel: 'models', selection: null })],
  ]
  return (
    <div className="create" ref={ref}>
      {shown && <div className="menu glass" role="menu">{items.map(([name, Icon, run]) => <button key={name} role="menuitem" onClick={() => { show(false); run() }}><Icon size={18} />{name}</button>)}</div>}
      <button className="fab" aria-label="Create" aria-expanded={shown} onClick={() => show(!shown)}><Plus size={28} style={{ transform: shown ? 'rotate(45deg)' : undefined }} /></button>
    </div>
  )
}
