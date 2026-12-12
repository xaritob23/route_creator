// Run with: node --test tests/transit.test.mjs
import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
after(() => server.close())
const db = await server.ssrLoadModule('/src/data/cityMapData.ts')
const { computeGeometry, distance, previewVia, snapToRoad } = await server.ssrLoadModule('/src/utils/routingEngine.ts')
const { makeRoute, stopArrivals, vehiclesAt } = await server.ssrLoadModule('/src/utils/simulation.ts')
const { changeStops } = await server.ssrLoadModule('/src/utils/routingEngine.ts')
const { platformsAt } = await server.ssrLoadModule('/src/utils/platforms.ts')

function draft(type, stopIds) {
  return {
    id: 'test',
    type,
    number: '1',
    customName: '',
    stopIds,
    visible: true,
    direction: 'bidirectional',
    vehicleCount: 1,
    legs: [],
  }
}

const bus = draft('bus', ['s1253685275', 's1253685207', 's336215380'])
const tram = draft('tram', ['t1376698052', 't1376698064', 't1376698060', 't1376698062'])

test('street geometry hits actual OSM platforms in order, with a draggable detour', () => {
  const g = computeGeometry(bus)
  assert.ok(g.length > 900 && g.length < 1200)
  for (const [i, id] of bus.stopIds.entries()) {
    const position = g.points[g.stops[i]]
    assert.ok(db.getStop(id).nodes.some((node) => distance(position, db.nodes[node]) === 0))
  }
  const via = snapToRoad({ x: -550, y: -351 }, false, 80)
  assert.notEqual(db.edges[via.edgeId].kind, 6)
  const rerouted = computeGeometry({ ...bus, legs: [[via], []] })
  assert.ok(rerouted.length > g.length)
  assert.ok(rerouted.points.some((p) => distance(p, via) === 0))
  assert.equal(rerouted.sections.length, 3)
})

test('tram follows track segments, never direct links or roads', () => {
  const track = new Set()
  const key = (x, y, a, b) => `${x},${y},${a},${b}`
  for (const { kind, coords: p, flags } of db.edges) {
    if (kind !== 6) continue
    for (let i = 2; i < p.length; i += 2) {
      track.add(key(p[i - 2], p[i - 1], p[i], p[i + 1]))
      if (!(flags & 64)) track.add(key(p[i], p[i + 1], p[i - 2], p[i - 1]))
    }
  }
  for (const back of [false, true]) {
    const g = computeGeometry(tram, back)
    assert.equal(g.error, undefined)
    for (let i = 1; i < g.points.length; i++) {
      const a = g.points[i - 1],
        b = g.points[i]
      assert.ok(track.has(key(a.x, a.y, b.x, b.y)))
    }
  }
  const via = snapToRoad({ x: 1120, y: 400 }, true, 500)
  assert.equal(db.edges[via.edgeId].kind, 6)
  assert.ok(computeGeometry({ ...bus, type: 'tram' }).error)
  const split = computeGeometry(draft('tram', ['t1376698052', 't250557831']))
  assert.ok(split.error)
  assert.equal(split.points.length, 0)
})

test('dropping near the opposite tram track avoids an unnecessary turnaround', () => {
  const line = draft('tram', ['t1376698054', 't1376698050'])
  const drop = snapToRoad({ x: 1082, y: 436 }, true, 30)
  const adjusted = previewVia(line, { leg: 0, index: 0, existing: false }, drop)
  const point = adjusted.legs[0][0]
  assert.ok(distance(drop, point) < 6)
  assert.ok(adjusted.geometry.length < 3000)
  assert.equal(db.edges[point.edgeId].kind, 6)
  assert.ok(adjusted.geometry.points.includes(point))
})

test('loop returns to its departure platform; vehicle count is exact', () => {
  for (const example of [bus, tram]) {
    const r = makeRoute({ ...example, direction: 'loop', vehicleCount: 3 }, 0)
    const g = r.forward.geometry
    assert.deepEqual(g.points[0], g.points.at(-1))
    assert.equal(vehiclesAt(r, 0).length, 3)
    assert.equal(vehiclesAt(makeRoute(example, 0), 0).length, 1)
  }
})

