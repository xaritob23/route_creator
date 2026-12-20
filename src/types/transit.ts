export type TransportType = 'bus' | 'trolleybus' | 'tram' | 'marshrutka' | 'electrobus'
export type Direction = 'bidirectional' | 'oneway' | 'loop'
export type RouteCategory = 'social' | 'local' | 'magistral' | 'express' | 'suburban' | 'night' | 'aeroexpress'
export type Point = { x: number; y: number }
export type Camera = Point & { zoom: number }
export type View = Camera & { width: number; height: number }
export interface Layers {
  stops: boolean
  routes: boolean
  rails: boolean
  names: boolean
  numbers: boolean
  metro: boolean
}

export const TRANSPORT_META = {
  bus: { label: 'Автобус', color: '#23bd42', textColor: 'white', kph: 24, dwell: 14 },
  trolleybus: { label: 'Троллейбус', color: '#1688ea', textColor: 'white', kph: 23, dwell: 15 },
  tram: { label: 'Трамвай', color: '#ff4138', textColor: 'white', kph: 26, dwell: 17 },
  marshrutka: { label: 'Маршрутка', color: '#c844c5', textColor: 'white', kph: 29, dwell: 9 },
  electrobus: { label: 'Электробус', color: '#ffcc06', textColor: '#221e12', kph: 25, dwell: 14 },
}
export const TRANSPORT_ORDER = Object.keys(TRANSPORT_META) as TransportType[]

export interface TransitStop extends Point {
  id: string
  name: string
  nodes: number[]
  hasTram: boolean
}

export interface ViaPoint extends Point {
  edgeId: number
  roadName: string
  segment: number
}

export interface StopAttachment {
  edgeId: number
  segment: number
  fraction: number
}

export interface CustomStopRecord {
  id: string
  name: string
  hasTram: boolean
  position: StopAttachment
}

export interface CustomStop extends TransitStop, CustomStopRecord {
  attachment: ViaPoint
  opposite?: ViaPoint
}

// Local platform IDs for the two sides of a custom stop, not OSM node indices.
export const CUSTOM_PLATFORM = { primary: -1, opposite: -2 } as const
export const isCustomStop = (stop: TransitStop): stop is CustomStop => 'attachment' in stop

export const MAX_VEHICLES = 500

export interface ServiceTrip {
  id: string
  direction: 'forward' | 'backward'
  description: string
  start: string
  end: string
  // Legacy imports may still contain departure settings; work windows replace them.
  mode?: 'interval' | 'exact'
  interval?: number
  departures?: string[]
}
export interface ServiceSchedule {
  clock: 'real' | 'simulated'
  simulatedStart?: string
  trips: ServiceTrip[]
}

// A self-contained itinerary in an outward/return pair.
export interface RouteItinerary {
  id: string
  description: string
  start: string
  end: string
  direction: 'oneway' | 'loop'
  pairId?: string
  pairDirection?: 'forward' | 'backward'
  // Absent in older saves means enabled. Disabled directions remain editable.
  enabled?: boolean
  stopIds: string[]
  legs: ViaPoint[][]
  platforms?: (number | null)[]
}

export interface RouteDraft {
  number: string
  customName: string
  operator?: string
  serviceSchedule?: ServiceSchedule
  itineraries?: RouteItinerary[]
  description?: string
  forwardDescription?: string
  returnDescription?: string
  type: TransportType
  direction: Direction
  vehicleCount: number
  stopIds: string[]
  legs: ViaPoint[][]
  platforms?: (number | null)[]
  returnPlatforms?: (number | null)[]
  // Explicit return sequence in travel order; absent means reverse the outbound route.
  returnStopIds?: string[]
  returnStopPlatforms?: (number | null)[]
  // Independent return detours, indexed in return travel order.
  returnLegs?: ViaPoint[][]
  category?: RouteCategory
  sector?: number
  routeColor?: string
  customColor?: string
  hideCategoryColor?: boolean
}

export interface RouteData extends RouteDraft {
  id: string
  visible: boolean
  vehiclesVisible?: boolean
}

export interface Section {
  leg: number
  index: number
  start: number
  end: number
}

export interface Geometry {
  stopIds: string[]
  stops: number[]
  points: Point[]
  distances: number[]
  length: number
  sections: Section[]
  platforms: number[]
  error?: string
}

export interface Trip {
  geometry: Geometry
  arrivals: number[]
  duration: number
  dwell: number
  speed: number
}

export interface TransitRoute {
  data: RouteData
  name: string
  forward: Trip
  backward?: Trip
  compiledItineraries?: { definition: RouteItinerary; trip: Trip }[]
  cycle: number
  launchedAt: number
}

export interface Vehicle extends Point {
  id: string
  number: number
  route: TransitRoute
  reverse: boolean
  hidden?: boolean
  cyclePhase?: number
  serviceTripId?: string
  serviceDescription?: string
  trip: Trip
  phase: number
  segment: number
  standing: boolean
  kph: number
  angle: number
}
