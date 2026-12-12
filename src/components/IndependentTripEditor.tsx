import { Fragment, useState } from 'react'
import { getStop } from '../data/cityMapData'
import type { Point, RouteDraft, RouteItinerary, CustomStop } from '../types/transit'
import { changeStops } from '../utils/routingEngine'
import { itineraryDraft, materializeItineraries, validItineraries } from '../utils/routeItineraries'
import { defaultHours } from '../utils/scheduledService'
import { StopSearch } from './Search'
import { hasAlternatives, platformSummary } from '../utils/platforms'

export function IndependentTripEditor({ draft, center, customStops, onUpdate, selectedId, onSelect, onFocus, onPlatforms, outsidePicking, onPickOutside }: { draft: RouteDraft; center: Point; customStops: readonly CustomStop[]; onUpdate: (change: Partial<RouteDraft>, undoable?: boolean) => void; selectedId?: string; onSelect?: (id: string) => void; onFocus?: (index: number) => void; onPlatforms?: (index: number) => void; outsidePicking?: 'exit' | 'entry'; onPickOutside?: (kind?: 'exit' | 'entry') => void }) {
  const [query, setQuery] = useState('')
  const itineraries = draft.itineraries
  if (!itineraries) return draft.externalSection ? <p className="message">Отдельные рейсы пока не поддерживают внешние участки. Сначала отключите внешний участок, чтобы перейти к редактированию рейсов.</p> : <button type="button" className="secondary-button" onClick={() => onUpdate({ itineraries: materializeItineraries(draft) }, true)}>Настроить отдельные рейсы</button>
  const index = Math.max(0, itineraries.findIndex(t => t.id === selectedId)), trip = itineraries[index]
  if (!trip) return null
  const setAll = (next: RouteItinerary[]) => onUpdate({ itineraries: next }, true)
  const patch = (change: Partial<RouteItinerary>) => setAll(itineraries.map((t, i) => i === index ? { ...t, ...change } : t))
  const setStops = (ids: string[]) => { if (trip.outside && !trip.outside.entry) return; const next = changeStops(itineraryDraft(draft, trip), ids); patch({ stopIds: next.stopIds, legs: next.legs, platforms: next.platforms }) }
  const add = () => {
    const item: RouteItinerary = { id: globalThis.crypto?.randomUUID?.() ?? `trip-${Date.now()}-${Math.random()}`, description: '', ...defaultHours(draft.category), direction: 'oneway', stopIds: [], legs: [] }
    setAll([...itineraries, item]); onSelect?.(item.id)
  }
  return <section className="independent-editor">
    <div className="compact-row"><strong>Рейсы и остановки</strong><button type="button" className="link-button" onClick={add}>+ Рейс</button></div>
    <label className="compact-row">Часы <select aria-label="Источник времени рейсов" value={draft.serviceSchedule?.clock ?? 'simulated'} onChange={e => onUpdate({ serviceSchedule: { clock: e.target.value as 'real' | 'simulated', trips: draft.serviceSchedule?.trips ?? [], simulatedStart: draft.serviceSchedule?.simulatedStart } })}><option value="simulated">Симуляция</option><option value="real">Время устройства</option></select></label>
    {draft.serviceSchedule?.clock !== 'real' && <label className="compact-row">Начало симуляции <input type="time" value={draft.serviceSchedule?.simulatedStart ?? ''} onChange={e => onUpdate({ serviceSchedule: { clock: 'simulated', trips: draft.serviceSchedule?.trips ?? [], simulatedStart: e.target.value || undefined } })} /></label>}
    <label className="trip-description-field">Выберите рейс<select value={index} onChange={e => {onSelect?.(itineraries[Number(e.target.value)].id); setQuery('')}}>{itineraries.map((t, i) => <option value={i} key={t.id}>{i + 1} · {t.description || 'Без названия'}</option>)}</select></label>
    <label className="trip-description-field">Описание<input value={trip.description} maxLength={120} onChange={e => patch({ description: e.target.value })} placeholder="Например, от Областной больницы" /></label>
    <div className="compact-row"><label>С <input aria-label="Начало работы рейса" type="time" value={trip.start} onChange={e => patch({ start: e.target.value })} /></label><label>До <input aria-label="Конец работы рейса" type="time" value={trip.end} onChange={e => patch({ end: e.target.value })} /></label></div>
    <label className="compact-row"><input type="checkbox" checked={trip.direction === 'loop'} disabled={!!trip.outside} onChange={e => patch({ direction: e.target.checked ? 'loop' : 'oneway' })} /> Кольцевой рейс</label>
    <details className="compact-panel" open={!!trip.outside || !!outsidePicking}>
      <summary><strong>За пределами карты</strong><span>{trip.outside ? 'Настроено' : 'Добавить'}</span></summary>
      <div className="compact-panel-body">
        <p className="compact-hint">Выезд добавляется после последней выбранной остановки. Укажите точку на дороге у края карты; при желании добавьте точку возвращения и следующие остановки.</p>
        <button type="button" className="link-button" disabled={!trip.stopIds.length || trip.direction === 'loop'} onClick={() => onPickOutside?.(outsidePicking === 'exit' ? undefined : 'exit')}>{outsidePicking === 'exit' ? 'Отменить выбор выезда' : trip.outside ? 'Перевыбрать выезд после последней остановки' : 'Поставить точку выезда'}</button>
        {trip.outside && <>
          <label className="trip-description-field">Название за картой (необязательно)<input value={trip.outside.name} maxLength={120} onChange={e => patch({ outside: { ...trip.outside!, name: e.target.value } })} /></label>
          <label className="compact-row">Время вне карты, мин <input aria-label="Время вне карты" type="number" min="1" max="1440" value={trip.outside.minutes} onChange={e => patch({ outside: { ...trip.outside!, minutes: Number(e.target.value) } })} /></label>
          <button type="button" className="link-button" onClick={() => onPickOutside?.(outsidePicking === 'entry' ? undefined : 'entry')}>{outsidePicking === 'entry' ? 'Отменить выбор возвращения' : trip.outside.entry ? 'Изменить точку возвращения' : 'Поставить точку возвращения'}</button>
          <button type="button" className="link-button danger" onClick={() => { onPickOutside?.(undefined); patch({ outside: undefined }) }}> Удалить внешний участок</button>
          <p className="compact-hint">Порядок существующих остановок заблокирован, пока задан внешний участок. Для продолжения добавьте точку возвращения, затем остановки.</p>
        </>}
        {outsidePicking && <p className="message" role="status">Нажмите на {outsidePicking === 'exit' ? 'точку выезда' : 'точку возвращения'} на дороге.</p>}
      </div>
    </details>
    <p className="compact-hint">Выбирайте остановки на карте или поиском. {trip.outside ? 'Для изменения дороги удалите внешний участок и постройте его заново.' : 'Перетащите линию, чтобы изменить путь выбранного рейса.'}</p>
    <StopSearch query={query} setQuery={setQuery} center={center} tram={draft.type === 'tram'} customStops={customStops} onChoose={id => { if (trip.stopIds[trip.stopIds.length - 1] !== id) setStops([...trip.stopIds, id]) }}>
      <div className="edit-list">{trip.stopIds.map((id, i) => <Fragment key={`${id}-${i}`}><div className="edit-row">
        <span className="edit-index">{i + 1}</span><button type="button" className="edit-name" onClick={() => onFocus?.(i)}>{getStop(id)?.name ?? id}</button>
        <button type="button" className="icon-button mini" disabled={i === 0 || !!trip.outside} aria-label="Выше" onClick={() => {const ids = [...trip.stopIds]; [ids[i-1], ids[i]] = [ids[i], ids[i-1]]; setStops(ids)}}>↑</button>
        <button type="button" className="icon-button mini" disabled={i === trip.stopIds.length - 1 || !!trip.outside} aria-label="Ниже" onClick={() => {const ids = [...trip.stopIds]; [ids[i+1], ids[i]] = [ids[i], ids[i+1]]; setStops(ids)}}>↓</button>
        <button type="button" className="icon-button mini danger" disabled={!!trip.outside} aria-label="Удалить остановку" onClick={() => setStops(trip.stopIds.filter((_, j) => j !== i))}>×</button>
      </div>
        {hasAlternatives(id) && <button type="button" className="platform-edit" onClick={() => onPlatforms?.(i)}>{trip.platforms?.[i] == null ? 'Автовыбор платформы' : platformSummary(id, trip.platforms[i])} · изменить</button>}
      </Fragment>)}</div>
    </StopSearch>
    <button type="button" className="link-button" disabled={itineraries.length <= 1} onClick={() => {setAll(itineraries.filter((_, i) => i !== index)); onSelect?.(itineraries[index === 0 ? 1 : index - 1].id)}}>Удалить этот рейс</button>
    {!validItineraries(draft, itineraries) && <p className="message" role="alert">Добавьте не менее двух связанных остановок каждому рейсу (для кольцевого — три) и проверьте время.</p>}
  </section>
}
