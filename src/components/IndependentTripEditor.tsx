import { Fragment, useMemo, useState } from 'react'
import { getStop } from '../data/cityMapData'
import type { Point, RouteDraft, RouteItinerary, CustomStop } from '../types/transit'
import { changeStops } from '../utils/routingEngine'
import { itineraryDraft, itineraryLabel, materializeItineraries, reorderItineraryStops, validItineraries } from '../utils/routeItineraries'
import { defaultHours } from '../utils/scheduledService'
import { StopSearch } from './Search'
import { hasAlternatives, platformSummary } from '../utils/platforms'
import { StopPositionInput } from './StopPositionInput'

export function IndependentTripEditor({ draft, center, customStops, onUpdate, selectedId, onSelect, onFocus, onPlatforms, onCreateStop, onPick, insertMode, insertIndex, onInsertModeChange, onInsertIndexChange }: { draft: RouteDraft; center: Point; customStops: readonly CustomStop[]; onUpdate: (change: Partial<RouteDraft>, undoable?: boolean) => void; selectedId?: string; onSelect?: (id: string) => void; onFocus?: (index: number) => void; onPlatforms?: (index: number) => void; onCreateStop?: () => void; onPick?: (id: string) => void; insertMode?: boolean; insertIndex?: number; onInsertModeChange?: (enabled: boolean) => void; onInsertIndexChange?: (index: number) => void }) {
  const [query, setQuery] = useState('')
  const itineraries = draft.itineraries
  const valid = useMemo(() => itineraries ? validItineraries(draft, itineraries) : false, [draft, itineraries, customStops])
  if (!itineraries) return <button type="button" className="secondary-button" onClick={() => onUpdate({ itineraries: materializeItineraries(draft) }, true)}>Настроить пары рейсов</button>
  const index = Math.max(0, itineraries.findIndex(t => t.id === selectedId)), trip = itineraries[index]
  if (!trip) return null
  const setAll = (next: RouteItinerary[]) => onUpdate({ itineraries: next }, true)
  const patch = (change: Partial<RouteItinerary>) => setAll(itineraries.map((t, i) => i === index ? { ...t, ...change } : t))
  const setStops = (ids: string[]) => { const next = changeStops(itineraryDraft(draft, trip), ids); patch({ stopIds: next.stopIds, legs: next.legs, platforms: next.platforms }) }
  const reorder = (order: number[]) => { const next = reorderItineraryStops(draft, trip, order); patch({ stopIds: next.stopIds, legs: next.legs, platforms: next.platforms }) }
  const add = () => {
    const pairId = globalThis.crypto?.randomUUID?.() ?? `pair-${Date.now()}-${Math.random()}`
    const make = (direction: 'forward' | 'backward'): RouteItinerary => ({ id: `${pairId}-${direction}`, pairId, pairDirection: direction, description: '', ...defaultHours(draft.category), direction: 'oneway', stopIds: [], legs: [] })
    const forward = make('forward'), backward = make('backward')
    setAll([...itineraries, forward, backward]); onSelect?.(forward.id)
  }
  return <section className="independent-editor">
    <div className="compact-row"><strong>Пары рейсов и остановки</strong><button type="button" className="link-button" onClick={add}>+ Пара туда / обратно</button></div>
    <label className="compact-row">Часы <select aria-label="Источник времени рейсов" value={draft.serviceSchedule?.clock ?? 'real'} onChange={e => onUpdate({ serviceSchedule: { clock: e.target.value as 'real' | 'simulated', trips: draft.serviceSchedule?.trips ?? [], simulatedStart: draft.serviceSchedule?.simulatedStart } })}><option value="simulated">Симуляция</option><option value="real">Время устройства</option></select></label>
    {draft.serviceSchedule?.clock === 'simulated' && <label className="compact-row">Начало симуляции <input type="time" value={draft.serviceSchedule?.simulatedStart ?? ''} onChange={e => onUpdate({ serviceSchedule: { clock: 'simulated', trips: draft.serviceSchedule?.trips ?? [], simulatedStart: e.target.value || undefined } })} /></label>}
    <label className="trip-description-field">Выберите рейс<select value={index} onChange={e => {onSelect?.(itineraries[Number(e.target.value)].id); setQuery('')}}>{itineraries.map((t, i) => <option value={i} key={t.id}>{itineraryLabel(itineraries, t)}{t.enabled === false ? ' · отключён' : ''}</option>)}</select></label>
    <label className="compact-row"><input type="checkbox" checked={trip.enabled !== false} onChange={e => patch({ enabled: e.target.checked })} /> Рейс включён</label>
    {trip.enabled === false && <p className="compact-hint">Рейс отключён, но его настройки сохранены. Если в паре остаётся одно направление, машина мгновенно возвращается к его началу.</p>}
    <label className="trip-description-field">Описание<input value={trip.description} maxLength={120} onChange={e => patch({ description: e.target.value })} placeholder="Например, от Областной больницы" /></label>
    <div className="compact-row"><label>С <input aria-label="Начало работы рейса" type="time" value={trip.start} onChange={e => patch({ start: e.target.value })} /></label><label>До <input aria-label="Конец работы рейса" type="time" value={trip.end} onChange={e => patch({ end: e.target.value })} /></label></div>
    <label className="compact-row"><input type="checkbox" checked={trip.direction === 'loop'} onChange={e => patch({ direction: e.target.checked ? 'loop' : 'oneway' })} /> Кольцевой рейс</label>
    <p className="compact-hint">Выбирайте остановки на карте или поиском. Чтобы посетить остановку снова, выберите её ещё раз и укажите платформу. Перетащите линию, чтобы изменить путь.</p>
    <label className="insert-toggle"><input type="checkbox" checked={!!insertMode} onChange={e => onInsertModeChange?.(e.target.checked)} /> Insert · вставка между остановками</label>
    {insertMode && <p className="compact-hint" role="status">{trip.stopIds.length < 2 ? 'Добавьте хотя бы две остановки, чтобы выбрать место вставки.' : insertIndex == null ? 'Выберите промежуток между остановками, затем укажите новую остановку на карте или через поиск.' : `Выбран промежуток ${insertIndex}–${insertIndex + 1}. Укажите новую остановку на карте или через поиск.`}</p>}
    <button type="button" className="new-route-stop" onClick={onCreateStop}>+ Своя остановка</button>
    <StopSearch query={query} setQuery={setQuery} center={center} tram={draft.type === 'tram'} customStops={customStops} onChoose={id => onPick ? onPick(id) : setStops([...trip.stopIds, id])}>
      <div className="edit-list">{trip.stopIds.map((id, i) => <Fragment key={`${id}-${i}`}><div className="edit-row">
        <StopPositionInput position={i + 1} min={1} max={trip.stopIds.length} name={getStop(id)?.name ?? id} onMove={target => { const order = trip.stopIds.map((_, j) => j); order.splice(target - 1, 0, ...order.splice(i, 1)); reorder(order) }} /><button type="button" className="edit-name" onClick={() => onFocus?.(i)}>{getStop(id)?.name ?? id}</button>
        <button type="button" className="icon-button mini" disabled={i === 0} aria-label="Выше" onClick={() => {const order = trip.stopIds.map((_, j) => j); [order[i-1], order[i]] = [order[i], order[i-1]]; reorder(order)}}>↑</button>
        <button type="button" className="icon-button mini" disabled={i === trip.stopIds.length - 1} aria-label="Ниже" onClick={() => {const order = trip.stopIds.map((_, j) => j); [order[i+1], order[i]] = [order[i], order[i+1]]; reorder(order)}}>↓</button>
        <button type="button" className="icon-button mini danger" aria-label="Удалить остановку" onClick={() => reorder(trip.stopIds.map((_, j) => j).filter(j => j !== i))}>×</button>
      </div>
        {!!trip.legs[i]?.length && <button type="button" className="link-button" onClick={() => patch({ legs: trip.legs.map((leg, j) => i === j ? [] : leg) })}>Сбросить путь после этой остановки</button>}
        {hasAlternatives(id) && <button type="button" className="platform-edit" onClick={() => onPlatforms?.(i)}>{trip.platforms?.[i] == null ? 'Автовыбор платформы' : platformSummary(id, trip.platforms[i])} · изменить</button>}
        {insertMode && i < trip.stopIds.length - 1 && <button type="button" className="insert-gap" aria-pressed={insertIndex === i + 1} onClick={() => onInsertIndexChange?.(i + 1)}>+ Вставить между {i + 1} и {i + 2}</button>}
      </Fragment>)}</div>
    </StopSearch>
    <button type="button" className="link-button" disabled={itineraries.length <= (trip.pairId ? 2 : 1)} onClick={() => { const remaining = itineraries.filter(t => trip.pairId ? t.pairId !== trip.pairId : t.id !== trip.id); setAll(remaining); onSelect?.(remaining[0].id) }}>{trip.pairId ? 'Удалить эту пару' : 'Удалить этот рейс'}</button>
    {!valid && <p className="message" role="alert">Включите хотя бы один рейс, добавьте не менее двух связанных остановок каждому включённому рейсу (для кольцевого — три) и проверьте время.</p>}
  </section>
}
