import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, PanelLeftOpen, X } from 'lucide-react'
import { getStop, project, TRANSIT_STOPS } from './data/cityMapData'
import { useCamera } from './map/useCamera'
import { changeStops, computeGeometry, distance, nearestStop } from './utils/routingEngine'
import { loadRoutes, makeRoute, saveRoutes, vehiclesAt } from './utils/simulation'
import type { Layers, Point, RouteDraft, TransitRoute, Vehicle } from './types/transit'
import { Catalog, RoutePanel, StopPanel } from './components/SidebarPanel'
import { RouteBuilderPanel } from './components/RouteBuilderPanel'
import { TransitMap } from './components/TransitMap'
import { Help, MapControls } from './components/MapControls'

interface Editor {
  id?: string
  draft: RouteDraft
  undo: RouteDraft[]
}
interface Selection {
  routeId?: string
  vehicleId?: string
  stopId?: string
}
interface Toast {
  text: string
  undo?: () => void
}

function useSimulation(running: boolean, rate: number) {
  const [time, setTime] = useState(0)
  useEffect(() => {
    if (!running) return
    let previous = performance.now(),
      frame: number
    function next(now: number) {
      const dt = (now - previous) / 1000
      if (dt >= 1 / 30) {
        previous = now
        setTime((t) => t + Math.min(dt, 0.2) * rate)
      }
      frame = requestAnimationFrame(next)
    }
    frame = requestAnimationFrame(next)
    return () => cancelAnimationFrame(frame)
  }, [running, rate])
  return time
}

function defaultNumber(routes: TransitRoute[]) {
  let n = 1
  while (routes.some((r) => r.data.number === String(n))) n++
  return String(n)
}

