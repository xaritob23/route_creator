import { createLabelPainter } from './labelPainter'
import type { info as mapInfo } from '../data/cityMapData'
import type { View } from '../types/transit'
import type { Marker } from './labels'
import tower from '../assets/tower.webp?url&inline'
import cathedral from '../assets/cathedral.webp?url&inline'
import theatre from '../assets/theatre.webp?url&inline'
import temple from '../assets/temple.webp?url&inline'
import latin from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url&inline'
import cyrillic from '@fontsource-variable/inter/files/inter-cyrillic-wght-normal.woff2?url&inline'

let paint: ReturnType<typeof createLabelPainter>
const canvas = new OffscreenCanvas(1, 1)

self.onmessage = async (
  event: MessageEvent<{
    info?: typeof mapInfo
    view: View
    markers: Marker[]
    names: boolean
    metro: boolean
    pixelRatio: number
  }>
) => {
  if (event.data.info) {
    try {
      const fontSet = (self as unknown as { fonts: FontFaceSet }).fonts
      const fonts = [
        new FontFace('Inter Variable', `url(${latin})`, { weight: '100 900' }),
        new FontFace('Inter Variable', `url(${cyrillic})`, {
          weight: '100 900',
          unicodeRange: 'U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116',
        }),
      ]
      await Promise.all(fonts.map((f) => f.load().then((face) => fontSet.add(face))))
      const images = await Promise.all(
        [tower, cathedral, theatre, temple].map(async (src) => createImageBitmap(await (await fetch(src)).blob()))
      )
      paint = createLabelPainter(event.data.info, images)
      self.postMessage({ ready: true })
    } catch (error) {
      self.postMessage({ error: String(error) })
    }
    return
  }
  try {
    const { view, markers, names, metro, pixelRatio } = event.data
    paint(canvas, view, markers, names, metro, pixelRatio)
    const bitmap = canvas.transferToImageBitmap()
    self.postMessage({ bitmap }, { transfer: [bitmap] })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
