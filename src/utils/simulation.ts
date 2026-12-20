import { info, getStop, stopMap, customStopGroup } from '../data/cityMapData'
import type { Geometry, RouteData, TransitRoute, Trip, Vehicle, TransportType, ServiceSchedule, RouteItinerary } from '../types/transit'
import { MAX_VEHICLES, TRANSPORT_META } from '../types/transit'
import { computeGeometry, interpolate } from './routingEngine'
import { clockMinutes, ServiceDispatcher, validSchedule } from './scheduledService'
import { itineraryGeometry, materializeItineraries, validItineraries } from './routeItineraries'
import { ItineraryDispatcher } from './itineraryDispatcher'

const acceleration = 1.5 // m/s^2

// Triangular speed profile for short legs, with a constant-speed cruise
// between acceleration and braking on longer legs. The timetable uses the
// exact same profile as the animation, independent of zoom and frame rate.
function profile(metres: number, speed: number) {
  const peak = Math.min(speed, Math.sqrt(metres * acceleration))
  const ramp = peak / acceleration
  return { peak, ramp, duration: peak ? metres / peak + ramp : 0 }
}

export function schedule(geometry: Geometry, type: TransportType): Trip {
  const { kph, dwell } = TRANSPORT_META[type]
  const speed = kph / 3.6
  const arrivals = [0]
  let duration = 0
  for (let i = 1; i < geometry.stops.length; i++) {
    const from = geometry.distances[geometry.stops[i - 1]]
    const to = geometry.distances[geometry.stops[i]]
    duration += profile(to - from, speed).duration
    arrivals.push(duration)
    duration += dwell
  }
  return { geometry, arrivals, duration, dwell, speed }
}

export function makeRoute(input: RouteData, launchedAt: number): TransitRoute | undefined {
  // Old exports may contain the removed outside-map feature. Keep their real
  // stops as ordinary itineraries, and discard only the outside segment.
  const old = input as RouteData & { externalSection?: unknown }
  const hasLegacyOutside = !!old.externalSection || !!old.itineraries?.some(t => 'outside' in t)
  let data = input
  if (hasLegacyOutside) {
    const { externalSection: _removed, ...rest } = old
    const itineraries = (old.itineraries ?? materializeItineraries(old)).map(t => {
      const { outside: _outside, ...kept } = t as typeof t & { outside?: unknown }
      return kept
    })
    data = { ...rest, itineraries }
  }
  if (!TRANSPORT_META[data.type] || !Number.isInteger(data.vehicleCount) || data.vehicleCount < 1 || data.vehicleCount > MAX_VEHICLES) return
  if (data.itineraries) {
    if (!validItineraries(data, data.itineraries)) return
    const compiledItineraries = data.itineraries.filter(definition => definition.enabled !== false).map(definition => ({ definition, trip: schedule(itineraryGeometry(data, definition), data.type) }))
    const forward = compiledItineraries[0].trip, backward = compiledItineraries[1]?.trip
    const first = getStop(forward.geometry.stopIds[0]), last = getStop(forward.geometry.stopIds[forward.geometry.stopIds.length - 1])
    const name = data.customName.trim() || (compiledItineraries[0].definition.direction === 'loop' ? `Кольцевой: ${first.name}` : `${first.name} – ${last.name}`)
    return { data, name, forward, backward, compiledItineraries, cycle: forward.duration + (backward?.duration ?? 0), launchedAt }
  }
  if (!data.stopIds.every(id => stopMap.has(id)) || data.stopIds.length < 2) return
  if (data.serviceSchedule && !validSchedule(data.serviceSchedule, data.direction === 'bidirectional')) return
  if (data.direction === 'bidirectional' && data.returnStopIds &&
      (data.returnStopIds.length < 2 || !data.returnStopIds.every(id => stopMap.has(id)) ||
       data.returnStopIds[0] !== data.stopIds[data.stopIds.length - 1] || data.returnStopIds[data.returnStopIds.length - 1] !== data.stopIds[0])) return
  const first = getStop(data.stopIds[0]), last = getStop(data.stopIds[data.stopIds.length - 1])
  const name = data.customName.trim() || (data.direction === 'loop' ? `Кольцевой: ${first.name}` : `${first.name} – ${last.name}`)
  const geom = computeGeometry(data)
  if (geom.error || geom.length < 1) return
  const forward = schedule(geom, data.type)
  let backward
  if (data.direction === 'bidirectional') {
    const back = computeGeometry(data, true)
    if (back.error || back.length < 1) return
    backward = schedule(back, data.type)
  }
  return { data, name, forward, backward, cycle: forward.duration + (backward?.duration ?? 0), launchedAt }
}