test('bus cruises at 24 km/h and waits 14 seconds at a stop; ETA matches motion', () => {
  const r = makeRoute(bus, 0)
  const { forward: trip } = r
  const offset = (1 - 0.22) * r.cycle
  const at = (seconds) => vehiclesAt(r, offset + seconds)[0]
  assert.ok(distance(at(10), at(11)) <= 24 / 3.6 + 1e-6)
  assert.equal(at(10).kph, 24)
  const t = trip.arrivals[1]
  assert.equal(at(t + 1).kph, 0)
  assert.equal(at(t + 13.99).standing, true)
  assert.equal(at(t + 14.01).standing, false)
  const eta = stopArrivals(bus.stopIds[1], [r], [at(t - 8)])[0].times[0]
  assert.ok(Math.abs(eta - 8) < 1e-6)
})

test('exact platforms are respected separately in both directions', () => {
  const s = db.getStop(bus.stopIds[0])
  assert.ok(s.nodes.length >= 2)
  const data = { ...bus, platforms: [s.nodes[1], null, null], returnPlatforms: [s.nodes[0], null, null] }
  const forward = computeGeometry(data)
  assert.equal(forward.error, undefined)
  assert.equal(forward.platforms[0], s.nodes[1])
  assert.deepEqual(forward.points[0], db.nodes[s.nodes[1]])
  const back = computeGeometry(data, true)
  assert.equal(back.error, undefined)
  assert.equal(back.platforms.at(-1), s.nodes[0])
  assert.deepEqual(back.points.at(-1), db.nodes[s.nodes[0]])
})

test('same-name stops have distinct physical choices and saved preferences survive reordering', () => {
  const choices = platformsAt('s336215380')
  assert.ok(new Set(choices.map((p) => p.stopId)).size > 1)
  assert.equal(new Set(choices.map((p) => p.node)).size, choices.length)
  assert.ok(choices.every((p) => p.street && p.direction && Number.isFinite(p.x)))
  const data = { ...bus, platforms: [db.getStop(bus.stopIds[0]).nodes[0], null, null] }
  const changed = changeStops(data, [...data.stopIds].reverse())
  assert.equal(changed.platforms.at(-1), data.platforms[0])
  const invalid = computeGeometry({ ...bus, platforms: [-1, null, null] })
  assert.ok(invalid.error)
})

test('return platform can be another same-named stop, without changing the forward choice', () => {
  const last = bus.stopIds.at(-1)
  const alternatives = platformsAt(last)
  const other = alternatives.find((p) => p.stopId !== last)
  assert.ok(other)
  const data = { ...bus, returnPlatforms: [null, null, other.node] }
  const back = computeGeometry(data, true)
  assert.equal(back.error, undefined)
  assert.equal(back.stopIds[0], other.stopId)
  assert.equal(back.platforms[0], other.node)
  assert.equal(computeGeometry(data).stopIds.at(-1), last)
  assert.equal(platformsAt(other.stopId).find((p) => p.node === other.node).label, other.label)
})

test('independent return stops are used in geometry, timetable and arrivals', () => {
  const [a, b, c] = bus.stopIds
  const data = { ...bus, returnStopIds: [c, a] }
  const route = makeRoute(data, 0)
  assert.ok(route)
  assert.deepEqual(route.forward.geometry.stopIds, [a, b, c])
  assert.deepEqual(route.backward.geometry.stopIds, [c, a])
  assert.equal(route.backward.arrivals.length, 2)
  assert.equal(makeRoute({ ...data, returnStopIds: [a, c] }, 0), undefined)
})

test('explicit return platform is applied independently of the outbound platform', () => {
  const reverse = [bus.stopIds[2], bus.stopIds[0]]
  const choices = platformsAt(reverse[0]).filter((p) => p.stopId === reverse[0])
  assert.ok(choices.length)
  const data = { ...bus, returnStopIds: reverse, returnStopPlatforms: [choices[0].node, null] }
  const g = computeGeometry(data, true)
  assert.equal(g.error, undefined)
  assert.equal(g.platforms[0], choices[0].node)
})

test('catalog exposes individual deletion and clear-all controls', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const React = await import('react')
  const { Catalog } = await server.ssrLoadModule('/src/components/SidebarPanel.tsx')
  const route = makeRoute(bus, 0)
  assert.ok(route)
  const noOp = () => {}
  const markup = renderToStaticMarkup(React.createElement(Catalog, {
    routes: [route], customStops: [], center: { x: 0, y: 0 },
    onArea: noOp, onSelect: noOp, onCreate: noOp, onStop: noOp,
    onHelp: noOp, onToggle: noOp, onEdit: noOp, onRemove: noOp, onClear: noOp,
  }))
  assert.match(markup, /Очистить все/)
  assert.match(markup, /Удалить маршрут № 1/)
})

