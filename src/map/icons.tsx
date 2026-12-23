/** Map icons drawn on demand from the same icon set as the interface. */
import { Bike, CalendarDays, Camera, Church, Coffee, Dumbbell, Flag, Footprints, GraduationCap, Hospital, Hotel, Landmark, type LucideIcon, MapPin, Palette, PersonStanding, Play, ShoppingBag, TrainFront, TreePine, Users, Utensils } from 'lucide-react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { Map as MapLibre } from 'maplibre-gl'

export const KIND_ICON: Record<string, LucideIcon> = { run: Footprints, ride: Bike, walk: PersonStanding, event: CalendarDays, group: Users }
const POI: Record<string, [LucideIcon, string]> = {
  restaurant: [Utensils, '#d9480f'], fast_food: [Utensils, '#d9480f'], bar: [Utensils, '#d9480f'], beer: [Utensils, '#d9480f'],
  cafe: [Coffee, '#a05a2c'], bakery: [Coffee, '#a05a2c'], ice_cream: [Coffee, '#a05a2c'],
  park: [TreePine, '#2b8a3e'], garden: [TreePine, '#2b8a3e'], campsite: [TreePine, '#2b8a3e'], playground: [TreePine, '#2b8a3e'],
  shop: [ShoppingBag, '#1971c2'], grocery: [ShoppingBag, '#1971c2'], clothing_store: [ShoppingBag, '#1971c2'],
  attraction: [Camera, '#6741d9'], museum: [Landmark, '#6741d9'], castle: [Landmark, '#6741d9'], monument: [Landmark, '#6741d9'], art_gallery: [Palette, '#6741d9'],
  place_of_worship: [Church, '#5c677d'], lodging: [Hotel, '#5c677d'], hospital: [Hospital, '#c92a2a'], school: [GraduationCap, '#5c677d'], college: [GraduationCap, '#5c677d'],
  railway: [TrainFront, '#364fc7'], bus: [TrainFront, '#364fc7'], stadium: [Dumbbell, '#2b8a3e'], pitch: [Dumbbell, '#2b8a3e'], swimming: [Dumbbell, '#2b8a3e'],
}

async function glyph(Icon: LucideIcon, size: number) {
  const box = document.createElement('div'), root = createRoot(box)
  // Rendering has to leave React's own update first, or flushSync would do nothing.
  await Promise.resolve()
  flushSync(() => root.render(<Icon size={size} color="#ffffff" strokeWidth={2.4} />))
  const img = new Image()
  img.src = `data:image/svg+xml,${encodeURIComponent(box.innerHTML)}`
  await img.decode()
  root.unmount()
  return img
}

export async function drawIcon(map: MapLibre, id: string) {
  const [type, kind, color = '#2f7bff'] = id.split(':')
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')!
  const R = 2 // drawn at double size for sharp screens
  if (type === 'poi') {
    const [Icon, fill] = POI[kind] ?? [MapPin, '#5c677d']
    canvas.width = canvas.height = 26 * R
    ctx.scale(R, R)
    ctx.beginPath(); ctx.arc(13, 13, 11, 0, 7); ctx.fillStyle = fill; ctx.fill()
    ctx.lineWidth = 1.6; ctx.strokeStyle = '#fff'; ctx.stroke()
    ctx.drawImage(await glyph(Icon, 28), 6.5, 6.5, 13, 13)
  } else {
    canvas.width = 40 * R; canvas.height = 48 * R
    ctx.scale(R, R)
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 2
    ctx.beginPath(); ctx.arc(20, 19, 15.5, Math.PI * 0.75, Math.PI * 0.25); ctx.lineTo(20, 44); ctx.closePath()
    ctx.fillStyle = type === 'pin' ? color : type === 'start' ? '#2b8a3e' : '#11151d'
    ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke()
    ctx.drawImage(await glyph(type === 'start' ? Play : type === 'finish' ? Flag : KIND_ICON[kind] ?? MapPin, 36), 11, 10, 18, 18)
  }
  if (!map.hasImage(id)) map.addImage(id, ctx.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: R })
}
