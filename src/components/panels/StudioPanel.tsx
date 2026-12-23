import { useState } from 'react'
import { get, mergeSettings, set, setCamera, setSettings, setShow, toast, useStore } from '../../app/store.ts'
import { resetCamera, setBearing, setPitch } from '../../map/MapController.ts'
import { activeColors } from '../../map/MapStyles.ts'
import { COLOR_NAMES, DEFAULTS, isPhoto, MODES, THEMES } from '../../map/themes.ts'
import { download, pickFile } from '../../routes/files.ts'
import type { Colors, Preset } from '../../types/index.ts'
import { Button, ColorField, Panel, Segments, Slider, Toggle } from '../ui.tsx'
import { ImageryPicker, SHOW } from './LayersPanel.tsx'

type Page = 'map' | 'photo' | '3d' | 'camera' | 'overlays' | 'themes'
const PAGES: { id: Page; name: string }[] = [{ id: 'map', name: 'Colours' }, { id: 'photo', name: 'Satellite' }, { id: '3d', name: '3D' }, { id: 'camera', name: 'Camera' }, { id: 'overlays', name: 'Overlays' }, { id: 'themes', name: 'Themes' }]
const percent = (v: number) => `${Math.round(v * 100)}%`

function ColorsPage() {
  const mode = useStore((s) => s.mode), own = useStore((s) => s.colors[s.mode]), c = { ...THEMES[mode], ...own }
  return (
    <>
      <p className="note">Changes apply to the {MODES.find((m) => m.id === mode)?.name} map, everywhere in the world.{isPhoto(mode) && ' With photos on, only lines and names are visible.'}</p>
      <div className="colors">{COLOR_NAMES.map(([k, name]) => <ColorField key={k} label={name} value={c[k]} set={(v) => set((s) => ({ colors: { ...s.colors, [mode]: { ...s.colors[mode], [k]: v } } }))} />)}</div>
      <Button disabled={!own || !Object.keys(own).length} onClick={() => set((s) => ({ colors: { ...s.colors, [mode]: undefined } }))}>Reset these colours</Button>
    </>
  )
}
function PhotoPage() {
  const mode = useStore((s) => s.mode), o = useStore((s) => s.settings)
  return (
    <>
      <Toggle label="Satellite photos" on={isPhoto(mode)} set={(on) => set({ mode: on ? 'hybrid' : 'standard' })} />
      <Toggle label="Roads and names on top" on={mode === 'hybrid'} set={(on) => set({ mode: on ? 'hybrid' : 'satellite' })} />
      <Toggle label="Roads" on={o.show.roads} set={(v) => setShow('roads', v)} /><Toggle label="Names" on={o.show.labels} set={(v) => setShow('labels', v)} />
      <ImageryPicker />
      <Slider label="Photo strength" min={0} max={1} value={o.imageryOpacity} set={(v) => setSettings({ imageryOpacity: v })} show={percent} />
    </>
  )
}
function ThreePage() {
  const o = useStore((s) => s.settings)
  return (
    <>
      <Toggle label="Buildings" on={o.show.buildings} set={(v) => setShow('buildings', v)} />
      <Toggle label="Detailed houses and towers" hint="Off: plain blocks" on={o.detailedBuildings} set={(v) => setSettings({ detailedBuildings: v })} />
      <Toggle label="Realistic ground" hint="In Standard: lifelike sea, beaches, streets and parks up close" on={o.realGround} set={(v) => setSettings({ realGround: v })} />
      <Toggle label="Estimate missing heights" hint="Most of the world has no recorded heights. Off: those buildings are 5 m boxes" on={o.estimateHeights} set={(v) => setSettings({ estimateHeights: v })} />
      <Toggle label="Fill in missing buildings" hint="Adds houses found in satellite pictures where nobody has mapped them yet" on={o.fillGaps} set={(v) => setSettings({ fillGaps: v })} />
      <Slider label="Building opacity" min={0.2} max={1} value={o.buildingOpacity} set={(v) => setSettings({ buildingOpacity: v })} show={percent} />
      <Toggle label="Tint all buildings" on={!!o.tint} set={(on) => setSettings({ tint: on ? '#8fb7ff' : '' })} />
      {o.tint && <div className="colors"><ColorField label="Tint colour" value={o.tint} set={(tint) => setSettings({ tint })} /></div>}
      {o.tint && <Slider label="Tint strength" min={0} max={1} value={o.tintStrength} set={(v) => setSettings({ tintStrength: v })} show={percent} />}
      <Toggle label="Shadows" on={o.show.shadows} set={(v) => setShow('shadows', v)} /><Toggle label="Trees" on={o.show.trees} set={(v) => setShow('trees', v)} />
      <Toggle label="Terrain" on={o.show.terrain} set={(v) => setShow('terrain', v)} />
      <Slider label="Terrain height" min={0.5} max={3} step={0.1} value={o.exaggeration} set={(v) => setSettings({ exaggeration: v })} show={(v) => `${v.toFixed(1)}×`} />
      <h3>Quality</h3>
      <Segments label="Quality" value={o.quality} options={[{ id: 'auto', name: 'Auto' }, { id: 'high', name: 'High' }, { id: 'low', name: 'Light' }]} set={(quality) => setSettings({ quality })} />
      <p className="fine">Auto lowers detail when this device cannot keep up.</p>
    </>
  )
}
function CameraPage() {
  const c = useStore((s) => s.settings.camera), view = useStore((s) => s.view)
  return (
    <>
      <Slider label="Tilt now" min={0} max={80} step={1} value={Math.round(view.pitch)} set={setPitch} show={(v) => `${v}°`} />
      <Slider label="Turn now" min={-180} max={180} step={1} value={Math.round(view.bearing)} set={setBearing} show={(v) => `${v}°`} />
      <h3>When the map opens or you go somewhere</h3>
      <Slider label="Starting zoom" min={0.5} max={18} step={0.1} value={c.zoom} set={(zoom) => setCamera({ zoom })} />
      <Slider label="Starting direction" min={-180} max={180} step={1} value={c.bearing} set={(bearing) => setCamera({ bearing })} show={(v) => `${v}°`} />
      <Slider label="3D tilt" min={20} max={80} step={1} value={c.pitch} set={(pitch) => setCamera({ pitch })} show={(v) => `${v}°`} />
      <Slider label="Camera speed" min={0.3} max={3} step={0.1} value={c.speed} set={(speed) => setCamera({ speed })} show={(v) => `${v.toFixed(1)}×`} />
      <Toggle label="Slowly circle" hint="Keeps turning around the middle of the map" on={c.orbit} set={(orbit) => setCamera({ orbit })} />
      <Toggle label="Round globe" hint="Off: flat world map" on={c.globe} set={(globe) => setCamera({ globe })} />
      <div className="pair"><Button onClick={() => { setCamera({ zoom: Math.round(view.zoom * 10) / 10, bearing: Math.round(view.bearing), pitch: Math.max(20, Math.round(view.pitch)) }); toast('Saved as your starting view') }}>Use current view</Button><Button onClick={resetCamera}>Reset camera</Button></div>
    </>
  )
}
function OverlaysPage() {
  const o = useStore((s) => s.settings), heat = useStore((s) => s.heat.on)
  return (
    <>
      {SHOW.filter(([k]) => ['routes', 'markers', 'events', 'models', 'me', 'pois', 'borders', 'coast'].includes(k)).map(([k, name]) => <Toggle key={k} label={name} on={o.show[k]} set={(v) => setShow(k, v)} />)}
      <Toggle label="Heatmap" on={heat} set={(on) => set((s) => ({ heat: { ...s.heat, on } }))} />
      <Toggle label="Animations" hint="Waves on the sea and the pulse of the heatmap" on={o.animate} set={(animate) => setSettings({ animate })} />
      <Button onClick={() => set({ panel: 'heat' })}>Heatmap settings</Button>
    </>
  )
}