test('return geometry previews an independently added stop in travel order', () => {
  const [a, b, c] = bus.stopIds
  const data = { ...bus, stopIds: [a, c], returnStopIds: [c, b, a] }
  const forward = computeGeometry(data)
  const backward = computeGeometry(data, true)
  assert.equal(backward.error, undefined)
  assert.deepEqual(forward.stopIds, [a, c])
  assert.deepEqual(backward.stopIds, [c, b, a])
  assert.ok(backward.points.length > 1)
})

test('return route detours are independent, survive serialization and use the routing editor', async () => {
  const { returnDraft, previewVia } = await server.ssrLoadModule('/src/utils/routingEngine.ts')
  const via = snapToRoad({ x: -550, y: -351 }, false, 80)
  const original = { ...bus, legs: [] }
  const backward = returnDraft(original)
  const preview = previewVia(backward, { leg: 0, index: 0, existing: false }, via)
  assert.equal(preview.geometry.error, undefined)
  const saved = JSON.parse(JSON.stringify({ ...original, returnLegs: preview.legs }))
  const route = makeRoute(saved, 0)
  assert.ok(route)
  assert.deepEqual(route.forward.geometry.points, computeGeometry(original).points)
  assert.deepEqual(route.backward.geometry.points, preview.geometry.points)
  assert.ok(route.backward.geometry.points.some((p) => distance(p, preview.legs[0][0]) < 0.01))
})

test('return detours stay on the same stop pair when stops change', async () => {
  const { changeReturnStops, returnDraft } = await server.ssrLoadModule('/src/utils/routingEngine.ts')
  const via = snapToRoad({ x: -550, y: -351 }, false, 80)
  const [a, b, c] = bus.stopIds
  const data = { ...bus, returnStopIds: [c, b, a], returnLegs: [[via], []] }
  const unchanged = changeReturnStops(data, [c, b, a])
  assert.deepEqual(unchanged.returnLegs, [[via], []])
  const removed = changeReturnStops(data, [c, a])
  assert.deepEqual(removed.returnLegs, [[]])
  const legacy = { ...bus, legs: [[via]] }
  const oldReturn = returnDraft(legacy)
  assert.equal(oldReturn.legs.length, 2)
  assert.equal(oldReturn.legs[0].length, 0)
})

test('route builder displays controls for the selected direction only', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const React = await import('react')
  const { RouteBuilderPanel } = await server.ssrLoadModule('/src/components/RouteBuilderPanel.tsx')
  const noOp = () => {}
  const props = {
    editing: false, busy: false, routes: [], customStops: [], draft: bus, center: { x: 0, y: 0 },
    geometry: computeGeometry(bus), returnGeometry: computeGeometry(bus, true), canUndo: false,
    onPreviewDirection: noOp, onUpdate: noOp, onPick: noOp, onPickReturn: noOp,
    onSnap: noOp, onReturnSnap: noOp, onFocus: noOp, onPlatforms: noOp,
    onReturnFocus: noOp, onReturnPlatforms: noOp, onCreateStop: noOp, onSave: noOp, onUndo: noOp, onCancel: noOp,
  }
  const forward = renderToStaticMarkup(React.createElement(RouteBuilderPanel, { ...props, previewReturn: false }))
  const backward = renderToStaticMarkup(React.createElement(RouteBuilderPanel, { ...props, previewReturn: true }))
  assert.match(forward, /Остановки туда/)
  assert.doesNotMatch(forward, /Создать свою остановку для обратного рейса/)
  assert.doesNotMatch(backward, /Остановки туда/)
  assert.match(backward, /Создать свою остановку для обратного рейса/)
  assert.match(backward, /Перетащите линию, чтобы изменить обратный путь/)
})

test('operator, route and direction descriptions survive route serialization with larger fleets', () => {
  const record = { ...bus, operator: 'Автопарк', description: 'Описание', forwardDescription: 'от больницы', returnDescription: 'от вокзала', vehicleCount: 25 }
  const data = JSON.parse(JSON.stringify(record))
  const route = makeRoute(data, 0)
  assert.ok(route)
  assert.equal(route.data.operator, 'Автопарк')
  assert.equal(route.data.description, 'Описание')
  assert.equal(route.data.forwardDescription, 'от больницы')
  assert.equal(vehiclesAt(route, 0).length, 25)
  assert.equal(makeRoute({ ...record, vehicleCount: 501 }, 0), undefined)
})


