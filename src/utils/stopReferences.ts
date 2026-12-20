import type { RouteDraft } from '../types/transit'

/** Independent itineraries supersede stale legacy stop lists. Disabled trips are retained. */
export function routeUsesStop(route: RouteDraft, id: string): boolean {
  if (route.itineraries) return route.itineraries.some(t => t.stopIds.includes(id))
  return route.stopIds.includes(id) || !!route.returnStopIds?.includes(id)
}
