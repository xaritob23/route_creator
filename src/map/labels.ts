import { info, toScreen, TRANSIT_STOPS } from '../data/cityMapData'
import type { Point, TransitStop, View } from '../types/transit'
import cathedral from '../assets/cathedral.webp'
import theatre from '../assets/theatre.webp'
import temple from '../assets/temple.webp'
import tower from '../assets/tower.webp'
import { prepare } from './paintMap'

const images = [tower, cathedral, theatre, temple].map((src) => {
  const img = new Image()
  img.src = src
  return img
})
export const labelsReady = Promise.allSettled([
  ...images.map((img) => img.decode()),
  document.fonts.load('500 12px "Inter Variable"', 'Москва'),
  document.fonts.load('600 12px "Inter Variable"', 'Москва'),
])

export interface Marker extends Point {
  stop: TransitStop
  order?: string
}

const rank = (s: TransitStop) => s.nodes.length + (s.hasTram ? 4 : 0) + (s.name.startsWith('Метро') ? 2 : 0)
const sorted = [...TRANSIT_STOPS].sort((a, b) => rank(b) - rank(a))

export function visibleStops(
  v: View,
  tram: boolean | undefined,
  show: boolean,
  highlighted: Map<string, Point & { order: string }>,
  selected?: string
) {
  const result: Marker[] = []
  const screenStops = new Map<string, Point>()
  for (const [id, point] of highlighted) screenStops.set(id, toScreen(v, point))
  const d = tram ? 33 : v.zoom > 0.59 ? 31 : v.zoom > 0.39 ? 48 : v.zoom > 0.18 ? 67 : 74
  const occupied = new Map<number, Point[]>()
  function place(p: Point, always: boolean) {
    const x = Math.floor(p.x / d),
      y = Math.floor(p.y / d)
    if (!always) {
      for (let c = x - 1; c <= x + 1; c++)
        for (let r = y - 1; r <= y + 1; r++) {
          if (occupied.get(c * 1000 + r)?.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < d * d)) return false
        }
    }
    const key = x * 1000 + y
    if (!occupied.has(key)) occupied.set(key, [])
    occupied.get(key)!.push(p)
    return true
  }
  for (const p of screenStops.values()) place(p, true)
  const focus = selected && sorted.find((stop) => stop.id === selected)
  if (focus) place(toScreen(v, focus), true)
  for (const stop of sorted) {
    const focus = screenStops.get(stop.id)
    const active = stop.id === selected || !!focus
    if (!active && (!show || (tram !== undefined && tram !== stop.hasTram))) continue
    const p = focus || toScreen(v, stop)
    if (p.x < -35 || p.x > v.width + 35 || p.y < -35 || p.y > v.height + 35) continue
    if (!active && !place(p, false)) continue
    result.push({ ...p, stop, order: highlighted.get(stop.id)?.order })
  }
  return result
}

// Label anchors are the centres of the corresponding Moscow OSM features.
const landmarks: [number, number, string, number][] = [
  [-137, -180, 'Кремль', 50],
  [194, -275, 'Красная\nплощадь', 41],
  [-87, -1128, 'Большой театр', 37],
  [-924, 610, 'Храм Христа\nСпасителя', 42],
]

