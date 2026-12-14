import type { Edge } from '../data/cityMapData'
import {
  CUSTOM_PLATFORM,
  isCustomStop,
  type CustomStop,
  type Direction,
  type Geometry,
  type Point,
  type RouteDraft,
  type TransitStop,
  type ViaPoint,
} from '../types/transit'
export type ViaChange = { leg: number; index: number; existing: boolean }
export interface RoutingSource {
  edges: Edge[]
  nodes: Point[]
  stops: TransitStop[]
}

type SpatialQuery = (x: number, y: number, rx: number, ry: number) => Iterable<Edge>

function spatialQuery(edges: Edge[]): SpatialQuery {
  const grid = new Map<number, Edge[]>(),
    cell = (n: number) => Math.floor(n / 450)
  for (const e of edges) {
    let l = Infinity,
      r = -Infinity,
      t = Infinity,
      b = -Infinity
    for (let i = 0; i < e.coords.length; i += 2) {
      l = Math.min(l, e.coords[i])
      r = Math.max(r, e.coords[i])
      t = Math.min(t, e.coords[i + 1])
      b = Math.max(b, e.coords[i + 1])
    }
    for (let x = cell(l); x <= cell(r); x++)
      for (let y = cell(t); y <= cell(b); y++) {
        const key = x * 500 + y
        if (!grid.has(key)) grid.set(key, [])
        grid.get(key)!.push(e)
      }
  }
  return (x, y, rx, ry) => {
    const result = new Set<Edge>()
    for (let c = cell(x - rx); c <= cell(x + rx); c++)
      for (let r = cell(y - ry); r <= cell(y + ry); r++) {
        for (const e of grid.get(c * 500 + r) || []) result.add(e)
      }
    return result
  }
}

