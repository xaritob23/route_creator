import { createMapPainter } from './paintMap'
import type { MapPaintData } from '../data/cityMapData'
import type { View } from '../types/transit'

let paint: ReturnType<typeof createMapPainter>
let canvas: OffscreenCanvas

self.onmessage = (
  event: MessageEvent<{
    data?: MapPaintData
    view: View
    rails: boolean
    tram: boolean
    pixelRatio: number
  }>
) => {
  if (event.data.data) {
    paint = createMapPainter(event.data.data)
    canvas = new OffscreenCanvas(1, 1)
    self.postMessage({ ready: true })
    return
  }
  const { view, rails, tram, pixelRatio } = event.data
  try {
    paint(canvas, view, rails, tram, pixelRatio)
    const bitmap = canvas.transferToImageBitmap()
    self.postMessage({ view, bitmap }, { transfer: [bitmap] })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
