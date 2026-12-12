import { info, toScreen, TRANSIT_STOPS } from '../data/cityMapData'
import type { CustomStop, Point, TransitStop, View } from '../types/transit'
import cathedral from '../assets/cathedral.webp'
import theatre from '../assets/theatre.webp'
import temple from '../assets/temple.webp'
import tower from '../assets/tower.webp'
import { createLabelPainter } from './labelPainter'

const images = [tower, cathedral, theatre, temple].map((src) => {
  const img = new Image()
  img.src = src
  return img
})
export const labelsReady = Promise.allSettled([
  ...images.map((img) => img.decode()),
  document.fonts.load('500 12px "Inter Variable"', 'Москва'),
  document.fonts.load('600 12px "Inter Variable"', 'Москва'),
])

export interface Marker extends Point {
  stop: TransitStop
  order?: string
}

const rank = (s: TransitStop) => s.nodes.length + (s.hasTram ? 4 : 0) + (s.name.startsWith('Метро') ? 2 : 0)
const sorted = [...TRANSIT_STOPS].sort((a, b) => rank(b) - rank(a))

export function visibleStops(
  v: View,
  tram: boolean | undefined,
  show: boolean,
  highlighted: Map<string, Point & { order: string }>,
  selected: string | undefined,
  customStops: readonly CustomStop[]
) {
  const result: Marker[] = []
  const screenStops = new Map<string, Point>()
  for (const [id, point] of highlighted) screenStops.set(id, toScreen(v, point))
  const d = tram ? 33 : v.zoom > 0.59 ? 31 : v.zoom > 0.39 ? 48 : v.zoom > 0.18 ? 67 : 74
  const occupied = new Map<number, Point[]>()
  function place(p: Point, always: boolean) {
    const x = Math.floor(p.x / d),
      y = Math.floor(p.y / d)
    if (!always) {
      for (let c = x - 1; c <= x + 1; c++)
        for (let r = y - 1; r <= y + 1; r++) {
          if (occupied.get(c * 1000 + r)?.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < d * d)) return false
        }
    }
    const key = x * 1000 + y
    if (!occupied.has(key)) occupied.set(key, [])
    occupied.get(key)!.push(p)
    return true
  }
  for (const p of screenStops.values()) place(p, true)
  const allStops = customStops.length ? [...customStops, ...sorted] : sorted
  const focus = selected && allStops.find((stop) => stop.id === selected)
  if (focus) place(toScreen(v, focus), true)
  for (const stop of allStops) {
    const focus = screenStops.get(stop.id)
    const active = stop.id === selected || !!focus
    if (!active && (!show || (tram !== undefined && tram !== stop.hasTram))) continue
    const p = focus || toScreen(v, stop)
    if (p.x < -35 || p.x > v.width + 35 || p.y < -35 || p.y > v.height + 35) continue
    if (!active && !place(p, false)) continue
    result.push({ ...p, stop, order: highlighted.get(stop.id)?.order })
  }
  return result
}

let painter: ReturnType<typeof createLabelPainter> | undefined
export function paintLabels(canvas: HTMLCanvasElement, v: View, markers: Marker[], names: boolean, metro: boolean, pixelRatio = window.devicePixelRatio) {
  painter ??= createLabelPainter(info, images)
  painter(canvas, v, markers, names, metro, pixelRatio)
}
