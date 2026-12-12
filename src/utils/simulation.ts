import { info, getStop, stopMap } from '../data/cityMapData'
import type { Geometry, RouteData, TransitRoute, Trip, Vehicle, TransportType, ServiceSchedule, RouteItinerary } from '../types/transit'
import { MAX_VEHICLES, TRANSPORT_META } from '../types/transit'
import { computeGeometry, interpolate } from './routingEngine'
import { clockMinutes, ServiceDispatcher, validSchedule } from './scheduledService'
import { itineraryGeometry, validItineraries } from './routeItineraries'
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
  if (geometry.outside) {
    const out = geometry.outside
    const phases: NonNullable<Trip['phases']> = []
    const move = (fromIndex: number, toIndex: number, segment: number) => {
      const from = geometry.distances[fromIndex], to = geometry.distances[toIndex]
      const end = duration + profile(to - from, speed).duration
      phases.push({ kind: 'move', start: duration, end, from, to, segment, first: fromIndex, last: toIndex })
      duration = end
    }
    const leave = (segment: number) => {
      const position = geometry.distances[out.exitIndex], end = duration + out.minutes * 60
      phases.push({ kind: 'outside', start: duration, end, from: position, to: position, segment, first: out.exitIndex, last: out.exitIndex })
      duration = end
    }
    for (let i = 1; i < geometry.stops.length; i++) {
      if (out.afterStop === i - 1) {
        move(geometry.stops[i - 1], out.exitIndex, i)
        leave(i)
        move(out.entryIndex!, geometry.stops[i], i)
      } else move(geometry.stops[i - 1], geometry.stops[i], i)
      arrivals.push(duration)
      const point = geometry.stops[i], end = duration + dwell
      phases.push({ kind: 'dwell', start: duration, end, from: geometry.distances[point], to: geometry.distances[point], segment: i, first: point, last: point })
      duration = end
    }
    if (out.entryIndex === undefined) {
      const last = geometry.stops.length - 1
      move(geometry.stops[last], out.exitIndex, last)
      leave(last)
    }
    return { geometry, arrivals, duration, dwell, speed, phases }
  }
  for (let i = 1; i < geometry.stops.length; i++) {
    const from = geometry.distances[geometry.stops[i - 1]]
    const to = geometry.distances[geometry.stops[i]]
    duration += profile(to - from, speed).duration
    arrivals.push(duration)
    duration += dwell
  }
  return { geometry, arrivals, duration, dwell, speed }
}

