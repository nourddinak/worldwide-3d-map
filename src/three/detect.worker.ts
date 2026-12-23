/**
 * Reads open worldwide datasets, a small piece at a time: buildings and tree heights that image recognition found in satellite pictures, and map tiles out of big files.
 * One worker serves every tile, so pieces shared by neighbours are loaded only once.
 */
import { fromUrl, type GeoTIFF } from 'geotiff'
import { parquetMetadataAsync, parquetReadObjects, type AsyncBuffer, type FileMetaData } from 'hyparquet'
import { compressors } from 'hyparquet-compressors'
import { PMTiles } from 'pmtiles'
import { HEIGHT_DOTS, latFromY, lngFromX, mercX, mercY, mollweide, ROOF_DOTS } from '../geographic/coords.ts'
import { pickTrees } from './canopy.ts'

export interface DetectRequest { id: number; what: 'buildings' | 'trees' | 'tile' | 'roofs' | 'heights'; url: string; z: number; x: number; y: number }
/**
 * Buildings: for each its height, its number of corners, then the corners in tile units (0 to 4096).
 * Trees: x and y in tile units and the height in metres. Roofs and heights: squares of numbers from north-west to south-east, the percentage under a roof and the usual height in metres. A tile comes as it is, empty where the file has none. Nothing at all when the source has no data here or did not answer.
 */
export interface DetectReply { id: number; data?: Float32Array | Uint8Array }

const EXTENT = 4096, MAX_TREES = 20000

/** Keeps the newest few results; a failed one is forgotten so it can be tried again. */
function remember<T>(size: number) {
  const kept = new Map<string, Promise<T>>()
  const get = (key: string, make: () => Promise<T>) => {
    const hit = kept.get(key) ?? make()
    kept.delete(key)
    kept.set(key, hit)
    hit.catch(() => { if (kept.get(key) === hit) kept.delete(key) })
    if (kept.size > size) kept.delete(kept.keys().next().value!)
    return hit
  }
  return Object.assign(get, { forget: (key: string) => { kept.delete(key) } })
}

const DAY = 86400000
const store = globalThis.caches?.open('found-1').catch(() => undefined) // raise the number when the stored form changes
/** Keeps results on this device, so a place seen before needs no download. */
async function saved(key: string, make: () => Promise<Response>) {
  const kept = await store, name = `https://saved/${encodeURIComponent(key)}`
  const hit = await kept?.match(name).catch(() => undefined)
  if (hit && Date.now() - Number(hit.headers.get('x-saved')) < 30 * DAY) return hit
  const made = await make()
  if (kept) {
    made.headers.set('x-saved', String(Date.now()))
    void kept.put(name, made.clone()).catch(() => undefined) // a full disk only costs speed
  }
  return made
}
const forget = async (key: string) => { await (await store)?.delete(`https://saved/${encodeURIComponent(key)}`) }
/** Roughly 100 MB at most; the oldest go first. */
void store?.then(async (kept) => { const keys = await kept?.keys() ?? []; for (const old of keys.slice(0, Math.max(0, keys.length - 500))) await kept!.delete(old) }).catch(() => undefined)

interface Group { from: number; rows: number; box: [number, number, number, number] }
interface Area { file: AsyncBuffer; meta: FileMetaData; groups: Group[] }
interface Shapes { x: Float64Array; y: Float64Array; height: Float32Array; shape: Uint8Array[] }
const areas = remember<Area>(4), groups = remember<Shapes>(14), pictures = remember<GeoTIFF>(6), globes = remember<GeoTIFF>(4), replies = remember<Float32Array>(40), tiles = remember<Uint8Array>(12), archives = new Map<string, PMTiles>()

/** The server now and then drops a request or lets it hang for ages, while the very next one is answered at once. */
async function range(url: string, bytes: string) {
  for (let tries = 0; ; tries++) {
    // Only the wait for the first byte is limited: the download itself may take its time on a slow line.
    const quit = new AbortController(), timer = setTimeout(() => quit.abort(), 2500 * 2 ** tries)
    const answer = await fetch(url, { headers: { Range: `bytes=${bytes}` }, signal: quit.signal, priority: 'high' }).catch(() => undefined)
    clearTimeout(timer)
    if (answer?.status === 206) return answer
    const status = answer?.status ?? 0
    if (tries === 3 || (status >= 400 && status < 500 && status !== 429)) throw new Error(`No partial file from ${new URL(url).host} (${status || 'no connection'})`)
    if (!quit.signal.aborted) await new Promise((r) => setTimeout(r, 500 * 3 ** tries))
  }
}
/** The index sits at the end of the file, so one request brings both the index and the file's length. */
async function openFile(url: string): Promise<AsyncBuffer> {
  const answer = await saved(url, async () => {
    const r = await range(url, '-524288'), length = r.headers.get('content-range')?.split('/')[1]
    if (!Number(length)) throw new Error('The building file has no length')
    return new Response(await r.arrayBuffer(), { headers: { 'x-length': length! } })
  })
  const end = await answer.arrayBuffer(), byteLength = Number(answer.headers.get('x-length')), start = byteLength - end.byteLength
  return { byteLength, slice: async (a, b = byteLength) => (a >= start ? end.slice(a - start, b - start) : (await range(url, `${a}-${b - 1}`)).arrayBuffer()) }
}

