/** Three.js drawn inside MapLibre's own scene, sharing its camera, depth buffer and WebGL context. */
import { DETAIL_ZOOM } from '../config/features.ts'
import {
  AmbientLight, BufferAttribute, DepthTexture, InstancedBufferAttribute, LessEqualCompare, LinearFilter, OrthographicCamera, UnsignedIntType, WebGLRenderTarget, BufferGeometry, ConeGeometry, DirectionalLight, Group,
  InstancedMesh, LinearMipmapLinearFilter, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, PerspectiveCamera, Scene, Sphere,
  SphereGeometry, Texture, Vector3, Vector4, WebGLRenderer, type Material, type ShaderMaterial,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibre } from 'maplibre-gl'
import { latFromY, lineLength, lngFromX, mercPerMetre, mercX, mercY, metresBetween, pointAlong } from '../geographic/coords.ts'
import type { BuildingInfo, Kind, LngLat, Pin, PlacedModel, RoofStyle } from '../types/index.ts'
import { CHUNK, KINDS, SPLIT, STRIDE } from './buildingGeometry.ts'
import type { DetectRequest } from './detect.worker.ts'
import { TREE, TREE_STRIDE, type Label, type PhotoResult, type Shape, type TileRequest, type TileResult } from './buildings.worker.ts'
import { GRID, type Floor } from './floor.ts'
import { CAR_BLOCKS, groundMaterials, makeGround, seaTime, type GroundTile } from './ground.ts'
import { buildingMaterials, shadowMaterial, sunMaterial, sunPlaces, sunUniforms, uniforms } from './materials.ts'
import { forgetModels, getModel, type UnitModel } from './models.ts'
import { dressGrove, GROVE_REACH, models, plainGrove, plantGroves, treeMaterial, treeSun, type Grove } from './trees.ts'

const Z = 14

export interface ThreeOptions {
  /** Realistic ground instead of the drawn map; `waves` lets the sea move. */
  floor: boolean; waves: boolean
  buildings: boolean; trees: boolean; shadows: boolean; models: boolean
  estimate: boolean; extra: string | undefined; detected: string | undefined; roofs: string | undefined; usual: string; canopy: string; roofStyle: RoofStyle; night: false | 'neutral' | 'blue'; tint: string; tintStrength: number; opacity: number
  imagery: { tiles: string; maxzoom: number; bounds?: number[] } | null
  placed: PlacedModel[]; byKind: Partial<Record<Kind, string>>; keepShape: boolean
  pins: Pin[]; route: { line: LngLat[]; color: string } | null
  maxTiles: number; maxRatio: number; sharpPhotos: boolean; adaptive: boolean; still: boolean
}

interface Tile {
  key: string; x: number; y: number; group: Group; size: number; metre: number
  data: Float32Array; labels: Map<number, Label>; elev: Float32Array; attr: BufferAttribute; fineAttr: BufferAttribute; blocks: Block[]; material: ShaderMaterial; fineMaterial: ShaderMaterial; born: number; groves: Grove[]
  ground: GroundTile | null; models: InstancedMesh[]; sharp: boolean; rich: boolean; revision: number
}
/** One square of a tile: its buildings, their shadows, and the detail that only shows up close. */
interface Block { x: number; z: number; tall: number; reach: number; solid: Mesh; shadow: Mesh; fine: Mesh | null }
/** What the sun sees of the surroundings, drawn again only when the view has moved on or something new arrived, as the sun stands still. `into` turns metres around x, y into places in the picture. */
interface Shot { map: WebGLRenderTarget | null; x: number; y: number; k: number; reach: number; at: number; stale: boolean; into: Matrix4 }
const shot = (): Shot => ({ map: null, x: 0, y: 0, k: 1, reach: 0, at: 0, stale: true, into: new Matrix4() })
const step = new Matrix4()
type Want = { revision: number; sharp: boolean; rich: boolean }

/** Adds parts that stay where they are inside a tile. */
const put = (group: Group, ...parts: Mesh[]) => { for (const p of parts) { p.matrixWorld = group.matrixWorld; group.add(p) } }

const pinGeometry = mergeGeometries([new SphereGeometry(5, 24, 16).translate(0, 17, 0), new ConeGeometry(4.3, 15, 24).rotateX(Math.PI).translate(0, 7.5, 0)])

export class ThreeMapLayer implements CustomLayerInterface {
  readonly id = 'three'
  readonly type = 'custom' as const
  readonly renderingMode = '3d' as const

  renderer!: WebGLRenderer
  private map!: MapLibre
  private workers: Worker[] = []
  private detector: Worker | null = null
  private scene = new Scene()
  private camera = new PerspectiveCamera()
  private tiles = new Map<string, Tile>()
  private pending = new Map<string, Want>()
  private nearest = ''
  private failed = new Map<string, number>()
  private revision = 0
  private matrix = new Matrix4()
  private anchor = { x: 0, y: 0, k: 1 }
  private eye = new Vector3()
  private ambient = new AmbientLight('#dfe8f5', 1.7)
  private sun = new DirectionalLight('#fff3dc', 2.4)
  private pins = new Group()
  /** Ground pieces, drawn on their own before routes and buildings. */
  private land = new Scene()
  private sunView = new OrthographicCamera()
  /** The middle of the view up close, and everything around it. */
  private shots = [shot(), shot()]
  private free = new Group()
  private runner = new Group()
  private runnerMaterial = new MeshBasicMaterial({ color: '#2f7bff' })
  private routeLength = 0
  private url = ''
  /** Work cut into small steps, so the map keeps moving while tiles arrive. */
  private jobs: { key: string; run: Generator<void, void>; floor?: Floor }[] = []
  private timer = 0
  /** Roof photos that came before their tile was ready. */
  private early = new Map<string, PhotoResult>()
  private line: MessagePort | null = null
  /** 0 is full detail; rises when this machine cannot keep up. */
  private strain = 0
  private lastFrame = 0
  private slow = 0
  private moved = false
  private calm = 0

  constructor(private options: ThreeOptions, private onReady: (ready: boolean) => void, private onError: (message: string) => void) {}

