import { createRoutingEngine, type RoutingSource, type ViaChange } from './routingCore'
import type { CustomStop, RouteDraft, ViaPoint } from '../types/transit'

let engine: ReturnType<typeof createRoutingEngine>
self.onmessage = ({
  data,
}: MessageEvent<{
  source?: RoutingSource
  id: number
  draft: RouteDraft
  change: ViaChange
  via: ViaPoint
  customStops?: CustomStop[]
}>) => {
  try {
    if (data.source) {
      engine = createRoutingEngine(data.source)
      self.postMessage({ ready: true })
    } else {
      self.postMessage({ id: data.id, result: engine.previewVia(data.draft, data.change, data.via, data.customStops) })
    }
  } catch (error) {
    self.postMessage({ id: data.id, error: String(error) })
  }
}
