import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Eye,
  EyeOff,
  LocateFixed,
  MapPin,
  MapPinPlus,
  Navigation2,
  Pencil,
  Plus,
  Radio,
  Trash2,
} from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import logo from '../assets/mark.svg?inline'
import illustration from '../assets/transit.webp'
import { getStop, info } from '../data/cityMapData'
import {
  TRANSPORT_META,
  TRANSPORT_ORDER,
  isCustomStop,
  type CustomStop,
  type Point,
  type TransitRoute,
  type TransitStop,
  type TransportType,
  type Vehicle,
} from '../types/transit'
import { arrivalText, formatDistance, minutes, routeStopCount, stopArrivals, stopsText } from '../utils/simulation'
import { itineraryLabel } from '../utils/routeItineraries'
import { RouteBadge, TransportGlyph } from './TransportIcons'
import { findStops, normalize, SearchField, StopResults } from './Search'
import { routeAppearance, CATEGORIES } from '../utils/routeAppearance'
import { platformSummary, platformsAt } from '../utils/platforms'

interface CatalogProps {
  routes: TransitRoute[]
  customStops: readonly CustomStop[]
  center: Point
  onArea: (p?: Point) => void
  onSelect: (r: TransitRoute) => void
  onCreate: () => void
  onStop: (id: string) => void
  onHelp: () => void
  onToggle: (id: string) => void
  onEdit: (r: TransitRoute) => void
  onRemove: (r: TransitRoute) => void
  onClear: () => void
}

