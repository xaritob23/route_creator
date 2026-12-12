import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { getStop, toMap, toScreen } from '../data/cityMapData'
import { labelsReady, paintLabels, visibleStops, type Marker } from '../map/labels'
import { paintMap } from '../map/paintMap'
import { anchoredZoom } from '../map/useCamera'
import {
  TRANSPORT_META,
  type Camera,
  type Geometry,
  type Layers,
  type Point,
  type RouteDraft,
  type TransitRoute,
  type Vehicle,
  type ViaPoint,
  type View,
} from '../types/transit'
import {
  distance,
  hitRoute,
  interpolate,
  modifyVia,
  previewVia,
  snapToRoad,
  type ViaChange,
} from '../utils/routingEngine'
import { TransportGlyph } from './TransportIcons'

interface Props {
  view: View
  layers: Layers
  routes: TransitRoute[]
  vehicles: Vehicle[]
  route?: TransitRoute
  selected?: string
  selectedVehicle?: Vehicle
  location?: Point
  draft?: RouteDraft
  geometry?: Geometry
  onMove: (p: Camera) => void
  onStop: (id: string) => void
  onVehicle: (v: Vehicle) => void
  onSelectRoute: (r: TransitRoute) => void
  onEditLegs: (legs: ViaPoint[][]) => void
  onBlank: () => void
  message: (text: string) => void
}

const Basemap = memo(function Basemap({
  v,
  layers,
  markers,
  tram,
}: {
  v: View
  layers: Layers
  markers: Marker[]
  tram: boolean
}) {
  const base = useRef<HTMLCanvasElement>(null)
  const labels = useRef<HTMLCanvasElement>(null)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    labelsReady.then(() => setLoaded(true))
  }, [])
  useLayoutEffect(() => {
    paintMap(base.current!, v, layers.rails, tram)
  }, [v, layers.rails, tram])
  useLayoutEffect(() => {
    paintLabels(labels.current!, v, markers, layers.names, layers.metro)
  }, [v, markers, layers.names, layers.metro, loaded])
  return (
    <>
      <canvas aria-hidden="true" ref={base} />
      <canvas aria-hidden="true" ref={labels} />
    </>
  )
})

// Retain a little more map than is visible. Camera gestures and vehicle
// following can then move two cached canvases instead of painting a city
// for every pointer event. Refresh on reaching the edge or settling a zoom.
function buffered(v: View) {
  return {
    ...v,
    width: v.width + 2 * Math.min(285, Math.ceil(v.width * 0.24)),
    height: v.height + 2 * Math.min(200, Math.ceil(v.height * 0.24)),
  }
}

function useMapBuffer(v: View) {
  const [base, setBase] = useState(() => buffered(v))
  const ratio = v.zoom / base.zoom
  const dx = (base.x - v.x) * v.zoom,
    dy = (base.y - v.y) * v.zoom
  const marginX = (base.width * ratio - v.width) / 2
  const marginY = (base.height * ratio - v.height) / 2
  if (Math.abs(dx) > marginX || Math.abs(dy) > marginY || ratio > 2.1) setBase(buffered(v))
  useEffect(() => {
    if (ratio === 1 && Math.abs(dx) < marginX / 2 && Math.abs(dy) < marginY / 2) return
    const settle = setTimeout(() => setBase(buffered(v)), 120)
    return () => clearTimeout(settle)
  }, [ratio, v, marginX, marginY, dx, dy])
  return { base, transform: `translate3d(${dx - marginX}px, ${dy - marginY}px, 0) scale(${ratio})` }
}

const RouteLine = memo(function RouteLine({
  v,
  g,
  color,
  faint,
  active,
}: {
  v: View
  g: Geometry
  color: string
  faint?: boolean
  active?: boolean
}) {
  if (g.points.length < 2) return null
  const projected = g.points.map((p) => toScreen(v, p))
  const line = projected.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const arrows: string[] = []
  if (active) {
    let step = 64
    for (let i = 1; i < projected.length; i++) {
      const a = projected[i - 1],
        b = projected[i]
      const d = distance(a, b)
      if (!d) continue
      while (step < d) {
        const p = interpolate(a, b, step / d)
        if (p.x > 0 && p.x < v.width && p.y > 0 && p.y < v.height) {
          const dx = ((b.x - a.x) / d) * 2.6,
            dy = ((b.y - a.y) / d) * 2.6
          arrows.push(`M${p.x - dx - dy} ${p.y - dy + dx}L${p.x + dx} ${p.y + dy}L${p.x - dx + dy} ${p.y - dy - dx}`)
        }
        step += 104
      }
      step -= d
    }
  }
  return (
    <g strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={faint ? 0.46 : 1}>
      <polyline points={line} stroke="white" strokeWidth={active ? 10 : 7.5} />
      <polyline points={line} stroke={color} strokeWidth={active ? 6.7 : 4.8} />
      {arrows.length > 0 && (
        <path d={arrows.join('')} stroke={color === '#ffcc06' ? '#563800' : 'white'} strokeWidth="1.8" />
      )}
    </g>
  )
})

