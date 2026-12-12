import { edges } from '../data/cityMapData'
import type { CustomStop, Geometry, RouteDraft, RouteItinerary, ViaPoint } from '../types/transit'
import { computeGeometryWithExtraStops, coord, closestOnSegment, distance } from './routingEngine'

function validPoint(point: ViaPoint, tram: boolean) {
  const edge = edges[point?.edgeId]
  if (!edge || edge.flags & 128 || (edge.kind === 6) !== tram || !Number.isInteger(point.segment) || point.segment < 0 || point.segment % 2 || point.segment + 3 >= edge.coords.length || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false
  return distance(point, closestOnSegment(point, coord(edge, point.segment), coord(edge, point.segment + 2))) < 0.1
}
function anchor(id: string, point: ViaPoint, tram: boolean): CustomStop {
  return { id, name: 'Граница карты', x: point.x, y: point.y, nodes: [], hasTram: tram, position: {edgeId: point.edgeId, segment: point.segment, fraction: 0}, attachment: point }
}

/** Build two real road paths; the gap is never joined by a fictitious road. */
export function outsideGeometry(route: RouteDraft, itinerary: RouteItinerary): Geometry {
  const outside = itinerary.outside!
  const empty: Geometry = { stopIds: itinerary.stopIds, stops: [], points: [], distances: [], length: 0, sections: [], platforms: [] }
  const fail = (error: string): Geometry => ({ ...empty, error })
  const tram = route.type === 'tram', index = outside.afterStop, ids = itinerary.stopIds
  if (itinerary.direction === 'loop') return fail('Внешний участок пока доступен только для некольцевого рейса')
  if (!Number.isInteger(index) || index < 0 || index >= ids.length || !Number.isFinite(outside.minutes) || outside.minutes <= 0 || outside.minutes > 1440 || !validPoint(outside.exit, tram) || (outside.entry && !validPoint(outside.entry, tram))) return fail('Проверьте точки и время внешнего участка')
  if (!outside.entry && index !== ids.length - 1) return fail('Без точки возвращения внешний участок должен завершать рейс')
  const exitId = '__outside_exit__', entryId = '__outside_entry__'
  const beforeIds = [...ids.slice(0, index + 1), exitId]
  const common = { ...route, direction: 'oneway' as const, externalSection: undefined, itineraries: undefined, returnStopIds: undefined, returnStopPlatforms: undefined, returnPlatforms: undefined, returnLegs: undefined }
  const pre = computeGeometryWithExtraStops({ ...common, stopIds: beforeIds, legs: [...itinerary.legs.slice(0, index), []], platforms: [...(itinerary.platforms?.slice(0, index + 1) ?? Array(index + 1).fill(null)), null] }, [anchor(exitId, outside.exit, tram)])
  if (pre.error || pre.points.length < 2) return fail(pre.error || 'Нет пути до выезда')
  const exitIndex = pre.points.length - 1
  if (outside.entry && index >= ids.length - 1) return { ...pre, stopIds: ids, stops: pre.stops.slice(0, -1), platforms: pre.platforms.slice(0, -1), sections: pre.sections.filter(s => s.leg < index), error: 'Добавьте остановку после возвращения' }
  if (!outside.entry) return { ...pre, stopIds: ids, stops: pre.stops.slice(0, -1), platforms: pre.platforms.slice(0, -1), sections: pre.sections.filter(s => s.leg < index), outside: { afterStop: index, exitIndex, minutes: outside.minutes } }
  const afterIds = [entryId, ...ids.slice(index + 1)]
  const post = computeGeometryWithExtraStops({ ...common, stopIds: afterIds, legs: [[], ...itinerary.legs.slice(index + 1)], platforms: [null, ...(itinerary.platforms?.slice(index + 1) ?? Array(ids.length - index - 1).fill(null))] }, [anchor(entryId, outside.entry, tram)])
  if (post.error || post.points.length < 2) return fail(post.error || 'Нет пути от въезда')
  const offset = pre.points.length, dist = pre.length
  return {
    stopIds: ids, points: [...pre.points, ...post.points], distances: [...pre.distances, ...post.distances.map(d => d + dist)], length: dist + post.length,
    stops: [...pre.stops.slice(0, -1), ...post.stops.slice(1).map(i => i + offset)],
    platforms: [...pre.platforms.slice(0, -1), ...post.platforms.slice(1)],
    sections: [...pre.sections.filter(s => s.leg < index), ...post.sections.filter(s => s.leg > 0).map(s => ({ ...s, leg: s.leg + index, start: s.start + offset, end: s.end + offset }))],
    outside: { afterStop: index, exitIndex, entryIndex: offset, minutes: outside.minutes },
  }
}