test('external section hides the vehicle for the requested time and keeps ETA consistent', () => {
  const route = makeRoute({ ...bus, externalSection: { kind: 'connection', name: '', minutes: 5 }, returnStopIds: [bus.stopIds[1], bus.stopIds[0]] }, 0)
  assert.ok(route)
  assert.equal(route.cycle, route.forward.duration + route.backward.duration + 300)
  const offset = 0.22 * route.cycle
  const leaveAt = route.forward.duration - offset
  const time = leaveAt + 1 + route.cycle
  const outside = vehiclesAt(route, time)[0]
  assert.equal(outside.hidden, true)
  const arrivals = stopArrivals(bus.stopIds[1], [route], [outside])
  const reverseArrival = arrivals.find((a) => a.to.includes(db.getStop(bus.stopIds[0]).name))
  assert.ok(Math.abs(reverseArrival.times[0] - 299) < 0.01)
  const after = vehiclesAt(route, time + 300)[0]
  assert.equal(after.hidden, false)
  assert.equal(after.reverse, true)
  assert.deepEqual(route.backward.geometry.stopIds, [bus.stopIds[1], bus.stopIds[0]])
  const restored = makeRoute(JSON.parse(JSON.stringify(route.data)), 0)
  assert.equal(restored.data.externalSection.minutes, 5)
})

test('external sections require valid duration but names are optional', () => {
  assert.ok(makeRoute({ ...bus, externalSection: {kind: 'terminal', name: '', minutes: 5} }, 0))
  assert.equal(makeRoute({ ...bus, externalSection: {kind: 'connection', name: '', minutes: 0} }, 0), undefined)
  assert.ok(makeRoute({ ...bus, externalSection: {kind: 'terminal', name: 'Аэропорт', minutes: 10} }, 0))
  assert.equal(makeRoute({ ...bus, returnStopIds: [bus.stopIds[1], bus.stopIds[0]] }, 0), undefined)
})

test('scheduled vehicle positions respect working windows', async () => {
  const { scheduledVehiclesAt } = await server.ssrLoadModule('/src/utils/simulation.ts')
  const serviceSchedule = { clock: 'simulated', trips: [{ id: 'morning', direction: 'forward', description: 'от больницы', start: '06:00', end: '07:00', mode: 'exact', interval: 10, departures: ['06:00'] }] }
  const route = makeRoute({ ...bus, direction: 'oneway', serviceSchedule }, 0)
  assert.ok(route)
  const time = new Date(2026, 2, 10, 6, 0, 10).getTime()
  const active = scheduledVehiclesAt(route, time)
  assert.equal(active.length, 1)
  assert.equal(active[0].serviceDescription, 'от больницы')
  assert.equal(active[0].phase, 0)
  assert.ok(stopArrivals(bus.stopIds[1], [route], active).length)
  assert.equal(scheduledVehiclesAt(route, time + 7200_000).length, 0)
  assert.ok(makeRoute(JSON.parse(JSON.stringify(route.data)), 0))
})

test('legacy routes can be materialized as independent itineraries without changing saved data', async () => {
  const { materializeItineraries, itineraryGeometry, validItineraries } = await server.ssrLoadModule('/src/utils/routeItineraries.ts')
  const original = { ...bus, returnStopIds: [bus.stopIds[2], bus.stopIds[0]], returnLegs: [[]], serviceSchedule: { clock: 'simulated', trips: [
    { id: 'a', direction: 'forward', description: 'туда', start: '05:30', end: '01:00' },
    { id: 'b', direction: 'backward', description: 'обратно', start: '06:00', end: '23:00' },
    { id: 'c', direction: 'forward', description: 'другой', start: '08:00', end: '18:00' },
  ] } }
  const before = JSON.stringify(original)
  const itineraries = materializeItineraries(original)
  assert.equal(itineraries.length, 3)
  assert.deepEqual(itineraries[1].stopIds, original.returnStopIds)
  itineraries[2].stopIds.splice(1, 1)
  assert.equal(itineraries[0].stopIds.length, 3)
  assert.equal(JSON.stringify(original), before)
  assert.equal(itineraryGeometry(original, itineraries[2]).stopIds.length, 2)
  assert.ok(validItineraries(original, itineraries))
})

