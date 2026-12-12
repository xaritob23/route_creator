import { Fragment, memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Dices,
  Circle,
  MapPinPlus,
  MousePointer2,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react'
import { getStop } from '../data/cityMapData'
import {
  TRANSPORT_META,
  MAX_VEHICLES,
  TRANSPORT_ORDER,
  isCustomStop,
  type CustomStop,
  type Direction,
  type Geometry,
  type Point,
  type RouteDraft,
  type TransitRoute,
} from '../types/transit'
import { changeStops, changeReturnStops, returnDraft } from '../utils/routingEngine'
import { formatDistance, minutes, schedule } from '../utils/simulation'
import { StopSearch } from './Search'
import { IndependentTripEditor } from './IndependentTripEditor'
import { validItineraries } from '../utils/routeItineraries'
import { ScheduleEditor, TripEditor } from './ScheduleEditor'
import { newServiceTrip, validSchedule } from '../utils/scheduledService'
import { TransportGlyph } from './TransportIcons'
import { RouteNumberGenerator } from './RouteNumberGenerator'
import { routeAppearance, CATEGORIES } from '../utils/routeAppearance'
import { isPlaceholderNumber } from '../utils/numberGenerator'
import { platformSummary, hasAlternatives, platformsAt } from '../utils/platforms'

export function VehicleCountInput({ count, onChange }: { count: number; onChange: (value: number) => void }) {
  const [value, setValue] = useState(String(count))
  useEffect(() => setValue(String(count)), [count])
  return <input type="number" min={1} max={MAX_VEHICLES} step={1} aria-label="Машин на линии" value={value}
    onChange={(e) => setValue(e.target.value)}
    onBlur={() => {
      const n = Number(value)
      if (value.trim() && Number.isInteger(n) && n >= 1 && n <= MAX_VEHICLES) onChange(n)
      else setValue(String(count))
    }}
    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }} />
}

export function StopPositionInput({ position, min, max, name, onMove }: {
  position: number
  min: number
  max: number
  name: string
  onMove: (position: number) => void
}) {
  const [value, setValue] = useState(String(position))
  const cancelled = useRef(false)
  useEffect(() => setValue(String(position)), [position])
  const locked = min >= max
  return (
    <input
      className="edit-index edit-position"
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      aria-label={`Позиция остановки ${name}`}
      title={locked ? 'Позицию этой остановки изменить нельзя' : `Позиция от ${min} до ${max}. Введите число и нажмите Enter`}
      value={value}
      disabled={locked}
      style={{ width: `${Math.max(23, String(max).length * 9 + 12)}px` }}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => { if (/^\d*$/.test(event.target.value)) setValue(event.target.value) }}
      onBlur={() => {
        const target = Number(value)
        setValue(String(position))
        if (!cancelled.current && value && Number.isSafeInteger(target) && target >= min && target <= max && target !== position) onMove(target)
        cancelled.current = false
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelled.current = true; event.currentTarget.blur() }
      }}
    />
  )
}

interface BuilderProps {
  editing: boolean
  busy: boolean
  editingId?: string
  routes: TransitRoute[]
  customStops: readonly CustomStop[]
  draft: RouteDraft
  center: Point
  geometry: Geometry
  returnGeometry?: Geometry
  previewReturn: boolean
  selectedItineraryId?: string
  onSelectItinerary?: (id: string) => void
  onItineraryFocus?: (index: number) => void
  onItineraryPlatforms?: (index: number) => void
  outsidePicking?: 'exit' | 'entry'
  onPickOutside?: (kind?: 'exit' | 'entry') => void
  onPreviewDirection: (reverse: boolean) => void
  canUndo: boolean
  onUpdate: (change: Partial<RouteDraft>, undoable?: boolean) => void
  onPick: (id: string) => void
  onPickReturn: (id: string) => void
  onReturnSnap: () => void
  onSnap: () => void
  onFocus: (index: number) => void
  onPlatforms: (index: number) => void
  onReturnFocus: (index: number) => void
  onReturnPlatforms: (index: number) => void
  onCreateStop: () => void
  onSave: () => void
  onUndo: () => void
  onCancel: () => void
}

