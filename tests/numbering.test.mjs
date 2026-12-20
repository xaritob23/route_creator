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
  for (const category of Object.keys(CATEGORIES).filter((c) => c !== 'suburban' && c !== 'night' && c !== 'aeroexpress'))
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

 test('night numbering is independent of sector, ranges from н1 to н99 and checks conflicts', () => {
  assert.equal(generateNumber('night', 1, [], undefined, () => 0).candidate, 'н1')
  assert.equal(generateNumber('night', 9, [], undefined, () => 0.9999).candidate, 'н99')
  const r = generateNumber('night', 1, [{ id: 'custom', number: 'н42', category: 'night' }], undefined, () => 41.2 / 99)
  assert.equal(r.candidate, 'н42')
  assert.equal(r.status, 'conflict')
  assert.equal(r.number, 'н00')
  assert.equal(routeAppearance({ type: 'bus', category: 'night' }).textColor, 'white')
})

 test('aeroexpress uses real bus numbers, distinguishes 1195D, and is red', () => {
  assert.equal(generateNumber('aeroexpress', 1, [], undefined, () => 0).candidate, '1185')
  assert.equal(generateNumber('aeroexpress', 1, [], undefined, () => 0.5).candidate, '1195')
  assert.equal(generateNumber('aeroexpress', 1, [{ id: 'a', number: '1195' }], undefined, () => 0.99).status, 'success')
  assert.equal(generateNumber('aeroexpress', 1, [{ id: 'a', number: '1195d', category: 'aeroexpress' }], undefined, () => 0.99).status, 'conflict')
  assert.equal(routeAppearance({ type: 'bus', category: 'aeroexpress' }).color, '#ed1c24')
})

test('night and aeroexpress ignore other categories', () => {
  assert.equal(generateNumber('night', 1, [], undefined, () => 0).status, 'conflict')
  assert.equal(generateNumber('night', 1, [{ id: 'a', number: '42', category: 'local' }], undefined, () => 41.2 / 99).status, 'success')
  assert.equal(generateNumber('aeroexpress', 1, [{ id: 'a', number: '1195', category: 'suburban' }], undefined, () => 0.5).status, 'success')
})

test('category colors can be hidden and restored without losing configuration', () => {
  const route = { type:'bus', category:'magistral', routeColor:'#e8414d' }
  assert.equal(routeAppearance(route).color, '#e8414d')
  const hidden = { ...route, hideCategoryColor:true }
  assert.notEqual(routeAppearance(hidden).color, route.routeColor)
  assert.equal(routeAppearance({ ...hidden, hideCategoryColor:false }).color, route.routeColor)
})

test('generator applies category and selected color without generating a number or modifying trip settings', async () => {
  const React = await import('react')
  const { act, create } = await import('react-test-renderer')
  const { RouteNumberGenerator } = await server.ssrLoadModule('/src/components/RouteNumberGenerator.tsx')
  const original = { id: 'r', number: '42', type: 'bus', direction: 'oneway', sector: 3, stopIds: [], legs: [], category: 'local', customColor: '#ffffff', hideCategoryColor: true, itineraries: [{ id: 'trip', start: '05:30', end: '01:00' }] }
  let change, undoable, back = 0, root
  const previous = globalThis.IS_REACT_ACT_ENVIRONMENT
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  try {
    await act(async () => { root = create(React.createElement(RouteNumberGenerator, { draft: original, routes: [], onUpdate: (c, u) => { change = c; undoable = u }, onBack: () => back++ })) })
    const radio = root.root.findAllByType('input').find(input => input.props.value === 'express')
    await act(async () => radio.props.onChange())
    const color = root.root.findAllByType('button').find(button => button.props['aria-label'] === 'Цвет #e8414d')
    await act(async () => color.props.onClick())
    const apply = root.root.findAllByType('button').find(button => React.Children.toArray(button.props.children).some(child => typeof child === 'string' && child.includes('без изменения номера')))
    await act(async () => apply.props.onClick())
    assert.equal(back, 1)
    assert.equal(undoable, true)
    assert.deepEqual(change, { category: 'express', routeColor: '#e8414d', customColor: undefined, hideCategoryColor: false })
    const updated = { ...original, ...change }
    assert.equal(updated.number, '42')
    assert.equal(updated.sector, 3)
    assert.deepEqual(updated.itineraries, original.itineraries)
    assert.equal(routeAppearance(updated).color, '#e8414d')
  } finally {
    if (root) await act(async () => root.unmount())
    if (previous === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT
    else globalThis.IS_REACT_ACT_ENVIRONMENT = previous
  }
})
