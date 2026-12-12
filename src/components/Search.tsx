import { ArrowUpRight, Search, X } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { TRANSIT_STOPS } from '../data/cityMapData'
import { isCustomStop, type CustomStop, type Point, type TransitStop } from '../types/transit'
import { distance } from '../utils/routingEngine'
import { formatDistance } from '../utils/simulation'
import { TransportGlyph } from './TransportIcons'

export const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«».,"'\s-]/g, '')
const searchIndex = TRANSIT_STOPS.map((stop) => ({ stop, key: normalize(stop.name) }))

export function findStops(query: string, center: Point, tram?: boolean, customStops: readonly CustomStop[] = []) {
  const key = normalize(query)
  if (!key) return []
  return searchIndex
    .concat(customStops.map((stop) => ({ stop, key: normalize(stop.name) })))
    .filter((x) => (tram === undefined || x.stop.hasTram === tram) && x.key.includes(key))
    .map((x) => ({ ...x.stop, priority: (x.key.startsWith(key) ? 0 : 5000) + distance(x.stop, center) }))
    .sort((a, b) => a.priority - b.priority)
    .slice(0, 32)
}

interface SearchProps {
  placeholder: string
  query: string
  setQuery: (q: string) => void
  onEnter: () => void
}

export function SearchField({ placeholder, query, setQuery, onEnter }: SearchProps) {
  return (
    <div className="search-field">
      <Search size={20} strokeWidth={2.2} />
      <input
        type="text"
        data-search
        aria-label={placeholder}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            setQuery('')
            e.currentTarget.blur()
          }
          if (e.key === 'Enter') {
            e.preventDefault()
            onEnter()
          }
        }}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        enterKeyHint="search"
      />
      {query ? (
        <button aria-label="Очистить поиск" onClick={() => setQuery('')}>
          <X size={18} />
        </button>
      ) : (
        <kbd>/</kbd>
      )}
    </div>
  )
}

export function StopResults({
  stops,
  onChoose,
  center,
  editing,
}: {
  stops: readonly TransitStop[]
  onChoose: (id: string) => void
  center: Point
  editing?: boolean
}) {
  return (
    <>
      {stops.map((s) => (
        <button onClick={() => onChoose(s.id)} key={s.id} className="list-row search-item">
          <span className={`stop-symbol ${s.hasTram ? 'tram' : ''}`}>
            <TransportGlyph type={s.hasTram ? 'tram' : 'bus'} size={18} />
          </span>
          <span className="flex-1 min-w-0">
            <strong>{s.name}</strong>
            <small>
              {isCustomStop(s)
                ? s.hasTram
                  ? 'Своя трамвайная'
                  : 'Своя остановка'
                : s.hasTram
                  ? 'Трамвай'
                  : 'Остановка'}
              {' · '}
              {formatDistance(distance(s, center))} от центра карты
            </small>
          </span>
          {editing ? <span className="add-word">Добавить</span> : <ArrowUpRight size={17} className="muted" />}
        </button>
      ))}
    </>
  )
}

export function StopSearch({
  query,
  setQuery,
  onChoose,
  tram,
  customStops,
  center,
  children,
}: {
  query: string
  setQuery: (s: string) => void
  onChoose: (id: string) => void
  tram: boolean
  customStops: readonly CustomStop[]
  center: Point
  children: ReactNode
}) {
  const matches = useMemo(() => findStops(query, center, tram, customStops), [center, query, tram, customStops])
  const choose = (id: string) => {
    onChoose(id)
    setQuery('')
  }
  return (
    <>
      <SearchField
        placeholder={tram ? 'Найти трамвайную остановку' : 'Найти остановку'}
        query={query}
        setQuery={setQuery}
        onEnter={() => matches.length && choose(matches[0].id)}
      />
      {query ? (
        <div className="mt-2">
          {matches.length ? (
            <StopResults stops={matches} center={center} onChoose={choose} editing />
          ) : (
            <p className="message">Остановки не найдены</p>
          )}
        </div>
      ) : (
        children
      )}
    </>
  )
}
