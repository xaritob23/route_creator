import { gunzipSync, strToU8 } from 'fflate'
import binary from './moscow.bin?url&inline'
import { activeCityKey, getCity } from './cityStorage'
import type { CustomStop, Point, TransitStop, View } from '../types/transit'

export interface Edge {
  id: number
  from: number
  to: number
  flags: number
  kind: number
  name: string
  coords: Int16Array | Int32Array
  length: number
  cost: number
}

type Info = {
  date: string
  coordBits?: 32
  city?: string
  origin?: [number, number]
  radius?: number
  metro: [number, number, string, string][]
  districts: [number, number, string][]
  stops: [number, number, string, string, number[]][]
  parks: [number, number, string, number][]
  labels: [number, number, number, number, number, number][]
  names: string[]
}

export interface Chunk {
  layer: number
  x: number
  y: number
  right: number
  bottom: number
  start: number
  end: number
  path?: Path2D
}

export type MapPaintData = { raw: Uint8Array; chunks: Omit<Chunk, 'path'>[]; edges: Edge[] }

// The same OSM geometry is used to paint the streets, route and animate.
// See tools/prepare-map.py for the format and original ODbL data source.
let selectedBinary = (globalThis as typeof globalThis & { __cityMap?: Uint8Array }).__cityMap
if (!selectedBinary && typeof localStorage !== 'undefined') {
  const active = localStorage.getItem(activeCityKey)
  if (active) {
    try {
      const city = await getCity(active)
      if (city) selectedBinary = city.binary
      else localStorage.removeItem(activeCityKey)
    } catch {
      localStorage.removeItem(activeCityKey)
    }
  }
}
const raw = gunzipSync(selectedBinary ?? strToU8(atob(binary.slice(binary.indexOf(',') + 1)), true))
const data = new DataView(raw.buffer)
let cursor = 0
function uint() {
  cursor += 4
  return data.getUint32(cursor - 4, true)
}
function short() {
  cursor += 2
  return data.getInt16(cursor - 2, true)
}
function signedInt() {
  cursor += 4
  return data.getInt32(cursor - 4, true)
}
function variable() {
  let value = 0,
    shift = 0,
    byte
  do {
    byte = raw[cursor++]
    value |= (byte & 127) << shift
    shift += 7
  } while (byte >= 128)
  return value
}
function delta() {
  const n = variable()
  return (n >>> 1) ^ -(n & 1)
}

const metaLength = uint()
export const info: Info = JSON.parse(new TextDecoder().decode(raw.subarray(cursor, cursor + metaLength)))
cursor += metaLength
export const TRANSIT_STOPS: TransitStop[] = info.stops.map(([x, y, id, name, nodes]) => ({
  id,
  x,
  y,
  name,
  nodes,
  hasTram: id[0] === 't',
}))
export const stopMap = new Map(TRANSIT_STOPS.map((s) => [s.id, s]))
let customIds: string[] = []
export function setCustomStops(stops: readonly CustomStop[]) {
  for (const id of customIds) stopMap.delete(id)
  customIds = []
  for (const stop of stops) {
    if (stopMap.has(stop.id)) continue
    stopMap.set(stop.id, stop)
    customIds.push(stop.id)
  }
}
export const getStop = (id: string) => stopMap.get(id)!

/** User-created stops with the same name and mode are platforms of one stop. */
export function customStopGroup(id: string): CustomStop[] {
  const origin = stopMap.get(id)
  if (!origin || !('attachment' in origin)) return []
  const key = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru').replace(/ё/g, 'е')
  return customIds.map(id => stopMap.get(id)).filter((s): s is CustomStop => !!s && 'attachment' in s && s.hasTram === origin.hasTram && key(s.name) === key(origin.name))
}

export const nodeCount = uint()
const edgeCount = uint()
export const nodes: Point[] = new Array(nodeCount)
export const outgoing: Edge[][] = Array.from({ length: nodeCount }, () => [])
export const edges: Edge[] = []
const grid = new Map<number, Edge[]>()
const cell = (n: number) => Math.floor(n / 450)
const weight = [1.9, 1.24, 1.08, 1.02, 1, 1, 1]

for (let id = 0; id < edgeCount; id++) {
  const from = uint(),
    to = uint(),
    name = info.names[short() & 65535]
  const flags = raw[cursor++],
    kind = flags & 7
  const coordLength = variable() * 2
  const coords = info.coordBits === 32 ? new Int32Array(coordLength) : new Int16Array(coordLength)
  let length = 0,
    x = 0,
    y = 0
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (let i = 0; i < coords.length; i += 2) {
    const dx = delta(),
      dy = delta()
    coords[i] = x += dx
    coords[i + 1] = y += dy
    if (i) length += Math.sqrt(dx * dx + dy * dy)
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  nodes[from] ??= { x: coords[0], y: coords[1] }
  nodes[to] ??= { x, y }
  const edge = { id, from, to, flags, kind, name, coords, length, cost: length * weight[kind] }
  edges.push(edge)
  outgoing[from].push(edge)
  if (!(flags & 64)) outgoing[to].push(edge)
  for (let col = cell(left); col <= cell(right); col++) {
    for (let row = cell(top); row <= cell(bottom); row++) {
      const key = col * 500 + row
      if (!grid.has(key)) grid.set(key, [])
      grid.get(key)!.push(edge)
    }
  }
}

export function nearbyEdges(x: number, y: number, rx: number, ry: number) {
  const result = new Set<Edge>()
  for (let col = cell(x - rx); col <= cell(x + rx); col++) {
    for (let row = cell(y - ry); row <= cell(y + ry); row++) {
      const roads = grid.get(col * 500 + row)
      if (roads) for (const edge of roads) result.add(edge)
    }
  }
  return result
}

export const chunks: Chunk[] = []
const chunkCount = uint()
for (let i = 0; i < chunkCount; i++) {
  const layer = raw[cursor++],
    x = info.coordBits === 32 ? signedInt() : short(),
    y = info.coordBits === 32 ? signedInt() : short(),
    right = info.coordBits === 32 ? signedInt() : short(),
    bottom = info.coordBits === 32 ? signedInt() : short()
  const size = uint()
  chunks.push({ layer, x, y, right, bottom, start: cursor, end: cursor + size })
  cursor += size
}

export function getPath(chunk: Chunk) {
  if (chunk.path) return chunk.path
  const path = new Path2D()
  cursor = chunk.start
  while (cursor < chunk.end) {
    const count = variable()
    let x = delta(),
      y = delta()
    path.moveTo(x, y)
    for (let i = 1; i < count; i++) path.lineTo((x += delta()), (y += delta()))
  }
  chunk.path = path
  return path
}

export function getPaintData(): MapPaintData {
  return { raw, chunks: chunks.map(({ path: _path, ...chunk }) => chunk), edges }
}

const origin = info.origin ?? [37.62, 55.75]
const longitudeScale = info.origin ? 111340 * Math.cos(origin[1] * Math.PI / 180) : 62790
export const project = (lon: number, lat: number) => ({ x: (lon - origin[0]) * longitudeScale, y: (origin[1] - lat) * 111340 })
export const unproject = (p: Point) => ({ lon: p.x / longitudeScale + origin[0], lat: origin[1] - p.y / 111340 })
export const toScreen = (v: View, p: Point): Point => ({
  x: (p.x - v.x) * v.zoom + v.width / 2,
  y: (p.y - v.y) * v.zoom + v.height / 2,
})
export const toMap = (v: View, p: Point): Point => ({
  x: (p.x - v.width / 2) / v.zoom + v.x,
  y: (p.y - v.height / 2) / v.zoom + v.y,
})