export function RouteBuilderPanel({
  editing,
  busy,
  editingId,
  routes,
  customStops,
  draft,
  center,
  geometry,
  returnGeometry,
  previewReturn,
  selectedItineraryId,
  onSelectItinerary,
  onItineraryFocus,
  onItineraryPlatforms,
  outsidePicking,
  onPickOutside,
  onPreviewDirection,
  canUndo,
  onUpdate,
  onPick,
  onPickReturn,
  onReturnSnap,
  onSnap,
  onFocus,
  onPlatforms,
  onReturnFocus,
  onReturnPlatforms,
  onCreateStop,
  onSave,
  onUndo,
  onCancel,
}: BuilderProps) {
  const [query, setQuery] = useState('')
  const [returnQuery, setReturnQuery] = useState('')
  const [entryQuery, setEntryQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [generator, setGenerator] = useState(false)
  const listEnd = useRef<HTMLDivElement>(null)
  const { stopIds, direction, number, vehicleCount, legs, type } = draft
  const meta = routeAppearance(draft),
    n = stopIds.length,
    tram = type === 'tram'
  const incompatible = stopIds.some((id) => getStop(id).hasTram !== tram)
  const returnIncompatible = (draft.returnStopIds ?? stopIds).some((id) => getStop(id).hasTram !== tram)
  const valid =
    !busy &&
    !geometry.error &&
    n >= 2 &&
    geometry.length > 0 &&
    !isPlaceholderNumber(number) &&
    (draft.itineraries ? validItineraries(draft, draft.itineraries) : !draft.serviceSchedule || validSchedule(draft.serviceSchedule, direction === 'bidirectional')) &&
    (!draft.externalSection || (direction === 'bidirectional' && Number.isFinite(draft.externalSection.minutes) && draft.externalSection.minutes > 0 && draft.externalSection.minutes <= 1440)) &&
    (direction !== 'loop' || n >= 3) &&
    (direction !== 'bidirectional' || (!!returnGeometry && !returnGeometry.error && returnGeometry.length > 0 &&
      (!draft.returnStopIds || ((!!draft.externalSection || draft.returnStopIds[0] === stopIds[n - 1]) && draft.returnStopIds[draft.returnStopIds.length - 1] === stopIds[0]))))
  const shownGeometry = previewReturn && returnGeometry ? returnGeometry : geometry
  const trip = schedule(shownGeometry, type)
  const move = (index: number, amount: number) => {
    const ids = [...stopIds]
    ids.splice(index + amount, 0, ...ids.splice(index, 1))
    onUpdate(changeStops(draft, ids), true)
  }
  const returnIds = draft.returnStopIds ?? [...stopIds].reverse()
  const returnChoices = draft.returnStopPlatforms ?? returnIds.map((id) => {
    const index = stopIds.indexOf(id)
    return index < 0 ? null : draft.returnPlatforms?.[index] ?? null
  })
  const returnLegs = returnDraft(draft).legs
  const changeReturn = (ids: string[], choices: (number | null)[]) => onUpdate({ ...changeReturnStops(draft, ids), returnStopPlatforms: choices }, true)
  const moveReturn = (index: number, destination: number) => {
    const ids = [...returnIds], choices = [...returnChoices]
    ids.splice(destination, 0, ...ids.splice(index, 1))
    choices.splice(destination, 0, ...choices.splice(index, 1))
    changeReturn(ids, choices)
  }
  const resetReturnLeg = (i: number) => onUpdate({ returnLegs: returnLegs.map((leg, j) => i === j ? [] : leg) }, true)
  const resetLeg = (i: number) => onUpdate({ legs: legs.map((l, j) => (i === j ? [] : l)) }, true)
  useEffect(() => {
    if (n > 0) listEnd.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [n])
  useEffect(() => setQuery(''), [type])
  if (generator)
    return (
      <RouteNumberGenerator
        draft={draft}
        routes={routes}
        editingId={editingId}
        onUpdate={onUpdate}
        onBack={() => setGenerator(false)}
      />
    )
  return (
    <>
      <div className="panel-head builder-heading">
        <h2>{editing ? 'Изменить маршрут' : 'Новый маршрут'}</h2>
        <button className="icon-button ml-auto" title="Отменить действие (Ctrl+Z)" disabled={!canUndo} onClick={onUndo}>
          <Undo2 size={20} />
        </button>
        <button className="icon-button" title="Закрыть редактор" onClick={onCancel}>
          <X size={22} />
        </button>
      </div>
      <div className="scroll-body builder-scroll px-panel">
        <div className="type-grid" role="group" aria-label="Вид транспорта">
          {TRANSPORT_ORDER.map((t) => {
            const m = TRANSPORT_META[t]
            return (
              <button
                key={t}
                className="type-option"
                style={{ '--type': m.color } as CSSProperties}
                onClick={() => {
                  if (t === type) return
                  const legs = (t === 'tram') === tram ? draft.legs : draft.legs.map(() => [])
                  onUpdate({ type: t, legs, returnLegs: (t === 'tram') === tram ? draft.returnLegs : draft.returnLegs?.map(() => []) }, true)
                }}
                aria-pressed={t === type}
              >
                <span style={{ background: m.color, color: m.textColor }}>
                  <TransportGlyph type={t} size={21} />
                </span>
                {m.label}
              </button>
            )
          })}
        </div>
        <button className="expand-settings" aria-expanded={expanded} onClick={() => setExpanded((x) => !x)}>
          <SlidersHorizontal size={16} />
          <span>Параметры маршрута</span>
          <span className="ml-auto">№ {number || 1}</span>
          <ChevronDown size={16} />
        </button>
        <div className={`route-fields ${expanded ? 'expanded' : ''}`}>
          <label>
            Номер
            <input
              maxLength={64}
              value={number}
              placeholder="1"
              onChange={(e) => onUpdate({ number: e.target.value })}
            />
          </label>
          <label>
            Название
            <input
              maxLength={70}
              value={draft.customName}
              placeholder="По остановкам"
              onChange={(e) => onUpdate({ customName: e.target.value })}
            />
          </label>
          <label>
            Направление
            <span className="select-field">
              <select
                value={direction}
                disabled={!!draft.itineraries}
                onChange={(e) => { const nextDirection = e.target.value as Direction; onUpdate({ ...changeStops(draft, stopIds, nextDirection), ...(nextDirection !== 'bidirectional' ? { externalSection: undefined } : {}), ...(draft.serviceSchedule ? { serviceSchedule: { ...draft.serviceSchedule, trips: nextDirection === 'bidirectional' ? (draft.serviceSchedule.trips.some(t => t.direction === 'backward') ? draft.serviceSchedule.trips : [...draft.serviceSchedule.trips, newServiceTrip('backward', draft.category, draft.returnDescription)]) : (draft.serviceSchedule.trips.some(t => t.direction === 'forward') ? draft.serviceSchedule.trips.filter(t => t.direction === 'forward') : [newServiceTrip('forward', draft.category, draft.forwardDescription)]) } } : {}) }, true) }}
              >
                <option value="bidirectional">Туда и обратно</option>
                <option value="oneway">В одну сторону</option>
                <option value="loop">Кольцевой</option>
              </select>
              <ChevronDown size={16} />
            </span>
          </label>
          <label>
            Машин на линии (1–{MAX_VEHICLES})
            <VehicleCountInput count={vehicleCount} onChange={(count) => onUpdate({ vehicleCount: count })} />
          </label>
          <label className="route-wide">Предприятие<input maxLength={120} value={draft.operator ?? ''} placeholder="Например, автобусный парк" onChange={(e) => onUpdate({ operator: e.target.value })} /></label>
          <label className="route-wide">Описание маршрута<textarea maxLength={1000} value={draft.description ?? ''} placeholder="Дополнительная информация" onChange={(e) => onUpdate({ description: e.target.value })} /></label>
        </div>
        <button className="open-generator" onClick={() => setGenerator(true)}>
          <span className="generator-icon">
            <Dices size={20} />
          </span>
          <span>
            <strong>Генератор «Магистраль»</strong>
            <small>
              {draft.category
                ? `${CATEGORIES[draft.category].label}${draft.category === 'suburban' || draft.category === 'night' || draft.category === 'aeroexpress' ? '' : ` · сектор ${draft.sector}`}`
                : 'Тип, сектор и свободный номер'}
            </small>
          </span>
          <ChevronDown size={17} className="generator-arrow" />
        </button>
        {n >= 2 && <IndependentTripEditor draft={draft} center={center} customStops={customStops} onUpdate={onUpdate} selectedId={selectedItineraryId} onSelect={onSelectItinerary} onFocus={onItineraryFocus} onPlatforms={onItineraryPlatforms} outsidePicking={outsidePicking} onPickOutside={onPickOutside} />}
        {!draft.itineraries && <>
        <ScheduleEditor draft={draft} onUpdate={onUpdate} />
        {direction === 'bidirectional' && <fieldset className="generator-section">
          <legend>Продолжение за картой</legend>
          <label><input type="checkbox" checked={!!draft.externalSection} onChange={(e) => onUpdate({ externalSection: e.target.checked ? { kind: 'terminal', name: '', minutes: 10 } : undefined, ...(!e.target.checked && draft.returnStopIds && n >= 2 ? changeReturnStops(draft, [stopIds[n - 1], ...returnIds.slice(1).filter((id) => id !== stopIds[n - 1])]) : {}) }, true)} /> Внешний участок после рейса туда</label>
          {draft.externalSection && <>
            <label className="trip-description-field">Вид продолжения
              <select value={draft.externalSection.kind} onChange={(e) => onUpdate({ externalSection: { ...draft.externalSection!, kind: e.target.value as 'terminal' | 'connection' } })}><option value="terminal">Именованная конечная за картой</option><option value="connection">Выезд и возвращение в разных местах</option></select>
            </label>
            <label className="trip-description-field">Название вне карты (необязательно)<input value={draft.externalSection.name} maxLength={120} onChange={(e) => onUpdate({ externalSection: { ...draft.externalSection!, name: e.target.value } })} /></label>
            <label className="trip-description-field">Время вне карты, минут<input type="number" min="1" max="1440" value={draft.externalSection.minutes} onChange={(e) => onUpdate({ externalSection: { ...draft.externalSection!, minutes: Number(e.target.value) } })} /></label>
            <p className="message">Машина исчезает после последней остановки туда и возвращается на первой остановке обратно через указанное время. Выберите остановки у границы карты; при необходимости создайте свои.</p>
          </>}
        </fieldset>}
        {direction === 'bidirectional' && n >= 2 && (
          <div className="direction-preview" role="group" aria-label="Предпросмотр направления">
            <span>Направление:</span>
            <button type="button" aria-pressed={!previewReturn} onClick={() => onPreviewDirection(false)}>Туда</button>
            <button type="button" aria-pressed={previewReturn} onClick={() => onPreviewDirection(true)}>Обратно</button>
          </div>
        )}
        {!previewReturn && <>
        {draft.serviceSchedule ? <TripEditor draft={draft} direction="forward" onUpdate={onUpdate} /> : <label className="trip-description-field">Описание рейса туда
          <input maxLength={120} value={draft.forwardDescription ?? ''} placeholder="Например, от Областной больницы" onChange={(e) => onUpdate({ forwardDescription: e.target.value })} />
        </label>}
        <div className="stop-heading">
          <h3 className="flex items-center gap-2">
            Остановки туда<span className="small-count">{n}</span>
          </h3>
          <div className="flex items-center gap-2.5">
            {n > 0 && (
              <button className="link-button" onClick={() => onUpdate(changeStops(draft, []), true)}>
                Очистить
              </button>
            )}
            <button
              className="new-route-stop"
              aria-label="Создать свою остановку"
              onClick={onCreateStop}
              disabled={busy}
            >
              <MapPinPlus size={16} />
              Своя
            </button>
          </div>
        </div>
        {incompatible ? (
          <div className="incompatible">
            <p>
              {tram
                ? 'Трамвай может ехать только по рельсам. Замените выбранные остановки на трамвайные.'
                : 'Здесь выбраны трамвайные остановки. Замените их на остановки у дороги.'}
            </p>
            <button className="secondary-button" onClick={onSnap}>
              Заменить ближайшими
            </button>
          </div>
        ) : (
          <StopSearch
            query={query}
            setQuery={setQuery}
            center={center}
            tram={tram}
            customStops={customStops}
            onChoose={onPick}
          >
            <div className="edit-list" style={{ '--line': meta.color, '--label': meta.textColor } as CSSProperties}>
              {stopIds.map((id, i) => (
                <Fragment key={id + i}>
                  <div className="edit-row">
                    <StopPositionInput position={i + 1} min={1} max={n} name={getStop(id).name} onMove={(target) => move(i, target - i - 1)} />
                    <button className="edit-name" title="Показать на карте" onClick={() => onFocus(i)}>
                      <span>
                        {getStop(id).name}
                        {isCustomStop(getStop(id)) && <small className="custom-stop-label">Своя</small>}
                      </span>
                    </button>
                    <button className="icon-button mini" title="Выше" disabled={!i} onClick={() => move(i, -1)}>
                      <ArrowUp size={15} />
                    </button>
                    <button className="icon-button mini" title="Ниже" disabled={i === n - 1} onClick={() => move(i, 1)}>
                      <ArrowDown size={15} />
                    </button>
                    <button
                      className="icon-button mini danger"
                      title="Удалить остановку"
                      onClick={() =>
                        onUpdate(
                          changeStops(
                            draft,
                            stopIds.filter((_, j) => j !== i)
                          ),
                          true
                        )
                      }
                    >
                      <X size={16} />
                    </button>
                  </div>
                  {hasAlternatives(id) && (
                    <>
                      <button
                        className="platform-edit"
                        title="Изменить платформу для этой остановки"
                        aria-label={`Изменить платформу остановки ${getStop(id).name}`}
                        onClick={() => onPlatforms(i)}
                      >
                        {(() => {
                          const manual = draft.platforms?.[i] ?? null
                          if (manual != null) return `${platformSummary(id, manual)} · изменить`
                          const actual = platformsAt(id).find((p) => p.node === geometry.platforms[i])
                          return actual
                            ? `Автовыбор · сейчас платформа ${actual.label} · изменить`
                            : 'Автовыбор платформы · изменить'
                        })()}
                        <ChevronDown size={13} />
                      </button>
                      {direction === 'bidirectional' && !draft.returnStopPlatforms && (
                        <div className="return-platform-note">
                          Обратно:{' '}
                          {draft.returnPlatforms?.[i] == null
                            ? 'автовыбор'
                            : platformSummary(id, draft.returnPlatforms[i]).toLowerCase()}{' '}
                          · меняется в том же окне
                        </div>
                      )}
                    </>
                  )}
                  {!!legs[i]?.length && (
                    <div className="edit-via">
                      <span className="truncate">Через: {legs[i].map((p) => p.roadName).join(', ')}</span>
                      <button title="Вернуть исходный путь" onClick={() => resetLeg(i)}>
                        <RotateCcw size={14} />
                        Сбросить
                      </button>
                    </div>
                  )}
                </Fragment>
              ))}
              {direction === 'loop' && n >= 3 && (
                <div className="loop-end">
                  <Circle size={12} />К начальной остановке
                </div>
              )}
            </div>
            <div className="builder-note">
              <MousePointer2 className="shrink-0 mt-0.5" size={17} />
              <span>
                {isPlaceholderNumber(number)
                  ? 'Номер 00 зарезервирован для ошибки. Сгенерируйте свободный номер или введите его вручную.'
                  : geometry.error ||
                    (n < 2 || (direction === 'loop' && n < 3)
                      ? tram
                        ? 'Выбирайте остановки по порядку. Линия пройдёт только по трамвайным путям.'
                        : direction === 'loop'
                          ? 'Выберите не менее трёх остановок для кольцевого маршрута.'
                          : n === 0
                            ? 'Нажимайте на остановки на карте в порядке движения транспорта. Платформа подберётся автоматически, потом её можно изменить под названием остановки.'
                            : 'Теперь выберите следующую остановку. По умолчанию включён автовыбор платформы.'
                      : tram
                        ? 'Перетащите линию, чтобы выбрать другую ветку путей. Платформу каждой остановки можно изменить в её строке.'
                        : 'Чтобы изменить путь, зажмите линию и перетащите её на нужную улицу. Платформу каждой остановки можно изменить в её строке.')}
              </span>
            </div>
            <div ref={listEnd} />
          </StopSearch>
        )}
        </>}
        {previewReturn && direction === 'bidirectional' && n >= 2 && (
          <section className="return-editor">
            {draft.serviceSchedule ? <TripEditor draft={draft} direction="backward" onUpdate={onUpdate} /> : <label className="trip-description-field">Описание рейса обратно
              <input maxLength={120} value={draft.returnDescription ?? ''} placeholder="Например, от Областной больницы" onChange={(e) => onUpdate({ returnDescription: e.target.value })} />
            </label>}
            <div className="stop-heading">
              <h3 className="flex items-center gap-2">Обратный рейс<span className="small-count">{returnIds.length}</span></h3>
              <div className="flex items-center gap-2">
                <button className="link-button" onClick={() => onUpdate({ returnStopIds: [returnIds[0], returnIds[returnIds.length - 1]], returnStopPlatforms: [returnChoices[0], returnChoices[returnChoices.length - 1]], returnLegs: [[]] }, true)}>Очистить</button>
                <button className="link-button" onClick={() => onUpdate({ returnStopIds: undefined, returnStopPlatforms: undefined, returnLegs: undefined }, true)}>Как туда</button>
                <button className="new-route-stop" aria-label="Создать свою остановку для обратного рейса" disabled={busy} onClick={onCreateStop}><MapPinPlus size={16} />Своя</button>
              </div>
            </div>
            <p className="message">{draft.externalSection ? 'Первая остановка обратно — место возвращения на карту; последняя совпадает с началом рейса туда.' : 'Добавляйте и убирайте промежуточные остановки. Конечные совпадают с прямым рейсом.'}</p>
            {draft.externalSection && <div><strong>Изменить место возвращения</strong><StopSearch query={entryQuery} setQuery={setEntryQuery} center={center} tram={tram} customStops={customStops} onChoose={(id) => { if (id !== returnIds[returnIds.length - 1]) { const ids = [id, ...returnIds.slice(1).filter((v) => v !== id)]; changeReturn(ids, ids.map(() => null)); setEntryQuery('') } }}><span className="message">Найдите остановку рядом с въездом. При необходимости создайте свою.</span></StopSearch></div>}
            {draft.returnStopIds && ((!draft.externalSection && returnIds[0] !== stopIds[n - 1]) || returnIds[returnIds.length - 1] !== stopIds[0])
              ? <p className="message" role="alert">Конечные изменились. Нажмите «Как туда» и настройте обратный рейс заново.</p>
              : returnGeometry?.error ? <p className="message" role="alert">Обратный рейс: {returnGeometry.error}</p> : null}
            {returnIncompatible ? <div className="incompatible"><p>Замените остановки на подходящие для выбранного транспорта.</p><button className="secondary-button" onClick={onReturnSnap}>Заменить ближайшими</button></div> :
            <StopSearch query={returnQuery} setQuery={setReturnQuery} center={center} tram={tram} customStops={customStops}
              onChoose={onPickReturn}>
              <div className="edit-list" style={{ '--line': meta.color, '--label': meta.textColor } as CSSProperties}>
                {returnIds.map((id, i, ids) => (
                  <Fragment key={id + i}>
                    <div className="edit-row">
                      <StopPositionInput position={i + 1} min={i === 0 || i === ids.length - 1 ? i + 1 : 2} max={i === 0 || i === ids.length - 1 ? i + 1 : ids.length - 1} name={getStop(id)?.name ?? 'Неизвестная остановка'} onMove={(target) => moveReturn(i, target - 1)} />
                      <button className="edit-name" title="Показать на карте" onClick={() => onReturnFocus(i)}><span>{getStop(id)?.name ?? 'Неизвестная остановка'}{getStop(id) && isCustomStop(getStop(id)) && <small className="custom-stop-label">Своя</small>}</span></button>
                      <button className="icon-button mini" title="Выше" disabled={i <= 1 || i === ids.length - 1} onClick={() => moveReturn(i, i - 1)}><ArrowUp size={15}/></button>
                      <button className="icon-button mini" title="Ниже" disabled={i === 0 || i >= ids.length - 2} onClick={() => moveReturn(i, i + 1)}><ArrowDown size={15}/></button>
                      <button className="icon-button mini danger" title="Удалить остановку" disabled={i === 0 || i === ids.length - 1} onClick={() => changeReturn(ids.filter((_, j) => j !== i), returnChoices.filter((_, j) => j !== i))}><X size={16}/></button>
                    </div>
                    {hasAlternatives(id) && <button className="platform-edit" title="Изменить платформу для этой остановки" onClick={() => onReturnPlatforms(i)}>{returnChoices[i] == null ? 'Автовыбор платформы · изменить' : `${platformSummary(id, returnChoices[i])} · изменить`}<ChevronDown size={13}/></button>}
                    {!!returnLegs[i]?.length && <div className="edit-via"><span className="truncate">Через: {returnLegs[i].map((p) => p.roadName).join(', ')}</span><button title="Вернуть исходный путь" onClick={() => resetReturnLeg(i)}><RotateCcw size={14}/>Сбросить</button></div>}
                  </Fragment>
                ))}
              </div>
              <div className="builder-note"><MousePointer2 className="shrink-0 mt-0.5" size={17}/><span>Выбирайте остановки на карте или через поиск. Перетащите линию, чтобы изменить обратный путь.</span></div>
            </StopSearch>}
          </section>
        )}
        </>}
      </div>
      <div className="panel-footer divided">
        {valid && (
          <div className="route-totals">
            <span>{formatDistance(shownGeometry.length)}</span>
            <span>{minutes(trip.duration - trip.dwell)} в пути</span>
          </div>
        )}
        <button disabled={!valid} className="primary-button" onClick={onSave}>
          {editing ? <Check size={21} /> : <Play fill="currentColor" size={17} />}
          {busy ? 'Перестраиваем путь…' : editing ? 'Сохранить изменения' : 'Запустить маршрут'}
        </button>
      </div>
    </>
  )
}

export const MemoRouteBuilderPanel = memo(RouteBuilderPanel)
