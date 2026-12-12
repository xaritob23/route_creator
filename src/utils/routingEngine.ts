import { edges, getStop, nearbyEdges, nodeCount, nodes, outgoing, TRANSIT_STOPS, type Edge } from '../data/cityMapData'
import type { Direction, Geometry, Point, RouteDraft, TransitStop, ViaPoint } from '../types/transit'

export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export const interpolate = (a: Point, b: Point, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
export const coord = (edge: Edge, i: number) => ({ x: edge.coords[i], y: edge.coords[i + 1] })
export function closestOnSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)
  return interpolate(a, b, Math.max(0, Math.min(t, 1)))
}

export function nearestStop(p: Point, tram: boolean, excluded?: string) {
  let best: TransitStop | undefined,
    min = Infinity
  for (const s of TRANSIT_STOPS) {
    if (s.hasTram !== tram || s.id === excluded) continue
    const d = distance(p, s)
    if (d < min) {
      min = d
      best = s
    }
  }
  return best
}

export function snapToRoad(p: Point, tram: boolean, radius: number, accepts?: (e: Edge, segment: number) => boolean) {
  let best: ViaPoint | undefined,
    min = radius
  for (const edge of nearbyEdges(p.x, p.y, radius, radius)) {
    if ((edge.kind === 6) !== tram || edge.flags & 128) continue
    for (let i = 0; i < edge.coords.length - 2; i += 2) {
      if (accepts && !accepts(edge, i)) continue
      const a = coord(edge, i),
        b = coord(edge, i + 2)
      const q = closestOnSegment(p, a, b)
      const d = distance(p, q)
      if (d >= min) continue
      min = d
      best = { ...q, edgeId: edge.id, segment: i, roadName: edge.name || (tram ? 'Трамвайные пути' : 'Проезд') }
    }
  }
  return best
}

// A* uses the original OSM junctions. Tram and street vertices are disjoint
// even when a rail and a road share the same OSM point.
interface Path {
  cost: number
  edges: number[]
}
const cache = new Map<number, Path | null>()
const costs = new Float64Array(nodeCount)
const previous = new Int32Array(nodeCount)
const heuristic = (a: number, b: number) => {
  const dx = nodes[a].x - nodes[b].x,
    dy = nodes[a].y - nodes[b].y
  return Math.sqrt(dx * dx + dy * dy)
}

function search(start: number, goal: number): Path | null {
  const queue = [{ node: start, priority: 0, cost: 0 }]
  costs.fill(Infinity)
  costs[start] = 0
  while (queue.length) {
    const { node, cost } = queue[0]
    if (node === goal) {
      const path: number[] = []
      for (let n = node; n !== start; ) {
        const code = previous[n]
        path.push(code)
        const edge = edges[Math.abs(code) - 1]
        n = code > 0 ? edge.from : edge.to
      }
      return { cost, edges: path.reverse() }
    }
    const tail = queue.pop()!
    if (queue.length) {
      let i = 0
      for (;;) {
        let next = i * 2 + 1
        if (next >= queue.length) break
        if (next + 1 < queue.length && queue[next + 1].priority < queue[next].priority) next++
        if (tail.priority <= queue[next].priority) break
        queue[i] = queue[next]
        i = next
      }
      queue[i] = tail
    }
    if (cost > costs[node]) continue
    for (const e of outgoing[node]) {
      const dest = node === e.from ? e.to : e.from
      const newCost = cost + e.cost
      if (costs[dest] <= newCost) continue
      costs[dest] = newCost
      previous[dest] = (e.id + 1) * (node === e.from ? 1 : -1)
      const priority = newCost + heuristic(dest, goal)
      let i = queue.length
      while (i > 0) {
        const parent = (i - 1) >> 1
        if (queue[parent].priority <= priority) break
        queue[i] = queue[parent]
        i = parent
      }
      queue[i] = { node: dest, cost: newCost, priority }
    }
  }
  return null
}

function connect(a: number, b: number) {
  const key = a * nodeCount + b
  if (cache.has(key)) return cache.get(key)!
  if (cache.size >= 1200) cache.delete(cache.keys().next().value!)
  const path = search(a, b)
  cache.set(key, path)
  return path
}