test('independent itineraries compile separately and vehicles switch by actual terminal', async () => {
  const { independentVehiclesAt } = await server.ssrLoadModule('/src/utils/simulation.ts')
  const [a, b, c] = bus.stopIds
  const itineraries = [
    { id: 'one', description: 'первый', start: '00:00', end: '00:00', direction: 'oneway', stopIds: [a, b], legs: [[]] },
    { id: 'two', description: 'второй', start: '00:00', end: '00:00', direction: 'oneway', stopIds: [b, c], legs: [[]] },
  ]
  const route = makeRoute({ ...bus, direction: 'oneway', itineraries, serviceSchedule: undefined }, 0)
  assert.ok(route)
  assert.deepEqual(route.compiledItineraries.map(x => x.trip.geometry.stopIds), [[a,b],[b,c]])
  const time = new Date(2026, 2, 10, 12).getTime()
  const first = independentVehiclesAt(route, time)[0]
  assert.equal(first.serviceTripId, 'one')
  const second = independentVehiclesAt(route, time + (route.compiledItineraries[0].trip.duration + 1) * 1000)[0]
  assert.equal(second.serviceTripId, 'two')
  assert.equal(second.serviceDescription, 'второй')
  assert.ok(stopArrivals(c, [route], [second]).length)
})

test('independent itinerary previews and dragged detours stay separate when saved', async () => {
  const { itineraryDraft, itineraryGeometry } = await server.ssrLoadModule('/src/utils/routeItineraries.ts')
  const { previewVia } = await server.ssrLoadModule('/src/utils/routingEngine.ts')
  const via = snapToRoad({ x: -550, y: -351 }, false, 80)
  const base = { description: '', start: '05:30', end: '01:00', direction: 'oneway', stopIds: [...bus.stopIds], legs: [] }
  const first = { ...base, id: 'first' }, second = { ...structuredClone(base), id: 'second' }
  const preview = previewVia(itineraryDraft(bus, second), { leg: 0, index: 0, existing: false }, via)
  assert.equal(preview.geometry.error, undefined)
  const saved = JSON.parse(JSON.stringify({ ...bus, itineraries: [first, { ...second, legs: preview.legs }], direction: 'oneway' }))
  assert.deepEqual(itineraryGeometry(saved, saved.itineraries[0]).points, computeGeometry(bus).points)
  assert.deepEqual(itineraryGeometry(saved, saved.itineraries[1]).points, preview.geometry.points)
  assert.ok(makeRoute(saved, 0))
})

