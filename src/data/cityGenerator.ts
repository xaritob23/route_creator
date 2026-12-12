import { gzipSync } from 'fflate'

type Tags = Record<string, string>
type OsmNode = { type: 'node'; id: number; lat: number; lon: number; tags?: Tags }
type OsmWay = { type: 'way'; id: number; nodes: number[]; tags?: Tags }
export type OsmData = { elements: (OsmNode | OsmWay | { type: 'relation' })[] }
export type CityRequest = { name: string; lat: number; lon: number; radius: number; id: string }
type XY = { x: number; y: number }
type Segment = { from: number; to: number; flags: number; name: number; points: XY[] }
type Shape = { layer: number; points: XY[] }

class Writer {
  bytes: number[] = []
  u8(n: number) { this.bytes.push(n & 255) }
  u16(n: number) { this.u8(n); this.u8(n >> 8) }
  u32(n: number) { this.u16(n); this.u16(n >>> 16) }
  variable(n: number) { n >>>= 0; while (n >= 128) { this.u8((n & 127) | 128); n >>>= 7 } this.u8(n) }
  delta(n: number) { this.variable((n << 1) ^ (n >> 31)) }
  points(points: XY[]) { this.variable(points.length); let x = 0, y = 0; for (const p of points) { this.delta(p.x - x); this.delta(p.y - y); x = p.x; y = p.y } }
  append(bytes: Uint8Array | number[]) { for (const byte of bytes) this.u8(byte) }
}

const roadClasses: Record<string, number> = { service: 0, unclassified: 1, residential: 1, living_street: 1, tertiary: 2, busway: 2, secondary: 3, primary: 4, trunk: 5, motorway: 5 }
const denied = new Set(['private', 'no', 'customers', 'permit', 'delivery', 'agricultural', 'forestry'])

