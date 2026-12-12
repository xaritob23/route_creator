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
const { generateNumber, numericNumber, routeRegistry, isPlaceholderNumber } = await server.ssrLoadModule(
  '/src/utils/numberGenerator.ts'
)
const { routeAppearance, CATEGORIES } = await server.ssrLoadModule('/src/utils/routeAppearance.ts')
const { SECTORS } = await server.ssrLoadModule('/src/data/magistral.ts')
const reserved = new Set(routeRegistry.numbers.map(numericNumber))

test('all nine sectors and four categories produce the requested formats', () => {
  assert.deepEqual(
    SECTORS.map((s) => s.id),
    [1, 2, 3, 4, 5, 6, 7, 8, 9]
  )
  for (const category of Object.keys(CATEGORIES).filter((c) => c !== 'suburban'))
    for (const sector of SECTORS) {
      const result = generateNumber(category, sector.id, [], undefined, () => 0.56)
      const prefix = CATEGORIES[category].prefix
      assert.match(
        result.candidate,
        new RegExp(`^${prefix}${sector.id}\\d${category === 'magistral' || category === 'express' ? '' : '\\d'}$`)
      )
    }
})

test('one collision ends one attempt in 00, never silently retries', () => {
  let calls = 0
  const r = generateNumber('social', 8, [], undefined, () => {
    calls++
    return 0.001
  })
  assert.equal(calls, 1)
  assert.equal(r.candidate, 'с800')
  assert.equal(r.status, 'conflict')
  assert.equal(r.number, 'с00')
  assert.ok(r.conflicts.some((s) => numericNumber(s) === '800'))
  assert.ok(isPlaceholderNumber(r.number))
})

test('numeric part conflicts across prefixes, categories and vehicle modes', () => {
  const free = Array.from({ length: 100 }, (_, i) => 800 + i).find((n) => !reserved.has(String(n)))
  const random = () => (free - 800 + 0.1) / 100
  const r = generateNumber('local', 8, [{ id: 'another-tram', number: `с${free}` }], undefined, random)
  assert.equal(r.status, 'conflict')
  assert.equal(r.number, '00')
  assert.equal(numericNumber(`М${free}`), String(free))
  assert.equal(numericNumber(`е${free}`), String(free))
  const own = generateNumber('local', 8, [{ id: 'self', number: `м${free}` }], 'self', random)
  assert.equal(own.status, 'success')
  assert.equal(own.number, String(free))
})

test('class colors override transport, trunk and express keep individual colors', () => {
  assert.equal(routeAppearance({ type: 'electrobus' }).color, '#ffcc06')
  assert.equal(routeAppearance({ type: 'bus', category: 'local' }).color, '#afd3e8')
  assert.equal(routeAppearance({ type: 'tram', category: 'social' }).color, '#f5b5d2')
  assert.equal(routeAppearance({ type: 'bus', category: 'magistral', routeColor: '#e8414d' }).color, '#e8414d')
  assert.equal(routeAppearance({ type: 'electrobus', category: 'express', routeColor: '#275eaf' }).color, '#275eaf')
})

 test('suburban numbers are independent of sector and checked for conflicts', () => {
  assert.equal(generateNumber('suburban', 1, [], undefined, () => 0.442).candidate, '1442')
  assert.equal(generateNumber('suburban', 9, [], undefined, () => 0.442).candidate, '1442')
  const result = generateNumber('suburban', 1, [{id: 'other', number: '1442'}], undefined, () => 0.442)
  assert.equal(result.status, 'conflict')
  assert.equal(result.number, '00')
})
