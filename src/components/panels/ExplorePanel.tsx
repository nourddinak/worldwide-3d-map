import { Radio } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { distance } from '../../app/format.ts'
import { set, useStore } from '../../app/store.ts'
import { CATEGORIES, visiblePlaces } from '../../activities/places.ts'
import { metresBetween } from '../../geographic/coords.ts'
import { startLocation, startRecording } from '../../location/location.ts'
import { KIND_ICON } from '../../map/icons.tsx'
import { flyTo, getMap } from '../../map/MapController.ts'
import { SPORT_COLOR, visibleActivities } from '../../map/MapStyles.ts'
import { landmarksNear } from '../../services/landmarks.ts'
import type { Activity, LngLat, Place } from '../../types/index.ts'
import { choosePlace } from '../TopBar.tsx'
import { Button, DemoTag, Panel } from '../ui.tsx'

const TITLE = { all: 'Explore', live: 'Live now', group: 'Group runs', discover: 'Discover', nearby: 'Nearby' }

/** Changes only after the map has settled somewhere clearly different. */
function useArea() {
  const key = useStore((s) => { const g = 2 ** Math.round(s.view.zoom) / 60; return `${Math.round(s.view.lng * g) / g},${Math.round(s.view.lat * g) / g},${Math.round(s.view.zoom)}` })
  const [settled, settle] = useState(key)
  useEffect(() => { const t = setTimeout(() => settle(key), 600); return () => clearTimeout(t) }, [key])
  return useMemo(() => { const [lng, lat, zoom] = settled.split(',').map(Number); return { at: [lng, lat] as LngLat, zoom } }, [settled])
}

function Landmarks() {
  const { at, zoom } = useArea()
  const [state, setState] = useState<{ items: Place[]; note: string }>({ items: [], note: 'Looking around…' })
  useEffect(() => {
    if (zoom < 9) {
      const items = visiblePlaces(getMap(), at, 'place', undefined, 12)
      setState({ items, note: items.length ? '' : 'Zoom in to see landmarks with photos' })
      return
    }
    const stop = new AbortController()
    landmarksNear(at, 18_000_000 / 2 ** zoom, stop.signal)
      .then((items) => setState({ items, note: items.length ? '' : 'No well-known places here. Move the map or zoom out' }))
      .catch((e) => { if (!stop.signal.aborted) setState({ items: [], note: `Landmarks are not loading: ${(e as Error).message.toLowerCase()}` }) })
    return () => stop.abort()
  }, [at, zoom])
  return (
    <>
      <h3>{zoom < 9 ? 'Cities in view' : 'Landmarks in view'}</h3>
      {state.note && <p className="note">{state.note}</p>}
      <div className={zoom < 9 ? 'list' : 'photos'}>
        {state.items.map((p) => zoom < 9
          ? <button key={p.id} className="item" onClick={() => choosePlace(p)}><span><b>{p.name}</b><small>{p.category}</small></span></button>
          : <button key={p.id} className="photo" onClick={() => choosePlace(p)}>{p.photo ? <img src={p.photo} alt="" loading="lazy" /> : <i />}<b>{p.name}</b><small>{p.detail}</small></button>)}
      </div>
      {zoom >= 9 && state.items.length > 0 && <p className="fine">Photos and descriptions from Wikipedia</p>}
    </>
  )
}

function Nearby() {
  const { at, zoom } = useArea()
  const fix = useStore((s) => s.fix), units = useStore((s) => s.settings.units)
  const [category, setCategory] = useState('food'), [items, setItems] = useState<Place[]>([])
  const from = fix?.at ?? at
  useEffect(() => {
    const read = () => setItems(visiblePlaces(getMap(), from, 'poi', category))
    read()
    const map = getMap()
    map.on('idle', read)
    return () => { map.off('idle', read) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, at, zoom, fix])
  return (
    <>
      <div className="chips">{CATEGORIES.map((c) => <button key={c.id} aria-pressed={c.id === category} onClick={() => setCategory(c.id)}>{c.name}</button>)}</div>
      <p className="note">{fix ? 'Closest to you first' : <>Closest to the middle of the map first. <button className="link" onClick={() => startLocation()}>Use my location</button></>}</p>
      {zoom < 13.5 ? <p className="empty">Zoom in to a neighbourhood to list real places from OpenStreetMap.</p>
        : !items.length ? <p className="empty">None of these are mapped in view. Move the map or pick another type.</p> : (
          <div className="list">{items.map((p) => (
            <button key={p.id} className="item" onClick={() => choosePlace(p)}><span><b>{p.name}</b><small>{p.category}</small></span><em>{distance(metresBetween(from, p.at), units)}</em></button>
          ))}</div>
        )}
    </>
  )
}

export function ActivityList({ items }: { items: Activity[] }) {
  const units = useStore((s) => s.settings.units)
  return (
    <div className="list">
      {items.map((a) => {
        const Icon = KIND_ICON[a.kind]
        return (
          <button key={a.id} className="item" onClick={() => { flyTo(a.at, 15.5); set({ selection: { type: 'activity', id: a.id }, panel: null }) }}>
            <i style={{ background: SPORT_COLOR[a.kind] }}><Icon size={17} /></i>
            <span><b>{a.title}{a.demo && <DemoTag />}</b><small>{[a.when, a.distance && distance(a.distance, units), a.people && a.people > 1 && `${a.people} people`].filter(Boolean).join(', ')}</small></span>
          </button>
        )
      })}
    </div>
  )
}

function DemoOffer({ text }: { text: string }) {
  return <div className="empty"><p>{text}</p><Button onClick={() => set({ demo: true })}>Show demo activity</Button></div>
}

export function ExplorePanel() {
  const tab = useStore((s) => s.tab), demo = useStore((s) => s.demo), recording = useStore((s) => s.recording)
  const mine = useStore((s) => s.activities), invented = useStore((s) => s.demoActivities)
  const items = useMemo(() => visibleActivities({ tab, demo, activities: mine, demoActivities: invented } as Parameters<typeof visibleActivities>[0]), [tab, demo, mine, invented])
  return (
    <Panel title={TITLE[tab]} onClose={() => set({ panel: null })}>
      {tab === 'live' && (recording
        ? <Button kind="primary" onClick={() => set({ panel: 'activity' })}><Radio size={17} />Open your live activity</Button>
        : <Button kind="go" onClick={() => startRecording('run')}><Radio size={17} />Go live with a run</Button>)}
      {tab === 'group' && <Button kind="primary" onClick={() => set({ tool: 'group', panel: null })}>Plan a group run</Button>}
      {(tab === 'all' || tab === 'live' || tab === 'group') && (items.length ? <><h3>{tab === 'all' ? 'Activity' : tab === 'live' ? 'Out now' : 'Coming up'}</h3><ActivityList items={items} /></>
        : demo ? <p className="empty">No towns in view to place demo activity in. Zoom out or move the map.</p>
          : <DemoOffer text={tab === 'live' ? 'Nobody is sharing with you yet. Friends need an online account service, which this app does not include.' : tab === 'group' ? 'You have not planned any group runs.' : 'Nothing is planned here yet. Create an event, or look at made-up activity.'} />)}
      {demo && tab !== 'discover' && tab !== 'nearby' && <p className="fine">Demo activity is made up. <button className="link" onClick={() => set({ demo: false })}>Hide it</button></p>}
      {(tab === 'all' || tab === 'discover') && <Landmarks />}
      {tab === 'nearby' && <Nearby />}
    </Panel>
  )
}