  onAdd(map: MapLibre, gl: WebGL2RenderingContext) {
    this.map = map
    this.renderer = new WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true, stencil: true })
    this.renderer.autoClear = false
    this.sun.position.copy(uniforms.uSun.value)
    const arrow = new Mesh(new ConeGeometry(4, 11, 20).rotateX(-Math.PI / 2).translate(0, 6, 0), this.runnerMaterial)
    const halo = new Mesh(new SphereGeometry(7.5, 20, 14).translate(0, 6, 0), new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.28 }))
    this.runner.add(arrow, halo)
    this.scene.add(this.ambient, this.sun, this.pins, this.free, this.runner)
    const count = Math.max(1, Math.min(3, (navigator.hardwareConcurrency ?? 4) - 2))
    const detector = this.detector = new Worker(new URL('./detect.worker.ts', import.meta.url), { type: 'module' })
    this.workers = Array.from({ length: count }, () => {
      const w = new Worker(new URL('./buildings.worker.ts', import.meta.url), { type: 'module' })
      w.onmessage = ({ data }: MessageEvent<TileResult | PhotoResult>) => ('photo' in data ? this.receivePhoto(data) : this.receive(data))
      const { port1, port2 } = new MessageChannel()
      detector.postMessage(port1, [port1])
      w.postMessage(port2, [port2])
      return w
    })
    const { port1, port2 } = new MessageChannel()
    detector.postMessage(port1, [port1])
    this.line = port2
    this.applyLook()
    this.fitScreen()
    this.rebuildPins()
    void this.rebuildFree()
  }

  onRemove() {
    clearTimeout(this.timer)
    clearTimeout(this.wave)
    this.jobs = []
    this.workers.forEach((w) => w.terminate())
    this.detector?.terminate()
    for (const t of this.tiles.values()) this.drop(t)
    this.tiles.clear()
    this.pending.clear()
    forgetModels()
    this.scene.traverse((o) => { if (o instanceof Mesh) o.geometry.dispose() })
    this.scene.clear()
    this.land.clear()
    for (const s of this.shots) s.map?.dispose()
    this.renderer.dispose()
  }

  /** Starts loading the houses of a place while the camera is still on its way there. */
  prepare([lng, lat]: LngLat) {
    const o = this.options, n = 2 ** Z, x = Math.floor(mercX(lng) * n), y = Math.floor(mercY(lat) * n)
    if (o.buildings && o.detected) this.line?.postMessage({ id: 0, what: 'buildings', url: o.detected, z: Z, x, y } satisfies DetectRequest)
    if (o.trees) this.line?.postMessage({ id: 0, what: 'trees', url: o.canopy, z: Z, x, y } satisfies DetectRequest)
  }

  private queue(key: string, run: Generator<void, void>, floor?: Floor) {
    this.jobs = this.jobs.filter((j) => j.key !== key)
    this.jobs.push({ key, run, floor })
    this.timer ||= window.setTimeout(this.work)
  }
  private work = () => {
    const end = performance.now() + 5
    while (this.jobs.length && performance.now() < end) {
      const job = this.jobs[0]
      let done = true
      try { done = !!job.run.next().done } catch (e) { console.error(e) }
      if (done) this.jobs = this.jobs.filter((j) => j !== job)
    }
    this.timer = this.jobs.length ? window.setTimeout(this.work) : 0
  }

  /** Sharp phone screens have up to nine times the pixels; past twice the usual nobody sees the difference, but the device feels it. */
  private fitScreen() {
    const ratio = Math.min(devicePixelRatio, this.options.maxRatio, [9, 1.25, 0.85][this.strain])
    if (Math.abs(this.map.getPixelRatio() - ratio) > 0.01) this.map.setPixelRatio(ratio)
  }

  /** Address template of the building tiles, known once the vector source's description has loaded. */
  setSource(url: string) { this.url = url; this.update() }

  setOptions(next: ThreeOptions) {
    const o = this.options
    this.options = next
    if (!this.map) return
    const rebuild = o.floor !== next.floor || o.estimate !== next.estimate || o.extra !== next.extra || o.detected !== next.detected || o.roofStyle !== next.roofStyle || o.placed !== next.placed || o.byKind !== next.byKind || o.trees !== next.trees ||
      o.models !== next.models || o.keepShape !== next.keepShape || o.imagery?.tiles !== next.imagery?.tiles
    if (rebuild) { this.revision++; this.failed.clear() }
    if (o.adaptive !== next.adaptive) this.strain = this.slow = 0
    if (o.pins !== next.pins) this.rebuildPins()
    if (o.placed !== next.placed || o.models !== next.models) void this.rebuildFree()
    this.applyLook()
    this.fitScreen()
    this.update()
    this.map.triggerRepaint()
  }

  private applyLook() {
    const o = this.options
    uniforms.uNight.value = o.night ? 1 : 0
    uniforms.uTint.value.setStyle(o.tint || '#ffffff', '') // '' keeps the colour exactly as picked
    uniforms.uTintMix.value = o.tint ? o.tintStrength : 0
    uniforms.uOpacity.value = o.opacity
    uniforms.uShadow.value = o.night ? 0.34 : o.floor ? 0.46 : o.imagery ? 0.2 : 0.24
    if (o.night) uniforms.uMoon.value.setRGB(...(o.night === 'blue' ? [0.13, 0.16, 0.26] : [0.17, 0.178, 0.2]) as [number, number, number])
    const leaves = treeMaterial.uniforms
    if (o.night) leaves.uColor.value.set(o.night === 'neutral' ? '#a3b0ac' : '#8a9ab4')
    else if (o.floor) leaves.uColor.value.setRGB(1.1, 1.12, 0.92)
    else if (o.imagery) leaves.uColor.value.set('#a9b09a')
    else leaves.uColor.value.setRGB(1.7, 1.8, 1.55) // lighter than the shapes' own colours, to suit a pale map
    this.ambient.intensity = o.night ? 0.5 : 1.7
    this.sun.intensity = o.night ? 0.35 : 2.4
    leaves.uAmbient.value.copy(this.ambient.color).multiplyScalar(this.ambient.intensity)
    leaves.uSunLight.value.copy(this.sun.color).multiplyScalar(this.sun.intensity)
    if (o.route) this.runnerMaterial.color.set(o.route.color)
    this.routeLength = o.route ? lineLength(o.route.line) : 0
  }

  /** Asks for the tiles around the view that are missing or out of date, and lets go of far ones. */
  update() {
    if (!this.map || !this.url) return
    const o = this.options
    if (!o.buildings && !o.trees && !o.models) { this.clearTiles(); return }
    if (this.map.getZoom() < DETAIL_ZOOM - 0.8) { this.onReady(false); return }
    const n = 2 ** Z, c = this.map.getCenter(), b = this.map.getBounds()
    const cx = mercX(c.lng) * n, cy = mercY(c.lat) * n
    const x0 = Math.floor(mercX(b.getWest()) * n), x1 = Math.floor(mercX(b.getEast()) * n)
    const y0 = Math.floor(mercY(b.getNorth()) * n), y1 = Math.floor(mercY(b.getSouth()) * n)
    const want: { x: number; y: number; d: number }[] = []
    for (let x = Math.max(x0, Math.floor(cx) - 5); x <= Math.min(x1, Math.floor(cx) + 5); x++)
      for (let y = Math.max(0, y0, Math.floor(cy) - 5); y <= Math.min(n - 1, y1, Math.floor(cy) + 5); y++)
        want.push({ x, y, d: Math.hypot(x + 0.5 - cx, y + 0.5 - cy) })
    want.sort((a, b) => a.d - b.d)
    want.length = Math.min(want.length, this.strain ? Math.min(o.maxTiles, 6 - this.strain) : o.maxTiles)

    const keep = new Set<string>()
    want.forEach(({ x, y }, i) => {
      const key = `${x}/${y}`
      keep.add(key)
      const sharp = i < 2 && o.sharpPhotos, rich = i < (o.sharpPhotos ? 4 : 1) - this.strain
      if (!i) this.nearest = key
      const have = this.tiles.get(key), wait = this.pending.get(key)
      const fresh = (t?: Want) => t && t.revision === this.revision && (t.sharp || !sharp || !o.imagery) && (t.rich || !rich)
      if (fresh(have) || fresh(wait) || (this.failed.get(key) ?? 0) > 2) return
      this.request(key, x, y, sharp, rich)
    })
    // Keep a few recent tiles so small moves back do not rebuild anything.
    for (const [key, t] of this.tiles) if (!keep.has(key) && this.tiles.size > want.length + 3) { this.drop(t); this.tiles.delete(key) }
    for (const t of this.tiles.values()) t.group.visible = true
    this.report()
  }

  private report() {
    // The plain stand-ins go away as soon as the middle is there. Other tiles rise into view by themselves.
    this.onReady(this.ready && this.options.buildings && this.tiles.has(this.nearest))
  }

  private request(key: string, x: number, y: number, sharp: boolean, rich: boolean) {
    const o = this.options, n = 2 ** Z
    this.pending.set(key, { revision: this.revision, sharp, rich })
    const metre = mercPerMetre(latFromY((y + 0.5) / n))
    const cx = (x + 0.5) / n, cy = (y + 0.5) / n
    const west = lngFromX(x / n), east = lngFromX((x + 1) / n), north = latFromY(y / n), south = latFromY((y + 1) / n)
    const covers = (i: NonNullable<ThreeOptions['imagery']>) => !i.bounds || (west >= i.bounds[0] && south >= i.bounds[1] && east <= i.bounds[2] && north <= i.bounds[3])
    const req: TileRequest = {
      key, z: Z, x, y, revision: this.revision, roofStyle: o.roofStyle, floor: o.floor, trees: o.trees, estimate: o.estimate, extra: o.extra, detected: o.detected, roofs: o.roofs, usual: o.usual, canopy: o.canopy, rich, shown: this.tiles.has(key),
      url: this.url.replace('{z}', String(Z)).replace('{x}', String(((x % n) + n) % n)).replace('{y}', String(y)),
      skipKinds: o.models ? KINDS.flatMap((k, i) => (o.byKind[k] ? [i] : [])) : [],
      skipSpots: o.models ? o.placed.filter((p) => p.fit).map((p) => [(mercX(p.at[0]) - cx) / metre, (mercY(p.at[1]) - cy) / metre] as [number, number]).filter((p) => Math.hypot(...p) < 3000) : [],
      imagery: o.imagery && covers(o.imagery) ? { tiles: o.imagery.tiles, zoom: Math.min(o.imagery.maxzoom, sharp ? 16 : 15) } : undefined,
    }
    if (req.imagery && req.imagery.zoom < Z) req.imagery = undefined
    // The same tile always goes to the same worker, which still has its data.
    this.workers[(x + y * 2) % this.workers.length].postMessage(req)
  }

  private receivePhoto(result: PhotoResult) {
    const { key, revision, photo } = result, t = this.tiles.get(key)
    if (revision === this.revision && t?.revision !== revision && this.pending.has(key)) {
      this.early.get(key)?.photo.close()
      this.early.set(key, result)
      return
    }
    if (!t || revision !== this.revision || t.revision !== revision) { photo.close(); return }
    const texture = new Texture(photo)
    texture.flipY = false
    texture.minFilter = LinearMipmapLinearFilter
    texture.anisotropy = 4
    texture.needsUpdate = true
    this.dropPhoto(t)
    t.material.uniforms.uPhoto.value = texture
    t.material.uniforms.uHasPhoto.value = 1
    this.map.triggerRepaint()
  }
  private dropPhoto(t: Tile) {
    const old = t.material.uniforms.uPhoto.value as Texture | null
    old?.dispose()
    ;(old?.image as ImageBitmap | undefined)?.close()
    t.material.uniforms.uPhoto.value = null
    t.material.uniforms.uHasPhoto.value = 0
  }

  private receive(r: TileResult) {
    if (r.revision !== this.revision || (!this.pending.has(r.key) && !this.tiles.has(r.key))) return // superseded while it was being built
    if (r.error) {
      this.pending.delete(r.key)
      this.failed.set(r.key, (this.failed.get(r.key) ?? 0) + 1)
      this.onError(r.error)
      this.report()
      return
    }
    const key = r.houses ? r.key : `trees ${r.key}`
    // An answer still waiting here is replaced by the newer one, which leaves out a ground that has not changed since.
    r.floor ??= this.jobs.find((j) => j.key === key)?.floor
    this.queue(key, r.houses ? this.assemble(r, r.houses) : this.replant(r), r.floor)
  }

  /** The houses stay as they are; only new trees, and sometimes a new ground, move in. */
  private *replant(r: TileResult): Generator<void, void> {
    const t = this.tiles.get(r.key)
    if (t?.revision !== r.revision) return
    const groves = yield* plantGroves(r.trees, r.size), ground = r.floor ? makeGround(r.floor, r.size) : null
    yield* this.settle(t, true, groves, ground)
    const late = this.tiles.get(r.key) !== t // the tile was replaced or left behind meanwhile
    this.clear(t.group, late ? groves : t.groves, late ? ground : ground && t.ground)
    if (late) return
    t.groves = groves
    t.ground = ground ?? t.ground
    this.furnish(t, !!ground)
  }

  private furnish(t: Tile, ground: boolean) {
    for (const g of t.groves) { g.shadow.renderOrder = -1; put(t.group, g.mesh, g.shadow) }
    if (ground && t.ground) { this.land.add(t.ground.group); put(t.group, ...t.ground.cars.map((c) => c.mesh)) }
    for (const s of this.shots) s.stale = true
    this.map.triggerRepaint()
  }
  private clear(group: Group, groves: Grove[], ground: GroundTile | null) {
    for (const g of groves) { group.remove(g.mesh, g.shadow); g.mesh.dispose(); g.shadow.dispose() }
    if (!ground) return
    this.land.remove(ground.group)
    group.remove(...ground.cars.map((c) => c.mesh))
    ground.dispose()
  }

  private *assemble(r: TileResult, houses: NonNullable<TileResult['houses']>): Generator<void, void> {
    const [x, y] = r.key.split('/').map(Number)
    const group = new Group()
    // Nothing moves inside a tile, so its parts share its position instead of each working out its own in every frame.
    group.updateMatrixWorld = () => { group.updateMatrix(); group.matrixWorld.copy(group.matrix) }
    const { solid: material, fine: fineMaterial } = buildingMaterials(r.size, null)
    // All blocks share one set of vertices; each draws only its own range.
    const share = (shape: Shape) => {
      const elev = new BufferAttribute(new Float32Array(shape.position.length / 3), 1), index = new BufferAttribute(shape.index, 1)
      const set: [string, BufferAttribute][] = [
        ['position', new BufferAttribute(shape.position, 3)], ['uv', new BufferAttribute(shape.uv, 2)], ['aNormal', new BufferAttribute(shape.normal, 4, true)],
        ['aInfo', new BufferAttribute(shape.info, 4)], ['aColor', new BufferAttribute(shape.color, 4, true)], ['aElev', elev],
      ]
      return { elev, range: (start: number, count: number) => {
        const g = new BufferGeometry()
        for (const [name, value] of set) g.setAttribute(name, value)
        g.setIndex(index)
        g.setDrawRange(start, count)
        g.boundingSphere = new Sphere()
        return g
      } }
    }
    const solid = share(houses.solid), fine = share(houses.fine), blocks: Block[] = []
    for (let i = 0; i < houses.chunks.length; i += CHUNK) {
      const [start, count, fineStart, fineCount, bx, bz, tall] = houses.chunks.subarray(i, i + CHUNK)
      if (!count) continue
      const g = solid.range(start, count)
      const block: Block = { x: bx, z: bz, tall, reach: (r.size / SPLIT) * 0.75 + 40, solid: new Mesh(g, material), shadow: new Mesh(g, shadowMaterial), fine: fineCount ? new Mesh(fine.range(fineStart, fineCount), fineMaterial) : null }
      block.shadow.renderOrder = -1
      block.shadow.onBeforeRender = () => { shadowMaterial.uniforms.uGrow.value = material.uniforms.uGrow.value; shadowMaterial.uniformsNeedUpdate = true }
      put(group, block.shadow, block.solid)
      if (block.fine) put(group, block.fine)
      blocks.push(block)
    }
    const groves = yield* plantGroves(r.trees, r.size)
    const tile: Tile = {
      key: r.key, x, y, group, size: r.size, metre: 1 / 2 ** Z / r.size, data: houses.buildings, labels: houses.labels,
      elev: new Float32Array(houses.buildings.length / STRIDE), attr: solid.elev, fineAttr: fine.elev, blocks, material, fineMaterial, born: 0,
      groves, ground: r.floor ? makeGround(r.floor, r.size) : null, models: [], sharp: false, rich: false, revision: r.revision,
    }
    yield* this.settle(tile, true)
    const wait = this.pending.get(r.key), old = this.tiles.get(r.key)
    if (r.revision !== this.revision || (!wait && !old)) { this.drop(tile); return }
    this.pending.delete(r.key)
    tile.sharp = wait?.sharp ?? old!.sharp
    tile.rich = wait?.rich ?? old!.rich
    if (old) {
      // A better version of a tile takes over the photo of the one it replaces.
      if (this.options.imagery) for (const name of ['uPhoto', 'uHasPhoto']) { material.uniforms[name].value = old.material.uniforms[name].value; old.material.uniforms[name].value = null }
      this.drop(old)
    } else if (!this.options.still) tile.born = performance.now()
    this.tiles.set(r.key, tile)
    this.scene.add(group)
    this.furnish(tile, true)
    const photo = this.early.get(r.key)
    if (photo) { this.early.delete(r.key); this.receivePhoto(photo) }
    void this.fillModels(tile)
    this.report()
  }

  private ground(at: LngLat) { return this.map.queryTerrainElevation(at) ?? 0 }

  /** Puts buildings and trees on the terrain; called again whenever sharper terrain arrives. */
  private *settle(t: Tile, force = false, groves = t.groves, ground = t.ground): Generator<void, void> {
    const n = 2 ** Z, cx = (t.x + 0.5) / n, cy = (t.y + 0.5) / n
    const terrain = (x: number, z: number) => this.ground([lngFromX(cx + x * t.metre), latFromY(cy + z * t.metre)])
    // Everything stands on the ground that is drawn, which is a little smoother than the terrain.
    const height = ground?.at ?? terrain
    let changed = false
    if (ground) {
      const { heights } = ground, side = GRID + 1
      for (let i = 0; i < heights.length; i++) {
        if (i % 400 === 399) yield
        heights[i] = terrain(((i % side) / GRID - 0.5) * t.size, (Math.floor(i / side) / GRID - 0.5) * t.size)
      }
      ground.settle()
    }
    for (let i = 0; i < t.elev.length; i++) {
      if (i % 400 === 399) yield
      const o = i * STRIDE, e = height(t.data[o], t.data[o + 1])
      if (Math.abs(e - t.elev[i]) < 0.05) continue
      t.elev[i] = e
      changed = true
      ;(t.attr.array as Float32Array).fill(e, t.data[o + 9], t.data[o + 9] + t.data[o + 10])
      ;(t.fineAttr.array as Float32Array).fill(e, t.data[o + 14], t.data[o + 14] + t.data[o + 15])
    }
    if (changed) t.attr.needsUpdate = t.fineAttr.needsUpdate = true
    if (changed || force) {
      for (const b of t.blocks) {
        // Loose enough for hills and for shadows that reach past the block.
        const r = Math.hypot(b.reach + b.tall, b.tall / 2 + b.reach * 0.3), y = height(b.x, b.z) + b.tall / 2
        b.solid.geometry.boundingSphere!.set(new Vector3(b.x, y, b.z), r)
        b.fine?.geometry.boundingSphere!.set(new Vector3(b.x, y, b.z), r)
      }
    }
    // Forests can lie in tiles without a single building, so trees look for changed ground themselves.
    const o = new Object3D()
    for (const g of groves) {
      let low = Infinity, high = -Infinity
      const first = height(g.rows[0], g.rows[1]) - 0.2
      if (g.kind === TREE.palm && first > 1400) g.kind = TREE.leafy // too high and cold for palms
      if (!force && !changed && Math.abs(first - g.mesh.instanceMatrix.array[13]) < 0.05) continue
      for (let i = 0; i < g.rows.length / TREE_STRIDE; i++) {
        if (i % 400 === 399) yield
        const [x, z, s, r] = g.rows.subarray(i * TREE_STRIDE, i * TREE_STRIDE + TREE_STRIDE)
        const y = height(x, z) - 0.2
        low = Math.min(low, y); high = Math.max(high, y)
        o.position.set(x, y, z)
        o.scale.set(s, s * (0.85 + r * 0.4), s)
        o.rotation.y = r * 6.28
        o.updateMatrix()
        g.mesh.setMatrixAt(i, o.matrix)
      }
      g.mesh.instanceMatrix.needsUpdate = true
      g.mesh.boundingSphere = new Sphere(new Vector3(g.x, (low + high) / 2 + 8, g.z), Math.hypot(t.size * GROVE_REACH, (high - low) / 2 + 14))
      g.shadow.boundingSphere = new Sphere(g.mesh.boundingSphere.center, g.mesh.boundingSphere.radius + 30) // room for the shadow beside the tree
    }
    if (changed) for (const s of this.shots) s.stale = true
    if (changed && t.models.length) void this.fillModels(t)
    this.map.triggerRepaint()
  }

  settleAll() {
    if (!this.map) return // terrain can load before this layer is attached
    for (const t of this.tiles.values()) this.queue(`ground ${t.key}`, this.settle(t))
    this.rebuildPins()
    void this.rebuildFree()
    this.map.triggerRepaint()
  }

  /** Stands a custom model on every building it replaces, stretched to that building's own footprint and height. */
  private async fillModels(t: Tile) {
    const o = this.options, jobs = new Map<string, number[]>()
    if (o.models) for (let i = 0; i < t.elev.length; i++) {
      const at = i * STRIDE
      if (!(t.data[at + 12] & 1)) continue
      const here = this.placeOf(t, i)
      const single = o.placed.find((p) => p.fit && metresBetween(p.at, here) < 2)
      const id = single?.modelId ?? o.byKind[KINDS[t.data[at + 8]]]
      if (id) jobs.set(id, [...(jobs.get(id) ?? []), i])
    }
    const revision = t.revision
    const made: InstancedMesh[] = []
    for (const [id, list] of jobs) {
      let model: UnitModel
      try { model = await getModel(id, this.renderer) } catch (e) { this.onError((e as Error).message); continue }
      const o3 = new Object3D()
      for (const part of model.parts) {
        const mesh = new InstancedMesh(part.geometry, part.material as Material, list.length)
        mesh.frustumCulled = false
        list.forEach((b, i) => {
          const d = t.data.subarray(b * STRIDE, b * STRIDE + STRIDE)
          const single = o.placed.find((p) => p.fit && metresBetween(p.at, this.placeOf(t, b)) < 2)
          o3.position.set(d[0], t.elev[b], d[1])
          o3.rotation.y = Math.atan2(d[2], d[3]) + ((single?.turn ?? 0) * Math.PI) / 180
          const quarter = Math.abs(Math.round((single?.turn ?? 0) / 90)) % 2 === 1
          const w = quarter ? d[5] : d[4], depth = quarter ? d[4] : d[5], s = single?.scale ?? 1
          if (o.keepShape) {
            const k = Math.min(w / model.size[0], depth / model.size[2]) * s
            o3.scale.set(model.size[0] * k, model.size[1] * k, model.size[2] * k)
          } else o3.scale.set(w * s, d[6] * s, depth * s)
          o3.updateMatrix()
          mesh.setMatrixAt(i, o3.matrix)
        })
        made.push(mesh)
      }
    }
    if (this.tiles.get(t.key) !== t || t.revision !== revision) return
    for (const m of t.models) { t.group.remove(m); m.dispose() }
    t.models = made
    put(t.group, ...made)
    this.map.triggerRepaint()
  }

  private placeOf(t: Tile, i: number): LngLat {
    const n = 2 ** Z
    return [lngFromX((t.x + 0.5) / n + t.data[i * STRIDE] * t.metre), latFromY((t.y + 0.5) / n + t.data[i * STRIDE + 1] * t.metre)]
  }

  private drop(t: Tile) {
    this.scene.remove(t.group)
    this.clear(t.group, t.groves, t.ground)
    for (const m of t.models) m.dispose()
    this.dropPhoto(t)
    for (const b of t.blocks) { b.solid.geometry.dispose(); b.fine?.geometry.dispose() }
    t.material.dispose()
    t.fineMaterial.dispose()
  }

  private clearTiles() {
    this.jobs = []
    for (const p of this.early.values()) p.photo.close()
    this.early.clear()
    for (const t of this.tiles.values()) this.drop(t)
    this.tiles.clear()
    this.pending.clear()
    this.onReady(false)
    this.map.triggerRepaint()
  }

  private rebuildPins() {
    for (const m of this.pins.children) ((m as Mesh).material as Material).dispose()
    this.pins.clear()
    for (const p of this.options.pins) {
      const m = new Mesh(pinGeometry, new MeshLambertMaterial({ color: p.color, emissive: p.color, emissiveIntensity: 0.25 }))
      m.userData = { at: p.at, elev: this.ground(p.at) }
      this.pins.add(m)
    }
  }

  /** Models standing on open ground, at their own size times the chosen scale. */
  private async rebuildFree() {
    const list = this.options.models ? this.options.placed.filter((p) => !p.fit) : []
    const groups: Group[] = []
    for (const p of list) {
      try {
        const model = await getModel(p.modelId, this.renderer)
        const g = new Group()
        for (const part of model.parts) { const m = new Mesh(part.geometry, part.material); m.frustumCulled = false; g.add(m) }
        g.userData = { at: p.at, elev: this.ground(p.at), size: model.size.map((s) => s * p.scale), turn: (p.turn * Math.PI) / 180 }
        groups.push(g)
      } catch (e) { this.onError((e as Error).message) }
    }
    this.free.clear()
    if (groups.length) this.free.add(...groups)
    this.map.triggerRepaint()
  }

  /** Map coordinates to metres around the current anchor. */
  private toLocal(at: LngLat, y: number, out: Vector3) {
    return out.set((mercX(at[0]) - this.anchor.x) / this.anchor.k, y, (mercY(at[1]) - this.anchor.y) / this.anchor.k)
  }

  /** Points the camera where MapLibre's is. False from far away: the globe is curved then and nothing here is bigger than a pixel, so MapLibre draws it alone. */
  private aim(args: CustomRenderMethodInput) {
    if (args.defaultProjectionData.projectionTransition > 0 || this.map.getZoom() < 12) return false
    const c = this.map.getCenter()
    const k = mercPerMetre(c.lat)
    this.anchor = { x: mercX(c.lng), y: mercY(c.lat), k }
    const local = new Matrix4().set(k, 0, 0, this.anchor.x, 0, 0, k, this.anchor.y, 0, k, 0, 0, 0, 0, 0, 1)
    this.matrix.fromArray(args.defaultProjectionData.mainMatrix as unknown as number[]).multiply(local)
    this.camera.projectionMatrix.copy(this.matrix)
    this.camera.projectionMatrixInverse.copy(this.matrix).invert()
    // The eye is the one point that a perspective matrix sends to nowhere.
    const e = new Vector4(0, 0, 1, 0).applyMatrix4(this.camera.projectionMatrixInverse)
    this.eye.set(e.x / e.w, e.y / e.w, e.z / e.w)
    return true
  }

  /** The ground goes under routes and heat, so it is drawn in its own turn. */
  renderGround(gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
    const o = this.options
    if (!this.ready || !o.floor || this.map.getZoom() < DETAIL_ZOOM || !this.land.children.length || !this.aim(args)) return
    const n = 2 ** Z, { k } = this.anchor
    let sea = false
    for (const t of this.tiles.values()) if (t.ground) {
      const s = t.metre / k, p = t.ground.group.position.set(((t.x + 0.5) / n - this.anchor.x) / k, 0, ((t.y + 0.5) / n - this.anchor.y) / k)
      t.ground.group.scale.set(s, 1, s)
      t.ground.eye.set((this.eye.x - p.x) / s, this.eye.y, (this.eye.z - p.z) / s)
      this.inShots(t, t.ground.sun)
      t.ground.fade.value = Math.min(1, (performance.now() - t.born) / 500)
      if (t.ground.fade.value < 1) this.map.triggerRepaint()
      sea ||= t.ground.sea && Math.abs(p.x) < t.size && Math.abs(p.z) < t.size
    }
    // Half speed is enough for water, and leaves the device room to rest.
    if (sea && o.waves && !this.strain) {
      seaTime.value = (performance.now() / 1000) % 1000
      this.wave ||= window.setTimeout(() => { this.wave = 0; if (!document.hidden) this.map.triggerRepaint() }, 50)
    }
    this.renderer.resetState()
    // The ground sorts itself out; the coarser terrain below would poke through.
    gl.depthMask(true)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    this.renderer.render(this.land, this.camera)
    this.renderer.resetState()
  }
  private wave = 0

  /** Tells the materials of a tile where it lies in the sun's pictures. */
  private inShots(t: Tile, to: ReturnType<typeof sunPlaces>) {
    const n = 2 ** Z
    this.shots.forEach((s, i) => {
      const scale = t.metre / s.k
      step.set(scale, 0, 0, ((t.x + 0.5) / n - s.x) / s.k, 0, 1, 0, 0, 0, 0, scale, ((t.y + 0.5) / n - s.y) / s.k, 0, 0, 0, 1)
      ;(i ? to.uFarAt : to.uSunAt).value.multiplyMatrices(s.into, step)
    })
  }

  private ready = false
  /** Holds on to one material of each kind, which keeps its program in memory even while no tile uses it. */
  private kept: Group | null = null
  /** Graphics drivers can need seconds to build the programs on a first visit, so that happens in the background while the first map data is still on its way. */
  private async warmUp() {
    // A program also depends on whether a shape brings positions and normals.
    const g = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(3), 3)), { solid, fine } = buildingMaterials(1, null)
    const group = (...parts: Mesh[]) => { const all = new Group(); all.add(...parts); this.kept!.add(all); return all }
    const many = (m: ShaderMaterial) => { const i = new InstancedMesh(models[2][0], m, 1); i.instanceColor = new InstancedBufferAttribute(new Float32Array(3), 3); return i }
    this.kept = new Group()
    const jobs = [
      this.renderer.compileAsync(group(new Mesh(g, solid), new Mesh(g, fine), many(treeMaterial)), this.camera, this.scene),
      this.renderer.compileAsync(group(...groundMaterials({}).map((m, i) => new Mesh(i ? new BufferGeometry() : g, m))), this.camera, this.land),
    ]
    // Programs for a picture in memory differ from those for the screen.
    const small = new WebGLRenderTarget(1, 1)
    this.renderer.setRenderTarget(small)
    jobs.push(this.renderer.compileAsync(group(new Mesh(g, sunMaterial), many(sunMaterial)), this.camera, this.scene))
    this.renderer.setRenderTarget(null)
    this.renderer.resetState()
    small.dispose()
    await Promise.all(jobs)
    this.ready = true
    if (!this.options.still) for (const t of this.tiles.values()) t.born = performance.now()
    this.report()
    this.map.triggerRepaint()
  }

  /** Runs before MapLibre starts on the picture, the one moment when drawing somewhere else is allowed. */
  prerender() {
    if (!this.kept) void this.warmUp()
    if (!this.ready) return
    const o = this.options, on = o.buildings && o.shadows && !o.night && this.strain < 2 && this.map.getZoom() >= DETAIL_ZOOM && this.tiles.size > 0
    if (on) {
      const reach = Math.max(260, Math.min(1500, 560 * 2 ** (17 - this.map.getZoom())))
      this.takeShot(0, reach, 400)
      this.takeShot(1, reach * 4, 1500)
    }
    sunUniforms.uSunOn.value = on ? 1 : 0
  }
  private takeShot(which: number, reach: number, every: number) {
    const o = this.options, old = this.shots[which], c = this.map.getCenter(), k = mercPerMetre(c.lat), x = mercX(c.lng), y = mercY(c.lat)
    const moved = Math.hypot(x - old.x, y - old.y) / k > reach * 0.22 || Math.abs(Math.log2(reach / (old.reach || 1))) > 0.6
    if (old.map && !moved && !(old.stale && performance.now() - old.at > every)) { if (old.stale) this.map.triggerRepaint(); return }
    const dots = o.sharpPhotos ? 2048 : 1024
    if (!old.map) {
      const depth = new DepthTexture(dots, dots, UnsignedIntType)
      depth.compareFunction = LessEqualCompare
      depth.minFilter = depth.magFilter = LinearFilter
      old.map = new WebGLRenderTarget(dots, dots, { depthTexture: depth })
      sunUniforms[which ? 'uFarMap' : 'uSunMap'].value = depth
    }
    Object.assign(old, { x, y, k, reach, at: performance.now(), stale: false })
    sunUniforms.uStep.value.setComponent(which, (reach * 2) / dots)
    sunUniforms.uSoft.value = 0.6 / dots
    const n = 2 ** Z, base = this.ground([c.lng, c.lat]), v = this.sunView
    v.left = v.bottom = -reach; v.right = v.top = reach; v.near = 0; v.far = 12000
    v.position.copy(uniforms.uSun.value).multiplyScalar(6000).add(new Vector3(0, base, 0))
    v.lookAt(0, base, 0)
    v.updateProjectionMatrix()
    v.updateMatrixWorld()
    old.into.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(v.projectionMatrix).multiply(v.matrixWorldInverse)
    const others = [this.pins, this.free, this.runner]
    for (const g of others) g.visible = false
    for (const t of this.tiles.values()) {
      const s = t.metre / k
      t.group.visible = true
      t.group.position.set(((t.x + 0.5) / n - x) / k, 0, ((t.y + 0.5) / n - y) / k)
      t.group.scale.set(s, 1, s)
      for (const c of t.ground?.cars ?? []) c.mesh.visible = false
      for (const m of t.models) m.visible = false
      for (const b of t.blocks) { b.shadow.visible = false; b.solid.visible = true; if (b.fine) b.fine.visible = false }
      // From far away the shadows of single trees are smaller than a dot.
      for (const g of t.groves) { g.shadow.visible = false; g.mesh.visible = o.trees && !which; plainGrove(g) }
    }
    this.renderer.resetState()
    this.scene.overrideMaterial = sunMaterial
    this.renderer.setRenderTarget(old.map)
    this.renderer.clear()
    this.renderer.render(this.scene, v)
    this.renderer.setRenderTarget(null)
    this.scene.overrideMaterial = null
    this.renderer.resetState()
    for (const g of others) g.visible = true
    for (const t of this.tiles.values()) for (const m of t.models) m.visible = true
  }

  render(gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
    if (!this.ready || !this.aim(args)) return
    const o = this.options, c = this.map.getCenter(), { k } = this.anchor
    this.watchSpeed()
    const n = 2 ** Z, near = this.map.getZoom() >= DETAIL_ZOOM, base = this.ground([c.lng, c.lat])
    // The lifelike ground shows the sun's shadows by itself; the drawn map and photos get them laid on top.
    const flat = o.shadows && !o.floor && this.strain < 2
    const from = this.shots[0], ratio = k / from.k
    treeSun.value.copy(from.into).multiply(step.set(ratio, 0, 0, (this.anchor.x - from.x) / from.k, 0, 1, 0, 0, 0, 0, ratio, (this.anchor.y - from.y) / from.k, 0, 0, 0, 1))
    for (const t of this.tiles.values()) {
      t.group.visible = near
      if (!near) continue
      const s = t.metre / k
      t.group.position.set(((t.x + 0.5) / n - this.anchor.x) / k, 0, ((t.y + 0.5) / n - this.anchor.y) / k)
      t.group.scale.set(s, 1, s)
      const p = t.group.position, grow = Math.min(1, (performance.now() - t.born) / 700)
      if (grow < 1) this.map.triggerRepaint()
      t.material.uniforms.uGrow.value = 1 - (1 - grow) ** 3
      ;(t.material.uniforms.uEye.value as Vector3).set((this.eye.x - p.x) / s, this.eye.y, (this.eye.z - p.z) / s)
      this.inShots(t, t.material.uniforms as unknown as ReturnType<typeof sunPlaces>)
      for (const c of t.ground?.cars ?? []) c.mesh.visible = o.floor && (o.buildings || !c.above) && Math.hypot(c.x * s + p.x - this.eye.x, c.z * s + p.z - this.eye.z, this.eye.y - base) - (t.size / CAR_BLOCKS) * 0.71 < 900 / (1 + this.strain * 2)
      // Shadows, trees and fine detail are only worth drawing close to the viewer.
      for (const b of t.blocks) {
        const away = Math.hypot(b.x * s + p.x - this.eye.x, b.z * s + p.z - this.eye.z, this.eye.y - base) - b.reach
        b.solid.visible = o.buildings
        // Nearest first, so walls hidden behind others are never shaded.
        b.solid.renderOrder = away
        if (b.fine) b.fine.renderOrder = away + 1
        b.shadow.visible = flat && o.buildings && away < 1300
        if (b.fine) b.fine.visible = o.buildings && away < 480 / (1 + this.strain)
      }
      for (const g of t.groves) {
        const away = Math.hypot(g.x * s + p.x - this.eye.x, g.z * s + p.z - this.eye.z, this.eye.y - base) - t.size * GROVE_REACH
        g.mesh.visible = o.trees && away < (this.strain ? 1800 : 4200)
        g.shadow.visible = flat && g.mesh.visible && away < 700
        dressGrove(g, away, this.strain)
      }
    }
    const seconds = performance.now() / 1000
    const pixel = (40075016.7 * Math.cos((c.lat * Math.PI) / 180)) / 2 ** (this.map.getZoom() + 9)
    for (const pin of this.pins.children) {
      this.toLocal(pin.userData.at, pin.userData.elev, pin.position)
      pin.scale.setScalar(pixel * 2)
    }
    for (const g of this.free.children) {
      this.toLocal(g.userData.at, g.userData.elev, g.position)
      g.scale.set(...(g.userData.size as [number, number, number]))
      g.rotation.y = g.userData.turn
    }
    this.runner.visible = !!o.route && this.routeLength > 0
    if (o.route && this.routeLength > 0) {
      const lap = Math.min(60, Math.max(14, this.routeLength / 120))
      const at = pointAlong(o.route.line, ((seconds % lap) / lap) * this.routeLength)
      this.toLocal(at.point, this.ground(at.point), this.runner.position)
      this.runner.rotation.y = at.heading
      this.runner.scale.setScalar(pixel * 1.7)
    }

    this.renderer.resetState()
    gl.stencilMask(0xff)
    gl.clearStencil(0)
    gl.clear(gl.STENCIL_BUFFER_BIT)
    this.renderer.render(this.scene, this.camera)
    this.renderer.resetState()
    // Lets the faint copy of the route that MapLibre draws next show through the buildings.
    gl.depthMask(true)
    gl.clear(gl.DEPTH_BUFFER_BIT)
  }

  /** Drops a level of detail after about a second of slow frames. It never climbs back by itself, so it cannot flicker. */
  private watchSpeed() {
    const now = performance.now(), ms = now - this.lastFrame
    this.lastFrame = now
    const moved = this.moved
    this.moved = this.map.isMoving()
    // Long gaps mean the map was resting, and building new tiles is slow for a moment on any machine.
    // shortcut: a phone limited to 30 pictures a second to save battery also counts as slow; compare with an empty frame if that ever matters.
    // The first pictures after loading stutter on any machine.
    if (this.pending.size || this.jobs.length) this.calm = now + 1500
    if (!this.options.adaptive || now < this.calm || (ms > 250 && !(moved && this.moved)) || this.strain > 1) return
    this.slow = Math.max(0, this.slow + (ms > 90 ? 3 : ms > 28 ? 1 : -1))
    if (this.slow < 30) return
    this.slow = 0
    this.strain++
    // Not in the middle of drawing: this resizes the picture.
    setTimeout(() => { this.fitScreen(); this.update() })
  }

  /** The building under a screen point: a ray against every building's box, nearest one wins. */
  pick(px: number, py: number): BuildingInfo | null {
    if (!this.options.buildings || this.map.getZoom() < DETAIL_ZOOM) return null
    const el = this.map.getCanvas()
    const x = (px / el.clientWidth) * 2 - 1, y = 1 - (py / el.clientHeight) * 2
    const inv = new Matrix4().copy(this.matrix).invert()
    const from = new Vector4(x, y, -1, 1).applyMatrix4(inv), to = new Vector4(x, y, 1, 1).applyMatrix4(inv)
    const a = new Vector3(from.x, from.y, from.z).divideScalar(from.w)
    const dir = new Vector3(to.x, to.y, to.z).divideScalar(to.w).sub(a).normalize()
    let best = Infinity, hit: [Tile, number] | null = null
    for (const t of this.tiles.values()) {
      if (!t.group.visible) continue
      const s = t.group.scale.x, ox = (a.x - t.group.position.x) / s, oz = (a.z - t.group.position.z) / s
      for (let i = 0; i < t.elev.length; i++) {
        const o = i * STRIDE, d = t.data
        const fx = d[o + 2], fz = d[o + 3], rx = ox - d[o], rz = oz - d[o + 1], ry = a.y - t.elev[i]
        // Front/side axes of the box
        const start = [rx * -fz + rz * fx, ry, rx * fx + rz * fz]
        const step = [(dir.x / s) * -fz + (dir.z / s) * fx, dir.y, (dir.x / s) * fx + (dir.z / s) * fz]
        const lo = [-d[o + 4] / 2, d[o + 7], -d[o + 5] / 2], hi = [d[o + 4] / 2, d[o + 6], d[o + 5] / 2]
        let t0 = 0, t1 = best
        for (let k = 0; k < 3 && t0 <= t1; k++) {
          const p = (lo[k] - start[k]) / step[k], q = (hi[k] - start[k]) / step[k]
          t0 = Math.max(t0, Math.min(p, q))
          t1 = Math.min(t1, Math.max(p, q))
        }
        if (t0 <= t1 && t0 < best) { best = t0; hit = [t, i] }
      }
    }
    if (!hit) return null
    const [t, i] = hit, d = t.data.subarray(i * STRIDE, i * STRIDE + STRIDE)
    return { at: this.placeOf(t, i), kind: KINDS[d[8]], width: d[4], depth: d[5], height: d[6], minHeight: d[7], area: d[11], ...t.labels.get(i), estimated: d[13] > 0, origin: d[13], heightKnown: !d[13] && d[6] !== 5 }
  }

  stats() {
    let buildings = 0, trees = 0
    for (const t of this.tiles.values()) { buildings += t.elev.length; for (const g of t.groves) trees += g.rows.length / TREE_STRIDE }
    return { strain: this.strain, tiles: this.tiles.size, pending: this.pending.size, buildings, trees, triangles: this.renderer.info.render.triangles }
  }
}
