import { memo, useEffect, useRef } from 'react'
import LabelWorker from '../map/labels.worker?worker&inline'
import { info } from '../data/cityMapData'
import { labelsReady, paintLabels, type Marker } from '../map/labels'
import type { Layers, View } from '../types/transit'

export const MapLabels = memo(function MapLabels({
  view,
  layers,
  markers,
  lowPower = false,
}: {
  view: View
  layers: Layers
  markers: Marker[]
  lowPower?: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const pixelRatio = lowPower ? 1 : window.devicePixelRatio
  const latest = useRef({
    view,
    names: layers.names,
    metro: layers.metro,
    markers,
    pixelRatio,
  })
  latest.current = { view, names: layers.names, metro: layers.metro, markers, pixelRatio }
  const update = useRef(() => {})
  useEffect(() => {
    let disposed = false,
      ready = false,
      busy = false,
      pending = true,
      fallback = false
    let worker: Worker | undefined
    function flush() {
      if (disposed || !pending || !ready || busy) return
      pending = false
      if (fallback) {
        const { view, markers, names, metro, pixelRatio } = latest.current
        paintLabels(canvas.current!, view, markers, names, metro, pixelRatio)
      } else {
        busy = true
        worker!.postMessage(latest.current)
      }
    }
    update.current = () => {
      pending = true
      flush()
    }
    function useFallback() {
      if (disposed || fallback) return
      fallback = true
      worker?.terminate()
      labelsReady.then(() => {
        if (!disposed) {
          ready = true
          busy = false
          pending = true
          flush()
        }
      })
    }
    const timer = setTimeout(() => {
      if (!('OffscreenCanvas' in window) || !('Worker' in window)) return useFallback()
      try {
        worker = new LabelWorker()
        worker.onerror = useFallback
        worker.onmessage = ({ data }) => {
          if (disposed) {
            data.bitmap?.close()
            return
          }
          if (data.error) return useFallback()
          if (data.ready) ready = true
          else {
            busy = false
            // If a newer view is waiting, don't flash labels from an old zoom.
            if (!pending) {
              const el = canvas.current!
              el.width = data.bitmap.width
              el.height = data.bitmap.height
              el.getContext('2d')!.drawImage(data.bitmap, 0, 0)
            }
            data.bitmap.close()
          }
          flush()
        }
        worker.postMessage({ info })
      } catch {
        useFallback()
      }
    }, 0)
    return () => {
      disposed = true
      clearTimeout(timer)
      worker?.terminate()
      update.current = () => {}
    }
  }, [])
  useEffect(() => {
    const timer = setTimeout(() => update.current(), 30)
    return () => clearTimeout(timer)
  }, [view, markers, layers.names, layers.metro, pixelRatio])
  return <canvas aria-hidden="true" ref={canvas} />
})
