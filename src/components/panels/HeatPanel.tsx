import { set, setHeat, useStore } from '../../app/store.ts'
import { RUNS } from '../../config/features.ts'
import type { HeatSettings, Sport } from '../../types/index.ts'
import { ColorField, DemoTag, Panel, Segments, Slider, Toggle } from '../ui.tsx'
import { SPORTS } from './ActivityPanel.tsx'

const SOURCES: { id: HeatSettings['source']; name: string }[] = [{ id: 'places', name: 'Places' }, { id: 'mine', name: 'My routes' }, { id: 'demo', name: 'Demo runs' }]
const NOTE = {
  places: 'Real data: where cities, and closer in venues, are densest in OpenStreetMap.',
  mine: 'Every route you have saved.',
  demo: 'Made-up activity around real towns, to show how a busy map looks.',
}
const PALETTES: HeatSettings['colors'][] = [['#2f7bff', '#ffd23f', '#f0372b'], ['#5f3dc4', '#e64980', '#ffd8a8'], ['#0b7285', '#38d9a9', '#fff3bf']]

export function HeatPanel() {
  const h = useStore((s) => s.heat), routes = useStore((s) => s.routes.length)
  const flip = (s: Sport) => setHeat({ sports: h.sports.includes(s) ? h.sports.filter((x) => x !== s) : [...h.sports, s] })
  return (
    <Panel title="Heatmap" onClose={() => set({ panel: null })}>
      <Toggle label="Show heatmap" on={h.on} set={(on) => setHeat({ on })} />
      {RUNS && <Segments label="Heatmap data" value={h.source} options={SOURCES} set={(source) => { setHeat({ source, on: true }); if (source === 'demo') set({ demo: true }) }} />}
      <p className="note">{h.source === 'demo' && <DemoTag />}{NOTE[h.source]}{h.source === 'mine' && !routes && ' You have none yet.'}</p>
      <div className="legend" style={{ background: `linear-gradient(90deg, ${h.colors[0]}, #3ecf8e, ${h.colors[1]}, ${h.colors[2]})` }} /><div className="ends"><span>Quiet</span><span>Busy</span></div>
      {RUNS && h.source !== 'places' && <div className="chips">{SPORTS.map((s) => <button key={s.id} aria-pressed={h.sports.includes(s.id)} onClick={() => flip(s.id)}>{s.name}</button>)}</div>}
      <Slider label="Spread" min={0.3} max={3} value={h.radius} set={(radius) => setHeat({ radius })} />
      <Slider label="Intensity" min={0.2} max={3} value={h.intensity} set={(intensity) => setHeat({ intensity })} />
      <Slider label="Strength" min={0.1} max={1} value={h.opacity} set={(opacity) => setHeat({ opacity })} show={(v) => `${Math.round(v * 100)}%`} />
      <Toggle label="Pulse" on={h.animate} set={(animate) => setHeat({ animate })} />
      <h3>Colours</h3>
      <div className="palettes">{PALETTES.map((p) => <button key={p[0]} aria-label={`Palette ${p.join(' ')}`} aria-pressed={String(p) === String(h.colors)} style={{ background: `linear-gradient(90deg, ${p})` }} onClick={() => setHeat({ colors: p })} />)}</div>
      <div className="colors">{(['Quiet', 'Medium', 'Busy'] as const).map((name, i) => <ColorField key={name} label={name} value={h.colors[i]} set={(v) => setHeat({ colors: h.colors.with(i, v) as HeatSettings['colors'] })} />)}</div>
      <p className="fine">Tap a warm area on the map to count what is there.</p>
    </Panel>
  )
}
