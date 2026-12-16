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
