/** Your own 3D models: loading, shrinking to a unit box, and keeping them in the browser between visits. */
import { Box3, type BufferGeometry, type Material, Matrix4, Mesh, Vector3, type WebGLRenderer } from 'three'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import type { ModelInfo } from '../types/index.ts'

/** Geometry squeezed into x,z -0.5..0.5 and y 0..1, so scaling by a building's size makes it fit. */
export interface UnitModel { parts: { geometry: BufferGeometry; material: Material | Material[] }[]; size: [number, number, number] }

const MAX_BYTES = 80 * 1024 * 1024
const cache = new Map<string, Promise<UnitModel>>()
let loader: GLTFLoader | null = null

function gltf(renderer: WebGLRenderer) {
  loader ??= new GLTFLoader()
    .setDRACOLoader(new DRACOLoader().setDecoderPath(`${import.meta.env.BASE_URL}decoders/`))
    .setKTX2Loader(new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}decoders/`).detectSupport(renderer))
  return loader
}

function db<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('world-map', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('models')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction('models', mode)
      const req = run(tx.objectStore('models'))
      tx.oncomplete = () => { open.result.close(); resolve(req.result) }
      tx.onerror = tx.onabort = () => { open.result.close(); reject(tx.error) }
    }
  })
}

async function parse(data: ArrayBuffer, renderer: WebGLRenderer): Promise<UnitModel> {
  const { scene } = await gltf(renderer).parseAsync(data, '')
  scene.updateMatrixWorld(true)
  const box = new Box3().setFromObject(scene)
  const size = box.getSize(new Vector3())
  if (!(size.x > 0 && size.y > 0 && size.z > 0)) throw new Error('This model has no solid shape to place')
  const unit = new Matrix4().makeScale(1 / size.x, 1 / size.y, 1 / size.z)
    .multiply(new Matrix4().makeTranslation(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2))
  const parts: UnitModel['parts'] = []
  scene.traverse((o) => {
    if (o instanceof Mesh) parts.push({
      geometry: (o.geometry as BufferGeometry).clone().applyMatrix4(new Matrix4().multiplyMatrices(unit, o.matrixWorld)),
      material: o.material as Material | Material[],
    })
  })
  if (!parts.length) throw new Error('This file has no 3D shapes in it')
  return { parts, size: [size.x, size.y, size.z] }
}

export async function importModel(file: File, renderer: WebGLRenderer): Promise<ModelInfo> {
  if (!/\.(glb|gltf)$/i.test(file.name)) throw new Error('Choose a .glb or .gltf file')
  if (file.size > MAX_BYTES) throw new Error('That model is over 80 MB. Use a smaller one')
  const data = await file.arrayBuffer()
  const model = await parse(data, renderer)
  const id = crypto.randomUUID()
  await db('readwrite', (s) => s.put(data, id))
  cache.set(id, Promise.resolve(model))
  return { id, name: file.name.replace(/\.(glb|gltf)$/i, ''), size: model.size }
}

export function getModel(id: string, renderer: WebGLRenderer) {
  let hit = cache.get(id)
  if (!hit) {
    hit = db<ArrayBuffer | undefined>('readonly', (s) => s.get(id)).then((data) => {
      if (!data) throw new Error('This model is no longer stored in this browser')
      return parse(data, renderer)
    })
    hit.catch(() => cache.delete(id))
    cache.set(id, hit)
  }
  return hit
}

export async function deleteModel(id: string) {
  cache.delete(id)
  await db('readwrite', (s) => s.delete(id))
}

/** GPU handles belong to one WebGL context; after a context loss everything has to be parsed again. */
export function forgetModels() { cache.clear(); loader = null }