export function App() {
  const [routes, setRoutes] = useState(loadRoutes)
  const saved = useRef(routes)
  const [selection, setSelection] = useState<Selection>({})
  const [following, setFollowing] = useState(false)
  const [editor, setEditor] = useState<Editor>()
  const [collapsed, setCollapsed] = useState(false)
  const [layers, setLayers] = useState<Layers>({ stops: true, rails: false, names: true, numbers: true, metro: true })
  const [speed, setSpeed] = useState(1)
  const [paused, setPaused] = useState(false)
  const [help, setHelp] = useState(false)
  const [locating, setLocating] = useState(false)
  const [location, setLocation] = useState<Point>()
  const [toast, setToast] = useState<Toast>()
  const panel = useRef<HTMLElement>(null)
  const camera = useCamera(collapsed)
  const time = useSimulation(!!routes.length && !paused, speed)
  const vehicles = useMemo(
    () => routes.filter((r) => r.data.visible).flatMap((r) => vehiclesAt(r, time)),
    [routes, time]
  )
  const route = routes.find((r) => r.data.id === selection.routeId)
  const vehicle = vehicles.find((v) => v.id === selection.vehicleId)
  const stop = selection.stopId ? getStop(selection.stopId) : undefined
  const draft = editor?.draft
  const geometry = useMemo(
    () => draft && computeGeometry(draft),
    [draft?.type, draft?.direction, draft?.stopIds, draft?.legs]
  )

  const message = useCallback((text: string, undo?: () => void) => setToast({ text, undo }), [])
  useLayoutEffect(() => {
    if (!camera.mobile || !panel.current) return
    const sheet = panel.current
    const observer = new ResizeObserver(() => {
      sheet.closest<HTMLElement>('.app')?.style.setProperty('--sheet', `${sheet.offsetHeight}px`)
    })
    observer.observe(sheet)
    return () => observer.disconnect()
  }, [camera.mobile])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(undefined), toast.undo ? 6000 : 3200)
    return () => clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    if (saved.current === routes) return
    saved.current = routes
    try {
      saveRoutes(routes)
    } catch {
      message('Браузер не разрешил сохранить маршруты на устройстве')
    }
  }, [routes, message])
  useEffect(() => {
    if (following && vehicle) camera.follow(vehicle)
  }, [vehicle, following, camera.follow])

  function update(change: Partial<RouteDraft>, undoable = false) {
    if (change.type === 'tram' && draft?.type !== 'tram' && !draft?.stopIds.length) {
      const { middle, frame, view } = camera
      const stops = TRANSIT_STOPS.filter((s) => s.hasTram)
      const within = stops.filter(
        (s) =>
          Math.abs(s.x - middle.x) * view.zoom < frame.width * 0.4 &&
          Math.abs(s.y - middle.y) * view.zoom < frame.height * 0.4
      )
      if (within.length < 4) {
        const nearest = nearestStop(middle, true)!
        camera.fit(stops.sort((a, b) => distance(nearest, a) - distance(nearest, b)).slice(0, 6))
      }
    }
    setEditor((e) =>
      !e
        ? e
        : {
            ...e,
            draft: { ...e.draft, ...change },
            undo: undoable ? [...e.undo.slice(-39), e.draft] : e.undo,
          }
    )
  }

  const undo = useCallback(() => {
    setEditor((e) =>
      !e?.undo.length
        ? e
        : {
            ...e,
            draft: {
              ...e.undo[e.undo.length - 1],
              number: e.draft.number,
              customName: e.draft.customName,
              vehicleCount: e.draft.vehicleCount,
            },
            undo: e.undo.slice(0, -1),
          }
    )
  }, [])

  const back = useCallback(() => {
    setFollowing(false)
    setSelection({})
    setCollapsed(false)
  }, [])
  const cancel = useCallback(() => {
    setEditor(undefined)
    setCollapsed(false)
  }, [])

  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (help || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
      if (editor && (e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault()
        undo()
      }
      if (e.key === 'Escape') {
        if (collapsed) setCollapsed(false)
        else if (editor) cancel()
        else back()
      }
      if (e.key === '/' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        setCollapsed(false)
        if (!editor) back()
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-search]')?.focus())
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [editor, collapsed, undo, help, back, cancel])

  function create(from?: string) {
    setFollowing(false)
    setCollapsed(false)
    setEditor({
      draft: {
        number: defaultNumber(routes),
        customName: '',
        type: from && getStop(from).hasTram ? 'tram' : 'bus',
        direction: 'bidirectional',
        vehicleCount: 2,
        stopIds: from ? [from] : [],
        legs: [],
      },
      undo: [],
    })
  }

  function edit(r: TransitRoute) {
    const { id, visible: _visible, ...draft } = r.data
    setFollowing(false)
    setCollapsed(false)
    setEditor({ id, draft, undo: [] })
    camera.fit(r.forward.geometry.points, true)
  }

  function chooseStop(id: string, fromSearch = false) {
    const s = getStop(id)
    if (!draft) {
      setFollowing(false)
      setSelection({ stopId: id })
      setCollapsed(false)
      if (fromSearch || camera.mobile) camera.focus(s)
      return
    }
    const ids = draft.stopIds
    if (ids.some((i) => getStop(i).hasTram !== s.hasTram))
      return message('Замените или очистите остановки другого типа')
    if (ids[ids.length - 1] === id) return message('Эта остановка уже выбрана последней')
    const closeLoop = ids.length >= 3 && id === ids[0]
    const next = closeLoop ? changeStops(draft, ids, 'loop') : changeStops(draft, [...ids, id])
    const result = computeGeometry(next)
    if (result.error) return message(result.error)
    update(next, true)
    if (closeLoop) message('Кольцевой маршрут замкнут')
    if (fromSearch) camera.focus(s, Math.max(0.35, camera.view.zoom))
  }

  function snapStops() {
    if (!draft) return
    const next: string[] = []
    for (const id of draft.stopIds) {
      const stop = nearestStop(getStop(id), draft.type === 'tram')
      if (stop && stop.id !== next[next.length - 1]) next.push(stop.id)
    }
    update(changeStops(draft, next), true)
    camera.fit(next.map(getStop))
  }

  function showRoute(r: TransitRoute) {
    setFollowing(false)
    setCollapsed(false)
    if (!r.data.visible) toggleVisibility(r.data.id)
    setSelection({ routeId: r.data.id })
    camera.fit([...r.forward.geometry.points, ...(r.backward?.geometry.points || [])])
  }

  function chooseVehicle(v?: Vehicle) {
    setFollowing(false)
    setCollapsed(false)
    if (v) {
      setSelection({ routeId: v.route.data.id, vehicleId: v.id })
      camera.focus(v, Math.max(0.48, camera.view.zoom))
    } else if (route) showRoute(route)
  }

  function launch() {
    if (!draft) return
    const number = draft.number.trim() || defaultNumber(routes)
    const created = makeRoute({ ...draft, number, id: editor?.id || `route-${Date.now()}`, visible: true }, time)
    if (!created) return message('Не удалось связать остановки. Проверьте путь и направление.')
    setRoutes((list) => [created, ...list.filter((r) => r.data.id !== created.data.id)])
    setEditor(undefined)
    showRoute(created)
    message(
      paused ? 'Маршрут сохранён. Движение на паузе.' : `Маршрут № ${number} ${editor?.id ? 'обновлён' : 'запущен'}`
    )
  }

  function remove(r: TransitRoute) {
    back()
    setRoutes((list) => list.filter((item) => item !== r))
    message(`Маршрут № ${r.data.number} удалён`, () => setRoutes((list) => [r, ...list]))
  }

  function toggleVisibility(id: string) {
    setRoutes((list) =>
      list.map((r) => (r.data.id === id ? { ...r, data: { ...r.data, visible: !r.data.visible } } : r))
    )
  }

  function locate() {
    if (!navigator.geolocation) return message('Геолокация недоступна в этом браузере')
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false)
        const p = project(position.coords.longitude, position.coords.latitude)
        if (p.x < -18650 || p.x > 16350 || p.y < -18450 || p.y > 20400)
          return message('Вы за пределами загруженной карты Москвы')
        setFollowing(false)
        setLocation(p)
        camera.focus(p)
      },
      () => {
        setLocating(false)
        message('Нет доступа к местоположению. Проверьте разрешения браузера.')
      },
      { timeout: 8000 }
    )
  }

  function reset() {
    setFollowing(false)
    if (geometry?.points.length) camera.fit(geometry.points, true)
    else if (!draft && route) showRoute(route)
    else camera.reset()
  }

  const mode = draft ? 'builder' : route || stop ? 'details' : 'catalog'
  return (
    <main className={`app ${collapsed ? 'collapsed' : ''} ${mode}`}>
      <div className="panel-anchor">
        <aside className="panel" ref={panel} aria-label="Панель транспорта" inert={collapsed}>
          {draft && editor && geometry ? (
            <RouteBuilderPanel
              editing={!!editor.id}
              draft={draft}
              center={camera.middle}
              geometry={geometry}
              onUpdate={update}
              onSave={launch}
              onUndo={undo}
              canUndo={editor.undo.length > 0}
              onCancel={cancel}
              onPick={(id) => chooseStop(id, true)}
              onSnap={snapStops}
              onFocus={(id) => camera.focus(getStop(id))}
            />
          ) : stop ? (
            <StopPanel
              stop={stop}
              routes={routes}
              vehicles={vehicles}
              onRoute={showRoute}
              onBack={back}
              onCreate={() => create(stop.id)}
            />
          ) : route ? (
            <RoutePanel
              route={route}
              vehicles={vehicles}
              vehicle={vehicle}
              following={following}
              onToggleFollow={() => setFollowing((f) => !f)}
              onStop={(id) => chooseStop(id, true)}
              onVehicle={chooseVehicle}
              onEdit={() => edit(route)}
              onDelete={() => remove(route)}
              onBack={back}
            />
          ) : (
            <Catalog
              routes={routes}
              center={camera.middle}
              onHelp={() => setHelp(true)}
              onSelect={showRoute}
              onEdit={edit}
              onCreate={() => create()}
              onStop={(id) => chooseStop(id, true)}
              onToggle={toggleVisibility}
              onArea={(p) => (p ? camera.focus(p, 0.32) : camera.reset())}
            />
          )}
        </aside>
        <button
          className="fold-button"
          aria-expanded={!collapsed}
          title={collapsed ? 'Открыть панель' : 'Свернуть панель'}
          onClick={() => setCollapsed((c) => !c)}
        >
          {camera.mobile ? (
            collapsed ? (
              <>
                <PanelLeftOpen size={17} />
                {draft ? `Остановки: ${draft.stopIds.length}` : 'Транспорт'}
                <ChevronUp size={16} />
              </>
            ) : (
              <ChevronDown size={19} />
            )
          ) : collapsed ? (
            <ChevronRight size={19} strokeWidth={2.5} />
          ) : (
            <ChevronLeft size={19} strokeWidth={2.5} />
          )}
        </button>
      </div>
      <MapControls
        layers={layers}
        onLayers={setLayers}
        paused={paused}
        onPause={() => setPaused((p) => !p)}
        speed={speed}
        onSpeed={(s) => {
          setSpeed(s)
          setPaused(false)
        }}
        isTram={draft?.type === 'tram'}
        building={!!draft}
        view={camera.view}
        onZoom={camera.zoomBy}
        onLocate={locate}
        locating={locating}
        onReset={reset}
        hasRoute={draft ? draft.stopIds.length > 0 : !!route}
        onHelp={() => setHelp(true)}
      />
      <TransitMap
        view={camera.view}
        layers={layers}
        routes={routes}
        vehicles={vehicles}
        route={editor ? undefined : route}
        selected={editor ? undefined : stop?.id}
        selectedVehicle={editor ? undefined : vehicle}
        location={location}
        draft={draft}
        geometry={geometry}
        onMove={(c) => {
          setFollowing(false)
          camera.move(c)
        }}
        onSelectRoute={showRoute}
        onVehicle={chooseVehicle}
        onStop={chooseStop}
        message={message}
        onBlank={() => {
          if (!editor && (route || stop)) back()
        }}
        onEditLegs={(legs) => update({ legs }, true)}
      />
      {toast && (
        <div key={toast.text} className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              className="toast-undo"
              onClick={() => {
                toast.undo?.()
                setToast(undefined)
              }}
            >
              Отменить
            </button>
          )}
          <button title="Закрыть" onClick={() => setToast(undefined)}>
            <X size={16} />
          </button>
        </div>
      )}
      {help && <Help close={() => setHelp(false)} />}
    </main>
  )
}

export default App
