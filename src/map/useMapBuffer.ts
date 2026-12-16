import { useEffect, useRef, useState } from 'react'
import RendererWorker from './renderer.worker?worker&inline'
import { getPaintData } from '../data/cityMapData'
import { createMapPainter } from './paintMap'
import { createRenderWatchdog } from './renderWatchdog'
import type { View } from '../types/transit'

function buffered(v: View): View {
  return { ...v, width: v.width + 420, height: v.height + 320 }
}

type Request = { view: View; rails: boolean; tram: boolean; pixelRatio: number }

export function useMapBuffer(view: View, rails: boolean, tram: boolean, lowPower = false, onPaint?: () => void) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const onPaintRef = useRef(onPaint)
  onPaintRef.current = onPaint
  const [base, setBase] = useState(() => buffered(view))
  const ready = useRef(false),
    busy = useRef(false),
    pending = useRef<Request | undefined>(undefined)
  const worker = useRef<Worker | undefined>(undefined)
  const fallback = useRef<ReturnType<typeof createMapPainter> | undefined>(undefined)
  const watchdog = useRef<ReturnType<typeof createRenderWatchdog> | undefined>(undefined)
  const pixelRatio = lowPower ? 1 : window.devicePixelRatio
  const latest = useRef({ view, rails, tram, pixelRatio })
  latest.current = { view, rails, tram, pixelRatio }

  const recover = useRef(() => {})
  const flush = useRef(() => {})
  flush.current = () => {
    if (!ready.current || busy.current || !pending.current) return
    const request = pending.current
    pending.current = undefined
    if (fallback.current) {
      fallback.current(canvas.current!, request.view, request.rails, request.tram, request.pixelRatio)
      setBase(request.view)
      onPaintRef.current?.()
    } else {
      busy.current = true
      watchdog.current?.arm()
      try { worker.current?.postMessage(request) } catch { watchdog.current?.cancel(); recover.current() }
    }
  }

  useEffect(() => {
    let disposed = false
    const initialise = setTimeout(() => {
      const initial = latest.current
      pending.current = { ...initial, view: buffered(initial.view) }
      function useFallback() {
        if (disposed) return
        watchdog.current?.cancel()
        worker.current?.terminate()
        worker.current = undefined
        fallback.current ??= createMapPainter(getPaintData())
        ready.current = true
        busy.current = false
        const request = latest.current
        pending.current = { ...request, view: buffered(request.view) }
        flush.current()
      }
      recover.current = useFallback
      watchdog.current = createRenderWatchdog(useFallback)
      if (!('OffscreenCanvas' in window) || !('Worker' in window)) return useFallback()
      try {
        const instance = new RendererWorker()
        worker.current = instance
        instance.onerror = useFallback
        instance.onmessage = ({
          data,
        }: MessageEvent<{ ready?: boolean; error?: string; bitmap: ImageBitmap; view: View }>) => {
          if (disposed) {
            data.bitmap?.close()
            return
          }
          if (fallback.current) { data.bitmap?.close(); return }
          watchdog.current?.cancel()
          if (data.error) return useFallback()
          if (data.ready) ready.current = true
          else {
            busy.current = false
            try {
              const el = canvas.current!
              el.width = data.bitmap.width
              el.height = data.bitmap.height
              const context = el.getContext('2d')
              if (!context) throw new Error('Canvas unavailable')
              context.drawImage(data.bitmap, 0, 0)
              setBase(data.view)
              onPaintRef.current?.()
            } catch {
              data.bitmap?.close()
              return useFallback()
            }
            data.bitmap.close()
          }
          flush.current()
        }
        watchdog.current.arm()
        instance.postMessage({ data: getPaintData() })
      } catch {
        useFallback()
      }
    }, 0)
    return () => {
      disposed = true
      clearTimeout(initialise)
      watchdog.current?.cancel()
      watchdog.current = undefined
      recover.current = () => {}
      worker.current?.terminate()
      worker.current = undefined
      fallback.current = undefined
      ready.current = false
      busy.current = false
    }
  }, [])

  const ratio = view.zoom / base.zoom
  const dx = (base.x - view.x) * view.zoom,
    dy = (base.y - view.y) * view.zoom
  const marginX = (base.width * ratio - view.width) / 2,
    marginY = (base.height * ratio - view.height) / 2
  const style = useRef('')
  const last = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); timer.current = undefined }, [])
  useEffect(() => {
    const key = `${rails}:${tram}:${pixelRatio}`
    const changed = style.current !== key
    const outside = Math.abs(dx) > marginX * 0.6 || Math.abs(dy) > marginY * 0.6
    if (!changed && !outside && ratio > 0.98 && ratio < 1.02) return
    // Throttle rather than debounce: continuous dragging must still refresh the buffer.
    if (timer.current) return
    const delay = changed ? 0 : outside ? Math.max(0, 95 - (performance.now() - last.current)) : 140
    timer.current = setTimeout(() => {
      timer.current = undefined
      const current = latest.current
      style.current = `${current.rails}:${current.tram}:${current.pixelRatio}`
      last.current = performance.now()
      pending.current = { ...current, view: buffered(current.view) }
      flush.current()
    }, delay)
  }, [view, rails, tram, ratio, dx, dy, marginX, marginY, pixelRatio])

  return { canvas, base, transform: `translate3d(${dx - marginX}px,${dy - marginY}px,0) scale(${ratio})` }
}