export function orderedStops(ids: string[], direction: Direction) {
  if (direction === 'loop' && ids.length > 1 && ids[0] !== ids[ids.length - 1]) return [...ids, ids[0]]
  return ids
}

export function changeStops(draft: RouteDraft, ids: string[], direction = draft.direction) {
  const old = orderedStops(draft.stopIds, draft.direction)
  const next = orderedStops(ids, direction)
  const used = new Set<number>()
  const legs = next.slice(1).map((id, i) => {
    const found = old.findIndex((s, j) => s === next[i] && old[j + 1] === id && !used.has(j))
    used.add(found)
    return draft.legs[found] || []
  })
  return { ...draft, direction, stopIds: ids, legs }
}

interface Anchor {
  point: Point
  enter: number
  exit: number
  costIn: number
  costOut: number
  link?: number
  before: Point[]
  after: Point[]
}

function viaOptions(via: ViaPoint): Anchor[] {
  const edge = edges[via.edgeId]
  const before: Point[] = [],
    after: Point[] = []
  let len = 0
  for (let i = 0; i < edge.coords.length; i += 2) {
    const p = coord(edge, i)
    if (i > via.segment) after.push(p)
    else {
      if (before.length) len += distance(before[before.length - 1], p)
      before.push(p)
    }
  }
  len += distance(before[before.length - 1], via)
  const costIn = edge.cost * (len / (edge.length || 1)),
    costOut = edge.cost - costIn
  const options: Anchor[] = [
    { point: via, enter: edge.from, exit: edge.to, before, after, costIn, costOut, link: edge.id + 1 },
  ]
  if (!(edge.flags & 64)) {
    options.push({
      point: via,
      enter: edge.to,
      exit: edge.from,
      before: [...after].reverse(),
      after: [...before].reverse(),
      costIn: costOut,
      costOut: costIn,
      link: -edge.id - 1,
    })
  }
  return options
}

function returnVia(v: ViaPoint, tram: boolean) {
  const e = edges[v.edgeId]
  if (!(e.flags & 64)) return v
  const dx = e.coords[v.segment + 2] - e.coords[v.segment]
  const dy = e.coords[v.segment + 3] - e.coords[v.segment + 1]
  return snapToRoad(v, tram, tram ? 14 : 43, (road, segment) => {
    if (road.id === e.id || (!tram && e.name !== road.name)) return false
    const a = coord(road, segment),
      b = coord(road, segment + 2)
    return (b.x - a.x) * dx + (b.y - a.y) * dy < -0.82 * distance(a, b) * Math.hypot(dx, dy)
  })
}

export type ViaChange = { leg: number; index: number; existing: boolean }

export function modifyVia(draft: RouteDraft, change: ViaChange, via?: ViaPoint) {
  const legs = [...draft.legs]
  const points = [...(legs[change.leg] || [])]
  points.splice(change.index, change.existing ? 1 : 0, ...(via ? [via] : []))
  legs[change.leg] = points
  return legs
}

export function previewVia(draft: RouteDraft, change: ViaChange, via: ViaPoint) {
  const option = (point: ViaPoint) => {
    const legs = modifyVia(draft, change, point)
    return { legs, geometry: computeGeometry({ ...draft, legs }) }
  }
  const first = option(via)
  // At city scale two one-way tracks can be a single pixel apart. Prefer
  // the parallel carriageway if it avoids routing all the way to a turnback.
  const other = returnVia(via, draft.type === 'tram')
  if (other && other !== via) {
    const alternate = option(other)
    const penalty = Math.max(15, distance(via, other) * 2)
    if (
      !alternate.geometry.error &&
      (first.geometry.error || alternate.geometry.length + penalty < first.geometry.length)
    )
      return alternate
  }
  return first
}

interface State {
  anchor: Anchor
  origin: number
  cost: number
  route: Path | null
  prev?: State
  leg: number
  index: number
}

