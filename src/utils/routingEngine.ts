import { edges, nodes, TRANSIT_STOPS, nearbyEdges, getStop } from '../data/cityMapData'
import { isCustomStop, type CustomStop, type RouteDraft, type ViaPoint } from '../types/transit'
import { createRoutingEngine, type ViaChange } from './routingCore'
export type { ViaChange } from './routingCore'

const engine = createRoutingEngine({ edges, nodes, stops: TRANSIT_STOPS }, nearbyEdges)

export const {
  distance,
  interpolate,
  coord,
  closestOnSegment,
  nearestStop,
  snapToRoad,
  returnVia,
  orderedStops,
  changeStops,
  modifyVia,
  hitRoute,
} = engine

export function routeCustomStops(draft: RouteDraft): CustomStop[] {
  const stops: CustomStop[] = []
  for (const id of new Set([...draft.stopIds, ...(draft.returnStopIds ?? [])])) {
    const stop = getStop(id)
    if (stop && isCustomStop(stop)) stops.push(stop)
  }
  return stops
}

export function returnDraft(draft: RouteDraft) {
  return engine.returnDraft(draft, routeCustomStops(draft))
}

export function changeReturnStops(draft: RouteDraft, ids: string[]) {
  return engine.changeReturnStops(draft, ids, routeCustomStops(draft))
}

export function computeGeometry(draft: RouteDraft, reverse = false) {
  return engine.computeGeometry(draft, reverse, routeCustomStops(draft))
}

export function computeGeometryWithExtraStops(draft: RouteDraft, extra: CustomStop[]) {
  return engine.computeGeometry(draft, false, [...routeCustomStops(draft), ...extra])
}

export function previewVia(draft: RouteDraft, change: ViaChange, via: ViaPoint) {
  return engine.previewVia(draft, change, via, routeCustomStops(draft))
}
