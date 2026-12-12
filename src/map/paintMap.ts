import type { MapPaintData, Chunk, Edge } from '../data/cityMapData'
import type { View } from '../types/transit'

const paper = '#f5f3ed'
const fills = [
  '#eeebe3',
  '#c3e9a8',
  '#b0df96',
  '#cfedb5',
  '#eee7dc',
  '#97cefb',
  '#ffffff',
  '#e8e4dc',
  '#dfd6ca',
  '#ffffff',
  '#fffdfb',
  '#c4c0bb',
  '#d28b79',
]

export function prepare(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  v: View,
  pixelRatio = globalThis.devicePixelRatio || 1
) {
  const dpr = Math.max(1, Math.min(pixelRatio, 1.5))
  const width = Math.round(v.width * dpr),
    height = Math.round(v.height * dpr)
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  const ctx = canvas.getContext('2d')! as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
  ctx.setTransform(width / v.width, 0, 0, height / v.height, 0, 0)
  ctx.clearRect(0, 0, v.width, v.height)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  return ctx
}

export function createMapPainter(source: MapPaintData) {
  const { raw, chunks, edges } = source
  const paths = new Map<number, Path2D>()
  const grid = new Map<number, Edge[]>()
  const cell = (n: number) => Math.floor(n / 450)
  for (const edge of edges) {
    let l = Infinity,
      r = -Infinity,
      t = Infinity,
      b = -Infinity
    for (let i = 0; i < edge.coords.length; i += 2) {
      l = Math.min(l, edge.coords[i])
      r = Math.max(r, edge.coords[i])
      t = Math.min(t, edge.coords[i + 1])
      b = Math.max(b, edge.coords[i + 1])
    }
    for (let x = cell(l); x <= cell(r); x++)
      for (let y = cell(t); y <= cell(b); y++) {
        const key = x * 500 + y
        if (!grid.has(key)) grid.set(key, [])
        grid.get(key)!.push(edge)
      }
  }
  const nearbyEdges = (x: number, y: number, rx: number, ry: number) => {
    const result = new Set<Edge>()
    for (let c = cell(x - rx); c <= cell(x + rx); c++)
      for (let r = cell(y - ry); r <= cell(y + ry); r++) {
        for (const edge of grid.get(c * 500 + r) || []) result.add(edge)
      }
    return result
  }
  function getPath(chunk: Omit<Chunk, 'path'>) {
    if (paths.has(chunk.start)) return paths.get(chunk.start)!
    let offset = chunk.start
    const variable = () => {
      let value = 0,
        shift = 0,
        byte
      do {
        byte = raw[offset++]
        value |= (byte & 127) << shift
        shift += 7
      } while (byte >= 128)
      return value
    }
    const delta = () => {
      const n = variable()
      return (n >>> 1) ^ -(n & 1)
    }
    const path = new Path2D()
    while (offset < chunk.end) {
      const count = variable()
      let x = delta(),
        y = delta()
      path.moveTo(x, y)
      for (let i = 1; i < count; i++) path.lineTo((x += delta()), (y += delta()))
    }
    paths.set(chunk.start, path)
    return path
  }
  return function paintMap(
    canvas: HTMLCanvasElement | OffscreenCanvas,
    v: View,
    rails: boolean,
    tram: boolean,
    pixelRatio = 1
  ) {
    const ctx = prepare(canvas, v, pixelRatio)
    const { zoom: z, x, y } = v
    const rx = v.width / 2 / z + 60,
      ry = v.height / 2 / z + 60
    ctx.fillStyle = paper
    ctx.fillRect(0, 0, v.width, v.height)
    ctx.translate(v.width / 2, v.height / 2)
    ctx.scale(z, z)
    ctx.translate(-x, -y)
    const stroke = (path: Path2D, color: string, w: number) => {
      ctx.lineWidth = w / z
      ctx.strokeStyle = color
      ctx.stroke(path)
    }

    for (const chunk of chunks) {
      if (chunk.right < x - rx || chunk.x > x + rx || chunk.bottom < y - ry || chunk.y > y + ry) continue
      const layer = chunk.layer
      if ((layer === 3 || layer === 7 || layer === 8) && z < 0.115) continue
      if ((layer === 6 && z < 0.165) || (layer === 9 && z < 0.21)) continue
      const path = getPath(chunk)
      ctx.fillStyle = fills[layer]
      switch (layer) {
        case 6:
          stroke(path, '#ffffff', Math.max(1, 4 * z + 0.6))
          break
        case 7:
        case 8:
          if (z > 0.24) {
            ctx.save()
            ctx.translate(0.8, 1.9)
            ctx.fillStyle = '#dbd7cd'
            ctx.fill(path)
            ctx.restore()
          }
          ctx.fill(path)
          if (z > 0.43) stroke(path, '#dcd6c9', 0.6)
          break
        case 9:
          stroke(path, '#fffc', Math.max(0.95, 2.3 * z))
          break
        case 10:
          stroke(path, '#fff', 2 + 5 * z)
          break
        case 11:
          stroke(path, '#beb9b3', 1 + 5 * z)
          ctx.setLineDash([5 / z, 5 / z])
          stroke(path, '#fff', 0.6 + 2 * z)
          ctx.setLineDash([])
          break
        case 12:
          stroke(path, '#ce9182', 0.8 + 5 * z)
          break
        default:
          ctx.fill(path)
          break
      }
    }

    // Casing first, then the surface, so adjacent OSM ways join cleanly.
    const paths = Array.from({ length: 4 }, () => Array.from({ length: 12 }, () => new Path2D()))
    const track = new Path2D()
    for (const edge of nearbyEdges(x, y, rx, ry)) {
      const { flags, coords, kind } = edge
      if ((kind < 2 && z < 0.082) || (kind === 0 && z < 0.14)) continue
      const level = flags & 32 ? 0 : flags & 16 ? 3 : kind < 3 ? 1 : 2
      const path = kind === 6 ? track : paths[level][kind * 2 + (flags & 8 ? 1 : 0)]
      path.moveTo(coords[0], coords[1])
      for (let i = 2; i < coords.length; i += 2) path.lineTo(coords[i], coords[i + 1])
    }
    const surfaces = ['#fff', '#fff', '#fff', '#fff', '#ffde88', '#ffd36f']
    const casing = ['#ebe7df', '#e6e2d9', '#dfdace', '#dcd6c8', '#efca72', '#e9bd60']
    const widths = [1 + 5 * z, 2 + 6 * z, 3 + 7 * z, 4 + 10 * z, 5.5 + 13 * z, 6 + 16 * z]
    for (let level = 0; level < paths.length; level++) {
      ctx.globalAlpha = level === 0 ? 0.48 : 1
      for (const outer of [true, false]) {
        paths[level].forEach((path, index) => {
          const k = index >> 1
          let width = widths[k] * (index % 2 === 1 ? 0.63 : 1)
          width *= Math.min(1, (z / 0.22) ** 0.6)
          const border = level === 3 ? 2.3 : k >= 4 ? 1.1 : k < 2 ? 0.7 : 1.3
          const color = level === 3 ? '#c4c0b3' : casing[k]
          stroke(path, outer ? color : surfaces[k], width + (outer ? border : 0))
        })
      }
    }
    if (rails || tram || z > 0.7) {
      const show = rails || tram
      if (show) stroke(track, '#ff6c601e', 9 + 3 * z)
      ctx.lineCap = 'butt'
      stroke(track, show ? '#df665a' : '#bfafa7', show ? 1.9 : 0.85)
      ctx.setLineDash([1.35 / z, (show ? 5 : 6) / z])
      stroke(track, show ? '#ca5146' : '#bfafa7', show ? 5.3 : 2.8)
      ctx.setLineDash([])
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
  }
}
