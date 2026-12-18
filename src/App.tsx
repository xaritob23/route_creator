import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Moon, Sun, PanelLeftOpen, X } from 'lucide-react'
import { getStop, info, project, setCustomStops, TRANSIT_STOPS } from './data/cityMapData'
import { useCamera } from './map/useCamera'
import { changeStops, changeReturnStops, computeGeometry, distance, nearestStop, returnDraft } from './utils/routingEngine'
import { loadRoutes, makeRoute, saveRoutes, vehiclesAt } from './utils/simulation'
import {
  isCustomStop,
  type CustomStop,
  type Layers,
  type Point,
  type RouteDraft,
  type RouteData,
  type CustomStopRecord,
  type TransitRoute,
  type Vehicle,
} from './types/transit'
import {
  MemoCatalog as Catalog,
  MemoRoutePanel as RoutePanel,
  MemoStopPanel as StopPanel,
} from './components/SidebarPanel'
import { MemoRouteBuilderPanel as RouteBuilderPanel } from './components/RouteBuilderPanel'
import { TransitMap } from './components/TransitMap'
import { Help, MapControls } from './components/MapControls'
import { newServiceSchedule } from './utils/scheduledService'
import { insertItineraryStop, itineraryDraft, itineraryGeometry, materializeItineraries } from './utils/routeItineraries'
import { SimulationClock } from './utils/simulationClock'
import { MemoPlatformPicker as PlatformPicker, type PlatformRequest } from './components/PlatformPicker'
import { platformsAt, platformPosition, type Platform } from './utils/platforms'
import { isPlaceholderNumber } from './utils/numberGenerator'
import { useStableActions, useSettledValue } from './utils/useStableActions'
import { warmUpRouting } from './utils/routingPreview'
import { CityManager } from './components/CityManager'
import { loadTheme, saveTheme } from './utils/theme'
import { selectPlatformOrOpenPicker } from './utils/platformSelection'
import { CustomStopEditor, type CustomStopForm } from './components/CustomStopEditor'
import {
  loadCustomStops,
  makeCustomStop,
  newStopId,
  saveCustomStops,
  snapStopPosition,
  stopAttachmentPoint,
} from './utils/customStops'

interface Editor {
  id?: string
  draft: RouteDraft
  undo: { draft: RouteDraft; numberChanged: boolean }[]
}
interface Selection {
  routeId?: string
  vehicleId?: string
  stopId?: string
  stopPlatform?: number
}
interface Toast {
  text: string
  undo?: () => void
}

function useSimulation(running: boolean, rate: number, observe: boolean) {
  const [time, setTime] = useState(0)
  const clock = useRef(new SimulationClock()).current
  useEffect(() => {
    clock.configure(running, rate)
    setTime(clock.now())
    if (!running || !observe) return
    const timer = setInterval(() => {
      if (!document.hidden) setTime(clock.now())
    }, 500)
    return () => clearInterval(timer)
  }, [running, rate, clock, observe])
  return { time, clock }
}

function defaultNumber(routes: TransitRoute[]) {
  let n = 1
  while (routes.some((r) => r.data.number === String(n))) n++
  return String(n)
}