export function createRoutingEngine({ edges, nodes, stops: TRANSIT_STOPS }: RoutingSource, query?: SpatialQuery) {
  const nearbyEdges = query || spatialQuery(edges)
  const nodeCount = nodes.length
  const stops = new Map(TRANSIT_STOPS.map((s) => [s.id, s]))
  const nodeStops = new Map<number, TransitStop>()
  for (const stop of TRANSIT_STOPS) for (const node of stop.nodes) nodeStops.set(node, stop)
  const stopKey = (stop: TransitStop) =>
    `${stop.hasTram}:${stop.name
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[«»"\s-]/g, '')}`
  const outgoing: Edge[][] = Array.from({ length: nodeCount }, () => [])
  for (const edge of edges) {
    outgoing[edge.from].push(edge)
    if (!(edge.flags & 64)) outgoing[edge.to].push(edge)
  }
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  const interpolate = (a: Point, b: Point, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
  const coord = (edge: Edge, i: number) => ({ x: edge.coords[i], y: edge.coords[i + 1] })
  function closestOnSegment(p: Point, a: Point, b: Point) {
    const dx = b.x - a.x,
      dy = b.y - a.y
    const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)
    return interpolate(a, b, Math.max(0, Math.min(t, 1)))
  }

  function nearestStop(p: Point, tram: boolean, excluded?: string) {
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

  function snapToRoad(p: Point, tram: boolean, radius: number, accepts?: (e: Edge, segment: number) => boolean) {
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
  const visited = new Uint32Array(nodeCount)
  let searchId = 0
  const components = Int32Array.from({ length: nodeCount }, (_, i) => i)
  function root(n: number): number {
    while (components[n] !== n) {
      components[n] = components[components[n]]
      n = components[n]
    }
    return n
  }
  for (const edge of edges) {
    if (!(edge.flags & 128)) components[root(edge.to)] = root(edge.from)
  }
  for (let i = 0; i < nodeCount; i++) components[i] = root(i)
  const heuristic = (a: number, b: number) => {
    const dx = nodes[a].x - nodes[b].x,
      dy = nodes[a].y - nodes[b].y
    return Math.sqrt(dx * dx + dy * dy)
  }

  function search(start: number, goal: number): Path | null {
    if (components[start] !== components[goal]) return null
    if (++searchId === 0xffffffff) {
      visited.fill(0)
      searchId = 1
    }
    const queue = [{ node: start, priority: 0, cost: 0 }]
    costs[start] = 0
    visited[start] = searchId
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
        if (e.flags & 128) continue
        const dest = node === e.from ? e.to : e.from
        const newCost = cost + e.cost
        if (visited[dest] === searchId && costs[dest] <= newCost) continue
        visited[dest] = searchId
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

  function orderedStops(ids: string[], direction: Direction) {
    if (direction === 'loop' && ids.length > 1 && ids[0] !== ids[ids.length - 1]) return [...ids, ids[0]]
    return ids
  }

  function remapLegs(old: string[], next: string[], legs: ViaPoint[][]): ViaPoint[][] {
    const used = new Set<number>()
    return next.slice(1).map((id, i) => {
      const index = old.findIndex((s, j) => s === next[i] && old[j + 1] === id && !used.has(j))
      if (index >= 0) used.add(index)
      return legs[index] || []
    })
  }

  function changeStops(draft: RouteDraft, ids: string[], direction = draft.direction) {
    const old = orderedStops(draft.stopIds, draft.direction)
    const next = orderedStops(ids, direction)
    const used = new Set<number>()
    const legs = next.slice(1).map((id, i) => {
      const found = old.findIndex((s, j) => s === next[i] && old[j + 1] === id && !used.has(j))
      used.add(found)
      return draft.legs[found] || []
    })
    const mapped = new Set<number>()
    const indices = ids.map((id) => {
      const i = draft.stopIds.findIndex((old, j) => old === id && !mapped.has(j))
      mapped.add(i)
      return i
    })
    return {
      ...draft,
      direction,
      stopIds: ids,
      legs,
      platforms: indices.map((i) => draft.platforms?.[i] ?? null),
      returnPlatforms: indices.map((i) => draft.returnPlatforms?.[i] ?? null),
      returnLegs: draft.returnLegs && !draft.returnStopIds
        ? remapLegs([...draft.stopIds].reverse(), [...ids].reverse(), draft.returnLegs)
        : draft.returnLegs,
    }
  }

  interface Anchor {
    point: Point
    enter: number
    exit: number
    costIn: number
    costOut: number
    link?: number
    platform?: number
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

  function returnVia(v: ViaPoint, tram: boolean, accepts?: (edge: Edge) => boolean) {
    const e = edges[v.edgeId]
    if (!(e.flags & 64)) return v
    const dx = e.coords[v.segment + 2] - e.coords[v.segment]
    const dy = e.coords[v.segment + 3] - e.coords[v.segment + 1]
    return snapToRoad(v, tram, tram ? 14 : 43, (road, segment) => {
      if (road.id === e.id || (!tram && e.name !== road.name) || (accepts && !accepts(road))) return false
      const a = coord(road, segment),
        b = coord(road, segment + 2)
      return (b.x - a.x) * dx + (b.y - a.y) * dy < -0.82 * distance(a, b) * Math.hypot(dx, dy)
    })
  }

  // Convert the return trip to an ordinary one-way draft so the same map
  // editor and routing worker can edit both directions independently.
  function returnDraft(draft: RouteDraft, customStops: readonly CustomStop[] = []): RouteDraft {
    const ids = draft.returnStopIds ?? [...draft.stopIds].reverse()
    const platforms = ids.map((id, index) => {
      const i = draft.stopIds.indexOf(id)
      return draft.returnStopPlatforms ? draft.returnStopPlatforms[index] ?? null : (i < 0 ? null : draft.returnPlatforms?.[i] ?? null)
    })
    const stopIds = ids.map((id, i) => {
      const original = stops.get(id) ?? customStops.find((s) => s.id === id)
      const candidate = platforms[i] == null ? undefined : nodeStops.get(platforms[i]!)
      return candidate && original && stopKey(candidate) === stopKey(original) ? candidate.id : id
    })
    const legs = draft.returnLegs ?? (draft.returnStopIds ? [] : Array.from({ length: Math.max(0, draft.stopIds.length - 1) }, (_, i) =>
      [...(draft.legs[draft.stopIds.length - 2 - i] || [])].reverse().map((v) => returnVia(v, draft.type === 'tram')).filter((v): v is ViaPoint => !!v)))
    return { ...draft, direction: 'oneway', stopIds, platforms, legs, returnStopIds: undefined, returnStopPlatforms: undefined, returnLegs: undefined }
  }

  function changeReturnStops(draft: RouteDraft, ids: string[], customStops: readonly CustomStop[] = []) {
    const old = draft.returnStopIds ?? [...draft.stopIds].reverse()
    const current = returnDraft(draft, customStops)
    const used = new Set<number>()
    const platforms = ids.map((id) => {
      const i = old.findIndex((previous, j) => previous === id && !used.has(j))
      if (i >= 0) used.add(i)
      return current.platforms?.[i] ?? null
    })
    return { returnStopIds: ids, returnStopPlatforms: platforms, returnLegs: remapLegs(old, ids, current.legs) }
  }

  function modifyVia(draft: RouteDraft, change: ViaChange, via?: ViaPoint) {
    const legs = [...draft.legs]
    const points = [...(legs[change.leg] || [])]
    points.splice(change.index, change.existing ? 1 : 0, ...(via ? [via] : []))
    legs[change.leg] = points
    return legs
  }

  function previewVia(draft: RouteDraft, change: ViaChange, via: ViaPoint, customStops: readonly CustomStop[] = []) {
    const option = (point: ViaPoint) => {
      const legs = modifyVia(draft, change, point)
      return { legs, geometry: computeGeometry({ ...draft, legs }, false, customStops) }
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

  function computeGeometry(draft: RouteDraft, reverse = false, customStops: readonly CustomStop[] = []): Geometry {
    if (reverse && draft.direction === 'bidirectional') {
      return computeGeometry(returnDraft(draft, customStops), false, customStops)
    }
    const getStop = (id: string) => stops.get(id) ?? customStops.find((s) => s.id === id)
    const tram = draft.type === 'tram'
    const ids = orderedStops(draft.stopIds, draft.direction)
    const stopIds = reverse
      ? [...ids].reverse().map((id, index) => {
          const original = getStop(id)
          const pick = draft.returnPlatforms?.[ids.length - 1 - index]
          const candidate = pick == null ? undefined : nodeStops.get(pick)
          return candidate && original && stopKey(candidate) === stopKey(original) ? candidate.id : id
        })
      : ids
    const geom: Geometry = { stopIds, points: [], distances: [], length: 0, sections: [], stops: [], platforms: [] }
    const fail = (error: string) => ({ ...geom, error })
    if (!ids.length) return geom
    if (ids.some((id) => getStop(id)?.hasTram !== tram)) return fail('Выберите остановки для этого вида транспорта')
    const preferences = reverse ? draft.returnPlatforms : draft.platforms
    const stopOptions = (id: string, index: number): Anchor[] => {
      const i = reverse ? stopIds.length - 1 - index : index
      const pick = preferences?.[i === draft.stopIds.length ? 0 : i]
      const stop = getStop(id)!
      if (isCustomStop(stop)) {
        // A stop between graph vertices is a fractional edge anchor, not a new junction.
        const anchors: Anchor[] = []
        const add = (point: ViaPoint | undefined, platform: number) => {
          if (!point || (pick != null && pick !== platform)) return
          const edge = edges[point.edgeId]
          if (!edge || edge.flags & 128 || (edge.kind === 6) !== tram) return
          anchors.push(...viaOptions(point).map((anchor) => ({ ...anchor, platform })))
        }
        add(stop.attachment, CUSTOM_PLATFORM.primary)
        add(stop.opposite, CUSTOM_PLATFORM.opposite)
        return anchors
      }
      const choices = pick == null ? stop.nodes : stop.nodes.filter((n) => n === pick)
      return choices.map((n) => ({
        point: nodes[n],
        enter: n,
        exit: n,
        platform: n,
        costIn: 0,
        costOut: 0,
        before: [],
        after: [],
      }))
    }

    // Choose the least-cost sequence of platforms and directions through all
    // intermediate points together. This prevents a U-turn at a dragged point.
    // For a loop, keep the best solution for each possible departure platform.
    // Arriving on the opposite side of the street would leave a gap in the loop.
    const loop = draft.direction === 'loop'
    let states: State[] = stopOptions(stopIds[0], 0).map((anchor) => ({
      anchor,
      origin: loop ? anchor.platform! : -1,
      cost: 0,
      route: null,
      leg: -1,
      index: 0,
    }))
    for (let leg = 0; leg < stopIds.length - 1; leg++) {
      const next = stopIds[leg + 1]
      const path = draft.legs[reverse ? stopIds.length - 2 - leg : leg] || []
      if (path.some((v) => !edges[v.edgeId] || (edges[v.edgeId].kind === 6) !== tram)) return fail('Точка вне сети')
      const via = reverse
        ? [...path]
            .reverse()
            .map((v) => returnVia(v, tram))
            .filter((v): v is ViaPoint => !!v)
        : path
      const targets = [...via.map(viaOptions), stopOptions(next, leg + 1)]
      for (let index = 0; index < targets.length; index++) {
        const nextStates: State[] = []
        for (const b of targets[index]) {
          const best = new Map<number, State>()
          for (const prev of states) {
            const origin = prev.origin
            if (loop && leg === stopIds.length - 2 && index === targets.length - 1 && b.platform !== origin) continue
            const a = prev.anchor
            // Consecutive visits to the same stop are meaningful only when
            // they use different physical platforms, including in auto mode.
            if (next === stopIds[leg] && index === targets.length - 1 && !via.length && a.platform === b.platform) continue
            const same = a.link && a.link === b.link && a.costIn <= b.costIn
            const route = same ? null : connect(a.exit, b.enter)
            if (!same && !route) continue
            const cost = prev.cost + (same ? b.costIn - a.costIn : a.costOut + route!.cost + b.costIn)
            if (cost < (best.get(origin)?.cost ?? Infinity))
              best.set(origin, { anchor: b, origin, prev, route, cost, leg, index })
          }
          nextStates.push(...best.values())
        }
        if (!nextStates.length) return fail(`Нет ${tram ? 'рельсового ' : ''}пути до «${getStop(next)!.name}»`)
        states = nextStates
      }
    }
    if (!states.length) return fail('Выбранная платформа не принадлежит этой остановке')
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
      if (anchor.platform !== undefined) {
        geom.stops.push(end)
        geom.platforms.push(anchor.platform)
      }
    }
    return geom
  }

  function hitRoute(geom: Geometry, p: Point, tolerance: number) {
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

  return {
    distance,
    interpolate,
    coord,
    closestOnSegment,
    nearestStop,
    snapToRoad,
    returnVia,
    orderedStops,
    changeStops,
    returnDraft,
    changeReturnStops,
    modifyVia,
    previewVia,
    computeGeometry,
    hitRoute,
  }
}
