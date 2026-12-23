import { WifiOff } from 'lucide-react'
import { Component, lazy, Suspense, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { BottomNav, CreateButton, HINT, locate, MapControls, ModeBar } from '../components/Controls.tsx'
import { TopBar } from '../components/TopBar.tsx'
import { Button } from '../components/ui.tsx'
import { faceNorth, initMap, resetCamera, toggle3D } from '../map/MapController.ts'
import { RUNS } from '../config/features.ts'
import { MODES } from '../map/themes.ts'
import { get, set, setHeat, useStore, type PanelId } from './store.ts'

// Panels are downloaded when they are first opened.
const later = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(() => load().then((m) => ({ default: m[name] })))
const me = () => import('../components/panels/MePanels.tsx')
const PANELS: Record<Exclude<PanelId, null>, ComponentType> = {
  explore: later(() => import('../components/panels/ExplorePanel.tsx'), 'ExplorePanel'), activity: later(() => import('../components/panels/ActivityPanel.tsx'), 'ActivityPanel'),
  quests: later(me, 'QuestsPanel'), profile: later(me, 'ProfilePanel'),
  layers: later(() => import('../components/panels/LayersPanel.tsx'), 'LayersPanel'), studio: later(() => import('../components/panels/StudioPanel.tsx'), 'StudioPanel'),
  heat: later(() => import('../components/panels/HeatPanel.tsx'), 'HeatPanel'), models: later(() => import('../components/panels/ModelsPanel.tsx'), 'ModelsPanel'),
}
const SelectionCard = later(() => import('../components/SelectionCard.tsx'), 'SelectionCard')

function useShortcuts(ready: boolean) {
  useEffect(() => {
    if (!ready) return
    const press = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input, select, textarea')) return
      const panel = (p: PanelId) => set((s) => ({ panel: s.panel === p ? null : p, selection: null }))
      const s = get()
      const keys: Record<string, () => void> = {
        '/': () => document.getElementById('search')?.focus(), n: faceNorth, t: toggle3D, r: resetCamera, l: () => panel('layers'), c: () => panel('studio'), m: () => panel('models'), h: () => setHeat({ on: !s.heat.on }),
        g: () => locate(s.tracking, s.follow), escape: () => set({ panel: null, selection: null, tool: null }),
        ...Object.fromEntries(MODES.map((mode, i) => [String(i + 1), () => set({ mode: mode.id })])),
      }
      const run = keys[e.key.toLowerCase()]
      if (run) { e.preventDefault(); run() }
    }
    addEventListener('keydown', press)
    return () => removeEventListener('keydown', press)
  }, [ready])
}

function Notices() {
  const { toasts, online, tool } = useStore((s) => s)
  return (
    <div className="notices" role="status" aria-live="polite">
      {!online && <div className="toast glass" data-bad><WifiOff size={17} />You are offline. Only places you have already seen will show</div>}
      {tool && <div className="toast glass">{HINT[tool]}<Button onClick={() => set({ tool: null })}>Cancel</Button></div>}
      {toasts.map((t) => <div key={t.id} className="toast glass" data-bad={t.bad || undefined}>{t.text}</div>)}
    </div>
  )
}

class Guard extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError() { return { broken: true } }
  componentDidCatch(e: Error) { console.error(e) }
  render() {
    return this.state.broken
      ? <section className="panel glass"><header><h2>This panel stopped working</h2></header><div className="scroll"><p className="note">The map still works.</p><Button onClick={() => { set({ panel: null, selection: null }); this.setState({ broken: false }) }}>Close it</Button></div></section>
      : this.props.children
  }
}

export function App() {
  const box = useRef<HTMLDivElement>(null), [failure, setFailure] = useState('')
  const panel = useStore((s) => s.panel), selection = useStore((s) => s.selection)
  const [ready, setReady] = useState(false)
  useShortcuts(ready)
  useEffect(() => {
    let stop: (() => void) | undefined, left = false
    // The map library is large; the interface does not wait for it.
    import('maplibre-gl').then((library) => {
      if (left) return
      stop = initMap(box.current!, library)
      setReady(true)
    }).catch((e) => {
      console.error(e)
      setFailure(document.createElement('canvas').getContext('webgl2') ? 'The map could not start. Reload the page to try again.' : 'This browser has no WebGL 2, which the map needs. Turn on hardware acceleration in the browser settings, or use a current version of Chrome, Edge, Firefox or Safari.')
    })
    return () => { left = true; stop?.() }
  }, [])
  const Panel = panel && PANELS[panel]
  return (
    <div className="app" data-open={!!(Panel || selection) || undefined}>
      <div ref={box} className="map" />
      {failure ? <div className="failure" role="alert"><h1>The map cannot be shown</h1><p>{failure}</p></div> : (
        <div className="ui" inert={!ready}>
          <TopBar />
          <Guard><Suspense>{selection ? <SelectionCard /> : Panel && <Panel />}</Suspense></Guard>
          <MapControls />
          {RUNS ? <BottomNav /> : <ModeBar />}
          <CreateButton />
          <Notices />
        </div>
      )}
    </div>
  )
}
