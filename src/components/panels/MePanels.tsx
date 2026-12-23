import { Check } from 'lucide-react'
import { useMemo } from 'react'
import { distance } from '../../app/format.ts'
import { exportAll, set, setSettings, toast, useStore, type State } from '../../app/store.ts'
import { RUNS } from '../../config/features.ts'
import { download, pickFile } from '../../routes/files.ts'
import { Avatar } from '../TopBar.tsx'
import { Button, Panel, Segments } from '../ui.tsx'

/** Each quest reads real progress out of what you have done. */
const QUESTS: { title: string; what: string; goal: number; done: (s: State) => number; unit?: 'distance' }[] = [
  { title: 'World traveller', what: 'Search your way to places on 4 continents', goal: 4, done: (s) => s.visited.continents.length },
  { title: 'Explorer', what: 'Visit 15 places', goal: 15, done: (s) => s.visited.places },
  { title: 'Path finder', what: 'Import 3 routes', goal: 3, done: (s) => s.routes.filter((r) => !r.recordedAt).length },
  { title: 'Long way round', what: 'Record or import a route of 10 km or more', goal: 10000, done: (s) => Math.max(0, ...s.routes.map((r) => r.distance)), unit: 'distance' },
  { title: 'Out the door', what: 'Record your first activity', goal: 1, done: (s) => s.routes.filter((r) => r.recordedAt).length },
  { title: 'Host', what: 'Plan a group run or an event', goal: 1, done: (s) => s.activities.length },
  { title: 'Architect', what: 'Put one of your own 3D models on the map', goal: 1, done: (s) => s.placed.length },
  { title: 'Cartographer', what: 'Save a map theme', goal: 1, done: (s) => s.presets.length },
]

export function QuestsPanel() {
  const s = useStore((x) => x)
  const finished = QUESTS.filter((q) => q.done(s) >= q.goal).length
  return (
    <Panel title="Quests" onClose={() => set({ panel: null })}>
      <p className="note">{finished} of {QUESTS.length} finished</p>
      <div className="list">{QUESTS.map((q) => {
        const n = Math.min(q.done(s), q.goal), full = n >= q.goal, show = (v: number) => (q.unit ? distance(v, s.settings.units) : String(v))
        return (
          <div key={q.title} className="item still quest" data-done={full}>
            <span><b>{q.title}</b><small>{q.what}</small><progress max={q.goal} value={n} aria-label={q.title} /></span><em>{full ? <Check size={18} aria-label="Finished" /> : `${show(n)} / ${show(q.goal)}`}</em>
          </div>
        )
      })}</div>
    </Panel>
  )
}

async function choosePhoto() {
  const file = await pickFile('image/*')
  if (!file) return
  try {
    const image = await createImageBitmap(file), c = document.createElement('canvas'), side = Math.min(image.width, image.height)
    c.width = c.height = 160
    c.getContext('2d')!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 160, 160)
    set((s) => ({ profile: { ...s.profile, photo: c.toDataURL('image/jpeg', 0.85) } }))
  } catch { toast('That picture could not be opened', true) }
}

export function ProfilePanel() {
  const { profile, routes, visited, settings, activities } = useStore((s) => s)
  const recorded = useMemo(() => routes.filter((r) => r.recordedAt), [routes])
  return (
    <Panel title={RUNS ? 'Profile' : 'Settings'} onClose={() => set({ panel: null })}>
      {RUNS && <><div className="who"><button onClick={choosePhoto} aria-label="Change your picture"><Avatar size={72} /></button>
        <label className="field-label">Name<input value={profile.name} maxLength={40} placeholder="Your name" onChange={(e) => set({ profile: { ...profile, name: e.target.value } })} /></label></div>
      <div className="pair"><Button onClick={choosePhoto}>Change picture</Button><Button disabled={!profile.photo} onClick={() => set({ profile: { ...profile, photo: '' } })}>Remove picture</Button></div>
      <dl className="stats">
        <div><dt>Recorded</dt><dd>{distance(recorded.reduce((n, r) => n + r.distance, 0), settings.units)}</dd></div>
        <div><dt>Routes</dt><dd>{routes.length}</dd></div><div><dt>Events</dt><dd>{activities.length}</dd></div><div><dt>Places</dt><dd>{visited.places}</dd></div>
      </dl></>}
      <h3>Units</h3>
      <Segments label="Units" value={settings.units} options={[{ id: 'km', name: 'Kilometres' }, { id: 'mi', name: 'Miles' }]} set={(units) => setSettings({ units })} />
      <h3>Your data</h3>
      <p className="note">Everything stays in this browser. Nothing is uploaded.</p>
      <Button onClick={() => download('world-map-backup.json', exportAll())}>Download a backup</Button>
    </Panel>
  )
}
