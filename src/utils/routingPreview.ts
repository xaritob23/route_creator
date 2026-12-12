import RoutingWorker from './routing.worker?worker&inline'
import { edges, nodes, TRANSIT_STOPS } from '../data/cityMapData'
import { previewVia, routeCustomStops, type ViaChange } from './routingEngine'
import type { RouteDraft, ViaPoint } from '../types/transit'

export type RoutePreview = ReturnType<typeof previewVia>
type Work = { id: number; draft: RouteDraft; change: ViaChange; via: ViaPoint; resolve: (value?: RoutePreview) => void }
let instance: Worker | undefined,
  ready = false,
  failed = false,
  nextId = 0
let active: Work | undefined, pending: Work | undefined

function flush() {
  if (active || !pending || !ready) return
  active = pending
  pending = undefined
  if (failed) {
    const work = active
    active = undefined
    work.resolve(previewVia(work.draft, work.change, work.via))
    flush()
  } else {
    const { resolve: _resolve, ...message } = active
    instance!.postMessage({ ...message, customStops: routeCustomStops(message.draft) })
  }
}

export function warmUpRouting() {
  if (instance || failed) return
  function fallback() {
    failed = true
    ready = true
    instance?.terminate()
    instance = undefined
    if (active) {
      const work = active
      active = undefined
      try {
        work.resolve(previewVia(work.draft, work.change, work.via))
      } catch {
        work.resolve(undefined)
      }
    }
    flush()
  }
  try {
    if (typeof Worker === 'undefined') return fallback()
    instance = new RoutingWorker()
    instance.onerror = fallback
    instance.onmessage = ({ data }) => {
      if (data.error) return fallback()
      if (data.ready) ready = true
      else if (active && data.id === active.id) {
        active.resolve(data.result)
        active = undefined
      }
      flush()
    }
    instance.postMessage({ source: { edges, nodes, stops: TRANSIT_STOPS } })
  } catch {
    fallback()
  }
}

// Coalesce intermediate drags: at most one active calculation and the latest
// pending target. Old pointer events cannot build up a routing backlog.
export function requestRoutePreview(
  draft: RouteDraft,
  change: ViaChange,
  via: ViaPoint
): Promise<RoutePreview | undefined> {
  warmUpRouting()
  return new Promise((resolve) => {
    pending?.resolve(undefined)
    pending = { id: ++nextId, draft, change, via, resolve }
    flush()
  })
}
