import type { Geometry, RouteDraft, RouteItinerary } from '../types/transit'
import { changeStops, computeGeometry, returnDraft } from './routingEngine'
import { clockMinutes, defaultHours } from './scheduledService'

/** Derive independent copies without mutating or discarding legacy route fields. */
export function materializeItineraries(route: RouteDraft): RouteItinerary[] {
  if (route.itineraries) return structuredClone(route.itineraries)
  const backward = route.direction === 'bidirectional' ? returnDraft(route) : undefined
  const defaults = defaultHours(route.category)
  const definitions = route.serviceSchedule?.trips ?? [
    { id: 'legacy-forward', direction: 'forward' as const, description: route.forwardDescription ?? '', ...defaults },
    ...(backward ? [{ id: 'legacy-backward', direction: 'backward' as const, description: route.returnDescription ?? '', ...defaults }] : []),
  ]
  const pairIndex = { forward: 0, backward: 0 }
  return definitions.flatMap((trip): RouteItinerary[] => {
    const isBack = trip.direction === 'backward'
    const source = isBack ? backward : route
    if (!source) return []
    const ordinal = pairIndex[trip.direction]++
    return [{
      id: trip.id,
      pairId: backward ? `legacy-pair-${ordinal}` : undefined,
      pairDirection: backward ? trip.direction : undefined,
      description: trip.description,
      start: trip.start,
      end: trip.end,
      direction: !isBack && route.direction === 'loop' ? 'loop' : 'oneway',
      stopIds: [...source.stopIds],
      legs: structuredClone(source.legs),
      platforms: source.platforms ? [...source.platforms] : undefined,
    }]
  })
}

export function itineraryDraft(route: RouteDraft, itinerary: RouteItinerary): RouteDraft {
  return { ...route, direction: itinerary.direction, stopIds: itinerary.stopIds, legs: itinerary.legs,
    platforms: itinerary.platforms, returnStopIds: undefined, returnStopPlatforms: undefined,
    returnPlatforms: undefined, returnLegs: undefined, itineraries: undefined }
}

export function itineraryGeometry(route: RouteDraft, itinerary: RouteItinerary): Geometry {
  return computeGeometry(itineraryDraft(route, itinerary))
}

export function validItineraries(route: RouteDraft, itineraries: RouteItinerary[]): boolean {
  return itineraries.some(t => t.enabled !== false) && new Set(itineraries.map(t => t.id)).size === itineraries.length && itineraries.every(t => {
    if (!t.id) return false
    if (t.enabled === false) return true
    if (!t.id || clockMinutes(t.start) === undefined || clockMinutes(t.end) === undefined || t.stopIds.length < (t.direction === 'loop' ? 3 : 2)) return false
    const geometry = itineraryGeometry(route, t)
    return !geometry.error && geometry.length > 0
  })
}


/** Consistent labels across the editor, stop panel and route details. */
export function itineraryLabel(itineraries: RouteItinerary[], trip: RouteItinerary): string {
  const pairs = [...new Set(itineraries.map(t => t.pairId).filter((id): id is string => !!id))]
  const name = trip.pairId ? `Пара ${pairs.indexOf(trip.pairId) + 1} · ${trip.pairDirection === 'backward' ? 'Обратно' : 'Туда'}` : `Рейс ${itineraries.indexOf(trip) + 1}`
  return trip.description ? `${name} · ${trip.description}` : name
}

/** Reorder/remove by occurrence rather than stop ID: a stop can appear twice. */
export function reorderItineraryStops(route: RouteDraft, itinerary: RouteItinerary, order: number[]) {
  const base = itineraryDraft(route, itinerary)
  const ids = order.map(i => itinerary.stopIds[i])
  const next = changeStops(base, ids)
  next.platforms = order.map(i => itinerary.platforms?.[i] ?? null)
  const ordered = (indices: number[], stops: string[]) =>
    itinerary.direction === 'loop' && stops.length > 1 && stops[0] !== stops[stops.length - 1] ? [...indices, indices[0]] : indices
  const oldOrder = ordered(itinerary.stopIds.map((_, i) => i), itinerary.stopIds)
  const newOrder = ordered(order, ids)
  next.legs = newOrder.slice(1).map((end, i) => {
    const oldLeg = oldOrder.findIndex((start, j) => start === newOrder[i] && oldOrder[j + 1] === end)
    return oldLeg < 0 ? [] : itinerary.legs[oldLeg] ?? []
  })
  return next
}

/** Insert by occurrence so repeated stops retain their own platforms and detours. */
export function insertItineraryStop(route: RouteDraft, itinerary: RouteItinerary, index: number, id: string, platform: number | null) {
  if (!Number.isInteger(index) || index < 1 || index >= itinerary.stopIds.length) throw new RangeError('Insertion must be between existing stops')
  const ids = [...itinerary.stopIds]
  ids.splice(index, 0, id)
  const result = changeStops(itineraryDraft(route, itinerary), ids)
  const platforms = itinerary.stopIds.map((_, i) => itinerary.platforms?.[i] ?? null)
  platforms.splice(index, 0, platform)
  result.platforms = platforms
  // Index the original visits, not IDs: stops and platforms may be repeated.
  const old = itinerary.stopIds.map((_, i) => i)
  const next = [...old]
  next.splice(index, 0, -1)
  const close = (indices: number[], stops: string[]) => itinerary.direction === 'loop' && stops.length > 1 && stops[0] !== stops[stops.length - 1] ? [...indices, indices[0]] : indices
  const oldPath = close(old, itinerary.stopIds), newPath = close(next, ids)
  result.legs = newPath.slice(1).map((end, i) => {
    const start = newPath[i]
    const oldLeg = oldPath.findIndex((node, j) => start !== -1 && end !== -1 && node === start && oldPath[j + 1] === end)
    return oldLeg < 0 ? [] : itinerary.legs[oldLeg] ?? []
  })
  return result
}