async function openArea(url: string): Promise<Area> {
  const file = await openFile(url)
  const meta = await parquetMetadataAsync(file, { geoparquet: false })
  let from = 0
  return { file, meta, groups: meta.row_groups.map((g) => {
    const edge = (name: string, side: 'min_value' | 'max_value') => Number(g.columns.find((c) => c.meta_data?.path_in_schema.join('.') === `bbox.${name}`)?.meta_data?.statistics?.[side])
    const group: Group = { from, rows: Number(g.num_rows), box: [edge('xmin', 'min_value'), edge('ymin', 'min_value'), edge('xmax', 'max_value'), edge('ymax', 'max_value')] }
    from += group.rows
    return group
  }) }
}

async function readGroup({ file, meta }: Area, g: Group): Promise<Shapes> {
  const rows = await parquetReadObjects({ file, metadata: meta, compressors, rowStart: g.from, rowEnd: g.from + g.rows, columns: ['source', 'height', 'bbox', 'geometry'], geoparquet: false, utf8: false })
  // The map tiles already have OpenStreetMap's buildings, and newer ones.
  const list = rows.filter((r) => r.source !== 'osm' && r.geometry instanceof Uint8Array)
  return {
    x: Float64Array.from(list, (r) => (r.bbox.xmin + r.bbox.xmax) / 2), y: Float64Array.from(list, (r) => (r.bbox.ymin + r.bbox.ymax) / 2),
    height: Float32Array.from(list, (r) => r.height), shape: list.map((r) => r.geometry as Uint8Array),
  }
}

/** Files cover 5 by 5 degrees and are named after their west, north, east and south edges. */
export function areaName(lng: number, lat: number) {
  const w = Math.floor(lng / 5) * 5, s = Math.floor(lat / 5) * 5
  const x = (v: number) => (v < 0 ? 'w' : 'e') + String(Math.abs(v)).padStart(3, '0'), y = (v: number) => (v < 0 ? 's' : 'n') + String(Math.abs(v)).padStart(2, '0')
  return `${x(w)}_${y(s + 5)}_${x(w + 5)}_${y(s)}`
}

async function buildings({ url, z, x, y }: DetectRequest) {
  const n = 2 ** z, west = lngFromX(x / n), east = lngFromX((x + 1) / n), north = latFromY(y / n), south = latFromY((y + 1) / n)
  const names = new Set([west, east].flatMap((lng) => [north, south].map((lat) => areaName(lng, lat))))
  const out: number[] = []
  await Promise.all([...names].map(async (name) => {
    const area = await areas(name, () => openArea(url.replace('{area}', name)))
    await Promise.all(area.groups.filter(({ box: b }) => b[0] <= east && b[2] >= west && b[1] <= north && b[3] >= south).map(async (g) => {
      const found = await groups(`${name}/${g.from}`, () => readGroup(area, g)).catch(async (e) => {
        // The file may have been replaced since its index was saved.
        areas.forget(name)
        await forget(url.replace('{area}', name))
        throw e
      })
      for (let i = 0; i < found.x.length; i++) {
        if (found.x[i] < west || found.x[i] >= east || found.y[i] < south || found.y[i] >= north) continue
        // Well-known binary: byte order, type, number of rings, then the outer ring's corners.
        const b = found.shape[i], view = new DataView(b.buffer, b.byteOffset, b.byteLength), little = view.getUint8(0) === 1
        const corners = view.getUint32(1, little) === 3 ? view.getUint32(9, little) - 1 : 0
        if (corners < 3 || 13 + corners * 16 > b.byteLength) continue
        out.push(found.height[i], corners)
        for (let k = 0; k < corners; k++) out.push((mercX(view.getFloat64(13 + k * 16, little)) * n - x) * EXTENT, (mercY(view.getFloat64(21 + k * 16, little)) * n - y) * EXTENT)
      }
    }))
  }))
  return new Float32Array(out)
}

/** A dropped request is asked again with a new reader, because the library remembers a failure for good. */
async function tile({ url, z, x, y }: DetectRequest) {
  for (let tries = 0; ; tries++) {
    const archive = archives.get(url) ?? new PMTiles(url)
    archives.set(url, archive)
    try {
      const hit = await Promise.race([archive.getZxy(z, x, y), new Promise<never>((_, fail) => setTimeout(() => fail(new Error('Too slow')), 5000 * (tries + 1)))])
      return new Uint8Array(hit?.data ?? new ArrayBuffer(0))
    } catch (e) {
      if (archives.get(url) === archive) archives.delete(url)
      if (tries === 2) throw e
      await new Promise((r) => setTimeout(r, 400 * 3 ** tries))
    }
  }
}

