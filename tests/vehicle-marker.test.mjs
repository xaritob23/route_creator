import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const server = await createServer({ appType:'custom', logLevel:'error', server:{middlewareMode:true, hmr:false, watch:null}, optimizeDeps:{noDiscovery:true} })
after(() => server.close())
const { drawDirectionPointer } = await server.ssrLoadModule('/src/map/vehicleMarker.ts')
test('direction pointer rotates with the vehicle and restores the canvas before drawing the icon', () => {
  for (const angle of [0, Math.PI / 2, -Math.PI, NaN]) {
    const calls = []
    const context = Object.fromEntries(['save','rotate','beginPath','moveTo','lineTo','arc','closePath','fill','stroke','restore'].map(method => [method, (...args) => calls.push([method,...args])]))
    drawDirectionPointer(context, angle)
    assert.deepEqual(calls[0], ['save'])
    assert.deepEqual(calls[1], ['rotate', Number.isFinite(angle) ? angle : 0])
    assert.ok(calls.some(call => call[0] === 'lineTo' && call[1] === 19 && call[2] === 0))
    assert.ok(calls.some(call => call[0] === 'arc' && call[3] === 12))
    assert.equal(calls.filter(call => call[0] === 'stroke').length, 1)
    assert.equal(calls.filter(call => call[0] === 'fill').length, 1)
    assert.deepEqual(calls.at(-1), ['restore'])
  }
})
