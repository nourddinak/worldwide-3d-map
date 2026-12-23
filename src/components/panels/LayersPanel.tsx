import { IMAGERY } from '../../config/providers.ts'
import { RUNS } from '../../config/features.ts'
import { set, setSettings, setShow, useStore } from '../../app/store.ts'
import { activeImagery } from '../../map/MapStyles.ts'
import { isPhoto, MODES } from '../../map/themes.ts'
import type { Settings } from '../../types/index.ts'
import { Panel, Slider, Toggle } from '../ui.tsx'

export const SHOW = ([
  ['buildings', '3D buildings'], ['terrain', 'Terrain'], ['trees', 'Trees', 'Placed where satellites measured real trees'], ['shadows', 'Shadows'], ['roads', 'Roads'], ['labels', 'Names'], ['pois', 'Places'], ['borders', 'Borders'], ['coast', 'Coastline'],
  ['routes', 'Routes'], ['markers', 'Markers'], ['events', 'Events and activity'], ['models', 'My 3D models'], ['me', 'My location'],
] as [keyof Settings['show'], string, string?][]).filter(([k]) => RUNS || (k !== 'events' && k !== 'routes'))

export function ImageryPicker() {
  const id = useStore((s) => s.imageryId), custom = useStore((s) => s.customImagery), down = useStore((s) => s.imageryDown), mode = useStore((s) => s.mode)
  const works = useStore((s) => !!activeImagery({ ...s, mode: 'satellite' })), view = useStore((s) => s.view)
  const chosen = IMAGERY.find((i) => i.id === id), b = chosen?.bounds
  const outside = b && (view.lng < b[0] || view.lng > b[2] || view.lat < b[1] || view.lat > b[3])
  return (
    <>
      <label className="field-label">Photo source
        <select value={id} onChange={(e) => set({ imageryId: e.target.value, ...(isPhoto(mode) ? {} : { mode: 'hybrid' }) })}>
          {IMAGERY.map((i) => <option key={i.id} value={i.id} disabled={!!i.needs}>{i.name}{i.needs ? ' (needs a key)' : ''}</option>)}
          <option value="custom">My own tile address</option>
        </select>
      </label>
      {id === 'custom' ? <label className="field-label">Tile address<input value={custom} placeholder="https://example.com/{z}/{x}/{y}.jpg" onChange={(e) => set({ customImagery: /^https:\/\/.+\{z\}/.test(e.target.value) || !e.target.value ? e.target.value : custom })} onPaste={(e) => { e.preventDefault(); const t = e.clipboardData.getData('text').trim(); if (/^https:\/\/.*\{z\}.*/.test(t)) set({ customImagery: t }) }} /></label>
        : <p className="note">{chosen?.note}</p>}
      {isPhoto(mode) && (down || !works || outside) && <p className="warn">{down ? 'These photos are not loading. The standard map is shown instead.' : !works ? 'Paste a tile address to see photos. The standard map is shown until then.' : 'You are outside the area this source covers, so there are no photos here.'}</p>}
    </>
  )
}

export function LayersPanel() {
  const mode = useStore((s) => s.mode), presets = useStore((s) => s.presets), { show, imageryOpacity } = useStore((s) => s.settings)
  return (
    <Panel title="Map type" onClose={() => set({ panel: null })}>
      <div className="modes" role="radiogroup" aria-label="Map type">
        {MODES.map((m) => <button key={m.id} role="radio" aria-checked={mode === m.id} onClick={() => set({ mode: m.id })}><i data-mode={m.id} />{m.name}</button>)}
        {presets.map((p) => <button key={p.name} role="radio" aria-checked={false} onClick={() => set((s) => ({ mode: p.mode, settings: p.settings, colors: { ...s.colors, [p.mode]: p.colors } }))}><i data-mode={p.mode} />{p.name}</button>)}
      </div>
      {isPhoto(mode) && <><ImageryPicker /><Slider label="Photo strength" min={0} max={1} value={imageryOpacity} set={(v) => setSettings({ imageryOpacity: v })} show={(v) => `${Math.round(v * 100)}%`} /></>}
      <h3>Show on the map</h3>
      {SHOW.map(([k, name, hint]) => <Toggle key={k} label={name} hint={hint} on={show[k]} set={(v) => setShow(k, v)} />)}
    </Panel>
  )
}
