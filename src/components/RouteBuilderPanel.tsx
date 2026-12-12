import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Circle,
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
  TRANSPORT_ORDER,
  type Direction,
  type Geometry,
  type Point,
  type RouteDraft,
} from '../types/transit'
import { changeStops } from '../utils/routingEngine'
import { formatDistance, minutes, schedule } from '../utils/simulation'
import { StopSearch } from './Search'
import { TransportGlyph } from './TransportIcons'

interface BuilderProps {
  editing: boolean
  draft: RouteDraft
  center: Point
  geometry: Geometry
  canUndo: boolean
  onUpdate: (change: Partial<RouteDraft>, undoable?: boolean) => void
  onPick: (id: string) => void
  onSnap: () => void
  onFocus: (id: string) => void
  onSave: () => void
  onUndo: () => void
  onCancel: () => void
}

export function RouteBuilderPanel({
  editing,
  draft,
  center,
  geometry,
  canUndo,
  onUpdate,
  onPick,
  onSnap,
  onFocus,
  onSave,
  onUndo,
  onCancel,
}: BuilderProps) {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const listEnd = useRef<HTMLDivElement>(null)
  const { stopIds, direction, number, vehicleCount, legs, type } = draft
  const meta = TRANSPORT_META[type],
    n = stopIds.length,
    tram = type === 'tram'
  const incompatible = stopIds.some((id) => getStop(id).hasTram !== tram)
  const valid = !geometry.error && n >= 2 && geometry.length > 0 && (direction !== 'loop' || n >= 3)
  const trip = schedule(geometry, type)
  const move = (index: number, amount: number) => {
    const ids = [...stopIds]
    ids.splice(index + amount, 0, ...ids.splice(index, 1))
    onUpdate(changeStops(draft, ids), true)
  }
  const resetLeg = (i: number) => onUpdate({ legs: legs.map((l, j) => (i === j ? [] : l)) }, true)
  useEffect(() => {
    if (n > 0) listEnd.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [n])
  useEffect(() => setQuery(''), [type])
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
                  onUpdate({ type: t, legs }, true)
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
              maxLength={6}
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
                onChange={(e) => onUpdate(changeStops(draft, stopIds, e.target.value as Direction), true)}
              >
                <option value="bidirectional">Туда и обратно</option>
                <option value="oneway">В одну сторону</option>
                <option value="loop">Кольцевой</option>
              </select>
              <ChevronDown size={16} />
            </span>
          </label>
          <label>
            Машин на линии
            <span className="select-field">
              <select value={vehicleCount} onChange={(e) => onUpdate({ vehicleCount: +e.target.value })}>
                {Array.from({ length: 8 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}
                  </option>
                ))}
              </select>
              <ChevronDown size={16} />
            </span>
          </label>
        </div>
        <div className="stop-heading">
          <h3 className="flex items-center gap-2">
            Остановки<span className="small-count">{n}</span>
          </h3>
          {n > 0 && (
            <button className="link-button" onClick={() => onUpdate(changeStops(draft, []), true)}>
              Очистить
            </button>
          )}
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
          <StopSearch query={query} setQuery={setQuery} center={center} tram={tram} onChoose={onPick}>
            <div className="edit-list" style={{ '--line': meta.color, '--label': meta.textColor } as CSSProperties}>
              {stopIds.map((id, i) => (
                <Fragment key={id + i}>
                  <div className="edit-row">
                    <button className="edit-name" title="Показать на карте" onClick={() => onFocus(id)}>
                      <span className="edit-index">{i + 1}</span>
                      <span>{getStop(id).name}</span>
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
                {geometry.error ||
                  (n < 2 || (direction === 'loop' && n < 3)
                    ? tram
                      ? 'Выбирайте остановки по порядку. Линия пройдёт только по трамвайным путям.'
                      : direction === 'loop'
                        ? 'Выберите не менее трёх остановок для кольцевого маршрута.'
                        : n === 0
                          ? 'Нажимайте на остановки на карте в порядке движения транспорта.'
                          : 'Теперь выберите следующую остановку.'
                    : tram
                      ? 'Перетащите линию, чтобы выбрать другую ветку путей.'
                      : 'Чтобы изменить путь, зажмите линию и перетащите её на нужную улицу.')}
              </span>
            </div>
            <div ref={listEnd} />
          </StopSearch>
        )}
      </div>
      <div className="panel-footer divided">
        {valid && (
          <div className="route-totals">
            <span>{formatDistance(geometry.length)}</span>
            <span>{minutes(trip.duration - trip.dwell)} в пути</span>
          </div>
        )}
        <button disabled={!valid} className="primary-button" onClick={onSave}>
          {editing ? <Check size={21} /> : <Play fill="currentColor" size={17} />}
          {editing ? 'Сохранить изменения' : 'Запустить маршрут'}
        </button>
      </div>
    </>
  )
}