export function makeRoute(data: RouteData, launchedAt: number): TransitRoute | undefined {
  if (!data.stopIds.every((id) => stopMap.has(id)) || data.stopIds.length < 2 || !TRANSPORT_META[data.type] || !Number.isInteger(data.vehicleCount) || data.vehicleCount < 1 || data.vehicleCount > MAX_VEHICLES) return
  if (data.itineraries && (data.externalSection || !validItineraries(data, data.itineraries))) return
  if (!data.itineraries && data.serviceSchedule && !validSchedule(data.serviceSchedule, data.direction === 'bidirectional')) return
  if (data.externalSection && (data.direction !== 'bidirectional' || !Number.isFinite(data.externalSection.minutes) || data.externalSection.minutes <= 0 || data.externalSection.minutes > 1440 || (data.externalSection.kind !== 'terminal' && data.externalSection.kind !== 'connection'))) return
  if (data.direction === 'bidirectional' && data.returnStopIds &&
      (data.returnStopIds.length < 2 || !data.returnStopIds.every((id) => stopMap.has(id)) ||
       (!data.externalSection && data.returnStopIds[0] !== data.stopIds[data.stopIds.length - 1]) ||
       data.returnStopIds[data.returnStopIds.length - 1] !== data.stopIds[0])) return
  const first = getStop(data.stopIds[0]),
    last = getStop(data.stopIds[data.stopIds.length - 1])
  const name =
    data.customName.trim() ||
    (data.direction === 'loop' ? `Кольцевой: ${first.name}` : `${first.name} \u2013 ${last.name}`)
  const geom = computeGeometry(data)
  if (geom.error || geom.length < 1) return
  const forward = schedule(geom, data.type)
  let backward
  if (data.direction === 'bidirectional') {
    const back = computeGeometry(data, true)
    if (back.error || back.length < 1) return
    backward = schedule(back, data.type)
  }
  const compiledItineraries = data.itineraries?.map(definition => ({ definition, trip: schedule(itineraryGeometry(data, definition), data.type) }))
  return { data, name, forward, backward, compiledItineraries, cycle: forward.duration + (backward?.duration ?? 0) + (backward && data.externalSection ? data.externalSection.minutes * 60 : 0), launchedAt }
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
    if (trip.phases) {
      const part = trip.phases.find(p => phase < p.end) ?? trip.phases[trip.phases.length - 1]
      const segment = part.segment
      let point = g.points[part.first], angle = 0, kph = 0
      if (part.kind === 'move' && part.last > part.first && part.to > part.from) {
        const local = Math.max(0, Math.min(part.end - part.start, phase - part.start))
        const { peak, ramp, duration } = profile(part.to - part.from, speed)
        const remaining = Math.max(0, duration - local)
        const metres = remaining < ramp ? part.to - 0.5 * acceleration * remaining ** 2 : local < ramp ? part.from + 0.5 * acceleration * local ** 2 : part.from + peak * (local - ramp / 2)
        const pos = (d: number) => {
          d = Math.max(part.from, Math.min(part.to, d))
          let a = part.first, b = part.last
          while (a + 1 < b) { const mid = (a + b) >> 1; if (g.distances[mid] <= d) a = mid; else b = mid }
          const delta = g.distances[b] - g.distances[a]
          return delta ? interpolate(g.points[a], g.points[b], Math.max(0, Math.min(1, (d - g.distances[a]) / delta))) : g.points[a]
        }
        point = pos(metres)
        const a = pos(metres - 5), b = pos(metres + 5)
        angle = Math.atan2(b.y - a.y, b.x - a.x)
        kph = Math.round(Math.max(0, Math.min(local, remaining, ramp)) * acceleration * 3.6)
      }
      return { id: `${data.id}:${i}`, number: i + 1, route, reverse, hidden: hidden || part.kind === 'outside', cyclePhase, trip, phase, segment, standing: part.kind === 'dwell', kph, ...point, angle }
    }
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
  const signature = [route.data.vehicleCount, route.forward.duration, route.backward?.duration, route.data.externalSection?.minutes].join(':')
  let cached = dispatchers.get(schedule)
  if (!cached || cached.signature !== signature || (schedule.clock === 'real' && epochMilliseconds < cached.dispatcher.currentTime - 3000)) {
    cached = { signature, dispatcher: new ServiceDispatcher(schedule, route.data.vehicleCount, route.forward.duration,
      route.backward?.duration, (route.data.externalSection?.minutes ?? 0) * 60, epochMilliseconds) }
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
    const outside = backward && data.externalSection ? data.externalSection.minutes * 60 : 0
    const hidden = !!outside && elapsed >= forward.duration && elapsed < forward.duration + outside
    const reverse = !!backward && elapsed >= forward.duration + outside
    const phase = hidden ? forward.duration : reverse ? elapsed - forward.duration - outside : elapsed
    return vehicleAtPhase(route, i, reverse, phase, hidden, elapsed)
  })
}

export function stopArrivals(id: string, routes: TransitRoute[], vehicles: Vehicle[]) {
  const results: { route: TransitRoute; to: string; times: number[] }[] = []
  for (const route of routes) {
    const fleet = vehicles.filter((v) => v.route === route)
    if (!fleet.length) continue
    for (const trip of route.compiledItineraries ? route.compiledItineraries.map(i => i.trip) : [route.forward, route.backward]) {
      if (!trip) continue
      const { geometry, arrivals, dwell } = trip
      const times: number[] = []
      for (let i = 0; i < geometry.stopIds.length; i++) {
        if (geometry.stopIds[i] !== id || (i === geometry.stopIds.length - 1 && route.data.direction === 'loop'))
          continue
        const targetTime = arrivals[i] + (trip === route.forward ? 0 : route.forward.duration + (route.data.externalSection?.minutes ?? 0) * 60)
        for (const v of fleet) {
          if (route.data.serviceSchedule || route.compiledItineraries) {
            if ((v.hidden && trip.geometry.outside?.entryIndex === undefined) || v.trip !== trip) continue
            const eta = arrivals[i] - v.phase
            if (eta >= -dwell && (i === 0 || i >= v.segment)) times.push(Math.max(0, eta))
          } else {
            const diff = targetTime - (v.cyclePhase ?? (v.phase + (v.reverse ? route.forward.duration : 0)))
            const eta = (diff + route.cycle) % route.cycle
            times.push(eta > route.cycle - dwell && i > 0 ? 0 : eta)
          }
        }
      }
      if (times.length) {
        const dest = getStop(geometry.stopIds[geometry.stopIds.length - 1])
        const to =
          route.data.direction === 'loop'
            ? 'Кольцевой маршрут'
            : dest.id === id
              ? 'Конечная остановка'
              : `До: ${dest.name}`
        results.push({ route, to, times: times.sort((a, b) => a - b) })
      }
    }
  }
  return results.sort((a, b) => a.times[0] - b.times[0])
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
