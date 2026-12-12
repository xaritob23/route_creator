import { edges, info, type Edge } from '../data/cityMapData'
import type { CustomStop, CustomStopRecord, Point, StopAttachment, ViaPoint } from '../types/transit'
import { coord, distance, interpolate, returnVia, snapToRoad } from './routingEngine'

const maxNameLength = 70
const storageKey = `moscow-transit-stops:${info.date}`
const usable = (edge: Edge) => !(edge.flags & (32 | 128))

export function stopAttachmentPoint(position: StopAttachment, tram: boolean): ViaPoint | undefined {
  const { edgeId, segment, fraction } = position
  const edge = edges[edgeId]
  if (!Number.isInteger(edgeId) || !edge || !usable(edge) || (edge.kind === 6) !== tram) return
  if (!Number.isInteger(segment) || segment < 0 || segment % 2 || segment + 3 >= edge.coords.length) return
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) return
  const a = coord(edge, segment)
  const b = coord(edge, segment + 2)
  if (distance(a, b) === 0) return
  return {
    ...interpolate(a, b, fraction),
    edgeId,
    segment,
    roadName: edge.name || (tram ? 'Трамвайные пути' : 'Проезжая часть'),
  }
}

export function snapStopPosition(point: Point, tram: boolean, zoom = 1): StopAttachment | undefined {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return
  const radius = Math.min(tram ? 35 : 50, 24 / Math.max(0.02, zoom))
  const hit = snapToRoad(
    point,
    tram,
    radius,
    (edge, offset) =>
      usable(edge) &&
      (edge.coords[offset] !== edge.coords[offset + 2] || edge.coords[offset + 1] !== edge.coords[offset + 3])
  )
  if (!hit) return
  const { edgeId, segment } = hit
  const edge = edges[edgeId]
  const a = coord(edge, segment),
    b = coord(edge, segment + 2)
  return { edgeId, segment, fraction: Math.min(1, distance(a, hit) / distance(a, b)) }
}

export function makeCustomStop(record: CustomStopRecord): CustomStop | undefined {
  if (!record || typeof record.id !== 'string' || !/^custom-stop-[a-z0-9-]{1,64}$/.test(record.id)) return
  if (typeof record.name !== 'string' || typeof record.hasTram !== 'boolean' || !record.position) return
  const name = record.name.trim().replace(/\s+/g, ' ')
  if (!name || name.length > maxNameLength) return
  const attachment = stopAttachmentPoint(record.position, record.hasTram)
  if (!attachment) return
  const other = returnVia(attachment, record.hasTram, usable)
  return {
    id: record.id,
    name,
    hasTram: record.hasTram,
    position: record.position,
    x: attachment.x,
    y: attachment.y,
    nodes: [],
    attachment,
    opposite: other?.edgeId !== attachment.edgeId ? other : undefined,
  }
}

export function newStopId() {
  return `custom-stop-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}`
}

export function loadCustomStops(storage?: Pick<Storage, 'getItem'>): CustomStop[] {
  try {
    const records: CustomStopRecord[] = JSON.parse((storage ?? localStorage).getItem(storageKey) ?? '[]')
    if (!Array.isArray(records)) return []
    const stops = new Map<string, CustomStop>()
    for (const record of records) {
      const stop = makeCustomStop(record)
      if (stop) stops.set(stop.id, stop)
    }
    return [...stops.values()]
  } catch {
    return []
  }
}

export function saveCustomStops(stops: readonly CustomStop[], storage: Pick<Storage, 'setItem'> = localStorage) {
  storage.setItem(
    storageKey,
    JSON.stringify(stops.map(({ id, name, hasTram, position }) => ({ id, name, hasTram, position })))
  )
}
