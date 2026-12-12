import type { RouteCategory, ServiceSchedule, ServiceTrip } from '../types/transit'

export function clockMinutes(value: string): number | undefined {
  const m = /^(\d{2}):(\d{2})$/.exec(value)
  if (!m || +m[1] > 23 || +m[2] > 59) return undefined
  return +m[1] * 60 + +m[2]
}
export function defaultHours(category?: RouteCategory) {
  return category === 'night' ? { start: '23:30', end: '06:00' } : { start: '05:30', end: '01:00' }
}
export function newServiceTrip(direction: ServiceTrip['direction'], category?: RouteCategory, description = ''): ServiceTrip {
  return { id: globalThis.crypto?.randomUUID?.() ?? `trip-${Date.now()}-${Math.random().toString(36).slice(2)}`, direction, description, ...defaultHours(category) }
}
export function newServiceSchedule(bidirectional: boolean, category?: RouteCategory, forward = '', backward = ''): ServiceSchedule {
  return { clock: 'simulated', trips: [newServiceTrip('forward', category, forward), ...(bidirectional ? [newServiceTrip('backward', category, backward)] : [])] }
}
export function validSchedule(schedule: ServiceSchedule, bidirectional: boolean): boolean {
  return !!schedule && (schedule.clock === 'real' || schedule.clock === 'simulated') && (!schedule.simulatedStart || clockMinutes(schedule.simulatedStart) !== undefined) && Array.isArray(schedule.trips) && schedule.trips.length > 0 &&
    schedule.trips.every(t => !!t && typeof t.id === 'string' && !!t.id) &&
    new Set(schedule.trips.map(t => t.id)).size === schedule.trips.length && schedule.trips.every(t =>
      (t.direction === 'forward' || (bidirectional && t.direction === 'backward')) && clockMinutes(t.start) !== undefined && clockMinutes(t.end) !== undefined && typeof t.description === 'string')
}
function midnight(time: number, days = 0) {
  const d = new Date(time)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime()
}
function atMinute(day: number, minute: number) {
  const d = new Date(day)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(minute / 60), minute % 60).getTime()
}
function windowFor(trip: ServiceTrip, day: number) {
  const start = clockMinutes(trip.start)!, end = clockMinutes(trip.end)!
  return { start: atMinute(day, start), end: atMinute(day, end <= start ? end + 1440 : end) }
}
export function availabilityEnd(trip: ServiceTrip, time: number): number | undefined {
  for (const day of [midnight(time), midnight(time, -1)]) {
    const w = windowFor(trip, day)
    if (time >= w.start && time < w.end) return trip.start === trip.end ? Infinity : w.end
  }
}
export function tripAvailable(trip: ServiceTrip, time: number) { return availabilityEnd(trip, time) !== undefined }
export function nextStart(trips: ServiceTrip[], time: number): number {
  if (!trips.length) return Infinity
  return Math.min(...trips.flatMap(t => [midnight(time), midnight(time, 1)].map(day => windowFor(t, day).start).filter(start => start > time)))
}
export interface ServiceRun { number: number; trip: ServiceTrip; departed: number; arrives: number; ready: number }
type Car = { number: number; side: 'forward' | 'backward'; ready: number; run?: ServiceRun; assigned: Partial<Record<'forward' | 'backward', { id: string; until: number }>> }

/** Vehicles leave when ready during a working window; there is no fixed headway. */
export class ServiceDispatcher {
  private cars: Car[]
  private last = -Infinity
  constructor(private schedule: ServiceSchedule, count: number, private forwardSeconds: number,
    private backwardSeconds: number | undefined, private externalSeconds: number, initialTime: number,
    private random: () => number = Math.random) {
    const hasForward = schedule.trips.some(t => t.direction === 'forward'), hasBackward = schedule.trips.some(t => t.direction === 'backward')
    const cycle = (forwardSeconds + (backwardSeconds ?? 0) + externalSeconds) * 1000
    this.cars = Array.from({ length: count }, (_, i) => ({ number: i + 1, side: hasBackward && (!hasForward || (backwardSeconds && i % 2)) ? 'backward' : 'forward', ready: initialTime - (i / count) * cycle, assigned: {} }))
  }
  get currentTime() { return this.last }
  at(time: number): ServiceRun[] {
    time = Math.max(time, this.last)
    for (const car of this.cars) {
      while (car.ready <= time) {
        if (car.run) {
          car.side = this.backwardSeconds ? (car.run.trip.direction === 'forward' ? 'backward' : 'forward') : 'forward'
          car.run = undefined
        }
        const trips = this.schedule.trips.filter(t => t.direction === car.side)
        const available = trips.filter(t => tripAvailable(t, car.ready))
        if (!available.length) { car.ready = nextStart(trips, car.ready); continue }
        const previous = car.assigned[car.side]
        if (!previous || previous.until <= car.ready || !available.some(t => t.id === previous.id)) {
          const picked = available[Math.min(available.length - 1, Math.floor(this.random() * available.length))]
          car.assigned[car.side] = { id: picked.id, until: availabilityEnd(picked, car.ready)! }
        }
        const trip = available.find(t => t.id === car.assigned[car.side]!.id)!
        const duration = trip.direction === 'forward' ? this.forwardSeconds : this.backwardSeconds!
        const arrives = car.ready + duration * 1000
        const ready = arrives + (trip.direction === 'forward' && this.backwardSeconds ? this.externalSeconds * 1000 : 0)
        car.run = { number: car.number, trip, departed: car.ready, arrives, ready }
        car.ready = ready
      }
    }
    this.last = time
    return this.cars.flatMap(car => car.run && time < car.run.ready ? [car.run] : [])
  }
}