function atDistance(g: Geometry, metres: number) {
  let a = 0,
    b = g.points.length - 1
  while (a + 1 < b) {
    const mid = (a + b) >> 1
    if (g.distances[mid] <= metres) a = mid
    else b = mid
  }
  const fraction = (metres - g.distances[a]) / (g.distances[b] - g.distances[a])
  return interpolate(g.points[a], g.points[b], Math.max(0, Math.min(fraction, 1)))
}

const simulatedEpoch = Date.now()
const dispatchers = new WeakMap<ServiceSchedule, { dispatcher: ServiceDispatcher; signature: string }>()
const itineraryDispatchers = new WeakMap<RouteItinerary[], { dispatcher: ItineraryDispatcher; signature: string }>()

function vehicleAtPhase(route: TransitRoute, i: number, reverse: boolean, phase: number, hidden: boolean, cyclePhase?: number, selectedTrip?: Trip): Vehicle {
    const { data, forward, backward } = route
    const trip = selectedTrip ?? (reverse ? backward! : forward)
    const { arrivals, geometry: g, dwell, speed } = trip
    let segment = 1
    while (segment < arrivals.length - 1 && phase >= arrivals[segment] + dwell) segment++
    const standing = phase >= arrivals[segment]
    const from = g.distances[g.stops[segment - 1]], to = g.distances[g.stops[segment]]
    const { peak, ramp, duration } = profile(to - from, speed)
    const remaining = Math.max(0, arrivals[segment] - phase)
    const t = duration - remaining
    const d = remaining < ramp ? to - 0.5 * acceleration * remaining ** 2
      : t < ramp ? from + 0.5 * acceleration * t ** 2 : from + peak * (t - ramp / 2)
    const a = atDistance(g, d - 5), b = atDistance(g, d + 5)
    return { id: `${data.id}:${i}`, number: i + 1, route, reverse, hidden, cyclePhase, trip, phase,
      segment, standing, kph: Math.round(Math.max(0, Math.min(t, remaining, ramp)) * acceleration * 3.6),
      ...atDistance(g, d), angle: Math.atan2(b.y - a.y, b.x - a.x) }
}

export function scheduledVehiclesAt(route: TransitRoute, epochMilliseconds: number): Vehicle[] {
  const schedule = route.data.serviceSchedule
  if (!schedule) return []
  const signature = [route.data.vehicleCount, route.forward.duration, route.backward?.duration].join(':')
  let cached = dispatchers.get(schedule)
  if (!cached || cached.signature !== signature || (schedule.clock === 'real' && epochMilliseconds < cached.dispatcher.currentTime - 3000)) {
    cached = { signature, dispatcher: new ServiceDispatcher(schedule, route.data.vehicleCount, route.forward.duration,
      route.backward?.duration, epochMilliseconds) }
    dispatchers.set(schedule, cached)
  }
  const dispatcher = cached.dispatcher
  const runs = dispatcher.at(epochMilliseconds)
  epochMilliseconds = dispatcher.currentTime
  return runs.map(run => {
    const hidden = epochMilliseconds >= run.arrives
    const reverse = run.trip.direction === 'backward'
    const phase = Math.min((epochMilliseconds - run.departed) / 1000, reverse ? route.backward!.duration : route.forward.duration)
    return { ...vehicleAtPhase(route, run.number - 1, reverse, phase, hidden), serviceTripId: run.trip.id, serviceDescription: run.trip.description }
  })
}

export function independentVehiclesAt(route: TransitRoute, time: number): Vehicle[] {
  const definitions = route.data.itineraries!, compiled = route.compiledItineraries!
  const signature = [route.data.vehicleCount, route.data.serviceSchedule?.clock, route.data.serviceSchedule?.simulatedStart, ...compiled.map(i => i.trip.duration)].join(':')
  let cached = itineraryDispatchers.get(definitions)
  if (!cached || cached.signature !== signature || (route.data.serviceSchedule?.clock === 'real' && time < cached.dispatcher.currentTime - 3000)) {
    cached = { signature, dispatcher: new ItineraryDispatcher(compiled, route.data.vehicleCount, time) }
    itineraryDispatchers.set(definitions, cached)
  }
  const runs = cached.dispatcher.at(time)
  time = cached.dispatcher.currentTime
  return runs.map(run => ({ ...vehicleAtPhase(route, run.number - 1, false, (time - run.departed) / 1000, false, undefined, run.itinerary.trip), serviceTripId: run.itinerary.definition.id, serviceDescription: run.itinerary.definition.description }))
}