export function computeGeometry(draft: RouteDraft, reverse = false): Geometry {
  const tram = draft.type === 'tram'
  const ids = orderedStops(draft.stopIds, draft.direction)
  const stopIds = reverse ? [...ids].reverse() : ids
  const geom: Geometry = { stopIds, points: [], distances: [], length: 0, sections: [], stops: [] }
  const fail = (error: string) => ({ ...geom, error })
  if (!ids.length) return geom
  const stopOptions = (id: string): Anchor[] =>
    getStop(id).nodes.map((n) => ({
      point: nodes[n],
      enter: n,
      exit: n,
      costIn: 0,
      costOut: 0,
      before: [],
      after: [],
    }))
  if (ids.some((id) => !getStop(id) || getStop(id).hasTram !== tram))
    return fail('Выберите остановки для этого вида транспорта')

  // Choose the least-cost sequence of platforms and directions through all
  // intermediate points together. This prevents a U-turn at a dragged point.
  // For a loop, keep the best solution for each possible departure platform.
  // Arriving on the opposite side of the street would leave a gap in the loop.
  const loop = draft.direction === 'loop'
  let states: State[] = stopOptions(stopIds[0]).map((anchor) => ({
    anchor,
    origin: loop ? anchor.enter : -1,
    cost: 0,
    route: null,
    leg: -1,
    index: 0,
  }))
  for (let leg = 0; leg < stopIds.length - 1; leg++) {
    const next = stopIds[leg + 1]
    if (next === stopIds[leg]) return fail('Две одинаковые остановки подряд')
    const path = draft.legs[reverse ? stopIds.length - 2 - leg : leg] || []
    if (path.some((v) => !edges[v.edgeId] || (edges[v.edgeId].kind === 6) !== tram)) return fail('Точка вне сети')
    const via = reverse
      ? [...path]
          .reverse()
          .map((v) => returnVia(v, tram))
          .filter((v): v is ViaPoint => !!v)
      : path
    const targets = [...via.map(viaOptions), stopOptions(next)]
    for (let index = 0; index < targets.length; index++) {
      const nextStates: State[] = []
      for (const b of targets[index]) {
        const best = new Map<number, State>()
        for (const prev of states) {
          const origin = prev.origin
          if (loop && leg === stopIds.length - 2 && index === targets.length - 1 && b.enter !== origin) continue
          const a = prev.anchor
          const same = a.link && a.link === b.link && a.costIn <= b.costIn
          const route = same ? null : connect(a.exit, b.enter)
          if (!same && !route) continue
          const cost = prev.cost + (same ? b.costIn - a.costIn : a.costOut + route!.cost + b.costIn)
          if (cost < (best.get(origin)?.cost ?? Infinity))
            best.set(origin, { anchor: b, origin, prev, route, cost, leg, index })
        }
        nextStates.push(...best.values())
      }
      if (!nextStates.length) return fail(`Нет ${tram ? 'рельсового ' : ''}пути до «${getStop(next).name}»`)
      states = nextStates
    }
  }
  const sequence: State[] = []
  let state: State | undefined = states.reduce((a, b) => (b.cost < a.cost ? b : a))
  while (state) {
    sequence.push(state)
    state = state.prev
  }
  function append(p: Point) {
    const last = geom.points[geom.points.length - 1]
    if (last) {
      const d = distance(last, p)
      if (d < 0.001) return
      geom.length += d
    }
    geom.points.push(p)
    geom.distances.push(geom.length)
  }
  for (const { anchor, leg, index, route, prev } of sequence.reverse()) {
    const start = geom.points.length - 1
    if (prev && route) {
      prev.anchor.after.forEach(append)
      for (const code of route.edges) {
        const edge = edges[Math.abs(code) - 1]
        const last = edge.coords.length - 2
        for (let i = 0; i <= last; i += 2) append(coord(edge, code > 0 ? i : last - i))
      }
      anchor.before.forEach(append)
    } else if (prev) {
      anchor.before.slice(prev.anchor.before.length).forEach(append)
    }
    append(anchor.point)
    const end = geom.points.length - 1
    if (leg >= 0) geom.sections.push({ leg, index, start, end })
    if (!anchor.link) geom.stops.push(end)
  }
  return geom
}

export function hitRoute(geom: Geometry, p: Point, tolerance: number) {
  let hit: { point: Point; leg: number; index: number } | undefined
  for (const { start, end, leg, index } of geom.sections) {
    for (let i = start; i < end; i++) {
      const q = closestOnSegment(p, geom.points[i], geom.points[i + 1])
      const d = distance(p, q)
      if (d > tolerance) continue
      tolerance = d
      hit = { point: q, leg, index }
    }
  }
  return hit
}
