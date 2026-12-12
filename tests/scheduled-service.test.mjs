import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { createServer } from 'vite'
const server = await createServer({ appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } })
after(() => server.close())
const { ServiceDispatcher, tripAvailable, validSchedule, defaultHours, newServiceSchedule } = await server.ssrLoadModule('/src/utils/scheduledService.ts')
const date = (day, hour, minute = 0, seconds = 0) => new Date(2026, 2, day, hour, minute, seconds).getTime()
const trip = (id, direction, overrides = {}) => ({ id, direction, description: id, start: '06:00', end: '08:00', ...overrides })

test('generator defaults distinguish night and all other categories', () => {
  for (const category of ['local', 'social', 'magistral', 'express', 'suburban', 'aeroexpress']) assert.deepEqual(defaultHours(category), {start:'05:30', end:'01:00'})
  assert.deepEqual(defaultHours('night'), {start:'23:30', end:'06:00'})
  assert.ok(newServiceSchedule(true, 'night').trips.every(t => t.start === '23:30' && t.end === '06:00'))
})
test('overnight work windows use local time', () => {
  const night = trip('n', 'forward', { start: '23:30', end: '06:00' })
  assert.equal(tripAvailable(night, date(10, 0, 30)), true)
  assert.equal(tripAvailable(night, date(10, 6)), false)
  const d = new ServiceDispatcher({ clock: 'real', trips: [night] }, 1, 120, undefined, 0, date(10, 0, 29), () => 0)
  assert.equal(d.at(date(10, 0, 30, 30)).length, 1)
  assert.equal(d.at(date(10, 12)).length, 0)
})
test('a vehicle keeps its randomly chosen variant while available, then changes', () => {
  const a = trip('a', 'forward', { end: '06:20' }), b = trip('b', 'forward')
  const d = new ServiceDispatcher({ clock: 'simulated', trips: [a, b] }, 1, 60, undefined, 0, date(10, 6), () => 0)
  assert.equal(d.at(date(10, 6, 10, 30))[0].trip.id, 'a')
  assert.equal(d.at(date(10, 6, 20, 30))[0].trip.id, 'b')
})
test('outside travel keeps a vehicle unavailable until return', () => {
  const schedule = { clock: 'simulated', trips: [trip('a', 'forward'), trip('b', 'backward')] }
  const d = new ServiceDispatcher(schedule, 1, 60, 60, 300, date(10, 6), () => 0)
  assert.equal(d.at(date(10, 6, 2))[0].trip.id, 'a')
  assert.equal(d.at(date(10, 6, 5))[0].trip.id, 'a')
  assert.equal(d.at(date(10, 6, 6, 30))[0].trip.id, 'b')
})
test('work hours are validated; legacy departure settings are ignored', () => {
  const make = changes => ({ clock: 'real', trips: [trip('x', 'forward', changes)] })
  assert.equal(validSchedule(make({start:'25:00'}), true), false)
  assert.equal(validSchedule(make({mode:'exact', departures:['25:00']}), true), true)
})
