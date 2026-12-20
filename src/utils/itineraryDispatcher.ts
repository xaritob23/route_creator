import { customStopGroup } from '../data/cityMapData'
import type { RouteItinerary, Trip } from '../types/transit'
import { availabilityEnd, nextStart, tripAvailable } from './scheduledService'

type Itinerary = { definition: RouteItinerary; trip: Trip }
type Assignment = { id: string; until: number }
type Run = { number: number; itinerary: Itinerary; departed: number; arrives: number }
type Car = { number: number; location: string; ready: number; run?: Run; assignments: Map<string, Assignment> }

// Compatibility adapters only: timetable helpers need start/end, not direction.
const stationKey = (id: string) => customStopGroup(id).map(stop => stop.id).sort()[0] ?? id
const asService = (d: RouteItinerary) => ({ ...d, direction: 'forward' as const })
export class ItineraryDispatcher {
  private cars: Car[]
  private last = -Infinity
  private singlePairs = new Set<string>()
  constructor(private itineraries: Itinerary[], count: number, initialTime: number, private random = Math.random) {
    const pairCounts = new Map<string, number>()
    for (const { definition } of itineraries) if (definition.pairId) pairCounts.set(definition.pairId, (pairCounts.get(definition.pairId) ?? 0) + 1)
    for (const [id, count] of pairCounts) if (count === 1) this.singlePairs.add(id)
    const starts = [...new Set(itineraries.map(i => stationKey(i.definition.stopIds[0])))]
    const longest = Math.max(...itineraries.map(i => i.trip.duration)) * 1000
    this.cars = Array.from({ length: count }, (_, i) => ({ number: i + 1, location: starts[i % starts.length], ready: initialTime - (i / count) * longest, assignments: new Map() }))
  }
  get currentTime() { return this.last }
  at(time: number): Run[] {
    time = Math.max(this.last, time)
    for (const car of this.cars) {
      while (car.ready <= time) {
        if (car.run) {
          const d = car.run.itinerary.definition
          car.location = stationKey(d.direction === 'loop' || (d.pairId && this.singlePairs.has(d.pairId)) ? d.stopIds[0] : d.stopIds[d.stopIds.length - 1])
          car.run = undefined
        }
        const candidates = this.itineraries.filter(i => stationKey(i.definition.stopIds[0]) === car.location)
        const available = candidates.filter(i => tripAvailable(asService(i.definition), car.ready))
        if (!available.length) { car.ready = nextStart(candidates.map(i => asService(i.definition)), car.ready); continue }
        const assigned = car.assignments.get(car.location)
        if (!assigned || assigned.until <= car.ready || !available.some(i => i.definition.id === assigned.id)) {
          const picked = available[Math.min(available.length - 1, Math.floor(this.random() * available.length))]
          car.assignments.set(car.location, { id: picked.definition.id, until: availabilityEnd(asService(picked.definition), car.ready)! })
        }
        const itinerary = available.find(i => i.definition.id === car.assignments.get(car.location)!.id)!
        const arrives = car.ready + itinerary.trip.duration * 1000
        car.run = { number: car.number, itinerary, departed: car.ready, arrives }
        car.ready = arrives
      }
    }
    this.last = time
    return this.cars.flatMap(c => c.run && time < c.run.arrives ? [c.run] : [])
  }
}
