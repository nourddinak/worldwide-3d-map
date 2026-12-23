import proj4 from 'proj4'
import type { LngLat } from '../types/index.ts'

export function utm([lng, lat]: LngLat) {
  if (Math.abs(lat) > 84) return null
  const zone = (Math.floor((lng + 180) / 6) % 60) + 1
  const [e, n] = proj4('WGS84', `+proj=utm +zone=${zone} ${lat < 0 ? '+south ' : ''}+datum=WGS84 +units=m`, [lng, lat])
  return `${zone}${lat < 0 ? 'S' : 'N'} ${Math.round(e)} E ${Math.round(n)} N`
}

/** GeoJSON files are sometimes in projected coordinates; bring those back to longitude/latitude. */
export const toWgs84 = (epsg: string, p: number[]) => proj4(epsg, 'WGS84', p.slice(0, 2)) as LngLat
