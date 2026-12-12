export type TransportType = 'bus' | 'trolleybus' | 'tram' | 'marshrutka' | 'electrobus'
export type Direction = 'bidirectional' | 'oneway' | 'loop'
export type Point = { x: number; y: number }
export type Camera = Point & { zoom: number }
export type View = Camera & { width: number; height: number }
export interface Layers {
  stops: boolean
  rails: boolean
  names: boolean
  numbers: boolean
  metro: boolean
}

export const TRANSPORT_META = {
  bus: { label: 'Автобус', color: '#21ae50', textColor: 'white', kph: 24, dwell: 14 },
  trolleybus: { label: 'Троллейбус', color: '#1688ea', textColor: 'white', kph: 23, dwell: 15 },
  tram: { label: 'Трамвай', color: '#ee4545', textColor: 'white', kph: 26, dwell: 17 },
  marshrutka: { label: 'Маршрутка', color: '#9653d4', textColor: 'white', kph: 29, dwell: 9 },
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

export interface RouteDraft {
  number: string
  customName: string
  type: TransportType
  direction: Direction
  vehicleCount: number
  stopIds: string[]
  legs: ViaPoint[][]
}

export interface RouteData extends RouteDraft {
  id: string
  visible: boolean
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
  cycle: number
  launchedAt: number
}

export interface Vehicle extends Point {
  id: string
  number: number
  route: TransitRoute
  reverse: boolean
  trip: Trip
  phase: number
  segment: number
  standing: boolean
  kph: number
  angle: number
}
