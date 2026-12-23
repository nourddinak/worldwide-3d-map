import { Pause, Play, Square, Upload } from 'lucide-react'
import { useEffect, useState } from 'react'
import { clock, distance, pace, time } from '../../app/format.ts'
import { set, toast, useStore } from '../../app/store.ts'
import { elapsed, finishRecording, pauseRecording, startRecording } from '../../location/location.ts'
import { fitLine } from '../../map/MapController.ts'
import { KIND_ICON } from '../../map/icons.tsx'
import { pickFile, readRoutes } from '../../routes/files.ts'
import type { Sport } from '../../types/index.ts'
import { Button, Panel, Segments } from '../ui.tsx'

export const SPORTS: { id: Sport; name: string }[] = [{ id: 'run', name: 'Running' }, { id: 'ride', name: 'Cycling' }, { id: 'walk', name: 'Walking' }]

function Recorder() {
  const r = useStore((s) => s.recording), units = useStore((s) => s.settings.units), tracking = useStore((s) => s.tracking), fix = useStore((s) => s.fix)
  const [sport, setSport] = useState<Sport>('run'), [now, setNow] = useState(Date.now)
  useEffect(() => { if (!r || r.pausedAt !== null) return; const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [r])
  if (!r) return (
    <div className="start">
      <Segments label="Activity" value={sport} options={SPORTS} set={setSport} />
      <Button kind="go" onClick={() => startRecording(sport)}><Play size={18} fill="currentColor" />Start {sport === 'run' ? 'run' : sport === 'ride' ? 'ride' : 'walk'}</Button>
    </div>
  )
  const s = Math.max(0, elapsed(r, Math.max(now, r.startedAt)))
  return (
    <div className="recorder">
      <strong>{distance(r.distance, units)}</strong>
      <dl><div><dt>Time</dt><dd>{clock(s)}</dd></div><div><dt>Pace</dt><dd>{pace(r.distance, s, units)}</dd></div><div><dt>Accuracy</dt><dd>{fix ? `±${Math.round(fix.accuracy)} m` : '–'}</dd></div></dl>
      <p className="note" role="status">{r.pausedAt !== null ? 'Paused' : tracking === 'waiting' ? 'Waiting for your location' : tracking === 'denied' ? 'Location is blocked, so distance cannot be measured' : fix && fix.accuracy > 50 ? 'Your location is too rough to measure distance yet' : 'Recording. Keep this page open'}</p>
      <div className="pair"><Button onClick={pauseRecording}>{r.pausedAt === null ? <><Pause size={17} />Pause</> : <><Play size={17} />Resume</>}</Button><Button kind="go" onClick={finishRecording}><Square size={15} fill="currentColor" />Finish</Button></div>
    </div>
  )
}

export async function importRoutes() {
  const file = await pickFile('.gpx,.geojson,.json')
  if (!file) return
  try {
    const found = await readRoutes(file)
    set((s) => ({ routes: [...found, ...s.routes], routeId: found[0].id, selection: { type: 'route', id: found[0].id } }))
    fitLine(found[0].line)
    toast(found.length > 1 ? `${found.length} routes imported` : 'Route imported')
  } catch (e) { toast((e as Error).message, true) }
}

export function ActivityPanel() {
  const routes = useStore((s) => s.routes), units = useStore((s) => s.settings.units)
  return (
    <Panel title="Activity" onClose={() => set({ panel: null })} footer={<Button onClick={importRoutes}><Upload size={17} />Import GPX or GeoJSON</Button>}>
      <Recorder />
      <h3>Routes and recordings</h3>
      {!routes.length && <p className="empty">Record a run or import a file.</p>}
      <div className="list">
        {routes.map((r) => {
          const Icon = KIND_ICON[r.sport]
          return (
            <button key={r.id} className="item" onClick={() => { set({ routeId: r.id, selection: { type: 'route', id: r.id }, panel: null }); fitLine(r.line) }}>
              <i style={{ background: r.color }}><Icon size={17} /></i>
              <span><b>{r.name}</b><small>{[distance(r.distance, units), r.duration && time(r.duration), r.recordedAt && 'recorded', !r.routed && 'straight lines'].filter(Boolean).join(', ')}</small></span>
            </button>
          )
        })}
      </div>
    </Panel>
  )
}
