import { memo, useEffect, useMemo, useRef, useState, useCallback, type PointerEvent } from 'react'
import { Crosshair } from 'lucide-react'
import { getStop, toMap, toScreen } from '../data/cityMapData'
import { visibleStops, type Marker } from '../map/labels'
import { useMapBuffer } from '../map/useMapBuffer'
import { VehicleLayer } from './VehicleLayer'
import { RouteLayer } from './RouteLayer'
import { MapLabels } from './MapLabels'
import { requestRoutePreview, type RoutePreview } from '../utils/routingPreview'
import { routeAppearance } from '../utils/routeAppearance'
import type { SimulationClock } from '../utils/simulationClock'
import { stopArrivals, vehiclesAt } from '../utils/simulation'
import { platformSummary, platformsAt, type Platform } from '../utils/platforms'
import { anchoredZoom } from '../map/useCamera'
import {
  TRANSPORT_META,
  isCustomStop,
  type Camera,
  type CustomStop,
  type Geometry,
  type Layers,
  type Point,
  type RouteDraft,
  type TransitRoute,
  type Vehicle,
  type ViaPoint,
  type View,
} from '../types/transit'
import { distance, hitRoute, interpolate, modifyVia, snapToRoad, type ViaChange } from '../utils/routingEngine'
import { TransportGlyph } from './TransportIcons'

interface Props {
  view: View
  layers: Layers
  routes: TransitRoute[]
  customStops: readonly CustomStop[]
  clock: SimulationClock
  followingId?: string
  onFollow: (p: Point) => void
  platformOptions?: Platform[]
  previewPlatform?: number
  previewPlatformStopId?: string
  onPlatform: (p: Platform) => void
  route?: TransitRoute
  selected?: string
  selectedVehicle?: Vehicle
  location?: Point
  draft?: RouteDraft
  geometry?: Geometry
  readOnlyPreview?: boolean
  lowPower?: boolean
  onMapReady?: () => void
  stopPlacement?: { tram: boolean; snapped?: ViaPoint; clicked?: Point; onPlace?: (point: Point) => void }
  onMove: (p: Camera) => void
  onStop: (id: string, platform?: number) => void
  onVehicle: (id: string) => void
  onSelectRoute: (r: TransitRoute) => void
  onEditLegs: (legs: ViaPoint[][]) => void
  onRoutingBusy: (busy: boolean) => void
  onBlank: () => void
  message: (text: string) => void
}