const sights: [number, number, string, string][] = [
  [11, 962, 'Третьяковская\nгалерея', 'museum'],
  [93, -524, 'ГУМ', 'shop'],
  [-930, 304, 'Пушкинский\nмузей', 'museum'],
  [-15, -1202, 'ЦУМ', 'shop'],
  [-1892, -133, 'Арбат', 'place'],
  [601, -865, 'Политехнический\nмузей', 'museum'],
  [-448, 808, 'ГЭС-2', 'museum'],
  [-1749, -1544, 'Патриаршие\nпруды', 'place'],
  [1548, -1231, 'Чистые пруды', 'place'],
  [-958, -700, 'Консерватория', 'museum'],
  [1216, 2254, 'Павелецкий вокзал', 'rail'],
  [2570, -827, 'Курский вокзал', 'rail'],
  [-3424, 766, 'Киевский вокзал', 'rail'],
  [-2489, -2934, 'Белорусский вокзал', 'rail'],
  [2350, -2983, 'Ярославский вокзал', 'rail'],
  [2199, -2979, 'Ленинградский вокзал', 'rail'],
  [2291, -2620, 'Казанский вокзал', 'rail'],
  [-2723, -1474, 'Московский\nзоопарк', 'park'],
  [-67, -1387, 'Петровский\nпассаж', 'shop'],
  [-1142, -760, 'Театр Маяковского', 'museum'],
  [-482, -386, 'Манеж', 'museum'],
  [-661, -654, 'Зоологический\nмузей', 'museum'],
]

const shorten = (name: string) =>
  name
    .replace(/улица/gi, 'ул.')
    .replace(/бульвар/gi, 'б-р')
    .replace(/площадь/gi, 'пл.')
    .replace(/проспект/gi, 'просп.')
    .replace(/переулок/gi, 'пер.')
    .replace(/набережная/gi, 'наб.')
    .replace(/проезд/gi, 'пр-д')
    .replace(/шоссе/gi, 'ш.')
    .replace(/Больш(ой|ая) /gi, 'Б. ')
    .replace(/Мал(ый|ая) /gi, 'М. ')

const metroPath = new Path2D('M-9 5h3l1.6-5L0 6l4.4-6L6 5h3v-1H8l-3-10L0 1l-5-7-3 10h-1Z')
const museumPath = new Path2D('M0 -5.7 6 -2.4v.9H-6v-.9ZM-5 0h2v3h-2Zm4 0h2v3h-2Zm4 0h2v3h-2Zm-9 4h12v1.5h-12Z')
const shopPath = new Path2D('M-4.9 -2H5l1 7h-12Zm2-2Q0-8 3-4v1H1.8v-1q-1.7-2-3.5 0v1h-1.2Z')
const treePath = new Path2D('M0-6 4-1H2l3 4H1v3h-2V3h-4l3-4h-2Z')
const railPath = new Path2D('M-4-5H4V3H-4ZM-3-3V0H3V-3ZM-3 4H3V5H-3Z')
const color: Record<string, string> = {
  museum: '#a07053',
  shop: '#a866c1',
  rail: '#717888',
  park: '#419140',
  place: '#735f49',
}