export function vehiclesAt(route: TransitRoute, now: number): Vehicle[] {
  if (route.data.itineraries) {
    let base = simulatedEpoch
    const service = route.data.serviceSchedule
    if (service?.simulatedStart) { const d = new Date(simulatedEpoch), m = clockMinutes(service.simulatedStart)!; d.setHours(Math.floor(m / 60), m % 60, 0, 0); base = d.getTime() }
    return independentVehiclesAt(route, service?.clock === 'real' ? Date.now() : base + now * 1000)
  }
  if (route.data.serviceSchedule) {
    const schedule = route.data.serviceSchedule
    let base = simulatedEpoch
    if (schedule.simulatedStart) {
      const minutes = clockMinutes(schedule.simulatedStart)!
      const day = new Date(simulatedEpoch)
      day.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0)
      base = day.getTime()
    }
    return scheduledVehiclesAt(route, schedule.clock === 'real' ? Date.now() : base + now * 1000)
  }
  const { data, cycle, forward, backward } = route
  return Array.from({ length: data.vehicleCount }, (_, i) => {
    const elapsed = (Math.max(0, now - route.launchedAt) + ((i + 0.22) * cycle) / data.vehicleCount) % cycle
    const reverse = !!backward && elapsed >= forward.duration
    const phase = reverse ? elapsed - forward.duration : elapsed
    return vehicleAtPhase(route, i, reverse, phase, false, elapsed)
  })
}

export function stopArrivals(id: string, routes: TransitRoute[], vehicles: Vehicle[], platform?: number) {
  const results: { route: TransitRoute; to: string; times: number[]; itineraryId?: string }[] = []
  const stationIds = new Set(platform == null ? [id, ...customStopGroup(id).map(stop => stop.id)] : [id])
  for (const route of routes) {
    const fleet = vehicles.filter((v) => v.route === route)
    const trips = route.compiledItineraries
      ? route.compiledItineraries.map(({ trip, definition }) => ({ trip, definition }))
      : [route.forward, route.backward].filter((trip): trip is Trip => !!trip).map(trip => ({ trip, definition: undefined }))
    for (const { trip, definition } of trips) {
      const { geometry, arrivals, dwell } = trip
      const times: number[] = []
      let servesStop = false
      for (let i = 0; i < geometry.stopIds.length; i++) {
        if (!stationIds.has(geometry.stopIds[i]) || (platform != null && geometry.platforms[i] !== platform) || (i === geometry.stopIds.length - 1 && (definition?.direction ?? route.data.direction) === 'loop')) continue
        servesStop = true
        const targetTime = arrivals[i] + (trip === route.forward ? 0 : route.forward.duration)
        for (const v of fleet) {
          if (route.data.serviceSchedule || route.compiledItineraries) {
            if (v.hidden || v.trip !== trip) continue
            const eta = arrivals[i] - v.phase
            if (eta >= -dwell && (i === 0 || i >= v.segment)) times.push(Math.max(0, eta))
          } else {
            const diff = targetTime - (v.cyclePhase ?? (v.phase + (v.reverse ? route.forward.duration : 0)))
            const eta = (diff + route.cycle) % route.cycle
            times.push(eta > route.cycle - dwell && i > 0 ? 0 : eta)
          }
        }
      }
      if (servesStop) {
        const dest = getStop(geometry.stopIds[geometry.stopIds.length - 1])
        const to = (definition?.direction ?? route.data.direction) === 'loop' ? 'Кольцевой маршрут' : stationIds.has(dest.id) ? 'Конечная остановка' : `До: ${dest.name}`
        results.push({ route, to, times: times.sort((a, b) => a - b), itineraryId: definition?.id })
      }
    }
  }
  return results.sort((a, b) => (a.times[0] ?? Infinity) - (b.times[0] ?? Infinity))
}

/** Count distinct stops served by all enabled itineraries, not stale legacy fields. */
export function routeStopCount(route: TransitRoute): number {
  return new Set(route.compiledItineraries ? route.compiledItineraries.flatMap(i => i.definition.stopIds) : [...route.data.stopIds, ...(route.data.returnStopIds ?? [])]).size
}

export const formatDistance = (metres: number) =>
  metres < 1000 ? `${Math.round(metres)} м` : `${(metres / 1000).toFixed(1).replace('.', ',')} км`
export const minutes = (s: number) => `${Math.max(1, Math.round(s / 60))} мин`
export const arrivalText = (s: number) => (s < 1 ? 'На остановке' : s < 30 ? 'Прибывает' : minutes(s))
export const stopsText = (n: number) =>
  `${n} останов${n % 100 >= 11 && n % 100 <= 14 ? 'ок' : n % 10 === 1 ? 'ка' : [2, 3, 4].includes(n % 10) ? 'ки' : 'ок'}`

const storeKey = `moscow-transit:${info.date}`
export function loadRoutes(): TransitRoute[] {
  try {
    const records: RouteData[] = JSON.parse(localStorage.getItem(storeKey) || '[]')
    return records.map((record) => makeRoute(record, 0)).filter((r): r is TransitRoute => !!r)
  } catch {
    return []
  }
}

export function saveRoutes(routes: TransitRoute[]) {
  localStorage.setItem(storeKey, JSON.stringify(routes.map((r) => r.data)))
}