const StopMarkers = memo(function StopMarkers({
  base,
  markers,
  highlighted,
  selected,
  tram,
  color,
  textColor,
  onStop,
  hidden,
}: {
  base: View
  markers: Marker[]
  highlighted: Map<string, Point>
  selected?: string
  tram?: boolean
  color?: string
  textColor?: string
  onStop: (id: string, platform?: number) => void
  hidden: Set<string>
}) {
  return (
    <>
      {markers.flatMap(({ stop, order }) => {
        if (hidden.has(stop.id)) return []
        const options = base.zoom >= 1.15 ? platformsAt(stop.id).filter(p => p.stopId === stop.id) : []
        const items = options.length ? options.map(p => ({ point: p as Point, node: p.node, label: p.label })) : [{ point: highlighted.get(stop.id) || stop, node: undefined, label: undefined }]
        const incompatible = tram !== undefined && tram !== stop.hasTram
        const custom = isCustomStop(stop)
        return items.map(item => {
          const { x, y } = toScreen(base, item.point)
          return <button key={`${stop.id}:${item.node ?? 'group'}`} data-stop={stop.id} data-stop-platform={item.node}
            data-mode={stop.hasTram ? 'tram' : 'bus'} data-custom={custom || undefined}
            className={`map-stop ${stop.hasTram ? 'tram' : ''} ${order ? 'ordered' : ''} ${stop.id === selected ? 'selected' : ''} ${custom ? 'own-stop' : ''} ${item.node !== undefined ? 'individual-platform' : ''}`}
            aria-label={`${custom ? 'Своя остановка' : 'Остановка'} ${stop.name}${item.label ? `, платформа ${item.label}` : ''}${stop.hasTram ? ', трамвай' : ''}`}
            onClick={e => { if (!e.detail) onStop(stop.id, item.node) }}
            style={{ left:x, top:y, backgroundColor: incompatible ? '#81838c' : order ? color : undefined, color: order && !incompatible ? textColor : undefined }}>
            {order || <TransportGlyph type={stop.hasTram ? 'tram' : 'bus'} size={15} />}
          </button>
        })
      })}
    </>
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
  platform?: number
  span?: number
}
type Tip = { at: Point; label: string; ghost?: Point }

function targetInfo(el: EventTarget) {
  const target = (el as HTMLElement).closest<HTMLElement>('[data-stop], [data-vehicle], [data-via]')?.dataset
  const via = target?.via?.split(':').map(Number)
  return {
    stop: target?.stop,
    platform: target?.stopPlatform === undefined ? undefined : Number(target.stopPlatform),
    vehicle: target?.vehicle,
    change: via ? { leg: via[0], index: via[1], existing: true } : undefined,
  }
}

export function TransitMap(props: Props) {
  const {
    view: v,
    layers,
    routes,
    clock,
    route,
    selected,
    selectedVehicle,
    location,
    draft,
    geometry,
    customStops,
    stopPlacement,
  } = props
  const readOnlyPreview = !!props.readOnlyPreview
  const lowPower = !!props.lowPower
  const tram = draft && draft.type === 'tram'
  const placing = !!stopPlacement?.onPlace
  const onStopRef = useRef(props.onStop)
  onStopRef.current = props.onStop
  const pickStop = useCallback((id: string, platform?: number) => onStopRef.current(id, platform), [])
  const { base, canvas, transform } = useMapBuffer(v, layers.rails, stopPlacement?.tram ?? !!tram, lowPower, props.onMapReady)
  const resolveVehicle = (id?: string) =>
    id ? routes.flatMap((r) => vehiclesAt(r, clock.now())).find((c) => c.id === id) : undefined
  const [tip, setTip] = useState<Tip | null>(null)
  const [drag, setDrag] = useState<Drag>()
  const [preview, setPreview] = useState<RoutePreview>()
  const [solving, setSolving] = useState(false)
  const latestDrag = useRef(drag)
  const latestDraft = useRef(draft)
  latestDrag.current = drag
  latestDraft.current = draft
  const previewTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [panning, setPanning] = useState(false)
  const pointers = useRef(new Map<number, Point>())
  const gesture = useRef<Gesture | null>(null)
  // Pointer devices can emit many more events than the display refresh rate.
  // Coalesce camera updates instead of re-rendering the whole map for each one.
  const pendingCamera = useRef<Camera | undefined>(undefined)
  const cameraFrame = useRef<number | undefined>(undefined)
  const onMoveRef = useRef(props.onMove)
  onMoveRef.current = props.onMove
  const queueCamera = (camera: Camera) => {
    pendingCamera.current = camera
    if (cameraFrame.current !== undefined) return
    cameraFrame.current = requestAnimationFrame(() => {
      cameraFrame.current = undefined
      const next = pendingCamera.current
      pendingCamera.current = undefined
      if (next) onMoveRef.current(next)
    })
  }
  useEffect(() => () => {
    if (cameraFrame.current !== undefined) cancelAnimationFrame(cameraFrame.current)
  }, [])
  const meta = draft ? routeAppearance(draft) : route ? routeAppearance(route.data) : undefined
  useEffect(() => {
    if (!draft || !drag?.via) {
      setPreview(undefined)
      return
    }
    if (previewTimer.current) return
    previewTimer.current = setTimeout(() => {
      previewTimer.current = undefined
      const target = latestDrag.current,
        route = latestDraft.current
      if (target?.via && route)
        void requestRoutePreview(route, target, target.via).then((result) => {
          if (result && latestDrag.current && latestDraft.current === route) setPreview(result)
        })
    }, 80)
  }, [draft, drag])
  useEffect(() => () => clearTimeout(previewTimer.current), [])
  useEffect(() => {
    props.onRoutingBusy(!!drag || solving)
    return () => props.onRoutingBusy(false)
  }, [!!drag, solving, props.onRoutingBusy])
  const display = preview && !preview.geometry.error ? preview.geometry : geometry
  const chosen = geometry || selectedVehicle?.trip.geometry || route?.compiledItineraries?.[0]?.trip.geometry || route?.forward.geometry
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
    () => visibleStops(base, tram, !!draft || layers.stops, highlighted, selected, customStops),
    [base, tram, !!draft, layers.stops, highlighted, selected, customStops]
  )
  const hiddenMarkers = useMemo(() => new Set(props.platformOptions?.map((p) => p.stopId)), [props.platformOptions])
  const platformPins = useMemo(() => {
    const placed: Point[] = []
    return (props.platformOptions || []).flatMap((p) => {
      const anchor = toScreen(v, p)
      if (anchor.x < -35 || anchor.x > v.width + 35 || anchor.y < -35 || anchor.y > v.height + 35) return []
      let point = anchor,
        step = 0
      while (placed.some((q) => distance(q, point) < 37) && step < 32) {
        step++
        const angle = step * 2.4,
          radius = Math.ceil(step / 8) * 39
        point = { x: anchor.x + Math.cos(angle) * radius, y: anchor.y + Math.sin(angle) * radius }
      }
      placed.push(point)
      return [{ p, anchor, point }]
    })
  }, [props.platformOptions, v])

  useEffect(() => {
    setTip(null)
  }, [v, draft, selected, route, layers, !!stopPlacement])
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
    if (stopPlacement) {
      gesture.current = { view: v, start: p, moved: false }
      return
    }
    const info = targetInfo(e.target)
    if (!draft && !info.vehicle) {
      const vehicle = routes
        .filter((r) => r.data.visible && r.data.vehiclesVisible !== false)
        .flatMap((r) => vehiclesAt(r, clock.now()))
        .find((c) => !c.hidden && distance(p, toScreen(v, c)) <= 22)
      if (vehicle) info.vehicle = vehicle.id
    }
    if (!readOnlyPreview && geometry && !info.change && !info.vehicle && (!info.stop || !highlighted.has(info.stop))) {
      const hit = hitRoute(geometry, toMap(v, p), (e.pointerType === 'touch' ? 18 : 12) / v.zoom)
      if (hit) info.change = { leg: hit.leg, index: hit.index, existing: false }
    }
    gesture.current = { view: v, start: p, moved: false, ...info }
  }

  function hover(e: PointerEvent<HTMLDivElement>, p: Point) {
    if (e.pointerType === 'touch' || stopPlacement) return
    const info = targetInfo(e.target)
    if (!draft && !info.vehicle) {
      const hit = routes
        .filter((r) => r.data.visible && r.data.vehiclesVisible !== false)
        .flatMap((r) => vehiclesAt(r, clock.now()))
        .find((c) => !c.hidden && distance(p, toScreen(v, c)) <= 22)
      if (hit) info.vehicle = hit.id
    }
    const { stop, change, vehicle } = info
    if (stop) {
      const s = getStop(stop)
      const platform = info.platform
      const services = stopArrivals(stop, routes, [], platform)
      const numbers = [...new Set(services.map(item => item.route.data.number))].slice(0, 8)
      return setTip({ at: p, label: `${s.name}${platform != null ? ` · ${platformSummary(stop, platform)}` : ''}${numbers.length ? ` · ${numbers.join('  ')}` : ''}` })
    }
    if (change) return setTip({ at: p, label: 'Перетащите точку или нажмите для удаления' })
    if (vehicle) {
      const data = resolveVehicle(vehicle)?.route.data
      if (data) return setTip({ at: p, label: `${TRANSPORT_META[data.type].label} № ${data.number}` })
    }
    if (!readOnlyPreview && geometry) {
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
      queueCamera({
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
    queueCamera({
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
    if (stopPlacement) {
      if (!g.moved) stopPlacement.onPlace?.(toMap(g.view, g.start))
      return
    }
    if (g.change && draft && (g.moved || !g.stop)) {
      if (g.moved && drag?.via) {
        setSolving(true)
        void requestRoutePreview(draft, g.change, drag.via).then((result) => {
          if (latestDraft.current === draft && result) {
            if (!result.geometry.error) props.onEditLegs(result.legs)
            else props.message(result.geometry.error)
          }
          setSolving(false)
        })
      } else if (g.moved) props.message(tram ? 'Перетащите точку ближе к рельсам' : 'Перетащите точку ближе к дороге')
      else if (g.change.existing) props.onEditLegs(modifyVia(draft, g.change))
      return
    }
    if (g.moved) return
    if (g.vehicle) return props.onVehicle(g.vehicle)
    if (g.stop) return props.onStop(g.stop, g.platform)
    if (draft) return props.onBlank()
    const p = toMap(v, g.start)
    const clicked = routes.find(
      (r) =>
        r.data.visible &&
        (!route || route === r) &&
        (r.compiledItineraries ? r.compiledItineraries.some(i => hitRoute(i.trip.geometry, p, 10 / v.zoom)) : (hitRoute(r.forward.geometry, p, 10 / v.zoom) || (r.backward && hitRoute(r.backward.geometry, p, 10 / v.zoom))))
    )
    if (clicked) props.onSelectRoute(clicked)
    else props.onBlank()
  }

  const viaPoints = readOnlyPreview ? undefined : preview?.legs || draft?.legs
  const selectedPlacement = stopPlacement?.snapped && toScreen(v, stopPlacement.snapped)
  const clickedPlacement = stopPlacement?.clicked && toScreen(v, stopPlacement.clicked)
  const tooltip = drag
    ? { at: drag.cursor, label: preview?.geometry.error || drag.via?.roadName || (tram ? 'Нет путей' : 'Нет дороги') }
    : tip
  return (
    <div
      className={`map ${panning || drag ? 'grabbing' : placing ? 'placing-stop' : tip?.ghost ? 'on-line' : ''}`}
      role="region"
      aria-label="Карта, OpenStreetMap"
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
        if (stopPlacement) return
        const via = targetInfo(e.target).change
        if (draft && via && !readOnlyPreview) props.onEditLegs(modifyVia(draft, via))
      }}
      onDoubleClick={(e) => {
        if (stopPlacement || draft || targetInfo(e.target).stop || targetInfo(e.target).vehicle) return
        props.onMove(anchoredZoom(v, { x: e.clientX, y: e.clientY }, 1.6))
      }}
    >
      <div className="map-buffer" style={{ transform, width: base.width, height: base.height }}>
        <canvas aria-hidden="true" ref={canvas} />
        <MapLabels view={base} layers={layers} markers={markers} lowPower={lowPower} />
      </div>
      <div
        className="vector-buffer"
        inert={!!stopPlacement}
        style={{ transform, width: base.width, height: base.height }}
      >
        {(layers.routes || draft) && <RouteLayer
          view={base}
          routes={routes}
          route={route}
          reverse={selectedVehicle?.reverse}
          draft={draft}
          geometry={display}
        />}
        {location && (
          <div
            className="user-position"
            style={{ left: toScreen(base, location).x, top: toScreen(base, location).y }}
          />
        )}
        <StopMarkers
          base={base}
          markers={markers}
          highlighted={highlighted}
          selected={selected}
          tram={tram}
          color={meta?.color}
          textColor={meta?.textColor}
          onStop={pickStop}
          hidden={hiddenMarkers}
        />
        {viaPoints?.map((leg, l) =>
          leg.map((pt, i) => {
            const p = toScreen(base, pt)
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
      </div>
      {tip?.ghost && (
        <svg className="routes-layer" width={v.width} height={v.height} aria-hidden="true">
          <circle cx={tip.ghost.x} cy={tip.ghost.y} r={7} fill="white" stroke="#282a2f" strokeWidth={2} />
        </svg>
      )}
      {stopPlacement && (selectedPlacement || clickedPlacement) && (
        <div className={`stop-placement-layer ${stopPlacement.tram ? 'tram' : ''}`} aria-hidden="true">
          {selectedPlacement && clickedPlacement && distance(selectedPlacement, clickedPlacement) > 5 && (
            <svg className="routes-layer" width={v.width} height={v.height}>
              <line
                x1={clickedPlacement.x}
                y1={clickedPlacement.y}
                x2={selectedPlacement.x}
                y2={selectedPlacement.y}
                stroke="currentColor"
                strokeWidth="2"
                strokeDasharray="3 4"
              />
              <circle cx={clickedPlacement.x} cy={clickedPlacement.y} r="2.5" fill="currentColor" />
            </svg>
          )}
          {selectedPlacement ? (
            <span
              className="new-stop-marker"
              data-stop-preview
              style={{ left: selectedPlacement.x, top: selectedPlacement.y }}
            >
              <TransportGlyph type={stopPlacement.tram ? 'tram' : 'bus'} size={23} />
            </span>
          ) : (
            clickedPlacement && (
              <span className="new-stop-marker invalid" style={{ left: clickedPlacement.x, top: clickedPlacement.y }}>
                <Crosshair size={22} />
              </span>
            )
          )}
        </div>
      )}
      {!draft && (
        <VehicleLayer
          routes={routes}
          clock={clock}
          view={v}
          numbers={layers.numbers}
          selectedId={selectedVehicle?.id}
          followingId={props.followingId}
          onFollow={props.onFollow}
        />
      )}
      {platformPins.length > 0 && (
        <svg className="platform-leaders" width={v.width} height={v.height} aria-hidden="true">
          {platformPins.map(({ p, anchor, point }) => (
            <g key={`${p.stopId}:${p.node}`}>
              <line x1={anchor.x} y1={anchor.y} x2={point.x} y2={point.y} stroke="#508cd6" strokeWidth="1.7" />
              <circle cx={anchor.x} cy={anchor.y} r="3" stroke="white" strokeWidth="1.5" fill="#216ee8" />
            </g>
          ))}
        </svg>
      )}
      {platformPins.map(({ p, point }) => {
        return (
          <button
            key={`${p.stopId}:${p.node}`}
            data-platform={p.node}
            className={`platform-marker ${p.node === props.previewPlatform && p.stopId === props.previewPlatformStopId ? 'active' : ''}`}
            style={{ left: point.x, top: point.y }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => props.onPlatform(p)}
            aria-label={`Платформа ${p.label}: ${p.direction}, ${p.street}`}
          >
            <span>{p.label}</span>
            <svg width="13" height="13" viewBox="0 0 20 20" style={{ transform: `rotate(${p.angle}rad)` }}>
              <path d="m3 10 13 0m-5-5 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2.5" />
            </svg>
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
      {solving && (
        <div className="routing-progress" role="status">
          Перестраиваем маршрут…
        </div>
      )}
    </div>
  )
}