const isColor = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
/** A theme file may come from someone else, so only known fields with sane values are taken from it. */
export function readTheme(text: string): Preset {
  let t: Partial<Preset>
  try { t = JSON.parse(text) } catch { throw new Error('This is not a theme file') }
  if (!t || typeof t !== 'object' || !MODES.some((m) => m.id === t.mode)) throw new Error('This is not a theme file')
  const colors = Object.fromEntries(COLOR_NAMES.flatMap(([k]) => (isColor(t.colors?.[k]) ? [[k, t.colors![k]]] : []))) as Partial<Colors>
  const clean = <T extends object>(base: T, given: unknown): T => Object.fromEntries(Object.entries(base).map(([k, v]) => {
    const g = (given as Record<string, unknown> | undefined)?.[k]
    if (v && typeof v === 'object') return [k, clean(v, g)]
    return [k, typeof g === typeof v && (typeof g !== 'number' || Number.isFinite(g)) ? g : v]
  })) as T
  const settings = clean(DEFAULTS, t.settings)
  if (settings.tint && !isColor(settings.tint)) settings.tint = ''
  return { name: String(t.name || 'Imported theme').slice(0, 40), mode: t.mode!, colors, settings: mergeSettings(settings) }
}
export const applyPreset = (p: Preset) => set((s) => ({ mode: p.mode, settings: p.settings, colors: { ...s.colors, [p.mode]: p.colors } }))