const PICTURE_ZOOM = 10
async function trees({ url, z, x, y }: DetectRequest) {
  let key = ''
  const up = z - PICTURE_ZOOM, px = x >> up, py = y >> up
  for (let i = PICTURE_ZOOM - 1; i >= 0; i--) key += ((px >> i) & 1) + 2 * ((py >> i) & 1)
  // The typings miss `blockSize`; without it every single number of the index is its own request.
  const image = await (await pictures(key, () => fromUrl(url.replace('{quadkey}', key), { blockSize: 65536 } as object))).getImage(0)
  const n = image.getWidth() >> up, left = (x - (px << up)) * n, top = (y - (py << up)) * n
  const [heights] = await image.readRasters({ window: [left, top, left + n, top + n] }) as unknown as [Uint8Array]
  const metre = (40075016.7 * Math.cos((latFromY((y + 0.5) / 2 ** z) * Math.PI) / 180)) / 2 ** z / n
  return pickTrees(heights, n, metre, MAX_TREES).map((v, i) => (i % 3 < 2 ? v * EXTENT : v))
}

/** One tile's worth of a picture that covers the whole globe, `dots` by `dots`. */
async function globe({ url, z, x, y }: DetectRequest, dots: number, place: (lng: number, lat: number) => [number, number]) {
  for (let tries = 0; ; tries++) try {
    const image = await (await globes(url, () => fromUrl(url, { blockSize: 65536 } as object))).getImage(0), [left, top] = image.getOrigin(), [wide, high] = image.getResolution(), n = 2 ** z
    const spots = Array.from({ length: dots * dots }, (_, i) => { const [a, b] = place(lngFromX((x + ((i % dots) + 0.5) / dots) / n), latFromY((y + (Math.floor(i / dots) + 0.5) / dots) / n)); return [(a - left) / wide - 0.5, (b - top) / high - 0.5] })
    let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0
    for (const [a, b] of spots) { x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, a); y1 = Math.max(y1, b) }
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(image.getWidth(), Math.floor(x1) + 2); y1 = Math.min(image.getHeight(), Math.floor(y1) + 2)
    if (x1 <= x0 || y1 <= y0) return new Float32Array(dots * dots)
    const quit = new AbortController(), timer = setTimeout(() => quit.abort(), 9000 * (tries + 1))
    const [cells] = await image.readRasters({ window: [x0, y0, x1, y1], signal: quit.signal }).finally(() => clearTimeout(timer)) as unknown as [ArrayLike<number>], across = x1 - x0
    const at = (i: number, j: number) => { const v = cells[Math.max(0, Math.min(y1 - y0 - 1, j)) * across + Math.max(0, Math.min(across - 1, i))]; return v > 0 && v < 250 ? v : 0 } // beyond that: no data
    return Float32Array.from(spots, ([a, b]) => { const i = Math.floor(a), j = Math.floor(b), u = a - i, v = b - j; return (at(i - x0, j - y0) * (1 - u) + at(i + 1 - x0, j - y0) * u) * (1 - v) + (at(i - x0, j + 1 - y0) * (1 - u) + at(i + 1 - x0, j + 1 - y0) * u) * v })
  } catch (e) {
    globes.forget(url)
    if (tries === 2) throw e
    await new Promise((r) => setTimeout(r, 400 * 3 ** tries))
  }
}

// Each building worker gets its own line to this one.
self.onmessage = ({ data: port }: MessageEvent<MessagePort>) => {
  port.onmessage = async ({ data: req }: MessageEvent<DetectRequest>) => {
    const key = `${req.url}/${req.z}/${req.x}/${req.y}`, load = (make: () => Promise<Float32Array | Uint8Array>) => saved(key, async () => new Response(await make() as Uint8Array<ArrayBuffer>)).then((r) => r.arrayBuffer())
    const find = { buildings, trees, roofs: (r: DetectRequest) => globe(r, ROOF_DOTS, mollweide), heights: (r: DetectRequest) => globe(r, HEIGHT_DOTS, (lng, lat) => [lng, lat]) }, { what } = req
    const data = await (what === 'tile' ? tiles(key, async () => new Uint8Array(await load(() => tile(req)))) : replies(`${what}/${key}`, async () => new Float32Array(await load(() => find[what](req))))).catch((e) => { console.warn(`Missing ${req.what}:`, e); return undefined })
    port.postMessage({ id: req.id, data } satisfies DetectReply)
  }
}
