import { memo, useEffect, useRef } from 'react'
import { toScreen } from '../data/cityMapData'
import type { Point, TransitRoute, TransportType, View } from '../types/transit'
import { routeAppearance } from '../utils/routeAppearance'
import type { SimulationClock } from '../utils/simulationClock'
import { vehiclesAt } from '../utils/simulation'
import { prepare } from '../map/paintMap'
import { drawDirectionPointer } from '../map/vehicleMarker'

const body = new Path2D('M0-12A12 12 0 1 1 0 12A12 12 0 1 1 0-12Z')

function makeIcon(type: TransportType, color: string) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 44
  const c = canvas.getContext('2d')!
  c.translate(22, 22)
  c.scale(1.55, 1.55)
  c.strokeStyle = c.fillStyle = color
  c.lineWidth = 1.4
  c.lineJoin = 'round'
  c.lineCap = 'round'
  if (type === 'marshrutka') {
    c.beginPath()
    c.moveTo(-6, 2)
    c.lineTo(-3, -4)
    c.lineTo(5.5, -4)
    c.lineTo(5.5, 4)
    c.lineTo(-6, 4)
    c.closePath()
    c.stroke()
    c.beginPath()
    c.moveTo(-5, 0.5)
    c.lineTo(5.5, 0.5)
    c.moveTo(0, -4)
    c.lineTo(0, 0.5)
    c.stroke()
    c.beginPath()
    c.arc(-3, 4.5, 1.6, 0, Math.PI * 2)
    c.arc(3, 4.5, 1.6, 0, Math.PI * 2)
    c.fill()
    return canvas
  }
  c.strokeRect(-4.3, -4.9, 8.6, 9)
  c.fillRect(-2.5, -2.9, 5, 3.1)
  c.beginPath()
  c.arc(-2.4, 2.4, 0.8, 0, Math.PI * 2)
  c.arc(2.4, 2.4, 0.8, 0, Math.PI * 2)
  c.fill()
  c.beginPath()
  if (type === 'tram') {
    c.moveTo(-3, -5)
    c.lineTo(2, -8)
    c.lineTo(-3, -8)
    c.moveTo(-3, 5)
    c.lineTo(-5, 7)
    c.moveTo(3, 5)
    c.lineTo(5, 7)
  } else {
    c.moveTo(-3.3, 5)
    c.lineTo(-3.3, 6)
    c.moveTo(3.3, 5)
    c.lineTo(3.3, 6)
  }
  if (type === 'trolleybus') {
    c.moveTo(-2, -5)
    c.lineTo(-4, -8)
    c.moveTo(2, -5)
    c.lineTo(4, -8)
  }
  c.stroke()
  if (type === 'electrobus') {
    c.beginPath()
    c.moveTo(6, -9)
    c.lineTo(2, -3)
    c.lineTo(5, -3)
    c.lineTo(3, 2)
    c.lineTo(9, -5)
    c.lineTo(5, -5)
    c.closePath()
    c.strokeStyle = '#ffcc06'
    c.lineWidth = 2
    c.stroke()
    c.fill()
  }
  return canvas
}

export const VehicleLayer = memo(function VehicleLayer({
  routes,
  clock,
  view,
  numbers,
  selectedId,
  followingId,
  onFollow,
}: {
  routes: TransitRoute[]
  clock: SimulationClock
  view: View
  numbers: boolean
  selectedId?: string
  followingId?: string
  onFollow: (p: Point) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const current = useRef({ view, numbers, followingId, selectedId, onFollow })
  current.current = { view, numbers, followingId, selectedId, onFollow }

  // One canvas instead of one moving SVG/filter/compositor layer per vehicle.
  useEffect(() => {
    const fleet = routes
      .filter((r) => r.data.visible && r.data.vehiclesVisible !== false)
      .map((route) => {
        const meta = routeAppearance(route.data)
        const label = document.createElement('canvas')
        const ctx = label.getContext('2d')!
        ctx.font = '700 12px "Inter Variable", sans-serif'
        const width = Math.max(22, ctx.measureText(route.data.number).width + 10)
        label.width = Math.ceil(width + 4) * 2
        label.height = 48
        ctx.scale(2, 2)
        ctx.fillStyle = '#20242b'
        ctx.strokeStyle = '#20242b'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(2, 2, width, 20, 6)
        ctx.fill()
        ctx.stroke()
        ctx.font = '700 12px "Inter Variable", sans-serif'
        ctx.fillStyle = meta.color
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(route.data.number, width / 2 + 2, 12)
        return { route, meta, icon: makeIcon(route.data.type, meta.textColor), label }
      })
    let frame = 0,
      last = -Infinity,
      lastFollow = 0,
      oldView: View | undefined,
      oldSelected: string | undefined,
      oldNumbers: boolean | undefined
    function paint(t: number) {
      const { view: v, followingId, selectedId, onFollow, numbers } = current.current
      if (
        !document.hidden &&
        (v !== oldView ||
          selectedId !== oldSelected ||
          numbers !== oldNumbers ||
          ((clock.running || fleet.some(({ route }) => route.data.serviceSchedule?.clock === 'real')) && t - last >= 1000 / (localStorage.getItem('transit-low-power') === '1' ? 12 : 30)) ||
          last === -Infinity)
      ) {
        oldView = v
        oldSelected = selectedId
        oldNumbers = numbers
        last = t
        const ctx = prepare(canvas.current!, v)
        ctx.font = '700 12px "Inter Variable", sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        for (const { route, meta, icon, label } of fleet) {
          for (const vehicle of vehiclesAt(route, clock.now())) {
            if (vehicle.hidden) continue
            const p = toScreen(v, vehicle)
            if (vehicle.id === followingId && t - lastFollow > 85) {
              lastFollow = t
              onFollow(vehicle)
            }
            if (p.x < -80 || p.x > v.width + 80 || p.y < -55 || p.y > v.height + 55) continue
            ctx.save()
            ctx.translate(p.x, p.y)
            if (vehicle.id === selectedId) {
              ctx.fillStyle = '#ffffff9c'
              ctx.beginPath()
              ctx.arc(0, 0, 24, 0, Math.PI * 2)
              ctx.fill()
            }
            ctx.fillStyle = meta.color
            ctx.strokeStyle = 'white'
            ctx.lineWidth = 2.3
            drawDirectionPointer(ctx as CanvasRenderingContext2D, vehicle.angle)
            ctx.fill(body)
            ctx.stroke(body)
            ctx.drawImage(icon, -13, -13, 26, 26)
            if (numbers) ctx.drawImage(label, -label.width / 2 - 5, -12, label.width / 2, label.height / 2)
            ctx.restore()
          }
        }
      }
      frame = requestAnimationFrame(paint)
    }
    paint(performance.now())
    return () => cancelAnimationFrame(frame)
  }, [routes, clock])

  return (
    <canvas
      ref={canvas}
      className="vehicle-canvas"
      aria-hidden="true"
      data-fleet={routes.reduce((n, r) => n + (r.data.visible && r.data.vehiclesVisible !== false ? r.data.vehicleCount : 0), 0)}
    />
  )
})
