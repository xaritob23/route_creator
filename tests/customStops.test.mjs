import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
after(() => server.close())

const db = await server.ssrLoadModule('/src/data/cityMapData.ts')
const { makeCustomStop, snapStopPosition, stopAttachmentPoint, loadCustomStops, saveCustomStops } =
  await server.ssrLoadModule('/src/utils/customStops.ts')
const { computeGeometry, distance, routeCustomStops, snapToRoad } =
  await server.ssrLoadModule('/src/utils/routingEngine.ts')
const { createRoutingEngine } = await server.ssrLoadModule('/src/utils/routingCore.ts')
const { makeRoute, vehiclesAt, saveRoutes, loadRoutes } = await server.ssrLoadModule('/src/utils/simulation.ts')
const { platformsAt } = await server.ssrLoadModule('/src/utils/platforms.ts')
const roadPoint = { x: -373.4, y: -822.4 }
const railPoint = { x: 1494.2, y: -90.8 }
const roadIds = ['s1253685275', 's1253685207', 's336215380']
const railIds = ['t1376698052', 't1376698064', 't1376698060', 't1376698062']

function stop(at, tram) {
  const position = snapStopPosition(at, tram)
  assert.ok(position)
  const value = makeCustomStop({
    id: `custom-stop-${tram ? 'rail' : 'road'}`,
    name: '  Новая   остановка ',
    hasTram: tram,
    position,
  })
  assert.ok(value)
  return value
}

function draft(type, stopIds) {
  return {
    id: `test-${type}`,
    number: '5',
    customName: '',
    direction: 'bidirectional',
    vehicleCount: 1,
    visible: true,
    type,
    stopIds,
    legs: [],
  }
}

test('custom stops snap only to a nearby road or tram rail of the requested kind', () => {
  const road = stop(roadPoint, false)
  const rail = stop(railPoint, true)
  assert.equal(road.name, 'Новая остановка')
  assert.equal(road.hasTram, false)
  assert.equal(rail.hasTram, true)
  assert.notEqual(db.edges[road.attachment.edgeId].kind, 6)
  assert.equal(db.edges[rail.attachment.edgeId].kind, 6)
  assert.ok(distance(railPoint, rail.attachment) < 1e-6)
  assert.equal(snapStopPosition(roadPoint, true), undefined)
  assert.equal(snapStopPosition({ x: 25000, y: 45000 }, false), undefined)
  assert.equal(stopAttachmentPoint(road.position, true), undefined)
  assert.equal(stopAttachmentPoint({ ...rail.position, fraction: 1.1 }, true), undefined)
  assert.equal(makeCustomStop({ ...rail, name: ' ' }), undefined)
})

test('a custom stop is a timed stop mid-edge, including on separate return rails', () => {
  const rail = stop(railPoint, true)
  assert.ok(rail.opposite)
  assert.equal(db.edges[rail.opposite.edgeId].kind, 6)
  const data = draft('tram', [railIds[0], rail.id, ...railIds.slice(1)])
  db.setCustomStops([rail])
  try {
    const route = makeRoute(data, 0)
    assert.ok(route?.backward)
    const { forward, backward } = route
    assert.deepEqual(forward.geometry.points[forward.geometry.stops[1]], rail.attachment)
    assert.deepEqual(backward.geometry.points[backward.geometry.stops.at(-2)], rail.opposite)
    assert.deepEqual(
      platformsAt(rail.id).map(({ node }) => node),
      [-1, -2]
    )
    const atStop = forward.arrivals[1] + 0.2 + (1 - 0.22) * route.cycle
    const [train] = vehiclesAt(route, atStop)
    assert.equal(train.standing, true)
    assert.equal(train.segment, 1)
    assert.ok(distance(train, rail.attachment) < 1e-6)
    assert.ok(computeGeometry({ ...data, type: 'bus' }).error)
  } finally {
    db.setCustomStops([])
  }
})

test('two custom stops between the same vertices can be served in either order on a two-way edge', () => {
  const nodes = [
    { x: 0, y: 0 },
    { x: 90, y: 0 },
  ]
  const edge = {
    id: 0,
    from: 0,
    to: 1,
    kind: 6,
    flags: 6,
    name: '',
    length: 90,
    cost: 90,
    coords: new Int16Array([0, 0, 90, 0]),
  }
  const engine = createRoutingEngine({ edges: [edge], nodes, stops: [] })
  const create = (x) => ({
    id: `custom-stop-${x}`,
    name: `Остановка ${x}`,
    hasTram: true,
    nodes: [],
    x,
    y: 0,
    position: { edgeId: 0, segment: 0, fraction: x / 90 },
    attachment: { x, y: 0, edgeId: 0, segment: 0, roadName: '' },
  })
  const stops = [create(20), create(55)]
  const data = draft(
    'tram',
    stops.map((s) => s.id)
  )
  for (const backwards of [false, true]) {
    const geo = engine.computeGeometry(data, backwards, stops)
    assert.equal(geo.length, 35)
    assert.deepEqual(geo.stops, [0, 1])
    assert.deepEqual(
      geo.points.map((p) => p.x),
      backwards ? [55, 20] : [20, 55]
    )
  }
})

test('a custom stop can start and close a loop, and is recognized by the drag worker engine', () => {
  const road = stop(roadPoint, false)
  db.setCustomStops([road])
  try {
    const data = { ...draft('bus', [road.id, ...roadIds.slice(1)]), direction: 'loop' }
    const geo = computeGeometry(data)
    assert.equal(geo.error, undefined)
    assert.equal(geo.stops.length, 4)
    assert.ok(distance(geo.points[0], geo.points.at(-1)) < 1e-6)

    const engine = createRoutingEngine({ edges: db.edges, nodes: db.nodes, stops: db.TRANSIT_STOPS }, db.nearbyEdges)
    const via = snapToRoad(roadPoint, false, 20)
    const preview = engine.previewVia(data, { leg: 0, index: 0, existing: false }, via, routeCustomStops(data))
    assert.equal(preview.geometry.error, undefined)
    assert.equal(preview.geometry.stops.length, 4)
  } finally {
    db.setCustomStops([])
  }
})

test('saved stops and routes restore together without changing their network anchors', () => {
  const previousStorage = globalThis.localStorage
  const memory = new Map()
  globalThis.localStorage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) }
  const road = stop(roadPoint, false)
  try {
    db.setCustomStops([road])
    saveCustomStops([road])
    const data = draft('bus', [roadIds[0], road.id, roadIds[1]])
    const original = makeRoute(data, 0)
    assert.ok(original)
    saveRoutes([original])
    db.setCustomStops([])
    db.setCustomStops(loadCustomStops())
    const [restored] = loadRoutes()
    assert.deepEqual(restored, original)
  } finally {
    db.setCustomStops([])
    globalThis.localStorage = previousStorage
  }
})
