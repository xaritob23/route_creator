import type { Geometry, RouteDraft, RouteItinerary } from '../types/transit'
import { computeGeometry, returnDraft } from './routingEngine'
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
  return itineraries.length > 0 && new Set(itineraries.map(t => t.id)).size === itineraries.length && itineraries.every(t => {
    if (!t.id || clockMinutes(t.start) === undefined || clockMinutes(t.end) === undefined || t.stopIds.length < (t.direction === 'loop' ? 3 : 2)) return false
    const geometry = itineraryGeometry(route, t)
    return !geometry.error && geometry.length > 0
  })
}