test('independent trip editor shows the selected itinerary and map editing guidance', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const React = await import('react')
  const { IndependentTripEditor } = await server.ssrLoadModule('/src/components/IndependentTripEditor.tsx')
  const base = { start: '05:30', end: '01:00', direction: 'oneway', legs: [] }
  const draft = { ...bus, itineraries: [{ ...base, id: 'a', description: 'Первый', stopIds: bus.stopIds.slice(0, 2) }, { ...base, id: 'b', description: 'Второй', stopIds: bus.stopIds.slice(1) }] }
  const markup = renderToStaticMarkup(React.createElement(IndependentTripEditor, { draft, center: {x:0,y:0}, customStops: [], selectedId: 'b', onUpdate: () => {}, onSelect: () => {} }))
  assert.match(markup, /Выбирайте остановки на карте/)
  assert.match(markup, new RegExp(db.getStop(bus.stopIds[2]).name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.match(markup, /Второй/)
})

test('outside geometry has a real road exit and entry but no artificial stop or connecting line', async () => {
  const { itineraryGeometry } = await server.ssrLoadModule('/src/utils/routeItineraries.ts')
  const base = computeGeometry(bus)
  const exit = snapToRoad(base.points[Math.floor(base.points.length / 4)], false, 100)
  const entry = snapToRoad(base.points[Math.floor(base.points.length * 3 / 4)], false, 100)
  const item = { id:'external', description:'', start:'05:30', end:'01:00', direction:'oneway', stopIds: bus.stopIds, legs: [], outside: {afterStop:0, exit, entry, name:'', minutes:5} }
  const g = itineraryGeometry(bus, item)
  assert.equal(g.error, undefined)
  assert.deepEqual(g.stopIds, bus.stopIds)
  assert.equal(g.stops.length, bus.stopIds.length)
  assert.equal(g.outside.minutes, 5)
  assert.equal(g.distances[g.outside.exitIndex], g.distances[g.outside.entryIndex])
  assert.ok(distance(g.points[g.outside.exitIndex], exit) < 0.01)
  assert.ok(distance(g.points[g.outside.entryIndex], entry) < 0.01)
  assert.ok(!g.sections.some(s => s.start <= g.outside.exitIndex && s.end >= g.outside.entryIndex))
})

test('an outside road gap hides the vehicle for the requested time and predicts the re-entry stops', async () => {
  const { independentVehiclesAt } = await server.ssrLoadModule('/src/utils/simulation.ts')
  const base = computeGeometry(bus)
  const exit = snapToRoad(base.points[Math.floor(base.points.length / 4)], false, 100)
  const entry = snapToRoad(base.points[Math.floor(base.points.length * 3 / 4)], false, 100)
  const item = { id:'gap', description:'', start:'00:00', end:'00:00', direction:'oneway', stopIds: bus.stopIds, legs: [], outside: {afterStop:0, exit, entry, name:'', minutes:5} }
  const route = makeRoute({ ...bus, direction:'oneway', itineraries:[item], serviceSchedule:undefined }, 0)
  assert.ok(route)
  const trip = route.compiledItineraries[0].trip, gap = trip.phases.find(p => p.kind === 'outside')
  assert.equal(gap.end - gap.start, 300)
  const start = new Date(2026, 2, 10, 12).getTime()
  independentVehiclesAt(route, start)
  const invisible = independentVehiclesAt(route, start + (gap.start + 1) * 1000)[0]
  assert.equal(invisible.hidden, true)
  assert.ok(stopArrivals(bus.stopIds[1], [route], [invisible]).length)
  const returned = independentVehiclesAt(route, start + (gap.end + 0.1) * 1000)[0]
  assert.equal(returned.hidden, false)
  assert.ok(distance(returned, entry) < 5)
})

test('an itinerary can finish outside without inventing an arrival at its last on-map stop', async () => {
  const { independentVehiclesAt } = await server.ssrLoadModule('/src/utils/simulation.ts')
  const base = computeGeometry(bus), exit = snapToRoad(base.points[Math.floor(base.points.length * 0.8)], false, 100)
  const item = { id:'outside-terminal', description:'', start:'00:00', end:'00:00', direction:'oneway', stopIds: bus.stopIds.slice(0, 2), legs: [], outside: {afterStop:1, exit, name:'Аэропорт', minutes:3} }
  const route = makeRoute({ ...bus, direction:'oneway', itineraries:[item], serviceSchedule:undefined }, 0)
  assert.ok(route)
  const trip = route.compiledItineraries[0].trip, gap = trip.phases.find(p => p.kind === 'outside')
  assert.ok(Math.abs(gap.end - gap.start - 180) < 1e-8)
  assert.equal(trip.geometry.stopIds.length, 2)
  const now = new Date(2026,2,10,12).getTime()
  independentVehiclesAt(route, now)
  assert.equal(independentVehiclesAt(route, now + (gap.start + 1) * 1000)[0].hidden, true)
  assert.equal(independentVehiclesAt(route, now + (gap.end + 1) * 1000).length, 0)
  assert.equal(independentVehiclesAt(route, now + (gap.end + 1000) * 1000).length, 0)
})

test('outside boundaries and name round-trip without becoming saved stops', async () => {
  const { itineraryGeometry } = await server.ssrLoadModule('/src/utils/routeItineraries.ts')
  const base = computeGeometry(bus), exit = snapToRoad(base.points[Math.floor(base.points.length / 4)], false, 100), entry = snapToRoad(base.points[Math.floor(base.points.length * 3 / 4)], false, 100)
  const item = { id:'gap-save', description:'', start:'05:30', end:'01:00', direction:'oneway', stopIds:bus.stopIds, legs:[], outside:{afterStop:0, exit, entry, name:'За городом', minutes:7} }
  const data = JSON.parse(JSON.stringify({ ...bus, direction:'oneway', itineraries:[item], serviceSchedule:undefined }))
  const route = makeRoute(data, 0)
  assert.ok(route)
  assert.equal(route.data.itineraries[0].outside.name, 'За городом')
  assert.deepEqual(itineraryGeometry(data, data.itineraries[0]).stopIds, bus.stopIds)
})
