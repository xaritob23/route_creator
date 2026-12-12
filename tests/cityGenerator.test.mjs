import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } })
after(() => { delete globalThis.__cityMap; return server.close() })
const { generateCityMap } = await server.ssrLoadModule('/src/data/cityGenerator.ts')

test('generated map decodes and connects OSM stops on real road nodes', async () => {
  const city = { id: 'fixture-city', name: 'Тест', lat: 55, lon: 37, radius: 1500 }
  const node = (id, lon, tags) => ({ type: 'node', id, lat: 55, lon, tags })
  const osm = { elements: [
    node(1, 37, { name: 'Первая', bus: 'yes', public_transport: 'stop_position' }),
    node(2, 37.001, {}),
    node(3, 37.002, { name: 'Вторая', bus: 'yes', public_transport: 'stop_position' }),
    { type: 'way', id: 100, nodes: [1, 2, 3], tags: { highway: 'residential', name: 'Тестовая' } },
    // Overpass recursive output may contain the same nodes again without tags.
    node(1, 37), node(3, 37.002),
  ] }
  globalThis.__cityMap = generateCityMap(osm, city)
  const db = await server.ssrLoadModule('/src/data/cityMapData.ts')
  const { computeGeometry } = await server.ssrLoadModule('/src/utils/routingEngine.ts')
  assert.equal(db.info.city, 'Тест')
  assert.equal(db.info.date, 'fixture-city')
  assert.equal(db.TRANSIT_STOPS.length, 2)
  assert.ok(Math.abs(db.unproject(db.project(37.002, 55)).lon - 37.002) < 1e-8)
  const draft = { type: 'bus', direction: 'bidirectional', stopIds: db.TRANSIT_STOPS.map((s) => s.id), legs: [] }
  const g = computeGeometry(draft)
  assert.equal(g.error, undefined)
  assert.ok(g.length > 100)
  assert.deepEqual(computeGeometry(draft, true).stopIds, [...draft.stopIds].reverse())
})

test('rejects extracts without a usable transport network', () => {
  assert.throws(() => generateCityMap({ elements: [] }, { id: 'x', name: 'x', lat: 55, lon: 37, radius: 1500 }), /не найдены дороги/)
})