export function paintLabels(canvas: HTMLCanvasElement, v: View, markers: Marker[], names: boolean, metro: boolean) {
  const ctx = prepare(canvas, v)
  const z = v.zoom
  const screen = (x: number, y: number) => toScreen(v, { x, y })
  const inView = ({ x, y }: Point) => x > -80 && x < v.width + 80 && y > -50 && y < v.height + 50
  const columns = Math.ceil(v.width / 4) + 90
  const cells = new Uint8Array(columns * (Math.ceil(v.height / 4) + 82))
  // A small screen occupancy grid keeps street names, stop icons and
  // landmarks apart. Rotated text reserves a series of short rectangles.
  function reserve(x: number, y: number, w: number, h: number, angle = 0, force = false) {
    const n = angle ? Math.max(1, Math.ceil(w / 12)) : 1
    const sin = Math.sin(angle),
      cos = Math.cos(angle)
    const indices: number[] = []
    for (let i = 0; i < n; i++) {
      const d = ((i + 0.5) / n - 0.5) * w
      const l = Math.round((x + d * cos - w / (2 * n)) / 4) + 45
      const r = l + Math.ceil(w / n / 4)
      const t = Math.round((y + d * sin - h / 2) / 4) + 41
      const b = t + Math.ceil(h / 4)
      for (let row = t; row <= b; row++)
        for (let col = l; col <= r; col++) {
          const key = row * columns + col
          if (!force && cells[key]) return false
          indices.push(key)
        }
    }
    for (const i of indices) cells[i] = 1
    return true
  }
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  function font(px: number, weight = 500) {
    ctx.font = `${weight} ${px}px "Inter Variable", Arial, sans-serif`
  }
  function text(content: string, x: number, y: number, fill: string, halo = 3.5) {
    ctx.lineWidth = halo
    ctx.strokeStyle = 'rgba(255,255,255,.95)'
    if (halo) ctx.strokeText(content, x, y)
    ctx.fillStyle = fill
    ctx.fillText(content, x, y)
  }
  function block(content: string, x: number, y: number, size: number, fill: string, force = false) {
    const lines = content.split('\n')
    const w = Math.max(...lines.map((line) => ctx.measureText(line).width))
    if (!reserve(x, y, w + 2, lines.length * (size + 1), 0, force)) return false
    lines.forEach((line, i) => text(line, x, y + (i - (lines.length - 1) / 2) * (size + 1), fill))
    return true
  }

  for (const m of markers) reserve(m.x, m.y, 21, 21, 0, true)
  if (z > 0.12)
    landmarks.forEach(([mx, my, label, height], i) => {
      if (i === 1 && z < 0.205) return
      const p = screen(mx, my),
        img = images[i]
      if (!inView(p) || !img.naturalHeight) return
      const h = Math.round(height * Math.max(0.73, Math.min(1.45, (z / 0.29) ** 0.39)))
      const w = Math.round((h * img.naturalWidth) / img.naturalHeight)
      const y = p.y - h * 0.19
      if (!reserve(p.x, y, w - 9, h - 10, 0, i < 2)) return
      ctx.save()
      ctx.shadowColor = 'white'
      ctx.shadowBlur = 5
      for (let pass = 0; pass < 2; pass++) ctx.drawImage(img, p.x - w / 2, y - h / 2, w, h)
      ctx.restore()
      const px = i === 0 ? 15 : 13
      font(px, 620)
      const offset = (i === 1 ? -1 : 1) * (h / 2 + (label.includes('\n') ? 18 : 12))
      const fill = i === 0 ? '#765043' : '#86583c'
      if (!block(label, p.x, y + offset, px, fill, i === 0) && i > 1) {
        block(label, p.x, y - offset, px, fill)
      }
    })

  const near = new Map<string, Point[]>()
  const busy = (key: string, p: Point, limit: number) =>
    near.get(key)?.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < limit ** 2)
  const record = (key: string, p: Point) => near.set(key, [...(near.get(key) || []), p])

  for (const [kind, id, x, y, angle, len] of info.labels) {
    if (kind !== 7) break
    const name = info.names[id],
      p = screen(x, y)
    if (!inView(p) || len < 700 || (name !== 'Москва' && z < 0.28) || busy(name, p, 365)) continue
    const label = name === 'Москва' ? 'Москва-река' : name
    const size = name === 'Москва' ? 12.5 : 10.5
    font(size, 530)
    const a = (angle * Math.PI) / 180
    if (!reserve(p.x, p.y, ctx.measureText(label).width, size, a)) continue
    record(name, p)
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.rotate(a)
    ctx.transform(1, 0, -0.17, 1, 0, 0)
    text(label, 0, 0, '#347db6', 0)
    ctx.restore()
  }

  if (metro && z >= 0.088) {
    font(12.5, 570)
    for (const [mx, my, raw] of info.metro) {
      const name = raw.replace('имени', 'им.').replace('Охотный ряд', 'Охотный Ряд')
      const p = screen(mx, my)
      if (!inView(p) || busy(name, p, 165)) continue
      const { x, y } = p
      if (!reserve(x, y, 15, 11)) continue
      record(name, p)
      ctx.save()
      ctx.translate(x, y)
      ctx.lineWidth = 3.7
      ctx.strokeStyle = '#fff'
      ctx.fillStyle = '#ef3439'
      ctx.stroke(metroPath)
      ctx.fill(metroPath)
      ctx.restore()
      const label = name.length > 17 ? name.replace(' ', '\n') : name
      const w = Math.max(...label.split('\n').map((l) => ctx.measureText(l).width)) / 2
      const off = label.includes('\n') ? 28 : 21
      block(label, x + w + 19, y, 12.5, '#424950') ||
        block(label, x - w - 19, y, 12.5, '#424950') ||
        block(label, x, y + off, 12.5, '#424950') ||
        block(label, x, y - off, 12.5, '#424950')
    }
  }

  if (names) {
    font(11.5, 580)
    for (const { x, y, stop, order } of markers) {
      if (!order && z < 0.46) continue
      const name = stop.name.replace(/^Метро «(.+)»$/, '$1')
      const w = ctx.measureText(name).width
      block(name, x + w / 2 + 20, y, 12, '#2464a5') ||
        block(name, x - w / 2 - 20, y, 12, '#2464a5') ||
        block(name, x, y + 24, 12, '#2464a5')
    }
  }
  if (z < 0.21) {
    font(13, 600)
    for (const [mx, my, name] of info.districts) {
      const p = screen(mx, my)
      if (!inView(p)) continue
      block(name.toUpperCase(), p.x, p.y, 14, '#8c8986')
    }
  }

  if (z >= 0.19)
    for (const [x, y, label, type] of sights) {
      const p = screen(x, y)
      if (!inView(p)) continue
      font(12.5, 560)
      if (type === 'place') {
        block(label, p.x, p.y, 13, color[type])
        continue
      }
      const lines = label.split('\n')
      const width = Math.max(...lines.map((l) => ctx.measureText(l).width))
      const w = width + 24
      if (!reserve(p.x, p.y, w, lines.length * 14 + 4)) continue
      ctx.save()
      ctx.translate(p.x - w / 2 + 9, p.y)
      ctx.beginPath()
      ctx.arc(0, 0, 9.3, 0, Math.PI * 2)
      ctx.lineWidth = 2.8
      ctx.strokeStyle = 'white'
      ctx.stroke()
      ctx.fillStyle = color[type]
      ctx.fill()
      ctx.fillStyle = 'white'
      ctx.fill(type === 'shop' ? shopPath : type === 'rail' ? railPath : type === 'park' ? treePath : museumPath)
      ctx.restore()
      block(label, p.x + 11, p.y, 13, color[type], true)
    }

  font(12.5, 550)
  for (const [x, y, name, size] of info.parks) {
    const p = screen(x, y)
    if (size * z < 55 || !inView(p) || busy(name, p, 380) || name.length > 31) continue
    const label = name.replace('парк «Зарядье»', 'Зарядье').replace(/ (?!.* )/, '\n')
    if (block(label, p.x, p.y, 12.5, '#418047')) record(name, p)
  }

  for (const [kind, id, x, y, angle, len] of info.labels) {
    if (kind === 7 || (kind < 2 && z < 0.242) || (kind < 3 && z < 0.17) || (kind < 4 && z < 0.094)) continue
    const p = screen(x, y)
    if (!inView(p)) continue
    const name = info.names[id]
    if (busy(name, p, 355)) continue
    const size = (kind > 3 ? 11.8 : kind === 3 ? 11.4 : 10.8) + (z > 0.5 ? 1 : 0)
    font(size, kind > 3 ? 540 : 480)
    const label = shorten(name),
      width = ctx.measureText(label).width
    if (len * z < width * 0.62 || width > 215) continue
    const a = (angle * Math.PI) / 180
    if (!reserve(p.x, p.y, width + 7, size + 2, a)) continue
    record(name, p)
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.rotate(a)
    text(label, 0, 0, kind > 3 ? '#82612e' : kind === 3 ? '#626267' : '#807f7d', kind > 3 ? 2.4 : 3.5)
    ctx.restore()
  }
}
