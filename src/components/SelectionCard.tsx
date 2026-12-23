import { Bike, Box, CalendarDays, Copy, Download, ExternalLink, Play, MapPin, Trash2, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { distance, height, time } from '../app/format.ts'
import { set, toast, useStore, type Selection } from '../app/store.ts'
import { RUNS } from '../config/features.ts'
import { utm } from '../geographic/projections.ts'
import { startRecording } from '../location/location.ts'
import { fitLine } from '../map/MapController.ts'
import { SPORT_COLOR, visibleActivities } from '../map/MapStyles.ts'
import { download, toGeoJson, toGpx } from '../routes/files.ts'
import { climb, elevationAt, elevationProfile } from '../services/elevation.ts'
import { geocoder } from '../services/geocoding.ts'
import { landmarksNear } from '../services/landmarks.ts'
import type { BuildingInfo, LngLat, Place, Route } from '../types/index.ts'
import { Button, DemoTag, Profile, Slider } from './ui.tsx'

const COLORS = ['#2f7bff', '#f76707', '#7048e8', '#2f9e44', '#e03131', '#12b0c9']
const close = () => set({ selection: null })

function Card({ title, sub, photo, children, onClose = close }: { title: ReactNode; sub?: ReactNode; photo?: string; children?: ReactNode; onClose?: () => void }) {
  return (
    <section className="panel card glass" aria-label="Details">
      {photo && <img className="cover" src={photo} alt="" />}
      <header><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div><button className="icon" onClick={onClose} aria-label="Close details"><X size={18} /></button></header>
      <div className="scroll">{children}</div>
    </section>
  )
}

function Coordinates({ at }: { at: LngLat }) {
  const text = `${at[1].toFixed(5)}, ${at[0].toFixed(5)}`, units = useStore((s) => s.settings.units)
  const [level, setLevel] = useState<number | null>(null)
  useEffect(() => { let live = true; setLevel(null); elevationAt(at).then((v) => { if (live) setLevel(v) }).catch(() => {}); return () => { live = false } }, [at])
  return (
    <dl className="facts">
      <div><dt>Coordinates</dt><dd>{text}<button className="icon" aria-label="Copy coordinates" onClick={() => navigator.clipboard.writeText(text).then(() => toast('Coordinates copied'), () => toast('The browser did not allow copying', true))}><Copy size={14} /></button></dd></div>
      {utm(at) && <div><dt>UTM</dt><dd>{utm(at)}</dd></div>}
      <div><dt>Ground level</dt><dd>{level === null ? '–' : height(level, units)}</dd></div>
    </dl>
  )
}

function Actions({ at, name }: { at: LngLat; name: string }) {
  const save = () => {
    const id = crypto.randomUUID()
    set((s) => ({ pins: [...s.pins, { id, title: name, at, color: COLORS[s.pins.length % COLORS.length] }], selection: { type: 'pin', id } }))
    toast('Marker saved')
  }
  return (
    <div className="actions">
      <Button kind="primary" onClick={save}><MapPin size={17} />Save marker</Button>
      {RUNS && <Button onClick={() => set({ selection: { type: 'new', kind: 'event', at } })}><CalendarDays size={17} />Event here</Button>}
    </div>
  )
}

function PlaceCard({ place }: { place: Place }) {
  const [more, setMore] = useState<Partial<Place>>({})
  useEffect(() => {
    const stop = new AbortController()
    setMore({})
    if (place.category === 'here') geocoder.reverse(place.at, stop.signal).then((p) => setMore(p ? { name: p.name, detail: p.detail } : { detail: 'No address is known here' })).catch(() => { if (!stop.signal.aborted) setMore({ detail: 'The address could not be looked up' }) })
    // A photo is only borrowed from Wikipedia when it is clearly the same place.
    else if (!place.photo) landmarksNear(place.at, 3000, stop.signal).then((l) => { const hit = l.find((w) => w.photo && w.name.toLowerCase().split(/[,(]/)[0].trim() === place.name.toLowerCase()); if (hit) setMore({ photo: hit.photo, detail: place.detail || hit.detail, link: hit.link }) }).catch(() => {})
    return () => stop.abort()
  }, [place])
  const p = { ...place, ...more }
  return (
    <Card title={p.name} sub={[p.category !== 'here' && p.category, p.detail].filter(Boolean).join(', ')} photo={p.photo}>
      <Actions at={p.at} name={p.name} />
      <Coordinates at={p.at} />
      {p.link && <a className="fine" href={p.link} target="_blank" rel="noreferrer">Read more on Wikipedia <ExternalLink size={13} /></a>}
    </Card>
  )
}

const KIND_NAME = { shed: 'Small building', house: 'House', apartment: 'Block', tower: 'Tower', hall: 'Large hall' }
const USE_NAME: Record<string, string> = { parking: 'Car park', roof: 'Canopy', retail: 'Shop', commercial: 'Shops and offices', residential: 'Homes', apartments: 'Apartment building', detached: 'House', semidetached_house: 'House', terrace: 'Terraced house', civic: 'Public building', public: 'Public building', industrial: 'Factory or workshop', service: 'Service building', transportation: 'Station' }
const useName = (use = '') => USE_NAME[use] ?? use.charAt(0).toUpperCase() + use.slice(1).replaceAll('_', ' ')
function BuildingCard({ b }: { b: BuildingInfo }) {
  const models = useStore((s) => s.models), units = useStore((s) => s.settings.units), [address, setAddress] = useState('')
  useEffect(() => {
    const stop = new AbortController()
    setAddress('')
    geocoder.reverse(b.at, stop.signal).then((p) => setAddress(p ? [p.name, p.detail].filter(Boolean).join(', ') : '')).catch(() => {})
    return () => stop.abort()
  }, [b])
  const what = useName(b.use) || KIND_NAME[b.kind]
  const put = (modelId: string) => { const id = crypto.randomUUID(); set((s) => ({ placed: [...s.placed, { id, modelId, at: b.at, fit: true, scale: 1, turn: 0 }], selection: { type: 'model', id } })) }
  return (
    <Card title={b.name ?? what} sub={[b.name && what, address].filter(Boolean).join(', ')}>
      <dl className="facts">
        <div><dt>Height</dt><dd>{b.estimated ? `About ${height(b.height, units)}, estimated` : b.heightKnown ? height(b.height, units) : 'Not recorded'}</dd></div>
        <div><dt>Footprint</dt><dd>{height(b.width, units)} × {height(b.depth, units)}</dd></div>
      </dl>
      {b.origin === 3 ? <p className="fine">Found automatically in satellite pictures. Position and height are measured from space, so they can be a few metres off.</p>
        : b.origin === 2 ? <p className="fine">Placed automatically. Satellites see a built-up block here, but nobody has mapped its houses yet, so this single house is a best guess.</p>
        : b.estimated && <p className="fine">Nobody has recorded this height, so it is judged from the neighbourhood and the building’s size.</p>}
      {models.length > 0 ? <><h3>Replace with your model</h3><div className="list">{models.map((m) => <button key={m.id} className="item" onClick={() => put(m.id)}><Box size={18} /><span><b>{m.name}</b></span></button>)}</div></>
        : <Button onClick={() => set({ panel: 'models', selection: null })}><Box size={17} />Replace with a 3D model</Button>}
      <Actions at={b.at} name={b.name ?? (address.split(',')[0] || what)} />
      <Coordinates at={b.at} />
    </Card>
  )
}

function RouteCard({ r }: { r: Route }) {
  const units = useStore((s) => s.settings.units), [failed, setFailed] = useState(false)
  useEffect(() => {
    if (r.elevation) return
    let live = true
    setFailed(false)
    elevationProfile(r.line).then((elevation) => { if (live) set((s) => ({ routes: s.routes.map((x) => (x.id === r.id ? { ...x, elevation } : x)) })) }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [r])
  const remove = () => { if (confirm(`Delete “${r.name}”?`)) set((s) => ({ routes: s.routes.filter((x) => x.id !== r.id), routeId: null, selection: null })) }
  return (
    <Card title={r.name} sub={r.recordedAt ? new Date(r.recordedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : !r.waypoints.length ? 'Imported track' : r.routed ? 'Follows real paths' : 'Straight lines, not real paths'} onClose={() => set({ selection: null, routeId: null })}>
      <dl className="stats">
        <div><dt>Distance</dt><dd>{distance(r.distance, units)}</dd></div><div><dt>Time</dt><dd>{r.duration ? time(r.duration) : '–'}</dd></div><div><dt>Climb</dt><dd>{r.elevation ? height(climb(r.elevation), units) : '–'}</dd></div>
      </dl>
      {r.elevation ? <Profile heights={r.elevation} distance={distance(r.distance, units)} format={(m) => height(m, units)} /> : <p className="note">{failed ? 'Heights are not available right now' : 'Reading heights…'}</p>}
      <div className="actions">
        {RUNS && <Button kind="go" onClick={() => startRecording(r.sport, r.id)}><Play size={17} fill="currentColor" />Start</Button>}
        <Button onClick={() => fitLine(r.line)}><Bike size={17} />Show all</Button>
        <Button onClick={() => download(`${r.name}.gpx`, toGpx(r), 'application/gpx+xml')}><Download size={17} />GPX</Button>
        <Button onClick={() => download(`${r.name}.geojson`, toGeoJson(r))}><Download size={17} />GeoJSON</Button>
        <Button kind="danger" onClick={remove}><Trash2 size={17} />Delete</Button>
      </div>
    </Card>
  )
}

const NEW = { marker: 'New marker', event: 'New event', group: 'New group run' }
function NewCard({ s }: { s: Extract<Selection, { type: 'new' }> }) {
  const [title, setTitle] = useState(''), [when, setWhen] = useState(''), [color, setColor] = useState(COLORS[0]), [km, setKm] = useState(5)
  const units = useStore((x) => x.settings.units), meet = s.kind !== 'marker'
  const save = () => {
    const id = crypto.randomUUID(), name = title.trim() || { marker: 'My marker', event: 'My event', group: 'Group run' }[s.kind]
    if (s.kind === 'marker') set((x) => ({ pins: [...x.pins, { id, title: name, at: s.at, color }], selection: { type: 'pin', id } }))
    else set((x) => ({ activities: [...x.activities, { id, kind: s.kind as 'event' | 'group', title: name, at: s.at, when: when ? new Date(when).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : undefined, distance: s.kind === 'group' ? km * 1000 : undefined }], selection: { type: 'activity', id } }))
    toast('Saved')
  }
  return (
    <Card title={NEW[s.kind]}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); save() }}>
        <label className="field-label">Name<input autoFocus value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} /></label>
        {meet && <label className="field-label">When<input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>}
        {s.kind === 'group' && <Slider label="Distance" min={1} max={42} step={1} value={km} set={setKm} show={(v) => distance(v * 1000, units)} />}
        {!meet && <div className="swatches" role="radiogroup" aria-label="Colour">{COLORS.map((c) => <button type="button" key={c} role="radio" aria-checked={c === color} aria-label={`Colour ${c}`} style={{ background: c }} onClick={() => setColor(c)} />)}</div>}
        <Button kind="primary">Save</Button>
      </form>
    </Card>
  )
}

export function SelectionCard() {
  const s = useStore((x) => x), sel = s.selection, units = s.settings.units
  if (!sel) return null
  if (sel.type === 'place') return <PlaceCard place={sel.place} />
  if (sel.type === 'building') return <BuildingCard b={sel.building} />
  if (sel.type === 'new') return <NewCard s={sel} key={sel.kind + sel.at} />
  if (sel.type === 'heat') return <Card title={`${sel.count} ${s.heat.source === 'places' ? 'places' : 'activity points'} here`} sub={<>{s.heat.source === 'demo' && <DemoTag />}Within {distance(sel.radius, units)} of where you tapped</>}><Coordinates at={sel.at} /></Card>
  if (sel.type === 'route') { const r = s.routes.find((x) => x.id === sel.id); return r ? <RouteCard r={r} /> : null }
  if (sel.type === 'activity') {
    const a = visibleActivities({ ...s, tab: 'all' }).find((x) => x.id === sel.id)
    return a ? (
      <Card title={a.title} sub={<>{a.demo && <DemoTag />}{[a.when, a.distance && distance(a.distance, units), a.people && a.people > 1 && `${a.people} people`].filter(Boolean).join(', ') || 'No time set'}</>}>
        <span className="bar" style={{ background: SPORT_COLOR[a.kind] }} />
        {a.demo && <p className="note">This is made up, to show how activity looks. The location is a real place.</p>}
        <Actions at={a.at} name={a.title} /><Coordinates at={a.at} />
        {!a.demo && <Button kind="danger" onClick={() => set({ activities: s.activities.filter((x) => x.id !== a.id), selection: null })}><Trash2 size={17} />Delete</Button>}
      </Card>
    ) : null
  }
  if (sel.type === 'pin') {
    const p = s.pins.find((x) => x.id === sel.id)
    const edit = (v: Partial<NonNullable<typeof p>>) => set({ pins: s.pins.map((x) => (x.id === sel.id ? { ...x, ...v } : x)) })
    return p ? (
      <Card title={p.title}>
        <label className="field-label">Name<input value={p.title} maxLength={60} onChange={(e) => edit({ title: e.target.value })} /></label>
        <div className="swatches" role="radiogroup" aria-label="Marker colour">{COLORS.map((c) => <button key={c} role="radio" aria-checked={c === p.color} aria-label={`Colour ${c}`} style={{ background: c }} onClick={() => edit({ color: c })} />)}</div>
        <Coordinates at={p.at} />
        <Button kind="danger" onClick={() => set({ pins: s.pins.filter((x) => x.id !== p.id), selection: null })}><Trash2 size={17} />Delete marker</Button>
      </Card>
    ) : null
  }
  const m = s.placed.find((x) => x.id === sel.id)
  if (!m) return null
  const edit = (v: Partial<typeof m>) => set({ placed: s.placed.map((x) => (x.id === m.id ? { ...x, ...v } : x)) })
  return (
    <Card title={s.models.find((x) => x.id === m.modelId)?.name ?? '3D model'} sub={m.fit ? 'Fitted to this building and turned to the street' : 'Standing on open ground'}>
      <Slider label="Size" min={m.fit ? 0.5 : 0.1} max={m.fit ? 2 : 20} step={0.05} value={m.scale} set={(scale) => edit({ scale })} show={(v) => `${v.toFixed(2)}×`} />
      <Slider label="Turn" min={-180} max={180} step={m.fit ? 90 : 5} value={m.turn} set={(turn) => edit({ turn })} show={(v) => `${v}°`} />
      <Coordinates at={m.at} />
      <Button kind="danger" onClick={() => set({ placed: s.placed.filter((x) => x.id !== m.id), selection: null })}><Trash2 size={17} />{m.fit ? 'Bring the building back' : 'Remove model'}</Button>
    </Card>
  )
}
