import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import React from 'react'
import { act, create } from 'react-test-renderer'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } })
after(() => server.close())
const { useCamera } = await server.ssrLoadModule('/src/map/useCamera.ts')

test('low power mode moves instantly while preserving explicit zoom and fit', async () => {
  const previous = { window: globalThis.window, matchMedia: globalThis.matchMedia, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT }
  let frames = 0, camera
  globalThis.window = { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} }
  globalThis.matchMedia = () => ({ matches: false })
  globalThis.requestAnimationFrame = () => { frames++; return frames }
  globalThis.cancelAnimationFrame = () => {}
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  function Harness({ lowPower }) { camera = useCamera(false, 0, lowPower); return null }
  let root
  try {
    await act(async () => { root = create(React.createElement(Harness, { lowPower: true })) })
    const initialZoom = camera.view.zoom
    await act(async () => { camera.zoomBy(1.5) })
    assert.ok(camera.view.zoom > initialZoom, 'manual zoom remains available')
    assert.equal(frames, 0, 'no animation frames for camera flights')
    await act(async () => { camera.fit([{ x: -1000, y: 0 }, { x: 1000, y: 0 }], true) })
    assert.equal(frames, 0, 'explicit fit also moves immediately')
    const viewBefore = camera.view
    await act(async () => { camera.follow({ x: camera.middle.x + 0.1, y: camera.middle.y }) })
    assert.equal(camera.view, viewBefore, 'subpixel following does not trigger a redraw')
    await act(async () => { root.update(React.createElement(Harness, { lowPower: false })) })
    await act(async () => { camera.zoomBy(1.2) })
    assert.equal(frames, 1, 'normal mode keeps camera animations')
  } finally {
    if (root) await act(async () => root.unmount())
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
  }
})
