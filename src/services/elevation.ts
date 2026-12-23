/** Heights along a line, read from the same elevation tiles the terrain uses. */
import { PROVIDERS } from '../config/providers.ts'
import { lineLength, mercX, mercY, pointAlong } from '../geographic/coords.ts'
import type { LngLat } from '../types/index.ts'

const cache = new Map<string, Promise<ImageData | null>>()

function tile(z: number, x: number, y: number) {
  const key = `${z}/${x}/${y}`
  let hit = cache.get(key)
  if (!hit) {
    hit = (async () => {
      const r = await fetch(PROVIDERS.terrain.tiles.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)))
      if (r.status === 404) return null // open sea has no elevation tile
      if (!r.ok) throw new Error('Elevation data could not be loaded')
      // Colour conversion would change the encoded heights.
      const image = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(image, 0, 0)
      return ctx.getImageData(0, 0, image.width, image.height)
    })()
    hit.catch(() => cache.delete(key))
    cache.set(key, hit)
    if (cache.size > 24) cache.delete(cache.keys().next().value!)
  }
  return hit
}

export async function elevationAt(at: LngLat, z = PROVIDERS.terrain.worldzoom) {
  const n = 2 ** z, fx = mercX(at[0]) * n, fy = mercY(at[1]) * n
  const img = await tile(z, Math.floor(fx), Math.floor(fy))
  if (!img) return 0
  const px = Math.min(img.width - 1, Math.floor((fx % 1) * img.width)), py = Math.min(img.height - 1, Math.floor((fy % 1) * img.height))
  const i = (py * img.width + px) * 4
  return img.data[i] * 256 + img.data[i + 1] + img.data[i + 2] / 256 - 32768
}

export async function elevationProfile(line: LngLat[], samples = 120) {
  const length = lineLength(line)
  // Long routes read coarser tiles, so a 500 km ride does not download hundreds.
  const z = length > 200_000 ? 8 : length > 40_000 ? 10 : PROVIDERS.terrain.worldzoom
  return Promise.all(Array.from({ length: samples }, (_, i) => elevationAt(pointAlong(line, (i / (samples - 1)) * length).point, z)))
}

/** Total climb, ignoring wobbles under 3 m that come from the data rather than the hill. */
export function climb(heights: number[]) {
  let sum = 0, low = heights[0]
  for (const h of heights) {
    if (h < low) low = h
    else if (h - low >= 3) { sum += h - low; low = h }
  }
  return sum
}
