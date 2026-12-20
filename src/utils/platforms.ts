import { customStopGroup, edges, getStop, nearbyEdges, nodes, outgoing, TRANSIT_STOPS } from '../data/cityMapData'
import { CUSTOM_PLATFORM, isCustomStop, type Point, type TransitStop, type ViaPoint } from '../types/transit'

export interface Platform extends Point {
  node: number
  stopId: string
  name: string
  street: string
  direction: string
  angle: number
  label: string
}

const key = (s: string) =>
  s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»"\s-]/g, '')
const groups = new Map<string, TransitStop[]>()
for (const s of TRANSIT_STOPS) {
  const name = `${s.hasTram}:${key(s.name)}`
  groups.set(name, [...(groups.get(name) || []), s])
}
const cache = new Map<string, Platform[]>()
const namedCache = new Map<string, Platform[]>()

function directionName(angle: number) {
  const headings = [
    'На восток',
    'На юго-восток',
    'На юг',
    'На юго-запад',
    'На запад',
    'На северо-запад',
    'На север',
    'На северо-восток',
  ]
  return headings[(Math.round((angle * 4) / Math.PI) + 8) % 8]
}

export function platformsAt(id: string): Platform[] {
  const origin = getStop(id)
  if (isCustomStop(origin)) {
    const group = customStopGroup(id)
    const choices = group.length ? group : [origin]
    return choices.flatMap(stop => {
      const describe = (point: ViaPoint, node: number): Platform => {
        const { coords, flags } = edges[point.edgeId]
        const n = point.segment
        const angle = Math.atan2(coords[n + 3] - coords[n + 1], coords[n + 2] - coords[n])
        return { x: point.x, y: point.y, node, label: '', angle, stopId: stop.id,
          name: stop.name, street: point.roadName, direction: flags & 64 ? directionName(angle) : 'В обе стороны' }
      }
      return [describe(stop.attachment, CUSTOM_PLATFORM.primary), ...(stop.opposite ? [describe(stop.opposite, CUSTOM_PLATFORM.opposite)] : [])]
    }).map((p, i) => ({ ...p, label: String(i + 1) }))
  }
  if (cache.has(id)) return cache.get(id)!
  const nameKey = `${origin.hasTram}:${key(origin.name)}`
  const byDistance = (a: Platform, b: Platform) =>
    (a.x - origin.x) ** 2 + (a.y - origin.y) ** 2 - ((b.x - origin.x) ** 2 + (b.y - origin.y) ** 2)
  const existing = namedCache.get(nameKey)
  if (existing) {
    const sorted = [...existing].sort(byDistance)
    cache.set(id, sorted)
    return sorted
  }
  const stops = groups.get(nameKey)!
  const options: Platform[] = []
  for (const stop of stops)
    for (const node of stop.nodes) {
      const p = nodes[node]
      const roads = outgoing[node].filter((e) => !(e.flags & 128) && (e.kind === 6) === stop.hasTram)
      const edge = roads.find((e) => e.flags & 64) || roads[0]
      let angle = 0,
        direction = 'В обе стороны'
      if (edge) {
        const end = edge.from === node ? edge.to : edge.from
        const q = nodes[end]
        angle = Math.atan2(q.y - p.y, q.x - p.x)
        if (edge.flags & 64) direction = directionName(angle)
      }
      let street = edge?.name || ''
      if (!street) {
        let best = Infinity
        for (const e of nearbyEdges(p.x, p.y, 65, 65)) {
          if (!e.name || e.kind < 1 || e.kind === 6) continue
          const q = nodes[e.from]
          const distance = (q.x - p.x) ** 2 + (q.y - p.y) ** 2
          if (distance < best) {
            best = distance
            street = e.name
          }
        }
      }
      options.push({
        ...p,
        node,
        stopId: stop.id,
        name: stop.name,
        street: street || (stop.hasTram ? 'Трамвайные пути' : 'Проезд'),
        direction,
        angle,
        label: '',
      })
    }
  options.sort((a, b) => a.node - b.node)
  options.forEach((p, i) => (p.label = String(i + 1)))
  namedCache.set(nameKey, options)
  const sorted = [...options].sort(byDistance)
  cache.set(id, sorted)
  return sorted
}

export function platformSummary(id: string, node?: number | null) {
  if (node == null) return 'Платформа: автовыбор'
  const p = platformsAt(id).find((p) => p.stopId === id && p.node === node)
  return p ? `Платформа ${p.label} · ${p.direction.toLowerCase()}` : 'Выбрать платформу'
}

export function platformPosition(id: string, node?: number | null): Point {
  const stop = getStop(id)
  if (isCustomStop(stop)) return (node === CUSTOM_PLATFORM.opposite && stop.opposite) || stop.attachment
  return node != null && stop.nodes.includes(node) ? nodes[node] : stop
}

export function hasAlternatives(id: string) {
  return platformsAt(id).length > 1
}
