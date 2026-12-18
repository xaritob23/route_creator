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

test('adding a pair creates two independently editable directions', async () => {
  const { IndependentTripEditor } = await server.ssrLoadModule('/src/components/IndependentTripEditor.tsx')
  const item = { id:'one', description:'', start:'05:30', end:'01:00', direction:'oneway', stopIds:['s1253685275','s1253685207'], legs:[] }
  const draft = { type:'bus', number:'1', customName:'', stopIds:item.stopIds, direction:'oneway', vehicleCount:1, legs:[], itineraries:[item] }
  let changed, selected, root
  await act(async () => { root = create(React.createElement(IndependentTripEditor, { draft, center:{x:0,y:0}, customStops:[], selectedId:'one', onUpdate: d => {changed=d}, onSelect: id => {selected=id} })) })
  const button = root.root.findAllByType('button').find(b => b.children.join('').includes('+ Пара'))
  await act(async () => button.props.onClick())
  const [forward, backward] = changed.itineraries.slice(1)
  assert.equal(forward.pairId, backward.pairId)
  assert.notEqual(forward.id, backward.id)
  assert.equal(forward.pairDirection, 'forward')
  assert.equal(backward.pairDirection, 'backward')
  assert.equal(selected, forward.id)
  assert.notEqual(forward.stopIds, backward.stopIds)
  await act(async () => root.unmount())
})

test('trip editor defaults to device time and permits choosing simulation', async () => {
  const { IndependentTripEditor } = await server.ssrLoadModule('/src/components/IndependentTripEditor.tsx')
  const item = { id:'one', description:'', start:'05:30', end:'01:00', direction:'oneway', stopIds:['s1253685275','s1253685207'], legs:[] }
  const draft = { type:'bus', number:'1', customName:'', stopIds:item.stopIds, direction:'oneway', vehicleCount:1, legs:[], itineraries:[item] }
  let changed, root
  await act(async () => { root = create(React.createElement(IndependentTripEditor, { draft, center:{x:0,y:0}, customStops:[], onUpdate: d => {changed=d} })) })
  const select = root.root.findAllByType('select').find(x => x.props['aria-label'] === 'Источник времени рейсов')
  assert.equal(select.props.value, 'real')
  await act(async () => select.props.onChange({target:{value:'simulated'}}))
  assert.equal(changed.serviceSchedule.clock, 'simulated')
  await act(async () => root.unmount())
})

test('search selection of an existing stop is passed to the platform selection handler', async () => {
  const { IndependentTripEditor } = await server.ssrLoadModule('/src/components/IndependentTripEditor.tsx')
  const { StopSearch } = await server.ssrLoadModule('/src/components/Search.tsx')
  const id = 's27717692'
  const item = { id:'one', description:'', start:'05:30', end:'01:00', direction:'oneway', stopIds:[id], legs:[] }
  const draft = { type:'bus', number:'1', customName:'', stopIds:[id], direction:'oneway', vehicleCount:1, legs:[], itineraries:[item] }
  let picked, root
  await act(async () => { root = create(React.createElement(IndependentTripEditor, { draft, center:{x:0,y:0}, customStops:[], onUpdate() {}, onPick: value => {picked=value} })) })
  await act(async () => root.root.findByType(StopSearch).props.onChoose(id))
  assert.equal(picked, id)
  await act(async () => root.unmount())
})

test('a direction can be disabled without discarding its settings', async () => {
  const { IndependentTripEditor } = await server.ssrLoadModule('/src/components/IndependentTripEditor.tsx')
  const item = { id:'f', pairId:'p', pairDirection:'forward', description:'Тест', start:'05:30', end:'01:00', direction:'oneway', stopIds:['s1253685275','s1253685207'], legs:[] }
  const back = { ...item, id:'b', pairDirection:'backward', stopIds:[...item.stopIds].reverse() }
  const draft = { type:'bus', number:'1', customName:'', stopIds:[], direction:'bidirectional', vehicleCount:1, legs:[], itineraries:[item,back] }
  let changed, root
  await act(async () => { root = create(React.createElement(IndependentTripEditor, { draft, center:{x:0,y:0}, customStops:[], selectedId:'b', onUpdate: d => {changed=d} })) })
  const toggle = root.root.findAllByType('input').find(el => el.props.type === 'checkbox' && el.props.checked === true)
  await act(async () => toggle.props.onChange({target:{checked:false}}))
  assert.equal(changed.itineraries[1].enabled, false)
  assert.deepEqual(changed.itineraries[1].stopIds, back.stopIds)
  assert.equal(changed.itineraries[0].enabled, undefined)
  await act(async () => root.unmount())
})

