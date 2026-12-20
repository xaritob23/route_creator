import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType:'custom', logLevel:'error', server:{middlewareMode:true, hmr:false, watch:null}, optimizeDeps:{noDiscovery:true} })
after(() => server.close())
const { selectPlatformOrOpenPicker } = await server.ssrLoadModule('/src/utils/platformSelection.ts')

test('clicking a concrete platform adds it directly, including zero and custom negative identifiers', () => {
  for (const platform of [123, 0, -1, -2]) {
    const calls = []
    selectPlatformOrOpenPicker(platform, node => calls.push(['add', node]), () => calls.push(['picker']))
    assert.deepEqual(calls, [['add', platform]])
  }
})
test('a grouped stop still opens the platform chooser', () => {
  const calls = []
  selectPlatformOrOpenPicker(undefined, node => calls.push(['add', node]), () => calls.push(['picker']))
  assert.deepEqual(calls, [['picker']])
})

test('a stop with one or no platform is added without opening a picker', () => {
  for (const [options, expected] of [[[{ stopId: 'a', node: -1 }], -1], [[], null]]) {
    const calls = []
    selectPlatformOrOpenPicker(undefined, node => calls.push(['add', node]), () => calls.push(['picker']), options, 'a')
    assert.deepEqual(calls, [['add', expected]])
  }
  const calls = []
  selectPlatformOrOpenPicker(undefined, node => calls.push(['add', node]), () => calls.push(['picker']), [{stopId:'a', node: 1}, {stopId:'b', node: 2}], 'a')
  assert.deepEqual(calls, [['picker']])
})
