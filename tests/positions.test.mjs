import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import React from 'react'
import { act, create } from 'react-test-renderer'
import { createServer } from 'vite'

const server = await createServer({ appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } })
after(() => server.close())
const { RouteBuilderPanel, StopPositionInput, VehicleCountInput } = await server.ssrLoadModule('/src/components/RouteBuilderPanel.tsx')
const { computeGeometry } = await server.ssrLoadModule('/src/utils/routingEngine.ts')
const db = await server.ssrLoadModule('/src/data/cityMapData.ts')
globalThis.IS_REACT_ACT_ENVIRONMENT = true

async function enterPosition(input, value) {
  await act(async () => input.props.onChange({ target: { value } }))
  await act(async () => input.props.onBlur())
}

test('position input applies valid whole numbers and rejects empty and out-of-range values', async () => {
  const moved = []
  let root
  await act(async () => { root = create(React.createElement(StopPositionInput, { position: 2, min: 1, max: 5, name: 'Тест', onMove: (n) => moved.push(n) })) })
  const input = root.root.findByType('input')
  await enterPosition(input, '5')
  assert.deepEqual(moved, [5])
  await enterPosition(input, '0')
  await enterPosition(input, '6')
  await enterPosition(input, '')
  assert.deepEqual(moved, [5])
  assert.equal(input.props.value, '2')
  await act(async () => root.unmount())
})

test('changing a position reorders forward and return stops and keeps return platform choices', async () => {
  const [a, b, c] = ['s1253685275', 's1253685207', 's336215380']
  const d = db.TRANSIT_STOPS.find((s) => !s.hasTram && ![a, b, c].includes(s.id)).id
  const draft = { id: 'test', type: 'bus', number: '1', customName: '', stopIds: [a, b, c, d], returnStopIds: [d, c, b, a], returnStopPlatforms: [null, 22, 33, null], visible: true, direction: 'bidirectional', vehicleCount: 1, legs: [] }
  const geometry = computeGeometry({ ...draft, stopIds: [a, b, c], returnStopIds: undefined })
  const noOp = () => {}
  let change
  const props = { editing: false, busy: false, routes: [], customStops: [], draft, center: { x: 0, y: 0 }, geometry, returnGeometry: geometry, canUndo: false, onPreviewDirection: noOp, onUpdate: (update, undoable) => { change = { update, undoable } }, onPick: noOp, onPickReturn: noOp, onSnap: noOp, onReturnSnap: noOp, onFocus: noOp, onPlatforms: noOp, onReturnFocus: noOp, onReturnPlatforms: noOp, onCreateStop: noOp, onSave: noOp, onUndo: noOp, onCancel: noOp }
  let root
  await act(async () => { root = create(React.createElement(RouteBuilderPanel, { ...props, previewReturn: false })) })
  const positions = () => root.root.findAll((node) => node.type === 'input' && node.props['aria-label']?.startsWith('Позиция остановки'))
  await enterPosition(positions()[0], '3')
  assert.deepEqual(change.update.stopIds, [b, c, a, d])
  assert.equal(change.undoable, true)
  await act(async () => root.update(React.createElement(RouteBuilderPanel, { ...props, previewReturn: true })))
  const backward = positions()
  assert.equal(backward[0].props.disabled, true)
  assert.equal(backward[3].props.disabled, true)
  await enterPosition(backward[1], '3')
  assert.deepEqual(change.update.returnStopIds, [d, b, c, a])
  assert.deepEqual(change.update.returnStopPlatforms, [null, 33, 22, null])
  assert.equal(change.undoable, true)
  await act(async () => root.unmount())
})

test('vehicle count accepts more than eight and rejects values outside the safe range', async () => {
  const counts = []
  let root
  await act(async () => { root = create(React.createElement(VehicleCountInput, { count: 2, onChange: (n) => counts.push(n) })) })
  const input = root.root.findByType('input')
  await act(async () => input.props.onChange({ target: { value: '25' } }))
  await act(async () => input.props.onBlur())
  assert.deepEqual(counts, [25])
  await act(async () => input.props.onChange({ target: { value: '501' } }))
  await act(async () => input.props.onBlur())
  assert.deepEqual(counts, [25])
  await act(async () => root.unmount())
})

test('outside point controls request map selection without adding a stop', async () => {
  const { IndependentTripEditor } = await server.ssrLoadModule('/src/components/IndependentTripEditor.tsx')
  const [a,b] = ['s1253685275', 's1253685207']
  const item = { id:'one', description:'', start:'05:30', end:'01:00', direction:'oneway', stopIds:[a,b], legs:[] }
  const draft = { type:'bus', number:'1', customName:'', stopIds:[a,b], direction:'oneway', vehicleCount:1, legs:[], itineraries:[item] }
  const picked = []
  let changed, root
  await act(async () => { root = create(React.createElement(IndependentTripEditor, { draft, center:{x:0,y:0}, customStops:[], selectedId:'one', onUpdate: (d) => {changed=d}, onPickOutside: (kind) => picked.push(kind) })) })
  const button = root.root.findAllByType('button').find(b => b.children.join('') === 'Поставить точку выезда')
  await act(async () => button.props.onClick())
  assert.deepEqual(picked, ['exit'])
  assert.equal(changed, undefined)
  await act(async () => root.unmount())
})