/** Convert a bounded OSM extract into the application's existing binary graph format. */
export function generateCityMap(data: OsmData, city: CityRequest): Uint8Array {
  const scaleX = 111340 * Math.cos(city.lat * Math.PI / 180)
  const project = (lon: number, lat: number) => ({ x: Math.round((lon - city.lon) * scaleX), y: Math.round((city.lat - lat) * 111340) })
  const osmNodes = new Map<number, OsmNode>()
  const ways: OsmWay[] = []
  for (const e of data.elements) {
    if (e.type === 'node') { const node = e as OsmNode; const old = osmNodes.get(node.id); if (!old || node.tags || !old.tags) osmNodes.set(node.id, node) }
    else if (e.type === 'way') ways.push(e as OsmWay)
  }
  const coords = new Map<number, XY>()
  for (const node of osmNodes.values()) coords.set(node.id, project(node.lon, node.lat))
  const names = ['']
  const nameIds = new Map([['', 0]])
  function nameId(name: string) { let id = nameIds.get(name); if (id === undefined) { id = names.length; if (id >= 65535) return 0; names.push(name); nameIds.set(name, id) } return id }
  const graphNodes: XY[] = [], nodeIds = new Map<string, number>(), segments: Segment[] = [], shapes: Shape[] = []
  const labels: [number, number, number, number, number, number][] = []
  function vertex(ref: number, tram: boolean) {
    const key = `${tram ? 't' : 's'}${ref}`
    let id = nodeIds.get(key)
    if (id === undefined) { id = graphNodes.length; graphNodes.push(coords.get(ref)!); nodeIds.set(key, id) }
    return id
  }
  for (const way of ways) {
    const t = way.tags ?? {}, highway = t.highway ?? '', tram = t.railway === 'tram' && t.service !== 'yard'
    const points = way.nodes.map((ref) => coords.get(ref))
    if (points.length < 2 || points.some((p) => !p)) continue
    const pts = points as XY[]
    // Edges and chunks use signed 16-bit coordinates.
    if (pts.some((p) => Math.abs(p.x) > 32000 || Math.abs(p.y) > 32000)) continue
    const base = highway.replace(/_link$/, '')
    const kind = tram ? 6 : roadClasses[base]
    const bus = t['bus'] ?? t['psv'] ?? t['motor_vehicle'] ?? t['vehicle'] ?? t['access']
    if (kind !== undefined && t.area !== 'yes' && t.indoor !== 'yes' && (tram || (!denied.has(bus ?? '') && !['driveway', 'parking_aisle', 'drive-through'].includes(t.service ?? '')))) {
      const direction = t['oneway:bus'] ?? t['oneway:psv'] ?? t.oneway
      const one = ['yes', '1', 'true', '-1'].includes(direction ?? '') || (!direction && (t.junction === 'roundabout' || highway === 'motorway'))
      const flags = kind | (highway.endsWith('_link') ? 8 : 0) | (t.bridge && t.bridge !== 'no' ? 16 : 0) | (t.tunnel && t.tunnel !== 'no' ? 32 : 0) | (one ? 64 : 0)
      const name = nameId(t.name ?? '')
      for (let i = 1; i < way.nodes.length; i++) {
        const a = direction === '-1' ? i : i - 1, b = direction === '-1' ? i - 1 : i
        if (pts[a].x === pts[b].x && pts[a].y === pts[b].y) continue
        const from = vertex(way.nodes[a], tram), to = vertex(way.nodes[b], tram)
        if (from !== to) segments.push({ from, to, flags, name, points: [pts[a], pts[b]] })
      }
      if (t.name && pts.length > 1 && !tram) {
        const a = pts[Math.floor((pts.length - 1) / 2)], b = pts[Math.ceil((pts.length - 1) / 2)]
        const length = Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y)
        if (length > 60) labels.push([kind, name, a.x, a.y, Math.round(Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI), Math.round(length)])
      }
    } else if (way.nodes[0] === way.nodes[way.nodes.length - 1] && pts.length >= 4) {
      const layer = t.building ? 7 : t.natural === 'water' || t.waterway === 'riverbank' ? 5 : t.leisure === 'park' ? 1 : t.landuse === 'forest' || t.natural === 'wood' ? 2 : t.landuse === 'grass' ? 3 : undefined
      if (layer !== undefined) shapes.push({ layer, points: pts })
    }
  }
  if (!segments.length) throw new Error('В выбранной области не найдены дороги или трамвайные пути.')
  // Stop positions usually lie on a road node. For platform-only OSM data,
  // attach to the nearest road vertex of the appropriate mode within 120 m.
  const grid = new Map<string, number[]>()
  for (const [key, id] of nodeIds) {
    const p = graphNodes[id], cell = `${key[0]}:${Math.floor(p.x / 120)}:${Math.floor(p.y / 120)}`
    const bucket = grid.get(cell) ?? []; bucket.push(id); grid.set(cell, bucket)
  }
  const grouped = new Map<string, [number, number, string, string, number[]][]>()
  const metro: [number, number, string, string][] = [], districts: [number, number, string][] = []
  for (const node of osmNodes.values()) {
    const t = node.tags ?? {}, name = t.name?.trim(), p = coords.get(node.id)!
    if (!name || Math.abs(p.x) > 32000 || Math.abs(p.y) > 32000) continue
    if (t.station === 'subway') metro.push([p.x, p.y, name, t.colour ?? 'red'])
    if (['city', 'town', 'suburb', 'village'].includes(t.place ?? '')) districts.push([p.x, p.y, name])
    const tram = t.railway === 'tram_stop' || t.tram === 'yes'
    const bus = t.highway === 'bus_stop' || t.bus === 'yes' || t.trolleybus === 'yes'
    for (const mode of [false, true]) {
      if (mode ? !tram : !bus) continue
      let nearest = nodeIds.get(`${mode ? 't' : 's'}${node.id}`), best = 120 ** 2
      if (nearest === undefined) {
        const cx = Math.floor(p.x / 120), cy = Math.floor(p.y / 120)
        for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) {
          for (const id of grid.get(`${mode ? 't' : 's'}:${x}:${y}`) ?? []) {
            const q = graphNodes[id], d = (p.x - q.x) ** 2 + (p.y - q.y) ** 2
            if (d < best) { best = d; nearest = id }
          }
        }
      }
      if (nearest === undefined) continue
      const key = `${mode}:${name}`, groups = grouped.get(key) ?? []
      let group = groups.find((g) => Math.hypot(g[0] - p.x, g[1] - p.y) <= 210)
      if (!group) { group = [p.x, p.y, `${mode ? 't' : 's'}${node.id}`, name, []]; groups.push(group); grouped.set(key, groups) }
      if (!group[4].includes(nearest)) group[4].push(nearest)
    }
  }
  const stops = [...grouped.values()].flat()
  if (stops.length < 2) throw new Error('Найдено меньше двух остановок у дорог. Попробуйте другую область.')
  const info = { date: city.id, city: city.name, origin: [city.lon, city.lat], radius: city.radius, metro, districts, stops, parks: [], labels, names }
  const meta = new TextEncoder().encode(JSON.stringify(info)), output = new Writer()
  output.u32(meta.length); output.append(meta); output.u32(graphNodes.length); output.u32(segments.length)
  for (const s of segments) { output.u32(s.from); output.u32(s.to); output.u16(s.name); output.u8(s.flags); output.points(s.points) }
  output.u32(shapes.length)
  for (const shape of shapes) {
    const body = new Writer(); body.points(shape.points)
    let left = 32767, top = 32767, right = -32768, bottom = -32768
    for (const p of shape.points) { left = Math.min(left, p.x); top = Math.min(top, p.y); right = Math.max(right, p.x); bottom = Math.max(bottom, p.y) }
    output.u8(shape.layer); output.u16(left); output.u16(top); output.u16(right); output.u16(bottom); output.u32(body.bytes.length); output.append(body.bytes)
  }
  return gzipSync(new Uint8Array(output.bytes), { level: 6 })
}
