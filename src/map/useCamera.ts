import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Camera, Point, View } from '../types/transit'
import { info, toMap } from '../data/cityMapData'

export const mobileBreakpoint = 740
export const maxZoom = 2.6
const size = () => ({ width: window.innerWidth, height: window.innerHeight })
type Size = ReturnType<typeof size>

export function minZoom(s: Size) {
  return Math.max(0.003, Math.min(s.width, s.height) / 150000)
}

export function clampCamera(c: Camera, s: Size): Camera {
  const zoom = Math.max(minZoom(s), Math.min(maxZoom, c.zoom))
  // Allow the camera centre
  // beyond those bounds when a side panel shifts the visible frame, especially
  // when fitting distant platforms at a small zoom.
  const marginX = s.width / (2 * zoom)
  const marginY = s.height / (2 * zoom)
  const extent = info.coordBits === 32 ? 100000 : 32768
  return {
    x: Math.max(-extent - marginX, Math.min(extent + marginX, c.x)),
    y: Math.max(-extent - marginY, Math.min(extent + marginY, c.y)),
    zoom,
  }
}

export function anchoredZoom(v: View, screen: Point, scale: number) {
  const p = toMap(v, screen)
  const zoom = Math.max(minZoom(v), Math.min(maxZoom, v.zoom * scale))
  return { x: p.x - (screen.x - v.width / 2) / zoom, y: p.y - (screen.y - v.height / 2) / zoom, zoom }
}

function visibleFrame(s: Size, collapsed: boolean, sheetHeight = 0) {
  if (s.width <= mobileBreakpoint) {
    const bottom = collapsed ? 80 : sheetHeight || Math.min(s.height * 0.48, 388)
    return { width: s.width - 44, height: s.height - bottom - 90, dx: -8, dy: (64 - bottom) / 2 }
  }
  const left = collapsed ? 0 : s.width < 1050 ? 358 : 402
  return { width: s.width - left - 76, height: s.height - 104, dx: left / 2 - 20, dy: 0 }
}

function center(p: Point, zoom: number, size: Size, collapsed: boolean, sheetHeight = 0) {
  const frame = visibleFrame(size, collapsed, sheetHeight)
  return clampCamera({ x: p.x - frame.dx / zoom, y: p.y - frame.dy / zoom, zoom }, size)
}

function home(s: Size, collapsed = false) {
  const mobile = s.width <= mobileBreakpoint
  const zoom = mobile
    ? Math.min(0.222, Math.max(0.165, s.height / 3900))
    : Math.min(0.35, Math.max(0.23, Math.min(s.height / 2690, (s.width - 340) / 3340)))
  return center({ x: 65, y: mobile && !collapsed ? -330 : -145 }, zoom, s, collapsed)
}

export function useCamera(collapsed: boolean, sheetHeight = 0, lowPower = false) {
  const [viewport, setViewport] = useState(size)
  const [camera, setCamera] = useState(() => home(viewport))
  const motion = useRef<number>(0)
  const view = useMemo(() => ({ ...viewport, ...camera }), [viewport, camera])
  const stopMotion = useCallback(() => cancelAnimationFrame(motion.current), [])

  useEffect(() => {
    function resize() {
      stopMotion()
      const next = size()
      setViewport(next)
      setCamera((cam) => clampCamera(cam, next))
    }
    window.addEventListener('resize', resize)
    return () => {
      stopMotion()
      window.removeEventListener('resize', resize)
    }
  }, [stopMotion])

  const move = useCallback(
    (c: Camera) => {
      stopMotion()
      setCamera(clampCamera(c, viewport))
    },
    [viewport, stopMotion]
  )

  function fly(c: Camera, duration = 280) {
    stopMotion()
    const target = clampCamera(c, viewport)
    // Avoid a full camera and map update on every animation frame on slow PCs.
    if (lowPower || matchMedia('(prefers-reduced-motion: reduce)').matches) return move(target)
    const start = performance.now()
    function frame(time: number) {
      const t = Math.max(0, Math.min((time - start) / duration, 1))
      const k = 1 - (1 - t) ** 3
      const zoom = camera.zoom * (target.zoom / camera.zoom) ** k
      setCamera(
        clampCamera(
          {
            x: camera.x + (target.x - camera.x) * k,
            y: camera.y + (target.y - camera.y) * k,
            zoom,
          },
          viewport
        )
      )
      if (t < 1) motion.current = requestAnimationFrame(frame)
    }
    motion.current = requestAnimationFrame(frame)
  }

  function fit(points: Point[], large = false) {
    if (!points.length) return
    let l = Infinity,
      r = -Infinity,
      t = Infinity,
      b = -Infinity
    for (const p of points) {
      l = Math.min(l, p.x)
      r = Math.max(r, p.x)
      t = Math.min(t, p.y)
      b = Math.max(b, p.y)
    }
    const frame = visibleFrame(viewport, false, sheetHeight)
    const z = Math.min(
      large ? 0.88 : 0.64,
      Math.max(1, frame.width - 92) / Math.max(1, r - l),
      Math.max(1, frame.height - 88) / Math.max(1, b - t)
    )
    fly(center({ x: (l + r) / 2, y: (b + t) / 2 }, Math.max(z, minZoom(viewport)), viewport, false, sheetHeight))
  }

  const follow = useCallback(
    (p: Point) => {
      stopMotion()
      setCamera((c) => {
        const next = center(p, c.zoom, viewport, collapsed, sheetHeight)
        // Tiny follow updates are visually indistinguishable but redraw the map.
        return lowPower && Math.hypot(next.x - c.x, next.y - c.y) * c.zoom < 2 ? c : next
      })
    },
    [collapsed, viewport, stopMotion, sheetHeight, lowPower]
  )

  function focus(p: Point, z: number = Math.max(camera.zoom, 0.55)) {
    fly(center(p, z, viewport, false, sheetHeight))
  }

  function zoomBy(scale: number) {
    const frame = visibleFrame(viewport, collapsed, sheetHeight)
    const screen = { x: view.width / 2 + frame.dx, y: view.height / 2 + frame.dy }
    fly(anchoredZoom(view, screen, scale), 190)
  }
  const frame = visibleFrame(viewport, collapsed, sheetHeight)
  const middle = useMemo(
    () => ({ x: camera.x + frame.dx / camera.zoom, y: camera.y + frame.dy / camera.zoom }),
    [camera, frame.dx, frame.dy]
  )
  return {
    view,
    middle,
    frame,
    move,
    focus,
    fit,
    zoomBy,
    follow,
    reset: () => fly(home(viewport, collapsed)),
    mobile: view.width <= mobileBreakpoint,
  }
}
