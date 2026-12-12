import { memo, useEffect, useRef } from 'react'
import { prepare } from '../map/paintMap'
import type { Geometry, RouteDraft, TransitRoute, View } from '../types/transit'
import { routeAppearance } from '../utils/routeAppearance'

const paths = new WeakMap<Geometry, { key: string; path: Path2D }>()
function pathFor(g: Geometry) {
  let entry = paths.get(g)
  if (!entry) {
    const key = g.points.map((p, i) => `${i && i !== g.outside?.entryIndex ? 'L' : 'M'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join('')
    entry = { key, path: new Path2D(key) }
    paths.set(g, entry)
  }
  return entry
}

export const RouteLayer = memo(function RouteLayer({
  view,
  routes,
  route,
  reverse,
  draft,
  geometry,
}: {
  view: View
  routes: TransitRoute[]
  route?: TransitRoute
  reverse?: boolean
  draft?: RouteDraft
  geometry?: Geometry
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = prepare(canvas.current!, view)
    const z = view.zoom
    ctx.translate(view.width / 2, view.height / 2)
    ctx.scale(z, z)
    ctx.translate(-view.x, -view.y)
    const drawn = new Set<string>()
    function line(g: Geometry, color: string, active = false, faint = false) {
      if (g.points.length < 2) return
      const entry = pathFor(g),
        key = `${color}:${entry.key}:${faint}`
      if (drawn.has(key)) return
      drawn.add(key)
      ctx.globalAlpha = 1
      ctx.strokeStyle = 'white'
      ctx.lineWidth = (active ? 10 : 7.5) / z
      ctx.stroke(entry.path)
      ctx.strokeStyle = color
      ctx.lineWidth = (active ? 6.7 : 4.8) / z
      ctx.stroke(entry.path)
      if (!active) return
      const step = Math.max(104 / z, g.length / 200),
        size = 2.8 / z
      let next = step / 2
      ctx.beginPath()
      for (let i = 1; i < g.points.length; i++) {
        if (i === g.outside?.entryIndex) continue
        const a = g.points[i - 1],
          b = g.points[i],
          d = Math.hypot(b.x - a.x, b.y - a.y)
        if (!d) continue
        while (next < d) {
          const x = a.x + ((b.x - a.x) * next) / d,
            y = a.y + ((b.y - a.y) * next) / d
          const dx = ((b.x - a.x) / d) * size,
            dy = ((b.y - a.y) / d) * size
          ctx.moveTo(x - dx - dy, y - dy + dx)
          ctx.lineTo(x + dx, y + dy)
          ctx.lineTo(x - dx + dy, y - dy - dx)
          next += step
        }
        next -= d
      }
      ctx.strokeStyle = ['#ffcc06', '#f5b5d2', '#afd3e8', '#b4c227'].includes(color) ? '#405064' : 'white'
      ctx.lineWidth = 1.8 / z
      ctx.stroke()
    }
    if (draft) {
      if (geometry) line(geometry, routeAppearance(draft).color, true)
    } else
      for (const r of routes) {
        if (!r.data.visible || (route && r !== route)) continue
        const color = routeAppearance(r.data).color
        if (r.compiledItineraries) {
          for (const itinerary of r.compiledItineraries) line(itinerary.trip.geometry, color, r === route)
          continue
        }
        if (r.backward) line(reverse && route === r ? r.forward.geometry : r.backward.geometry, color, r === route)
        line(reverse && route === r && r.backward ? r.backward.geometry : r.forward.geometry, color, r === route)

      }
  }, [view, routes, route, reverse, draft?.category, draft?.routeColor, draft?.type, !!draft, geometry])
  return <canvas ref={canvas} className="static-routes" aria-hidden="true" />
})