test('platform picker starts with the platform clicked on the map', async () => {
  const { PlatformPicker } = await server.ssrLoadModule('/src/components/PlatformPicker.tsx')
  const id = 's27717692', node = db.getStop(id).nodes[0]
  const draft = { type:'bus', number:'1', customName:'', stopIds:[], direction:'oneway', vehicleCount:1, legs:[] }
  let chosen, root
  await act(async () => { root = create(React.createElement(PlatformPicker, { request:{stopId:id, append:true, initialPlatform:node}, draft, onPreview(){}, onApply:(...args) => {chosen=args}, onCancel(){} })) })
  const button = root.root.findAllByType('button').find(b => b.children.some(c => typeof c === 'string' && c === 'Добавить остановку'))
  await act(async () => button.props.onClick())
  assert.deepEqual(chosen.slice(0, 2), [id, node])
  await act(async () => root.unmount())
})

test('independent trip position input moves the selected occurrence with its platform', async () => {
  const { IndependentTripEditor } = await server.ssrLoadModule('/src/components/IndependentTripEditor.tsx')
  const a = 's1253685275', b = 's1253685207'
  const item = { id:'trip', description:'', start:'05:30', end:'01:00', direction:'oneway', stopIds:[a,b,a], platforms:[11,22,33], legs:[[],[]] }
  const draft = { type:'bus', number:'1', customName:'', stopIds:[], direction:'bidirectional', vehicleCount:1, legs:[], itineraries:[item] }
  let changed, root
  await act(async () => { root = create(React.createElement(IndependentTripEditor, { draft, center:{x:0,y:0}, customStops:[], onUpdate:(v, undoable) => {changed={...v, undoable}} })) })
  const positions = root.root.findAllByType('input').filter(input => input.props['aria-label']?.startsWith('Позиция остановки'))
  assert.equal(positions.length, 3)
  await enterPosition(positions[2], '1')
  assert.deepEqual(changed.itineraries[0].stopIds, [a,a,b])
  assert.deepEqual(changed.itineraries[0].platforms, [33,11,22])
  assert.equal(changed.undoable, true)
  await act(async () => root.unmount())
})

test('insert switch and gap choices live in the trip editor and report the selected gap', async () => {
  const { IndependentTripEditor } = await server.ssrLoadModule('/src/components/IndependentTripEditor.tsx')
  const item = { id:'trip', description:'', start:'05:30', end:'01:00', direction:'oneway', stopIds:['s1253685275','s1253685207','s336215380'], legs:[[],[]] }
  const draft = { type:'bus', number:'1', customName:'', stopIds:[], direction:'bidirectional', vehicleCount:1, legs:[], itineraries:[item] }
  let enabled, gap, root
  const props = { draft, center:{x:0,y:0}, customStops:[], onUpdate(){}, onInsertModeChange:v => {enabled=v}, onInsertIndexChange:v => {gap=v} }
  await act(async () => { root = create(React.createElement(IndependentTripEditor, props)) })
  const label = root.root.findAllByType('label').find(l => l.children.some(c => typeof c === 'string' && c.includes('Insert')))
  await act(async () => label.findByType('input').props.onChange({target:{checked:true}}))
  assert.equal(enabled, true)
  await act(async () => root.update(React.createElement(IndependentTripEditor, {...props, insertMode:true, insertIndex:2})))
  const buttons = root.root.findAllByType('button').filter(b => b.props.className === 'insert-gap')
  assert.equal(buttons.length, 2)
  assert.equal(buttons[1].props['aria-pressed'], true)
  await act(async () => buttons[0].props.onClick())
  assert.equal(gap, 1)
  await act(async () => root.unmount())
})
