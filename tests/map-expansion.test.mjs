import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { createServer } from 'vite'
import { readFile } from 'node:fs/promises'
const server = await createServer({ appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } })
after(() => server.close())
const db = await server.ssrLoadModule('/src/data/cityMapData.ts')
const { computeGeometry } = await server.ssrLoadModule('/src/utils/routingEngine.ts')
const { makeCustomStop, stopAttachmentPoint, loadCustomStops } = await server.ssrLoadModule('/src/utils/customStops.ts')
const { loadRoutes } = await server.ssrLoadModule('/src/utils/simulation.ts')
const fixture = JSON.parse(await readFile(new URL('./legacy-map-fixture.json', import.meta.url)))

test('expanded Moscow preserves legacy storage date, stop, platform and edge references', () => {
  assert.equal(db.info.date, fixture.date)
  assert.ok(db.nodes.length >= fixture.nodes)
  assert.ok(db.edges.length >= fixture.edges)
  for (const ref of fixture.edgeSamples) {
    const edge = db.edges[ref.id]
    assert.deepEqual([edge.from, edge.to, edge.flags, edge.name], [ref.from, ref.to, ref.flags, ref.name])
    assert.deepEqual([edge.coords[0], edge.coords[1]], ref.start)
    assert.deepEqual([edge.coords.at(-2), edge.coords.at(-1)], ref.end)
  }
  for (const [x, y, id, name, nodes] of fixture.stopSamples) {
    const stop = db.getStop(id)
    assert.deepEqual([stop.x, stop.y, stop.name], [x, y, name])
    assert.deepEqual(stop.nodes.slice(0, nodes.length), nodes)
  }
  const edge = db.edges.find(e => e.id < fixture.edges && !(e.flags & (32 | 128)) && e.kind !== 6 && e.coords.length >= 4)
  const record = { id:'custom-stop-legacy', name:'Старая остановка', hasTram:false, position:{ edgeId:edge.id, segment:0, fraction:0.5 } }
  const point = stopAttachmentPoint(record.position, false)
  assert.ok(point)
  assert.equal(makeCustomStop(record)?.attachment.edgeId, edge.id)
})

test('new Moscow reaches beyond the former 16-bit bounds and connects to old stops', () => {
  const south = db.getStop('s10815150072')
  assert.ok(south.y > 32767)
  assert.ok(south.nodes.every(n => Math.abs(db.nodes[n].y - south.y) < 300))
  const draft = { id:'map-compat', type:'bus', number:'1', direction:'oneway', vehicleCount:1, visible:true, customName:'', stopIds:['s10710003680', 's9306574987'], legs:[] }
  const geometry = computeGeometry(draft)
  assert.equal(geometry.error, undefined)
  assert.ok(geometry.length > 1000)
  const far = computeGeometry({ ...draft, stopIds:[draft.stopIds[0], south.id] })
  assert.equal(far.error, undefined)
  assert.ok(far.points.some(p => p.y > 32767))
})


test('old saved route and custom stop load with original platform and attachment identifiers', () => {
  const routeStops = ['s1253685275', 's1253685207', 's336215380']
  const oldFirst = fixture.routeStops.find(s => s[2] === routeStops[0])
  const data = { id:'old-route', type:'bus', number:'42', direction:'oneway', vehicleCount:1, visible:true, customName:'', stopIds:routeStops, platforms:[oldFirst[4][0], null, null], legs:[] }
  const custom = { id:'custom-stop-legacy', name:'Моя старая остановка', hasTram:false, position:fixture.customStopPosition }
  const entries = new Map([[`moscow-transit:${fixture.date}`, JSON.stringify([data])], [`moscow-transit-stops:${fixture.date}`, JSON.stringify([custom])]])
  const previous = globalThis.localStorage
  globalThis.localStorage = { getItem: key => entries.get(key) ?? null }
  try {
    const stops = loadCustomStops()
    assert.equal(stops.length, 1)
    assert.deepEqual(stops[0].position, custom.position)
    const routes = loadRoutes()
    assert.equal(routes.length, 1)
    assert.deepEqual(routes[0].data.stopIds, routeStops)
    assert.equal(routes[0].data.platforms[0], oldFirst[4][0])
  } finally { if (previous === undefined) delete globalThis.localStorage; else globalThis.localStorage = previous }
})