export function Catalog({
  routes,
  customStops,
  center,
  onArea,
  onSelect,
  onCreate,
  onStop,
  onHelp,
  onToggle,
  onEdit,
  onRemove,
  onClear,
}: CatalogProps) {
  const [district, setDistrict] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<TransportType | ''>('')
  const stops = useMemo(() => findStops(query, center, undefined, customStops), [query, center, customStops])
  const filtered = useMemo(
    () =>
      routes.filter((r) => {
        const key = normalize(query)
        return (
          (!filter || r.data.type === filter) &&
          (!key ||
            normalize(r.data.number).includes(key) ||
            normalize(r.name).includes(key) ||
            [...r.data.stopIds, ...(r.data.returnStopIds ?? []), ...(r.data.itineraries?.flatMap(t => t.stopIds) ?? [])].some((id) => normalize(getStop(id).name).includes(key)))
        )
      }),
    [query, routes, filter]
  )

  if (district) {
    const matching = info.districts.filter(([, , name]) => normalize(name).includes(normalize(query)))
    const exit = () => {
      setDistrict(false)
      setQuery('')
    }
    const show = (p?: Point) => {
      exit()
      onArea(p)
    }
    return (
      <>
        <div className="panel-head">
          <button className="icon-button" aria-label="Закрыть районы" onClick={exit}>
            <ArrowLeft />
          </button>
          <h2>Районы · {info.city ?? 'Москва'}</h2>
        </div>
        <div className="px-panel mb-3">
          <SearchField
            placeholder="Найти район"
            query={query}
            setQuery={setQuery}
            onEnter={() => {
              if (matching.length) show({ x: matching[0][0], y: matching[0][1] })
            }}
          />
        </div>
        <div className="scroll-body px-panel pb-4">
          {!query && (
            <button className="list-row district-row" onClick={() => show()}>
              <LocateFixed size={19} />
              Центр карты
            </button>
          )}
          {matching.map(([x, y, name]) => (
            <button className="list-row district-row" key={`${x}-${y}`} onClick={() => show({ x, y })}>
              <MapPin size={18} className="muted" />
              {name}
            </button>
          ))}
          {!matching.length && <p className="message">Районы не найдены</p>}
        </div>
      </>
    )
  }

  const empty = !routes.length && !customStops.length && !query
  return (
    <>
      <div className="catalog-head px-panel">
        <div className="brand-row flex items-center justify-between gap-3">
          <h1 className="flex items-center">
            <img src={logo} alt="" width="41" height="41" />
            Транспорт
          </h1>
          <button
            className="city-picker"
            title="Перейти к району"
            onClick={() => {
              setQuery('')
              setDistrict(true)
            }}
          >
            <MapPin size={17} strokeWidth={2.1} />
            <span>{info.city ?? 'Москва'}</span>
            <ChevronDown size={14} strokeWidth={2.2} />
          </button>
        </div>
        <SearchField
          placeholder="Поиск остановок и маршрутов"
          query={query}
          setQuery={setQuery}
          onEnter={() => {
            if (stops.length) onStop(stops[0].id)
            else if (filtered.length) onSelect(filtered[0])
          }}
        />
      </div>
      {empty ? (
        <div className="empty-state px-panel">
          <img className="empty-art" src={illustration} width={226} height={140} alt="" draggable={false} />
          <div>
            <h2>Маршрутов пока нет</h2>
            <p>Выбирайте остановки на карте и запускайте свой транспорт по городу</p>
          </div>
        </div>
      ) : (
        <div className="scroll-body catalog-list px-panel">
          {!query && customStops.length > 0 && (
            <>
              <h3 className="flex items-center gap-2">
                Мои остановки <span className="small-count">{customStops.length}</span>
              </h3>
              <StopResults stops={customStops} onChoose={onStop} center={center} />
            </>
          )}
          {!!stops.length && (
            <>
              <h3>Остановки</h3>
              <StopResults stops={stops} onChoose={onStop} center={center} />
            </>
          )}
          {!!routes.length && (
            <div className="flex items-center justify-between mt-4 mb-2">
              <h3 className="flex items-center gap-2">
                Мои маршруты <span className="small-count">{filtered.length}</span>
              </h3>
              <div className="flex items-center gap-2">
              <button className="link-button clear-routes" onClick={onClear}>Очистить все</button>
              {routes.length > 1 && (
                <label className="select-link">
                  {filter ? TRANSPORT_META[filter].label : 'Все виды'}
                  <ChevronDown size={15} />
                  <select
                    aria-label="Фильтр транспорта"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value as TransportType | '')}
                  >
                    <option value="">Все виды</option>
                    {TRANSPORT_ORDER.map((t) => (
                      <option value={t} key={t}>
                        {TRANSPORT_META[t].label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              </div>
            </div>
          )}
          {filtered.map((r) => (
            <div key={r.data.id} className={`list-row route-row ${r.data.visible ? '' : 'dimmed'}`}>
              <button className="flex gap-3 flex-1 min-w-0 items-start text-left" onClick={() => onSelect(r)}>
                <RouteBadge isAeroexpress={r.data.category === 'aeroexpress'} type={r.data.type} number={r.data.number} {...routeAppearance(r.data)} />
                <span className="min-w-0">
                  <strong className="line-clamp-2">{r.name}</strong>
                  <small>
                    {stopsText(routeStopCount(r))} · {formatDistance(r.forward.geometry.length)}
                  </small>
                </span>
              </button>
              <button className="icon-button mini" title="Редактировать маршрут" onClick={() => onEdit(r)}>
                <Pencil size={16} />
              </button>
              <button className="icon-button mini danger" title={`Удалить маршрут № ${r.data.number}`} aria-label={`Удалить маршрут № ${r.data.number}`} onClick={() => onRemove(r)}>
                <Trash2 size={16} />
              </button>
              <button
                className="icon-button mini"
                title={r.data.visible ? 'Скрыть маршрут' : 'Показать маршрут'}
                onClick={() => onToggle(r.data.id)}
              >
                {r.data.visible ? <Eye size={18} /> : <EyeOff size={18} />}
              </button>
            </div>
          ))}
          {!filtered.length && !stops.length && (query || !customStops.length) && (
            <p className="message">Ничего не найдено</p>
          )}
        </div>
      )}
      <div className={`catalog-actions px-panel ${empty ? '' : 'with-routes'}`}>
        <button className="primary-button" onClick={onCreate}>
          <Plus size={21} strokeWidth={2.3} />
          Создать маршрут
        </button>
        <button className="help-link" onClick={onHelp}>
          <CircleHelp size={17} />
          Как это работает
        </button>
      </div>
    </>
  )
}

interface StopProps {
  stop: TransitStop
  platform?: number
  onPlatformSelect?: (platform?: number, stopId?: string) => void
  routes: TransitRoute[]
  vehicles: Vehicle[]
  onBack: () => void
  onRoute: (route: TransitRoute) => void
  onCreate: () => void
  onEdit?: () => void
  onDelete?: () => void
}

export function StopPanel({ stop, platform, onPlatformSelect, routes, vehicles, onBack, onRoute, onCreate, onEdit, onDelete }: StopProps) {
  const arrivals = stopArrivals(stop.id, routes, vehicles, platform)
  const custom = isCustomStop(stop) ? stop : undefined
  const groups = Array.from(new Set(arrivals.map(a => a.route))).map(route => ({ route, arrivals: arrivals.filter(a => a.route === route) }))
  const byMode = TRANSPORT_ORDER.map(type => ({ type, routes: groups.filter(g => g.route.data.type === type) })).filter(group => group.routes.length)
  const arrivalRow = ({ route: r, to, times, itineraryId }: typeof arrivals[number]) => <button className="stop-arrival-row" key={`${r.data.id}-${itineraryId ?? to}`} onClick={() => onRoute(r)}>
    <span className="arrival-icon" style={{ background: routeAppearance(r.data).color, color: routeAppearance(r.data).textColor }}><TransportGlyph type={r.data.type} size={18}/></span>
    <span className="arrival-details"><strong>{r.data.number}{r.data.operator && <span className="arrival-operator"> · {r.data.operator}</span>}</strong><small>{to}{itineraryId && r.data.itineraries?.find(t => t.id === itineraryId)?.description ? ` · ${r.data.itineraries.find(t => t.id === itineraryId)!.description}` : ''}</small></span>
    <span className="arrival-time">{times.length ? arrivalText(times[0]) : 'Нет прогноза'}{times.length > 1 && <small>Затем {times.slice(1, 3).map(minutes).join(', ')}</small>}</span>
  </button>
  return (
    <>
      <div className="panel-head">
        <button onClick={onBack} className="back-button">
          <ArrowLeft size={20} />
          Мои маршруты
        </button>
        {custom && (
          <div className="ml-auto flex gap-1">
            <button className="icon-button" title="Изменить остановку" onClick={onEdit}>
              <Pencil size={18} />
            </button>
            <button className="icon-button danger" title="Удалить остановку" onClick={onDelete}>
              <Trash2 size={18} />
            </button>
          </div>
        )}
      </div>
      <div className="scroll-body px-panel">
        <div className="flex items-start gap-3 pb-5">
          <span className={`stop-symbol big ${stop.hasTram ? 'tram' : ''}`}>
            <TransportGlyph type={stop.hasTram ? 'tram' : 'bus'} size={24} />
          </span>
          <div className="min-w-0">
            <div className="subtle mb-1">
              {custom
                ? stop.hasTram
                  ? 'Своя трамвайная остановка'
                  : 'Своя остановка'
                : stop.hasTram
                  ? 'Трамвайная остановка'
                  : 'Остановка'}
            </div>
            <h2>{stop.name}</h2>
            {custom && (
              <p className="own-stop-detail">
                <MapPinPlus size={14} />
                {custom.attachment.roadName}
              </p>
            )}
          </div>
        </div>
        {platformsAt(stop.id).length > 1 && <label className="route-variant">Платформа<select aria-label="Платформа остановки" value={platform == null ? '' : `${stop.id}|${platform}`} onChange={e => { const choice = platformsAt(stop.id).find(p => `${p.stopId}|${p.node}` === e.target.value); onPlatformSelect?.(choice?.node, choice?.stopId) }}><option value="">Все платформы</option>{platformsAt(stop.id).map(p => <option key={`${p.stopId}:${p.node}`} value={`${p.stopId}|${p.node}`}>{p.label} · {p.direction} · {p.street}</option>)}</select></label>}
        <div className="stop-service-block">
          {byMode.map(group => <div className="stop-mode" key={group.type}><h3>{group.type === 'bus' ? 'Автобусы' : group.type === 'tram' ? 'Трамваи' : group.type === 'marshrutka' ? 'Маршрутки' : group.type === 'trolleybus' ? 'Троллейбусы' : 'Электробусы'}</h3><div className="stop-route-chips">{group.routes.map(({ route: r }) => <button key={r.data.id} onClick={() => onRoute(r)} aria-label={`Маршрут ${r.data.number}`}><RouteBadge isAeroexpress={r.data.category === 'aeroexpress'} type={r.data.type} number={r.data.number} {...routeAppearance(r.data)} /></button>)}</div></div>)}
          <h3 className="stop-arrivals-heading">Прогноз прибытия</h3>
          {groups.length ? groups.map(group => <div className="stop-arrival-group" key={group.route.data.id}>{arrivalRow(group.arrivals[0])}{group.arrivals.length > 1 && <details className="more-arrivals"><summary>Ещё {group.arrivals.length - 1} {group.arrivals.length === 2 ? 'рейс' : 'рейса'}</summary>{group.arrivals.slice(1).map(arrivalRow)}</details>}</div>) : <p className="subtle leading-relaxed mt-2">Здесь пока не останавливается ваш транспорт.</p>}
        </div>
      </div>
      <div className="panel-footer">
        <button className="primary-button" onClick={onCreate}>
          <Plus size={20} />
          Начать маршрут отсюда
        </button>
      </div>
    </>
  )
}

interface RouteProps {
  route: TransitRoute
  vehicles: Vehicle[]
  vehicle?: Vehicle
  following: boolean
  onBack: () => void
  onStop: (id: string, platform?: number) => void
  onVehicle: (vehicle?: Vehicle) => void
  onToggleFollow: () => void
  onToggleVehicles: () => void
  onEdit: () => void
  onDelete: () => void
}

export function RoutePanel({
  route: r,
  vehicles,
  vehicle,
  onStop,
  onVehicle,
  onToggleFollow,
  onToggleVehicles,
  onDelete,
  onEdit,
  onBack,
  following,
}: RouteProps) {
  const { data } = r,
    meta = routeAppearance(data)
  const [showReturn, setShowReturn] = useState(false)
  const [itineraryIndex, setItineraryIndex] = useState(0)
  const trip = vehicle?.trip || r.compiledItineraries?.[Math.min(itineraryIndex, r.compiledItineraries.length - 1)]?.trip || (showReturn && r.backward ? r.backward : r.forward)
  const stops = trip.geometry.stopIds
  const fleet = vehicles.filter((v) => v.route === r)
  return (
    <>
      <div className="panel-head">
        <button onClick={onBack} className="back-button">
          <ArrowLeft size={20} />
          Мои маршруты
        </button>
        <button className="icon-button danger ml-auto" title="Удалить маршрут" onClick={onDelete}>
          <Trash2 size={19} />
        </button>
      </div>
      <div className="scroll-body px-panel">
        <div className="flex items-start gap-3">
          <RouteBadge isAeroexpress={data.category === 'aeroexpress'} type={data.type} number={data.number} {...meta} />
          <div className="min-w-0">
            <h2 className="route-name">{r.name}</h2>
            <div className="subtle mt-1.5">
              {meta.label} · {formatDistance(trip.geometry.length)} · {minutes(trip.duration - trip.dwell)}
            </div>
            {data.category && (
              <div className="subtle mt-1">
                {CATEGORIES[data.category].label}{data.category !== 'suburban' && data.category !== 'night' && data.category !== 'aeroexpress' && ` · сектор ${data.sector}`}
              </div>
            )}
          </div>
        </div>
        {(data.operator || data.description) && <div className="route-metadata">
          {data.operator && <p><strong>Предприятие:</strong> {data.operator}</p>}
          {data.description && <p>{data.description}</p>}
        </div>}
        {!vehicle && r.compiledItineraries?.[Math.min(itineraryIndex, r.compiledItineraries.length - 1)]?.definition.description && <p className="trip-description">{TRANSPORT_META[data.type].label} {data.number} · {r.compiledItineraries[Math.min(itineraryIndex, r.compiledItineraries.length - 1)].definition.description}</p>}
        {vehicle?.serviceDescription && <p className="trip-description">{TRANSPORT_META[data.type].label} {data.number} · {vehicle.serviceDescription}</p>}
        {!r.compiledItineraries && !vehicle?.serviceDescription && (trip === r.backward ? data.returnDescription : data.forwardDescription) && <p className="trip-description">
          {TRANSPORT_META[data.type].label} {data.number} · {trip === r.backward ? data.returnDescription : data.forwardDescription}
        </p>}
        <button className="link-button" onClick={onToggleVehicles} aria-pressed={data.vehiclesVisible !== false}>{data.vehiclesVisible === false ? "Показать машины на карте" : "Скрыть машины на карте"}</button>
        <h3 className="flex items-center gap-2 mt-6 mb-2.5">
          <Radio size={17} color={meta.color} />
          На линии: {fleet.length}
        </h3>
        <div className="fleet-list">
          {fleet.map((v) => (
            <button
              className={v.id === vehicle?.id ? 'active' : ''}
              key={v.id}
              onClick={() => onVehicle(vehicle?.id === v.id ? undefined : v)}
            >
              <TransportGlyph type={data.type} size={16} />
              Борт {v.number}
            </button>
          ))}
        </div>
        {vehicle && (
          <div className="vehicle-status">
            <div className="flex items-center justify-between gap-3">
              <strong>{vehicle.hidden ? 'За пределами карты' : vehicle.standing ? 'На остановке' : `В пути · ${vehicle.kph} км/ч`}</strong>
              <button
                className={`follow-button ${following ? 'active' : ''}`}
                aria-pressed={following}
                onClick={onToggleFollow}
              >
                <Navigation2 size={15} />
                {following ? 'Не следить' : 'Следить'}
              </button>
            </div>
            <p>
              {vehicle.standing ? '' : 'Далее: '}
              {getStop(stops[vehicle.segment]).name}
            </p>
          </div>
        )}
        <h3 className="mt-5 mb-2 flex items-center gap-2">
          Остановки<span className="small-count">{stops.length}</span>

          {!r.compiledItineraries && r.backward && !vehicle && <button className="link-button" onClick={() => setShowReturn((v) => !v)}>{showReturn ? 'Обратно' : 'Туда'} · переключить</button>}
        </h3>
        {r.compiledItineraries && !vehicle && <label className="route-variant">Другие варианты маршрута<select aria-label="Выберите рейс" value={Math.min(itineraryIndex, r.compiledItineraries.length - 1)} onChange={e => setItineraryIndex(Number(e.target.value))}>{r.compiledItineraries.map((item, i) => <option key={item.definition.id} value={i}>{itineraryLabel(data.itineraries!, item.definition)} · {getStop(item.trip.geometry.stopIds[0]).name} → {getStop(item.trip.geometry.stopIds.at(-1)!).name}</option>)}</select></label>}
        <div className="itinerary" style={{ '--line': meta.color } as React.CSSProperties}>
          {stops.map((id, i) => {
            const passed = vehicle && i < vehicle.segment
            const current = !!vehicle && i === vehicle.segment
            return (
              <button className={`itinerary-row ${passed ? 'past' : ''} ${current ? 'current' : ''}`} key={i} onClick={() => onStop(id, trip.geometry.platforms[i])}>
                <span>
                  {getStop(id).name}
                  <small className="itinerary-platform">{platformSummary(id, trip.geometry.platforms[i])}</small>
                </span>
                {vehicle && !passed ? (
                  <span className="arrival-time">{arrivalText(trip.arrivals[i] - vehicle.phase)}</span>
                ) : (
                  <ChevronRight size={16} className="muted shrink-0" />
                )}
              </button>
            )
          })}
        </div>
      </div>
      <div className="panel-footer divided">
        <button className="secondary-button" onClick={onEdit}>
          <Pencil size={18} />
          Изменить маршрут
        </button>
      </div>
    </>
  )
}

export const MemoCatalog = memo(Catalog)
export const MemoRoutePanel = memo(RoutePanel)
export const MemoStopPanel = memo(StopPanel)
