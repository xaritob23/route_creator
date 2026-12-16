import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { createServer } from 'vite'
const server = await createServer({ appType:'custom', logLevel:'error', server:{ middlewareMode:true, hmr:false, watch:null }, optimizeDeps:{ noDiscovery:true } })
after(() => server.close())
const { createRenderWatchdog } = await server.ssrLoadModule('/src/map/renderWatchdog.ts')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

test('unresponsive renderer triggers recovery, responsive renderer cancels it', async () => {
  let recoveries = 0
  const watchdog = createRenderWatchdog(() => recoveries++, 20)
  watchdog.arm()
  watchdog.cancel()
  await delay(35)
  assert.equal(recoveries, 0)
  watchdog.arm()
  await delay(35)
  assert.equal(recoveries, 1)
  watchdog.arm()
  watchdog.arm()
  await delay(35)
  assert.equal(recoveries, 2)
})

test('map buffer paints without worker support, including Strict Mode remount', async () => {
  const React = (await import('react')).default
  const { act, create } = await import('react-test-renderer')
  const { useMapBuffer } = await server.ssrLoadModule('/src/map/useMapBuffer.ts')
  const old = { window:globalThis.window, Path2D:globalThis.Path2D, IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT }
  let fills = 0, paints = 0, root
  globalThis.window = { devicePixelRatio:1 }
  globalThis.Path2D = class { moveTo() {} lineTo() {} }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const ctx = new Proxy({}, { get(_, name) { if (name === 'fillRect') return () => fills++; return () => {} }, set() { return true } })
  const canvas = { width:0, height:0, getContext:() => ctx }
  function Harness() {
    const { canvas:ref } = useMapBuffer({ x:0, y:0, zoom:0.3, width:800, height:600 }, true, false, false, () => paints++)
    return React.createElement('canvas', { ref })
  }
  try {
    await act(async () => { root = create(React.createElement(React.StrictMode, null, React.createElement(Harness)), { createNodeMock: () => canvas }); await delay(20) })
    await act(async () => { await delay(100) })
    assert.ok(fills > 0, 'fallback draws the basemap')
    assert.ok(canvas.width > 0)
    assert.ok(paints > 0, 'loading screen can close after map painting')
  } finally {
    if (root) await act(async () => root.unmount())
    for (const [key, value] of Object.entries(old)) value === undefined ? delete globalThis[key] : globalThis[key] = value
  }
})
