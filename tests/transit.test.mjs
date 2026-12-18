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


test('legacy external section migrates without losing stops or metadata', () => {
  const input = { ...bus, customName: 'Старый маршрут', externalSection: {kind:'connection', minutes:5}, returnStopIds:[bus.stopIds[1], bus.stopIds[0]] }
  const route = makeRoute(input, 0)
  assert.ok(route)
  assert.equal(route.data.externalSection, undefined)
  assert.equal(route.data.customName, input.customName)
  assert.deepEqual(route.data.itineraries[0].stopIds, bus.stopIds)
  assert.deepEqual(route.data.itineraries[1].stopIds, input.returnStopIds)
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

test('legacy itinerary outside segment is discarded without losing its stops', () => {
  const item = { id:'old', description:'test', start:'05:30', end:'01:00', direction:'oneway', stopIds:bus.stopIds, legs:[], outside:{afterStop:0, exit:{x:0,y:0}, minutes:5} }
  const route = makeRoute({ ...bus, itineraries:[item] }, 0)
  assert.ok(route)
  assert.equal(route.data.itineraries[0].outside, undefined)
  assert.deepEqual(route.data.itineraries[0].stopIds, item.stopIds)
  assert.equal(route.data.itineraries[0].description, 'test')
})

test('repeated stop visits can use separate platforms and survive route serialization', async () => {
  const stop = db.getStop('s27717692')
  const [first, second] = stop.nodes
  const data = { ...bus, direction:'oneway', stopIds:[stop.id, stop.id], legs:[[]], platforms:[first, second], serviceSchedule:undefined }
  const geometry = computeGeometry(data)
  assert.equal(geometry.error, undefined)
  assert.deepEqual(geometry.platforms, [first, second])
  assert.ok(geometry.length > 0)
  assert.ok(computeGeometry({ ...data, platforms:[first, first] }).error)
  const item = { id:'repeat', description:'', start:'00:00', end:'00:00', direction:'oneway', stopIds:data.stopIds, legs:data.legs, platforms:data.platforms }
  const route = makeRoute({ ...data, itineraries:[item] }, 0)
  assert.ok(route)
  const restored = makeRoute(JSON.parse(JSON.stringify(route.data)), 0)
  assert.deepEqual(restored.compiledItineraries[0].trip.geometry.platforms, [first, second])
})

test('removing or moving a repeated stop preserves platforms by occurrence', async () => {
  const { reorderItineraryStops } = await server.ssrLoadModule('/src/utils/routeItineraries.ts')
  const a = bus.stopIds[0], b = bus.stopIds[1]
  const item = { id:'test', description:'', start:'05:30', end:'01:00', direction:'oneway', stopIds:[a,b,a], platforms:[10,20,30], legs:[[],[]] }
  const removed = reorderItineraryStops(bus, item, [1,2])
  assert.deepEqual(removed.stopIds, [b,a])
  assert.deepEqual(removed.platforms, [20,30])
  const moved = reorderItineraryStops(bus, item, [2,1,0])
  assert.deepEqual(moved.platforms, [30,20,10])
})

test('stop panel lists every enabled itinerary even without an assigned vehicle', async () => {
  const { routeStopCount } = await server.ssrLoadModule('/src/utils/simulation.ts')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const React = await import('react')
  const { StopPanel } = await server.ssrLoadModule('/src/components/SidebarPanel.tsx')
  const [a, b, c] = bus.stopIds
  const base = { description:'', start:'00:00', end:'00:00', direction:'oneway', legs:[[]] }
  const itineraries = [
    { ...base, id:'p1f', pairId:'one', pairDirection:'forward', stopIds:[a,b] },
    { ...base, id:'p1b', pairId:'one', pairDirection:'backward', stopIds:[b,a] },
    { ...base, id:'p2f', pairId:'two', pairDirection:'forward', stopIds:[a,c] },
    { ...base, id:'p2b', pairId:'two', pairDirection:'backward', stopIds:[c,a], enabled:false },
  ]
  const route = makeRoute({ ...bus, number:'Т1', operator:'МТД', stopIds:[], itineraries }, 0)
  assert.ok(route)
  assert.equal(routeStopCount(route), 3)
  const arrivals = stopArrivals(a, [route], [])
  assert.deepEqual(arrivals.map(r => r.itineraryId), ['p1f','p1b','p2f'])
  assert.ok(arrivals.every(r => r.times.length === 0))
  const html = renderToStaticMarkup(React.createElement(StopPanel, {stop:db.getStop(a), routes:[route], vehicles:[], onBack(){}, onRoute(){}, onCreate(){}}))
  assert.match(html, /Пара 2 · Туда/)
  assert.match(html, /Нет прогноза/)
  assert.match(html, /МТД/)
  assert.match(html, /Ещё 2 рейса/)
})

test('single-direction pair returns instantly but a normal pair continues from its terminal', async () => {
  const { ItineraryDispatcher } = await server.ssrLoadModule('/src/utils/itineraryDispatcher.ts')
  const start = new Date(2026, 2, 10, 12).getTime()
  const item = (id, pairId, stops) => ({ definition:{id, pairId, direction:'oneway', stopIds:stops, start:'00:00', end:'00:00'}, trip:{duration:10} })
  const single = new ItineraryDispatcher([item('out','single',['A','B'])], 1, start, () => 0)
  assert.equal(single.at(start)[0].itinerary.definition.id, 'out')
  const returned = single.at(start + 10000)[0]
  assert.equal(returned.itinerary.definition.id, 'out')
  assert.equal(returned.departed, start + 10000)
  const pair = new ItineraryDispatcher([item('there','pair',['A','B']), item('back','pair',['B','A'])], 1, start, () => 0)
  assert.equal(pair.at(start)[0].itinerary.definition.id, 'there')
  assert.equal(pair.at(start + 10000)[0].itinerary.definition.id, 'back')
  const unrelated = new ItineraryDispatcher([item('legacy',undefined,['A','B'])], 1, start, () => 0)
  assert.equal(unrelated.at(start).length, 1)
  assert.equal(unrelated.at(start + 10000).length, 0)
})

test('disabled direction is preserved but not compiled or required to have stops', async () => {
  const { validItineraries } = await server.ssrLoadModule('/src/utils/routeItineraries.ts')
  const base = { description:'', start:'05:30', end:'01:00', direction:'oneway', legs:[] }
  const trips = [ { ...base, id:'there', pairId:'p', pairDirection:'forward', stopIds:bus.stopIds.slice(0,2) }, { ...base, id:'back', pairId:'p', pairDirection:'backward', stopIds:[], enabled:false } ]
  assert.ok(validItineraries(bus, trips))
  const route = makeRoute(JSON.parse(JSON.stringify({ ...bus, itineraries:trips })), 0)
  assert.ok(route)
  assert.deepEqual(route.compiledItineraries.map(t => t.definition.id), ['there'])
  assert.equal(route.data.itineraries[1].enabled, false)
  assert.equal(validItineraries(bus, trips.map(t => ({...t, enabled:false}))), false)
  assert.equal(validItineraries(bus, trips.map(t => ({...t, enabled:true}))), false)
})

test('arrivals at a chosen platform exclude trips using a different platform', () => {
  const stop = db.getStop('s27717692'), [one, two] = stop.nodes
  const base = { description:'', start:'00:00', end:'00:00', direction:'oneway', stopIds:[stop.id, stop.id], legs:[[]] }
  const first = { ...base, id:'one', platforms:[one,two] }, second = { ...base, id:'two', platforms:[two,one] }
  const route = makeRoute({ ...bus, itineraries:[first,second] }, 0)
  assert.ok(route)
  // A later stop in the same itinerary can use a different platform. Select
  // by a route with only one matching visit to test distinct services.
  const firstOnly = { ...first, stopIds:[stop.id, bus.stopIds[0]], platforms:[one,null] }
  const secondOnly = { ...second, stopIds:[stop.id, bus.stopIds[0]], platforms:[two,null] }
  const services = makeRoute({ ...bus, itineraries:[firstOnly,secondOnly] }, 0)
  assert.ok(services)
  assert.deepEqual(stopArrivals(stop.id, [services], [], one).map(a => a.itineraryId), ['one'])
  assert.deepEqual(stopArrivals(stop.id, [services], [], two).map(a => a.itineraryId), ['two'])
  assert.equal(stopArrivals(stop.id, [services], []).length, 2)
})

test('inserting between repeated stops preserves platforms and unaffected detours by occurrence', async () => {
  const { insertItineraryStop } = await server.ssrLoadModule('/src/utils/routeItineraries.ts')
  const [a,b,c] = bus.stopIds
  const item = { id:'trip', description:'', start:'05:30', end:'01:00', direction:'oneway', stopIds:[a,b,a,c], platforms:[1,2,3,4], legs:[[{roadName:'first'}],[{roadName:'split'}],[{roadName:'last'}]] }
  const result = insertItineraryStop(bus,item,2,a,9)
  assert.deepEqual(result.stopIds,[a,b,a,a,c])
  assert.deepEqual(result.platforms,[1,2,9,3,4])
  assert.deepEqual(result.legs,[[{roadName:'first'}],[],[],[{roadName:'last'}]])
  assert.deepEqual(item.platforms,[1,2,3,4])
  assert.throws(() => insertItineraryStop(bus,item,0,a,null), RangeError)
  assert.throws(() => insertItineraryStop(bus,item,4,a,null), RangeError)
})

test('inserting into a loop preserves its unaffected closing leg', async () => {
  const { insertItineraryStop } = await server.ssrLoadModule('/src/utils/routeItineraries.ts')
  const [a,b,c] = bus.stopIds
  const item = { id:'trip', description:'', start:'05:30', end:'01:00', direction:'loop', stopIds:[a,b,c], platforms:[1,2,3], legs:[[{roadName:'split'}],[{roadName:'middle'}],[{roadName:'close'}]] }
  const result = insertItineraryStop(bus,item,1,c,4)
  assert.deepEqual(result.stopIds,[a,c,b,c])
  assert.deepEqual(result.platforms,[1,4,2,3])
  assert.deepEqual(result.legs,[[],[],[{roadName:'middle'}],[{roadName:'close'}]])
})