type Drag = ViaChange & { via?: ViaPoint; cursor: Point }
type Gesture = {
  view: View
  start: Point
  moved: boolean
  change?: ViaChange
  vehicle?: string
  stop?: string
  span?: number
}
type Tip = { at: Point; label: string; ghost?: Point }

function targetInfo(el: EventTarget) {
  const target = (el as HTMLElement).closest<HTMLElement>('[data-stop], [data-vehicle], [data-via]')?.dataset
  const via = target?.via?.split(':').map(Number)
  return {
    stop: target?.stop,
    vehicle: target?.vehicle,
    change: via ? { leg: via[0], index: via[1], existing: true } : undefined,
  }
}

export function TransitMap(props: Props) {
  const { view: v, layers, routes, vehicles, route, selected, selectedVehicle, location, draft, geometry } = props
  const { base, transform } = useMapBuffer(v)
  const [tip, setTip] = useState<Tip | null>(null)
  const [drag, setDrag] = useState<Drag>()
  const [panning, setPanning] = useState(false)
  const pointers = useRef(new Map<number, Point>())
  const gesture = useRef<Gesture | null>(null)
  const tram = draft && draft.type === 'tram'
  const meta = draft ? TRANSPORT_META[draft.type] : route ? TRANSPORT_META[route.data.type] : undefined
  const preview = useMemo(() => {
    if (!draft || !drag?.via) return
    return previewVia(draft, drag, drag.via)
  }, [draft, drag])
  const display = preview && !preview.geometry.error ? preview.geometry : geometry
  const chosen = geometry || selectedVehicle?.trip.geometry || route?.forward.geometry
  const circular = (draft?.direction ?? route?.data.direction) === 'loop'
  const highlighted = useMemo(() => {
    const locations = new Map<string, Point & { order: string }>()
    if (chosen)
      chosen.stopIds.forEach((id, i) => {
        const previous = locations.get(id)
        if (previous && circular && i === chosen.stopIds.length - 1) return
        const position = previous || chosen.points[chosen.stops[i]] || getStop(id)
        const order = previous ? `${previous.order}·${i + 1}` : String(i + 1)
        locations.set(id, { ...position, order })
      })
    return locations
  }, [chosen, circular])
  const markers = useMemo(
    () => visibleStops(base, tram, !!draft || layers.stops, highlighted, selected),
    [base, tram, !!draft, layers.stops, highlighted, selected]
  )

  useEffect(() => {
    setTip(null)
  }, [v, draft, selected, route, layers])
  useEffect(() => {
    const cancel = () => {
      gesture.current = null
      pointers.current.clear()
      setPanning(false)
      setDrag(undefined)
      setTip(null)
    }
    window.addEventListener('blur', cancel)
    return () => window.removeEventListener('blur', cancel)
  }, [])

  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    const p = { x: e.clientX, y: e.clientY }
    pointers.current.set(e.pointerId, p)
    e.currentTarget.setPointerCapture(e.pointerId)
    setTip(null)
    if (pointers.current.size >= 2) {
      const [a, b] = pointers.current.values()
      gesture.current = { view: v, start: interpolate(a, b, 0.5), moved: true, span: Math.max(1, distance(a, b)) }
      setDrag(undefined)
      return
    }
    const info = targetInfo(e.target)
    if (geometry && !info.change && !info.vehicle && (!info.stop || !highlighted.has(info.stop))) {
      const hit = hitRoute(geometry, toMap(v, p), (e.pointerType === 'touch' ? 18 : 12) / v.zoom)
      if (hit) info.change = { leg: hit.leg, index: hit.index, existing: false }
    }
    gesture.current = { view: v, start: p, moved: false, ...info }
  }

  function hover(e: PointerEvent<HTMLDivElement>, p: Point) {
    if (e.pointerType === 'touch') return
    const { stop, change, vehicle } = targetInfo(e.target)
    if (stop) {
      const s = getStop(stop)
      return setTip({ at: p, label: s.name })
    }
    if (change) return setTip({ at: p, label: 'Перетащите точку или нажмите для удаления' })
    if (vehicle) {
      const data = vehicles.find((c) => c.id === vehicle)?.route.data
      if (data) return setTip({ at: p, label: `${TRANSPORT_META[data.type].label} № ${data.number}` })
    }
    if (geometry) {
      const hit = hitRoute(geometry, toMap(v, p), 12 / v.zoom)
      if (hit) return setTip({ at: p, label: 'Потяните линию на другую улицу', ghost: toScreen(v, hit.point) })
    }
    setTip(null)
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const p = { x: e.clientX, y: e.clientY },
      g = gesture.current
    if (!g) return hover(e, p)
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, p)
    if (g.span) {
      const [a, b] = pointers.current.values()
      const mid = interpolate(a, b, 0.5)
      const next = anchoredZoom(g.view, g.start, distance(a, b) / g.span)
      props.onMove({
        zoom: next.zoom,
        x: next.x + (g.start.x - mid.x) / next.zoom,
        y: next.y + (g.start.y - mid.y) / next.zoom,
      })
      return
    }
    if (!g.moved && distance(p, g.start) < 4) return
    g.moved = true
    if (g.change && draft) {
      const via = snapToRoad(toMap(v, p), !!tram, tram ? 600 : Math.max(45, Math.min(280, 75 / v.zoom)))
      setDrag({ ...g.change, cursor: p, via })
      return
    }
    setPanning(true)
    props.onMove({
      x: g.view.x + (g.start.x - p.x) / g.view.zoom,
      y: g.view.y + (g.start.y - p.y) / g.view.zoom,
      zoom: g.view.zoom,
    })
  }

  function up(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current
    pointers.current.delete(e.pointerId)
    if (pointers.current.size === 1) {
      gesture.current = { start: pointers.current.values().next().value!, moved: true, view: v }
      return
    }
    if (!g || pointers.current.size) return
    gesture.current = null
    setPanning(false)
    setDrag(undefined)
    if (e.type === 'pointercancel') return
    if (g.change && draft && (g.moved || !g.stop)) {
      if (g.moved && preview && !preview.geometry.error) props.onEditLegs(preview.legs)
      else if (g.moved)
        props.message(
          preview?.geometry.error || (tram ? 'Перетащите точку ближе к рельсам' : 'Перетащите точку ближе к дороге')
        )
      else if (g.change.existing) props.onEditLegs(modifyVia(draft, g.change))
      return
    }
    if (g.moved) return
    const vehicle = vehicles.find((v) => v.id === g.vehicle)
    if (vehicle) return props.onVehicle(vehicle)
    if (g.stop) return props.onStop(g.stop)
    if (draft) return props.onBlank()
    const p = toMap(v, g.start)
    const clicked = routes.find(
      (r) =>
        r.data.visible &&
        (!route || route === r) &&
        (hitRoute(r.forward.geometry, p, 10 / v.zoom) || (r.backward && hitRoute(r.backward.geometry, p, 10 / v.zoom)))
    )
    if (clicked) props.onSelectRoute(clicked)
    else props.onBlank()
  }

  const viaPoints = preview?.legs || draft?.legs
  const tooltip = drag
    ? { at: drag.cursor, label: preview?.geometry.error || drag.via?.roadName || (tram ? 'Нет путей' : 'Нет дороги') }
    : tip
  const showVehicle = (c: Vehicle) => !draft && c.route.data.visible
  return (
    <div
      className={`map ${panning || drag ? 'grabbing' : tip?.ghost ? 'on-line' : ''}`}
      role="region"
      aria-label="Карта Москвы, OpenStreetMap"
      onPointerDown={down}
      onPointerUp={up}
      onPointerMove={move}
      onPointerCancel={up}
      onPointerLeave={() => setTip(null)}
      onWheel={(e) => {
        if (gesture.current) return
        const factor = Math.exp(-Math.max(-320, Math.min(320, e.deltaY * (e.deltaMode ? 32 : 1))) * 0.0024)
        props.onMove(anchoredZoom(v, { x: e.clientX, y: e.clientY }, factor))
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        const via = targetInfo(e.target).change
        if (draft && via) props.onEditLegs(modifyVia(draft, via))
      }}
      onDoubleClick={(e) => {
        if (draft || targetInfo(e.target).stop || targetInfo(e.target).vehicle) return
        props.onMove(anchoredZoom(v, { x: e.clientX, y: e.clientY }, 1.6))
      }}
    >
      <div className="map-buffer" style={{ transform, width: base.width, height: base.height }}>
        <Basemap v={base} layers={layers} markers={markers} tram={!!tram} />
      </div>
      <svg className="routes-layer" width={v.width} height={v.height} aria-hidden="true">
        {!draft &&
          routes.map((r) => {
            if (!r.data.visible || (route && r !== route)) return null
            const color = TRANSPORT_META[r.data.type].color
            return (
              <g key={r.data.id}>
                {r.backward && (
                  <RouteLine
                    v={v}
                    g={selectedVehicle?.reverse && route === r ? r.forward.geometry : r.backward.geometry}
                    color={color}
                    faint
                  />
                )}
                <RouteLine
                  v={v}
                  g={selectedVehicle?.reverse && route === r && r.backward ? r.backward.geometry : r.forward.geometry}
                  color={color}
                  active={r === route}
                />
              </g>
            )
          })}
        {display && meta && <RouteLine v={v} g={display} color={meta.color} active />}
        {tip?.ghost && <circle cx={tip.ghost.x} cy={tip.ghost.y} r={7} fill="white" stroke="#282a2f" strokeWidth={2} />}
      </svg>
      {location && (
        <div className="user-position" style={{ left: toScreen(v, location).x, top: toScreen(v, location).y }} />
      )}
      {markers.map(({ stop, order }) => {
        const { x, y } = toScreen(v, highlighted.get(stop.id) || stop)
        if (x < -24 || x > v.width + 24 || y < -24 || y > v.height + 24) return null
        const active = stop.id === selected
        const incompatible = tram !== undefined && tram !== stop.hasTram
        return (
          <button
            key={stop.id}
            data-stop={stop.id}
            data-mode={stop.hasTram ? 'tram' : 'bus'}
            className={`map-stop ${stop.hasTram ? 'tram' : ''} ${order ? 'ordered' : ''} ${active ? 'selected' : ''}`}
            aria-label={`Остановка ${stop.name}${stop.hasTram ? ', трамвай' : ''}`}
            onClick={(e) => {
              if (!e.detail) props.onStop(stop.id)
            }}
            style={{
              left: x,
              top: y,
              backgroundColor: incompatible ? '#81838c' : order ? meta?.color : undefined,
              color: order && !incompatible ? meta?.textColor : undefined,
            }}
          >
            {order || <TransportGlyph type={stop.hasTram ? 'tram' : 'bus'} size={15} />}
          </button>
        )
      })}
      {viaPoints?.map((leg, l) =>
        leg.map((pt, i) => {
          const p = toScreen(v, pt)
          return (
            <button
              key={`${l}:${i}`}
              data-via={`${l}:${i}`}
              aria-label={`Удалить точку: ${pt.roadName}`}
              className="via"
              onClick={(e) => {
                if (!e.detail && draft) props.onEditLegs(modifyVia(draft, { leg: l, index: i, existing: true }))
              }}
              style={{ top: p.y, left: p.x, color: meta?.color }}
            />
          )
        })
      )}
      {vehicles.filter(showVehicle).map((c) => {
        const p = toScreen(v, c),
          data = c.route.data,
          m = TRANSPORT_META[data.type]
        if (p.x < -120 || p.x > v.width + 120 || p.y < -40 || p.y > v.height + 40) return null
        return (
          <button
            data-vehicle={c.id}
            key={c.id}
            className={`vehicle ${selectedVehicle === c ? 'selected' : ''}`}
            onClick={(e) => {
              if (!e.detail) props.onVehicle(c)
            }}
            aria-label={`${m.label} ${data.number}, борт ${c.number}`}
            style={{
              transform: `translate(${p.x}px, ${p.y}px)`,
              color: m.textColor,
              opacity: route && route !== c.route ? 0.45 : 1,
            }}
          >
            <svg
              className="vehicle-body"
              viewBox="-25 -25 50 50"
              style={{ transform: `rotate(${c.angle}rad)` }}
              aria-hidden="true"
            >
              <path
                d="M12-9L22 0L12 9A15 15 0 1 1 12-9Z"
                fill={m.color}
                stroke="white"
                strokeLinejoin="round"
                strokeWidth="2.4"
              />
            </svg>
            <TransportGlyph type={data.type} size={18} />
            {layers.numbers && <span style={{ background: m.color }}>{data.number}</span>}
          </button>
        )
      })}
      {tooltip && (
        <div
          className="map-tip"
          style={{
            left: Math.max(145, Math.min(v.width - 145, tooltip.at.x)),
            top: tooltip.at.y < 88 ? tooltip.at.y + 87 : tooltip.at.y,
          }}
        >
          {tooltip.label}
        </div>
      )}
    </div>
  )
}
