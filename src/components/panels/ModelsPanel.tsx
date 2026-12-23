import { Trash2, Upload } from 'lucide-react'
import { useState } from 'react'
import { set, setSettings, setShow, toast, useStore } from '../../app/store.ts'
import { flyTo, startThree } from '../../map/MapController.ts'
import { pickFile } from '../../routes/files.ts'
import { deleteModel, importModel } from '../../three/models.ts'
import type { Kind, RoofStyle } from '../../types/index.ts'
import { Button, Panel, Segments, Toggle } from '../ui.tsx'

const KIND_NAMES: [Kind, string][] = [['house', 'Every house'], ['apartment', 'Every block'], ['tower', 'Every tower'], ['hall', 'Every hall'], ['shed', 'Every shed']]
const ROOFS: { id: RoofStyle; name: string }[] = [{ id: 'auto', name: 'Auto' }, { id: 'gabled', name: 'Gabled' }, { id: 'hipped', name: 'Hipped' }, { id: 'flat', name: 'Flat' }]

export async function addModel() {
  const file = await pickFile('.glb,.gltf')
  if (!file) return
  const renderer = (await startThree())?.renderer
  if (!renderer) { toast('3D models need detailed 3D, which is not running on this device', true); return }
  try {
    const info = await importModel(file, renderer)
    set((s) => ({ models: [...s.models, info] }))
    toast(`${info.name} added. Place it on a building or open ground`)
  } catch (e) { toast(e instanceof SyntaxError ? 'That file is damaged or is not a 3D model' : `That model could not be opened: ${(e as Error).message}`, true) }
}

export function removeModel(id: string) {
  void deleteModel(id)
  set((s) => ({
    models: s.models.filter((m) => m.id !== id), placed: s.placed.filter((p) => p.modelId !== id),
    modelByKind: Object.fromEntries(Object.entries(s.modelByKind).filter(([, v]) => v !== id)),
  }))
}

export function ModelsPanel() {
  const { models, placed, modelByKind, keepShape, settings } = useStore((s) => s)
  const [busy, setBusy] = useState(false)
  return (
    <Panel title="3D buildings and models" onClose={() => set({ panel: null })}
      footer={<Button kind="primary" disabled={busy} onClick={async () => { setBusy(true); await addModel(); setBusy(false) }}><Upload size={17} />{busy ? 'Opening…' : 'Add a 3D model (GLB)'}</Button>}>
      <Toggle label="Build houses automatically" hint="Each real footprint becomes a house, block, tower or hall of its own size" on={settings.detailedBuildings} set={(v) => setSettings({ detailedBuildings: v })} />
      <h3>Roofs on houses</h3>
      <Segments label="Roof style" value={settings.roofStyle} options={ROOFS} set={(roofStyle) => setSettings({ roofStyle })} />
      <Toggle label="Use aerial photos on roofs" hint="In satellite and hybrid" on={settings.roofPhoto} set={(v) => setSettings({ roofPhoto: v })} />
      <p className="fine">Footprints and heights are real where people mapped them or satellites measured them. Windows, doors and roof shapes are generated.</p>

      <h3>Your models</h3>
      {!models.length && <p className="empty">Add a GLB file, then put it on a building. It is sized, turned to face the street and set on the ground for you.</p>}
      <div className="list">
        {models.map((m) => (
          <div key={m.id} className="item still">
            <span><b>{m.name}</b><small>{m.size.map((v) => (v < 10 ? v.toFixed(1) : Math.round(v))).join(' × ')} m, placed {placed.filter((p) => p.modelId === m.id).length} times</small></span>
            <Button onClick={() => { set({ tool: 'model', toolModel: m.id, panel: null }); setShow('models', true) }}>Place</Button>
            <button className="icon" aria-label={`Delete ${m.name}`} onClick={() => { if (confirm(`Delete ${m.name} and everywhere it is placed?`)) removeModel(m.id) }}><Trash2 size={17} /></button>
          </div>
        ))}
      </div>
      {models.length > 0 && <>
        <h3>Replace everywhere</h3>
        {KIND_NAMES.map(([k, name]) => (
          <label key={k} className="row"><span>{name}</span>
            <select value={modelByKind[k] ?? ''} onChange={(e) => set((s) => ({ modelByKind: { ...s.modelByKind, [k]: e.target.value || undefined } }))}>
              <option value="">Automatic</option>{models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        ))}
        <Toggle label="Keep the model’s proportions" hint="Off: stretch it to fill the whole footprint and height" on={keepShape} set={(v) => set({ keepShape: v })} />
      </>}
      {placed.length > 0 && <><h3>Placed models</h3><div className="list">{placed.map((p) => (
        <button key={p.id} className="item" onClick={() => { flyTo(p.at, 18); set({ selection: { type: 'model', id: p.id }, panel: null }) }}><span><b>{models.find((m) => m.id === p.modelId)?.name ?? 'Model'}</b><small>{p.fit ? 'Fitted to a building' : 'On open ground'}</small></span></button>
      ))}</div></>}
    </Panel>
  )
}