function ThemesPage() {
  const presets = useStore((s) => s.presets), [name, setName] = useState('')
  const current = (n: string): Preset => { const s = get(); return { name: n, mode: s.mode, colors: s.colors[s.mode] ?? {}, settings: s.settings } }
  const save = () => {
    const n = name.trim()
    if (!n) return
    set((s) => ({ presets: [...s.presets.filter((p) => p.name !== n), current(n)] }))
    setName('')
    toast(`Theme “${n}” saved`)
  }
  return (
    <>
      <form className="inline" onSubmit={(e) => { e.preventDefault(); save() }}><input aria-label="Theme name" value={name} maxLength={40} placeholder="Name this look" onChange={(e) => setName(e.target.value)} /><Button kind="primary" disabled={!name.trim()}>Save theme</Button></form>
      {!presets.length && <p className="empty">Saved themes keep the map type, colours and every setting here.</p>}
      <div className="list">{presets.map((p) => (
        <div key={p.name} className="item still">
          <span><b>{p.name}</b><small>{MODES.find((m) => m.id === p.mode)?.name}</small></span>
          <Button onClick={() => { applyPreset(p); setName(p.name) }}>Use</Button>
          <Button onClick={() => set((s) => ({ presets: s.presets.filter((x) => x !== p) }))}>Delete</Button>
        </div>
      ))}</div>
      <p className="fine">To edit a theme, choose Use, change anything, then save it under the same name.</p>
      <div className="pair">
        <Button onClick={() => download('map-theme.json', JSON.stringify(current(name.trim() || 'My theme'), null, 2))}>Export JSON</Button>
        <Button onClick={async () => { const f = await pickFile('.json'); if (!f) return; try { const p = readTheme(await f.text()); applyPreset(p); set((s) => ({ presets: [...s.presets.filter((x) => x.name !== p.name), p] })); toast(`Theme “${p.name}” imported`) } catch (e) { toast((e as Error).message, true) } }}>Import JSON</Button>
      </div>
      <Button kind="danger" onClick={() => { set((s) => ({ settings: DEFAULTS, colors: { ...s.colors, [s.mode]: undefined } })); toast('Map look reset') }}>Reset everything to default</Button>
    </>
  )
}

export function StudioPanel() {
  const [page, setPage] = useState<Page>('map')
  const swatch = useStore((s) => { const c = activeColors(s); return `${c.ocean},${c.land},${c.park},${c.major},${c.building}` })
  const View = { map: ColorsPage, photo: PhotoPage, '3d': ThreePage, camera: CameraPage, overlays: OverlaysPage, themes: ThemesPage }[page]
  return (
    <Panel title="Map studio" onClose={() => set({ panel: null })}>
      <div className="strip" aria-hidden>{swatch.split(',').map((c, i) => <i key={i} style={{ background: c }} />)}</div>
      <div className="chips" role="tablist">{PAGES.map((p) => <button key={p.id} role="tab" aria-selected={p.id === page} aria-pressed={p.id === page} onClick={() => setPage(p.id)}>{p.name}</button>)}</div>
      <View />
    </Panel>
  )
}