export function App() {
  const [customStops, setOwnedStops] = useState(() => {
    const stops = loadCustomStops()
    setCustomStops(stops)
    return stops
  })
  const [routes, setRoutes] = useState(loadRoutes)
  const saved = useRef(routes)
  const [selection, setSelection] = useState<Selection>({})
  const [following, setFollowing] = useState(false)
  const [editor, setEditor] = useState<Editor>()
  const [platformRequest, setPlatformRequest] = useState<PlatformRequest>()
  const [platformPreview, setPlatformPreview] = useState<Platform>()
  const [stopForm, setStopForm] = useState<CustomStopForm>()
  const [routingBusy, setRoutingBusy] = useState(false)
  const [previewReturn, setPreviewReturn] = useState(false)
  const [selectedItineraryId, setSelectedItineraryId] = useState<string>()
  const [insertMode, setInsertMode] = useState(false)
  const [insertGap, setInsertGap] = useState<{ itineraryId: string; index: number; left: string; right: string }>()
  const [collapsed, setCollapsed] = useState(false)
  const [layers, setLayers] = useState<Layers>({ stops: true, routes: true, rails: false, names: true, numbers: true, metro: true })
  const [speed, setSpeed] = useState(1)
  const [paused, setPaused] = useState(false)
  const [help, setHelp] = useState(false)
  const [darkTheme, setDarkTheme] = useState(() => loadTheme() === 'dark')
  const [lowPower, setLowPower] = useState(() => localStorage.getItem('transit-low-power') === '1')
  const [locating, setLocating] = useState(false)
  const [location, setLocation] = useState<Point>()
  const [toast, setToast] = useState<Toast>()
  const panel = useRef<HTMLElement>(null)
  const [sheetHeight, setSheetHeight] = useState(0)
  const camera = useCamera(collapsed, sheetHeight, lowPower)
  const settledMiddle = useSettledValue(camera.middle)
  const { time, clock } = useSimulation(
    !!routes.length && !paused,
    speed,
    !!(selection.routeId || selection.stopId) && !editor && !stopForm
  )
  const [calendarTick, setCalendarTick] = useState(0)
  useEffect(() => {
    if (!(selection.routeId || selection.stopId) || !routes.some((r) => r.data.serviceSchedule?.clock === 'real')) return
    const timer = setInterval(() => setCalendarTick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [selection.routeId, selection.stopId, routes])
  const vehicles = useMemo(
    () => routes.filter((r) => r.data.visible).flatMap((r) => vehiclesAt(r, time)),
    [routes, time, calendarTick]
  )
  const route = routes.find((r) => r.data.id === selection.routeId)
  const vehicle = vehicles.find((v) => v.id === selection.vehicleId)
  const stop = selection.stopId ? getStop(selection.stopId) : undefined
  const draft = editor?.draft
  const editedStopId = stopForm?.id
  const stopLocked =
    !!editedStopId &&
    (routes.some((r) => (r.data.stopIds.includes(editedStopId) || r.data.returnStopIds?.includes(editedStopId) || r.data.itineraries?.some(t => t.stopIds.includes(editedStopId)))) || !!(draft?.stopIds.includes(editedStopId) || draft?.returnStopIds?.includes(editedStopId) || draft?.itineraries?.some(t => t.stopIds.includes(editedStopId))))
  const stopPoint = useMemo(
    () => stopForm?.position && stopAttachmentPoint(stopForm.position, stopForm.hasTram),
    [stopForm?.position, stopForm?.hasTram]
  )
  const stopCompatible = !draft || (draft.type === 'tram') === stopForm?.hasTram
  useEffect(() => {
    if (!editor) return
    const timer = setTimeout(warmUpRouting, 400)
    return () => clearTimeout(timer)
  }, [!!editor])
  const geometry = useMemo(
    () => draft && computeGeometry(draft),
    [draft?.type, draft?.direction, draft?.stopIds, draft?.legs, draft?.platforms, draft?.returnPlatforms, customStops]
  )

  const returnGeometry = useMemo(
    () => draft?.direction === 'bidirectional' && draft.stopIds.length >= 2 && (draft.returnStopIds?.length ?? draft.stopIds.length) >= 2
      ? computeGeometry(draft, true)
      : undefined,
    [draft?.type, draft?.direction, draft?.stopIds, draft?.legs, draft?.platforms, draft?.returnPlatforms, draft?.returnStopIds, draft?.returnStopPlatforms, draft?.returnLegs, customStops]
  )
  const selectedItinerary = draft?.itineraries?.find(t => t.id === selectedItineraryId) ?? draft?.itineraries?.[0]
  const insertIndex = insertGap && selectedItinerary?.id === insertGap.itineraryId && selectedItinerary.stopIds[insertGap.index - 1] === insertGap.left && selectedItinerary.stopIds[insertGap.index] === insertGap.right ? insertGap.index : undefined
  const showingReturn = !!draft && !selectedItinerary && draft.direction === 'bidirectional' && draft.stopIds.length >= 2 && previewReturn
  const mapDraft = useMemo(() => draft && (selectedItinerary ? itineraryDraft(draft, selectedItinerary) : showingReturn ? returnDraft(draft) : draft), [draft, selectedItinerary, showingReturn, customStops])
  const mapGeometry = useMemo(() => selectedItinerary && draft ? itineraryGeometry(draft, selectedItinerary) : showingReturn ? returnGeometry : geometry, [selectedItinerary, mapDraft, showingReturn, returnGeometry, geometry, customStops])

  const message = useCallback((text: string, undo?: () => void) => setToast({ text, undo }), [])
  useLayoutEffect(() => {
    if (!camera.mobile || !panel.current) return
    const sheet = panel.current
    const observer = new ResizeObserver(() => {
      sheet.closest<HTMLElement>('.app')?.style.setProperty('--sheet', `${sheet.offsetHeight}px`)
      const height = sheet.offsetHeight
      setSheetHeight((old) => (Math.abs(old - height) > 1 ? height : old))
    })
    observer.observe(sheet)
    return () => observer.disconnect()
  }, [camera.mobile])
  useEffect(() => {
    if (lowPower || !camera.mobile || !platformRequest || collapsed) return
    const frame = requestAnimationFrame(() => camera.fit(platformsAt(platformRequest.stopId).slice(0, 12), true))
    return () => cancelAnimationFrame(frame)
  }, [platformRequest?.stopId, camera.mobile, sheetHeight, collapsed, lowPower])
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

  function update(change: Partial<RouteDraft>, undoable = false) {
    if (!lowPower && change.type === 'tram' && draft?.type !== 'tram' && !draft?.stopIds.length) {
      const { middle, frame, view } = camera
      const stops = [...TRANSIT_STOPS, ...customStops].filter((s) => s.hasTram)
      const within = stops.filter(
        (s) =>
          Math.abs(s.x - middle.x) * view.zoom < frame.width * 0.4 &&
          Math.abs(s.y - middle.y) * view.zoom < frame.height * 0.4
      )
      if (within.length < 4 && stops.length > 0) {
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
            undo: undoable
              ? [
                  ...e.undo.slice(-39),
                  { draft: e.draft, numberChanged: change.number !== undefined && change.number !== e.draft.number },
                ]
              : e.undo,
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
              ...e.undo[e.undo.length - 1].draft,
              number: e.undo[e.undo.length - 1].numberChanged ? e.undo[e.undo.length - 1].draft.number : e.draft.number,
              customName: e.draft.customName,
              operator: e.draft.operator,
              description: e.draft.description,
              forwardDescription: e.draft.forwardDescription,
              returnDescription: e.draft.returnDescription,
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
    setPlatformRequest(undefined)
    setPlatformPreview(undefined)
    setStopForm(undefined)
    setCollapsed(false)
  }, [])

  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (!help && stopForm && e.key === 'Escape') {
        setStopForm(undefined)
        setCollapsed(false)
        return
      }
      if (help || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
      if (stopForm) return
      if (editor && (e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault()
        undo()
      }
      if (e.key === 'Escape') {
        if (platformRequest) {
          setPlatformRequest(undefined)
          setPlatformPreview(undefined)
        } else if (collapsed) setCollapsed(false)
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
  }, [editor, collapsed, undo, help, back, cancel, platformRequest, !!stopForm])

  function create(from?: string) {
    setSelectedItineraryId(undefined)
    setInsertMode(false)
    setInsertGap(undefined)
    setPreviewReturn(false)
    setFollowing(false)
    setCollapsed(false)
    const initial: RouteDraft = {
      number: defaultNumber(routes), customName: '',
      type: from && getStop(from).hasTram ? 'tram' : 'bus', direction: 'bidirectional',
      serviceSchedule: newServiceSchedule(true), vehicleCount: 2,
      stopIds: from ? [from] : [], legs: [],
    }
    setEditor({ draft: { ...initial, itineraries: materializeItineraries(initial) }, undo: [] })
  }

  function edit(r: TransitRoute) {
    setSelectedItineraryId(undefined)
    setInsertMode(false)
    setInsertGap(undefined)
    setPreviewReturn(false)
    const { id, visible: _visible, ...draft } = r.data
    setFollowing(false)
    setCollapsed(false)
    setEditor({ id, draft: { ...draft, itineraries: materializeItineraries(draft), serviceSchedule: draft.serviceSchedule ?? { clock: 'real', trips: [] } }, undo: [] })
    if (!lowPower) camera.fit(r.forward.geometry.points, true)
  }

  function chooseStop(id: string, fromSearch = false, platform?: number) {
    const s = getStop(id)
    if (!s || stopForm) return
    if (!draft) {
      setFollowing(false)
      setSelection({ stopId: id, stopPlatform: platform })
      setCollapsed(false)
      if (fromSearch || camera.mobile) camera.focus(s)
      return
    }
    if (selectedItinerary) {
      if (insertMode && insertIndex === undefined) return message('Сначала выберите промежуток между остановками в редакторе')
      selectPlatformOrOpenPicker(platform,
        node => { appendItineraryStop(id, fromSearch, '', node) },
        () => {
          setPlatformRequest({ stopId: id, itineraryId: selectedItinerary.id, append: true })
          setPlatformPreview(undefined)
          if (lowPower) camera.focus(s, camera.view.zoom)
          else camera.fit(platformsAt(id).slice(0, 12), true)
        })
    }
    else if (showingReturn) appendReturnStop(id, fromSearch)
    else appendStop(id, null, null, fromSearch)
  }

  function appendItineraryStop(id: string, focus = false, errorPrefix = '', platform: number | null = null) {
    if (!draft || !selectedItinerary || !draft.itineraries) return false
    const stop = getStop(id)
    if (!stop || stop.hasTram !== (draft.type === 'tram')) { message(`${errorPrefix}Выберите остановку для этого вида транспорта.`); return false }
    const base = itineraryDraft(draft, selectedItinerary)
    if (insertMode && insertIndex === undefined) { message(`${errorPrefix}Сначала выберите промежуток между остановками в редакторе`); return false }
    const next = insertMode
      ? insertItineraryStop(draft, selectedItinerary, insertIndex!, id, platform)
      : changeStops(base, [...selectedItinerary.stopIds, id])
    if (!insertMode) next.platforms[next.stopIds.length - 1] = platform
    const candidate = { ...base, ...next }
    const result = computeGeometry(candidate)
    if (result.error) { message(errorPrefix + result.error); return false }
    update({ itineraries: draft.itineraries.map(t => t.id === selectedItinerary.id ? { ...t, stopIds: next.stopIds, legs: next.legs, platforms: next.platforms } : t) }, true)
    if (insertMode) setInsertGap(undefined)
    if (focus) camera.focus(stop, Math.max(0.35, camera.view.zoom))
    return true
  }

  function appendReturnStop(id: string, focus = false, errorPrefix = '') {
    if (!draft) return false
    const stop = getStop(id)
    if (!stop || stop.hasTram !== (draft.type === 'tram')) {
      message(`${errorPrefix}Выберите остановку для этого вида транспорта.`)
      return false
    }
    const ids = draft.returnStopIds ?? [...draft.stopIds].reverse()
    if (ids.length < 2) return false
    if (id === ids[ids.length - 2] || id === ids[ids.length - 1]) {
      message('Эта остановка уже выбрана рядом с конечной')
      return false
    }
    const next = { ...draft, ...changeReturnStops(draft, [...ids.slice(0, -1), id, ids[ids.length - 1]]) }
    const result = computeGeometry(next, true)
    if (result.error) { message(errorPrefix + result.error); return false }
    update(next, true)
    if (focus) camera.focus(stop, Math.max(0.35, camera.view.zoom))
    return true
  }

  function appendStop(id: string, forward: number | null, backward: number | null, focus = false, errorPrefix = '') {
    if (!draft) return false
    const s = getStop(id)
    const ids = draft.stopIds
    if (ids.some((i) => getStop(i).hasTram !== s.hasTram)) {
      message(`${errorPrefix}Выберите остановку для этого вида транспорта.`)
      return false
    }
    if (ids[ids.length - 1] === id) {
      message('Эта остановка уже выбрана последней')
      return false
    }
    const closeLoop = ids.length >= 3 && id === ids[0]
    const next = closeLoop ? changeStops(draft, ids, 'loop') : changeStops(draft, [...ids, id])
    if (!closeLoop) {
      next.platforms[next.stopIds.length - 1] = forward
      next.returnPlatforms[next.stopIds.length - 1] = backward
    }
    const result = computeGeometry(next)
    if (result.error) {
      message(errorPrefix + result.error)
      return false
    }
    update(next, true)
    if (closeLoop) message('Кольцевой маршрут замкнут')
    if (focus) camera.focus(s, Math.max(0.35, camera.view.zoom))
    return true
  }

  function previewPlatform(p?: Platform) {
    setPlatformPreview(p)
    if (p) camera.focus(p, Math.max(camera.view.zoom, 0.95))
  }

  function applyPlatform(id: string, forward: number | null, backward: number | null) {
    if (!draft || !platformRequest) return
    const options = platformsAt(id)
    if (
      (forward != null && !options.some((p) => p.stopId === id && p.node === forward)) ||
      (backward != null && !options.some((p) => p.node === backward))
    )
      return message('Платформа не относится к выбранной остановке')
    if (platformRequest.itineraryId && platformRequest.append && draft.itineraries) {
      if (selectedItinerary?.id !== platformRequest.itineraryId) return
      if (!appendItineraryStop(id, false, '', forward)) return
      setPlatformRequest(undefined)
      setPlatformPreview(undefined)
      return
    }
    if (platformRequest.itineraryId && platformRequest.index != null && draft.itineraries) {
      const itinerary = draft.itineraries.find(t => t.id === platformRequest.itineraryId)
      if (!itinerary) return
      const ids = [...itinerary.stopIds]
      ids[platformRequest.index] = id
      const next = changeStops(itineraryDraft(draft, itinerary), ids)
      next.platforms[platformRequest.index] = forward
      const g = computeGeometry({ ...itineraryDraft(draft, itinerary), ...next })
      if (g.error) return message(g.error)
      update({ itineraries: draft.itineraries.map(t => t.id === itinerary.id ? { ...t, stopIds: next.stopIds, legs: next.legs, platforms: next.platforms } : t) }, true)
      setPlatformRequest(undefined)
      setPlatformPreview(undefined)
      return
    }
    if (platformRequest.returnOnly && platformRequest.index != null) {
      const ids = draft.returnStopIds ?? [...draft.stopIds].reverse()
      const choices = draft.returnStopPlatforms ?? ids.map((stopId) => {
        const i = draft.stopIds.indexOf(stopId)
        return i < 0 ? null : draft.returnPlatforms?.[i] ?? null
      })
      const nextChoices = [...choices]
      nextChoices[platformRequest.index] = forward
      const next = { ...draft, returnStopIds: ids, returnStopPlatforms: nextChoices, returnLegs: returnDraft(draft).legs }
      const g = computeGeometry(next, true)
      if (g.error) return message(g.error)
      update(next, true)
      setPlatformRequest(undefined)
      setPlatformPreview(undefined)
      return
    }
    if (platformRequest.index == null) {
      if (!appendStop(id, forward, backward)) return
    } else {
      const index = platformRequest.index,
        ids = [...draft.stopIds]
      ids[index] = id
      const next = changeStops(draft, ids)
      next.platforms[index] = forward
      next.returnPlatforms[index] = backward
      if (draft.returnStopPlatforms) {
        const returnIds = draft.returnStopIds ?? [...draft.stopIds].reverse()
        const returnIndex = returnIds.indexOf(draft.stopIds[index])
        if (returnIndex >= 0) {
          next.returnStopPlatforms = [...draft.returnStopPlatforms]
          next.returnStopPlatforms[returnIndex] = backward
        }
      }
      const g = computeGeometry(next)
      if (g.error) return message(g.error)
      update(next, true)
    }
    setPlatformRequest(undefined)
    setPlatformPreview(undefined)
  }

  function commitCustomStops(next: CustomStop[]) {
    try {
      saveCustomStops(next)
    } catch {
      message('Не удалось сохранить остановку. Проверьте доступ браузера к локальному хранилищу.')
      return false
    }
    setCustomStops(next)
    setOwnedStops(next)
    return true
  }

  function openStopEditor(owned?: CustomStop) {
    if (routingBusy) return
    setCollapsed(false)
    if (stopForm) return
    setFollowing(false)
    setPlatformRequest(undefined)
    setPlatformPreview(undefined)
    setToast(undefined)
    setStopForm(
      owned
        ? { id: owned.id, name: owned.name, hasTram: owned.hasTram, position: owned.position }
        : { name: '', hasTram: draft?.type === 'tram' }
    )
    if (owned) camera.focus(owned, Math.max(camera.view.zoom, 0.65))
  }

  function changeStopForm(change: Partial<CustomStopForm>) {
    setStopForm((current) => {
      if (!current) return current
      if (change.hasTram !== undefined && change.hasTram !== current.hasTram) {
        if (stopLocked) return current
        return { ...current, ...change, position: undefined, clicked: undefined }
      }
      return { ...current, ...change }
    })
  }

  function placeStop(clicked: Point) {
    if (!stopForm || stopLocked) return
    changeStopForm({ clicked, position: snapStopPosition(clicked, stopForm.hasTram, camera.view.zoom) })
  }

  function saveStop() {
    if (!stopForm?.position) return
    const { id, name, hasTram, position } = stopForm
    const custom = makeCustomStop({ id: id ?? newStopId(), name, hasTram, position })
    if (!custom) return message('Укажите название и место остановки на карте.')
    const next = id ? customStops.map((s) => (s.id === id ? custom : s)) : [custom, ...customStops]
    if (!commitCustomStops(next)) return
    setStopForm(undefined)
    setCollapsed(false)
    if (id) {
      setRoutes((all) => all.map((r) => ((r.data.stopIds.includes(id) || r.data.returnStopIds?.includes(id) || r.data.itineraries?.some(t => t.stopIds.includes(id))) ? (makeRoute(r.data, r.launchedAt) ?? r) : r)))
      message('Изменения остановки сохранены')
    } else if (draft && stopCompatible) {
      if (selectedItinerary ? appendItineraryStop(custom.id, false, 'Остановка сохранена, но не добавлена. ') : showingReturn ? appendReturnStop(custom.id, false, 'Остановка сохранена, но не добавлена. ') : appendStop(custom.id, null, null, false, 'Остановка сохранена, но не добавлена. '))
        message(`«${custom.name}» добавлена в маршрут`)
    } else {
      if (!draft) {
        setSelection({ stopId: custom.id })
        camera.focus(custom)
      }
      message(`Остановка «${custom.name}» сохранена`)
    }
  }

  function deleteSelectedStop() {
    if (!stop || !isCustomStop(stop)) return
    if (routes.some((r) => (r.data.stopIds.includes(stop.id) || r.data.returnStopIds?.includes(stop.id) || r.data.itineraries?.some(t => t.stopIds.includes(stop.id)))) || draft?.stopIds.includes(stop.id) || draft?.returnStopIds?.includes(stop.id) || draft?.itineraries?.some(t => t.stopIds.includes(stop.id))) {
      message('Сначала удалите остановку из маршрутов, в которых она используется.')
      return
    }
    if (!commitCustomStops(customStops.filter((s) => s.id !== stop.id))) return
    back()
    message(`Остановка «${stop.name}» удалена`, () =>
      commitCustomStops([stop, ...customStops.filter((s) => s.id !== stop.id)])
    )
  }

  function snapStops(reverse = false) {
    if (!draft) return
    const next: string[] = []
    const ids = reverse ? draft.returnStopIds ?? [...draft.stopIds].reverse() : draft.stopIds
    for (const id of ids) {
      const s = getStop(id)
      const tram = draft.type === 'tram'
      const candidate = s.hasTram === tram ? s : nearestStop(s, tram)
      const replacement = customStops.reduce(
        (closest, owned) =>
          owned.hasTram === tram && (!closest || distance(s, owned) < distance(s, closest)) ? owned : closest,
        candidate
      )
      if (replacement && replacement.id !== next[next.length - 1]) next.push(replacement.id)
    }
    update(reverse ? changeReturnStops(draft, next) : changeStops(draft, next), true)
    if (!lowPower) camera.fit(next.map(getStop))
  }

  function showRoute(r: TransitRoute, fit = true) {
    setFollowing(false)
    setCollapsed(false)
    if (!r.data.visible) toggleVisibility(r.data.id)
    setSelection({ routeId: r.data.id })
    if (fit) camera.fit(r.compiledItineraries ? r.compiledItineraries.flatMap(i => i.trip.geometry.points) : [...r.forward.geometry.points, ...(r.backward?.geometry.points || [])])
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
    if (isPlaceholderNumber(draft.number)) return message('Сначала выберите свободный номер вместо 00')
    const number = draft.number.trim() || defaultNumber(routes)
    const created = makeRoute({ ...draft, number, id: editor?.id || `route-${Date.now()}`, visible: true }, clock.now())
    if (!created) return message('Не удалось связать остановки. Проверьте платформы в обоих направлениях.')
    setRoutes((list) => [created, ...list.filter((r) => r.data.id !== created.data.id)])
    setEditor(undefined)
    showRoute(created, !lowPower)
    message(
      paused ? 'Маршрут сохранён. Движение на паузе.' : `Маршрут № ${number} ${editor?.id ? 'обновлён' : 'запущен'}`
    )
  }

  function remove(r: TransitRoute) {
    back()
    setRoutes((list) => list.filter((item) => item.data.id !== r.data.id))
    message(`Маршрут № ${r.data.number} удалён`, () => setRoutes((list) => list.some((item) => item.data.id === r.data.id) ? list : [r, ...list]))
  }

  function clearRoutes() {
    if (!routes.length || !window.confirm(`Удалить все маршруты (${routes.length}) на этой карте? Свои остановки сохранятся.`)) return
    const removed = routes
    back()
    setRoutes([])
    message('Все маршруты удалены', () => setRoutes((current) => [
      ...removed.filter((r) => !current.some((item) => item.data.id === r.data.id)), ...current,
    ]))
  }

  function switchPreview(reverse: boolean) {
    setPreviewReturn(reverse)
    const next = reverse ? returnGeometry : geometry
    if (!lowPower && next && !next.error && next.points.length > 1) camera.fit(next.points, true)
  }

  function toggleVisibility(id: string) {
    setRoutes((list) =>
      list.map((r) => (r.data.id === id ? { ...r, data: { ...r.data, visible: !r.data.visible } } : r))
    )
  }

  function toggleVehicles(id: string) {
    setRoutes((list) => list.map((r) => r.data.id === id ? { ...r, data: { ...r.data, vehiclesVisible: r.data.vehiclesVisible === false } } : r))
    setFollowing(false)
    setSelection((current) => current.routeId === id ? { ...current, vehicleId: undefined } : current)
  }

  function locate() {
    if (!navigator.geolocation) return message('Геолокация недоступна в этом браузере')
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false)
        const p = project(position.coords.longitude, position.coords.latitude)
        if (info.radius ? Math.abs(p.x) > info.radius || Math.abs(p.y) > info.radius : p.x < -18650 || p.x > 16350 || p.y < -18450 || p.y > 20400)
          return message('Вы за пределами загруженной карты')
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
    if (mapGeometry?.points.length) camera.fit(mapGeometry.points, true)
    else if (!draft && route) showRoute(route)
    else camera.reset()
  }

  function exportJson() {
    const content = JSON.stringify({ version: 1, map: info.city ? info.date : 'moscow', routes: routes.map((r) => r.data), stops: customStops.map(({ id, name, hasTram, position }) => ({ id, name, hasTram, position })) }, null, 2)
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = info.city ? 'routes-city.json' : 'routes-moscow.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function importJson(file: File) {
    try {
      const data = JSON.parse(await file.text()) as { version: number; map: string; routes: RouteData[]; stops: CustomStopRecord[] }
      if (data.version !== 1 || data.map !== (info.city ? info.date : 'moscow') || !Array.isArray(data.routes) || !Array.isArray(data.stops)) throw Error()
      const stops = data.stops.map(makeCustomStop)
      if (stops.some((s) => !s) || new Set(stops.map((s) => s!.id)).size !== stops.length) throw Error()
      const validStops = stops as CustomStop[]
      setCustomStops(validStops)
      let imported: TransitRoute[]
      try {
        const records = data.routes.map((record) => makeRoute(record, clock.now()))
        if (records.some((r) => !r) || new Set(data.routes.map((r) => r.id)).size !== records.length) throw Error()
        imported = records as TransitRoute[]
      } finally {
        setCustomStops(customStops)
      }
      if (!window.confirm('Заменить текущие маршруты и свои остановки данными из файла?')) return
      if (!commitCustomStops(validStops)) return
      setRoutes(imported)
      back()
      message('Данные загружены из JSON')
    } catch {
      message('Не удалось загрузить JSON: неверный файл или данные не подходят этой карте')
    }
  }

  const actions = useStableActions({
    update,
    chooseStop,
    previewPlatform,
    applyPlatform,
    snapStops: () => snapStops(false),
    snapReturnStops: () => snapStops(true),
    showRoute,
    edit,
    remove,
    clearRoutes,
    switchPreview,
    toggleVisibility,
    chooseVehicle,
    create: () => create(),
    createFromStop: () => create(stop?.id),
    editCurrent: () => {
      if (route) edit(route)
    },
    removeCurrent: () => {
      if (route) remove(route)
    },
    toggleFollow: () => setFollowing((f) => !f),
    searchStop: (id: string, platform?: number) => chooseStop(id, true, platform),
    focusStop: (index: number) => {
      if (draft)
        camera.focus(platformPosition(draft.stopIds[index], draft.platforms?.[index] ?? geometry?.platforms[index]))
    },
    openPlatforms: (index: number) => {
      if (!draft) return
      const id = draft.stopIds[index]
      setPlatformRequest({ stopId: id, index })
      setPlatformPreview(undefined)
      if (lowPower) camera.focus(getStop(id), camera.view.zoom)
      else camera.fit(platformsAt(id).slice(0, 12), true)
    },
    focusReturnStop: (index: number) => {
      if (!draft) return
      const ids = draft.returnStopIds ?? [...draft.stopIds].reverse()
      camera.focus(platformPosition(ids[index], draft.returnStopPlatforms?.[index]))
    },
    openReturnPlatforms: (index: number) => {
      if (!draft) return
      const ids = draft.returnStopIds ?? [...draft.stopIds].reverse()
      setPlatformRequest({ stopId: ids[index], index, returnOnly: true })
      setPlatformPreview(undefined)
      if (lowPower) camera.focus(getStop(ids[index]), camera.view.zoom)
      else camera.fit(platformsAt(ids[index]).slice(0, 12), true)
    },
    cancelPlatforms: () => {
      setPlatformRequest(undefined)
      setPlatformPreview(undefined)
    },
    openHelp: () => setHelp(true),
    createStop: () => openStopEditor(),
    editStop: () => {
      if (stop && isCustomStop(stop)) openStopEditor(stop)
    },
    deleteStop: deleteSelectedStop,
    cancelStop: () => {
      setStopForm(undefined)
      setCollapsed(false)
    },
    area: (p?: Point) => (p ? camera.focus(p, 0.32) : camera.reset()),
    launch,
  })
  const mode = draft ? 'builder' : route || stop ? 'details' : 'catalog'
  const platformOptions = useMemo(
    () => (platformRequest ? platformsAt(platformRequest.stopId) : undefined),
    [platformRequest, customStops]
  )
  return (
    <main data-theme={darkTheme ? 'dark' : 'light'} className={`app ${collapsed ? 'collapsed' : ''} ${mode}`}>
      <div className="panel-anchor">
        <aside className="panel" ref={panel} aria-label="Панель транспорта" inert={collapsed}>
          <div className="theme-bar"><button type="button" className="theme-toggle" aria-label={darkTheme ? 'Включить светлую тему' : 'Включить тёмную тему'} onClick={() => setDarkTheme(current => { const next = !current; saveTheme(next ? 'dark' : 'light'); return next })}>{darkTheme ? <Sun size={15}/> : <Moon size={15}/>} {darkTheme ? 'Светлая тема' : 'Тёмная тема'}</button></div>
          {!draft && !route && !stop && !stopForm && (
            <div className="data-settings"><CityManager /><details>
              <summary>Данные и производительность</summary>
              <label><input type="checkbox" checked={lowPower} onChange={(e) => { setLowPower(e.target.checked); localStorage.setItem('transit-low-power', e.target.checked ? '1' : '0') }} /> Режим для слабого ПК (без автоотдаления и плавных перелётов)</label>
              <div><button className="link-button" onClick={exportJson}>Сохранить JSON</button>{' · '}
              <label className="link-button">Загрузить JSON<input type="file" accept="application/json,.json" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) void importJson(file); e.target.value = '' }} /></label></div>
            </details></div>
          )}
          {stopForm ? (
            <CustomStopEditor
              form={stopForm}
              point={stopPoint}
              locked={stopLocked}
              inRoute={!!draft}
              compatible={stopCompatible}
              onChange={changeStopForm}
              onCancel={actions.cancelStop}
              onSave={saveStop}
            />
          ) : draft && platformRequest ? (
            <PlatformPicker
              key={`${platformRequest.stopId}:${platformRequest.index}`}
              request={platformRequest}
              draft={platformRequest.itineraryId && selectedItinerary ? itineraryDraft(draft, selectedItinerary) : platformRequest.returnOnly && !draft.returnStopPlatforms ? { ...draft, returnStopPlatforms: (draft.returnStopIds ?? [...draft.stopIds].reverse()).map((id) => { const i = draft.stopIds.indexOf(id); return i < 0 ? null : draft.returnPlatforms?.[i] ?? null }) } : draft}
              preview={platformPreview}
              onPreview={actions.previewPlatform}
              onApply={actions.applyPlatform}
              onCancel={actions.cancelPlatforms}
            />
          ) : draft && editor && geometry ? (
            <RouteBuilderPanel
              editing={!!editor.id}
              busy={routingBusy}
              editingId={editor.id}
              routes={routes}
              customStops={customStops}
              draft={draft}
              center={settledMiddle}
              geometry={geometry}
              returnGeometry={returnGeometry}
              previewReturn={showingReturn}
              selectedItineraryId={selectedItinerary?.id}
              onSelectItinerary={(id) => { setSelectedItineraryId(id); setInsertGap(undefined) }}
              insertMode={insertMode}
              insertIndex={insertIndex}
              onInsertModeChange={(enabled) => { setInsertMode(enabled); setInsertGap(undefined) }}
              onInsertIndexChange={(index) => { if (selectedItinerary && index > 0 && index < selectedItinerary.stopIds.length) setInsertGap({ itineraryId: selectedItinerary.id, index, left: selectedItinerary.stopIds[index - 1], right: selectedItinerary.stopIds[index] }) }}
              onItineraryFocus={(index) => { if (selectedItinerary) camera.focus(platformPosition(selectedItinerary.stopIds[index], selectedItinerary.platforms?.[index] ?? mapGeometry?.platforms[index])) }}
              onItineraryPlatforms={(index) => { if (!selectedItinerary) return; const id = selectedItinerary.stopIds[index]; setPlatformRequest({ stopId: id, index, itineraryId: selectedItinerary.id }); setPlatformPreview(undefined); if (lowPower) camera.focus(getStop(id), camera.view.zoom); else camera.fit(platformsAt(id).slice(0, 12), true) }}
              onPreviewDirection={actions.switchPreview}
              onUpdate={actions.update}
              onSave={actions.launch}
              onUndo={undo}
              canUndo={editor.undo.length > 0}
              onCancel={cancel}
              onPick={actions.searchStop}
              onPickReturn={actions.searchStop}
              onSnap={actions.snapStops}
              onReturnSnap={actions.snapReturnStops}
              onFocus={actions.focusStop}
              onPlatforms={actions.openPlatforms}
              onReturnFocus={actions.focusReturnStop}
              onReturnPlatforms={actions.openReturnPlatforms}
              onCreateStop={actions.createStop}
            />
          ) : stop ? (
            <StopPanel
              stop={stop}
              platform={selection.stopPlatform}
              onPlatformSelect={(node) => setSelection(current => ({ ...current, stopPlatform: node }))}
              routes={routes}
              vehicles={vehicles}
              onRoute={actions.showRoute}
              onBack={back}
              onCreate={actions.createFromStop}
              onEdit={actions.editStop}
              onDelete={actions.deleteStop}
            />
          ) : route ? (
            <RoutePanel
              route={route}
              vehicles={vehicles}
              vehicle={vehicle}
              following={following}
              onToggleFollow={actions.toggleFollow}
              onToggleVehicles={() => toggleVehicles(route.data.id)}
              onStop={actions.searchStop}
              onVehicle={actions.chooseVehicle}
              onEdit={actions.editCurrent}
              onDelete={actions.removeCurrent}
              onBack={back}
            />
          ) : (
            <Catalog
              routes={routes}
              customStops={customStops}
              center={settledMiddle}
              onHelp={actions.openHelp}
              onSelect={actions.showRoute}
              onEdit={actions.edit}
              onCreate={actions.create}
              onStop={actions.searchStop}
              onToggle={actions.toggleVisibility}
              onRemove={actions.remove}
              onClear={actions.clearRoutes}
              onArea={actions.area}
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
                {draft ? `Остановки: ${selectedItinerary?.stopIds.length ?? draft.stopIds.length}` : 'Транспорт'}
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
        isTram={stopForm ? stopForm.hasTram : draft?.type === 'tram'}
        building={!!draft}
        view={camera.view}
        onZoom={camera.zoomBy}
        onLocate={locate}
        locating={locating}
        onReset={reset}
        hasRoute={draft ? (selectedItinerary?.stopIds.length ?? draft.stopIds.length) > 0 : !!route}
        onHelp={actions.openHelp}
        creatingStop={!!stopForm}
        onCreateStop={actions.createStop}
        createStopDisabled={routingBusy}
      />
      <TransitMap
        onMapReady={() => document.getElementById('loading-screen')?.remove()}
        view={camera.view}
        layers={layers}
        routes={routes}
        clock={clock}
        followingId={following ? selection.vehicleId : undefined}
        onFollow={camera.follow}
        platformOptions={platformOptions}
        previewPlatform={platformPreview?.node}
        onPlatform={previewPlatform}
        route={editor ? undefined : route}
        selected={editor ? undefined : stop?.id}
        selectedVehicle={editor ? undefined : vehicle}
        location={location}
        customStops={customStops}
        stopPlacement={
          stopForm
            ? {
                tram: stopForm.hasTram,
                clicked: stopForm.clicked,
                snapped: stopPoint,
                onPlace: stopLocked ? undefined : placeStop,
              }
            : undefined
        }
        draft={mapDraft}
        geometry={mapGeometry}
        lowPower={lowPower}
        onMove={(c) => {
          setFollowing(false)
          camera.move(c)
        }}
        onSelectRoute={showRoute}
        onVehicle={(id) => chooseVehicle(routes.flatMap((r) => vehiclesAt(r, clock.now())).find((v) => v.id === id))}
        onStop={(id, platform) => chooseStop(id, false, platform)}
        message={message}
        onBlank={() => {
          if (!editor && (route || stop)) back()
        }}
        onEditLegs={(legs) => update(selectedItinerary && draft?.itineraries ? { itineraries: draft.itineraries.map(t => t.id === selectedItinerary.id ? { ...t, legs } : t) } : showingReturn ? { returnLegs: legs } : { legs }, true)}
        onRoutingBusy={setRoutingBusy}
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
