import { useState } from 'react'
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, CircleAlert, Dices, Palette } from 'lucide-react'
import type { RouteCategory, RouteDraft, TransitRoute } from '../types/transit'
import { NUMBERING_SOURCE, SECTORS } from '../data/magistral'
import { CATEGORIES, ROUTE_COLORS, routeAppearance } from '../utils/routeAppearance'
import { generateNumber, routeRegistry, type GeneratedNumber } from '../utils/numberGenerator'
import { RouteBadge } from './TransportIcons'
import { defaultHours, newServiceSchedule } from '../utils/scheduledService'

export function RouteNumberGenerator({
  draft,
  routes,
  editingId,
  onUpdate,
  onBack,
}: {
  draft: RouteDraft
  routes: TransitRoute[]
  editingId?: string
  onUpdate: (change: Partial<RouteDraft>, undoable?: boolean) => void
  onBack: () => void
}) {
  const [category, setCategory] = useState<RouteCategory>(draft.category || 'local')
  const [sector, setSector] = useState(draft.sector || 1)
  const [color, setColor] = useState(draft.routeColor || ROUTE_COLORS[0])
  const [result, setResult] = useState<GeneratedNumber>()
  const [attempt, setAttempt] = useState(0)
  const selected = SECTORS[sector - 1],
    settings = CATEGORIES[category]
  const short = category === 'express' || category === 'magistral'
  const preview = routeAppearance({ ...draft, category, routeColor: color })
  const reset = () => setResult(undefined)
  function generate() {
    const next = generateNumber(
      category,
      sector,
      routes.map((r) => r.data),
      editingId
    )
    setResult(next)
    setAttempt((n) => n + 1)
    const oldDefaults = defaultHours(draft.category), hours = defaultHours(category)
    const serviceSchedule = draft.serviceSchedule ? { ...draft.serviceSchedule, trips: draft.serviceSchedule.trips.map(t => t.start === oldDefaults.start && t.end === oldDefaults.end ? { ...t, ...hours } : t) } : newServiceSchedule(draft.direction === 'bidirectional', category, draft.forwardDescription, draft.returnDescription)
    const itineraries = draft.itineraries?.map(t => t.start === oldDefaults.start && t.end === oldDefaults.end ? { ...t, ...hours } : t)
    onUpdate({ category, sector, routeColor: color, number: next.number, serviceSchedule, itineraries, ...(category === 'aeroexpress' ? { type: 'bus' as const, operator: 'Аэроэкспресс' } : {}) }, true)
  }
  return (
    <>
      <div className="panel-head generator-heading">
        <button className="icon-button" title="К настройкам маршрута" onClick={onBack}>
          <ArrowLeft size={21} />
        </button>
        <div>
          <h2>Генератор номера</h2>
          <p className="subtle">Москва · «Магистраль» и пригород</p>
        </div>
      </div>
      <div className="scroll-body px-panel generator-body">
        <fieldset className="generator-section">
          <legend>
            <span>1</span>Тип маршрута
          </legend>
          {(Object.entries(CATEGORIES) as [RouteCategory, typeof settings][]).map(([id, item]) => (
            <label className="category-option" key={id}>
              <input
                type="radio"
                name="route-category"
                value={id}
                checked={category === id}
                onChange={() => {
                  setCategory(id)
                  reset()
                }}
              />
              <span className="category-dot" style={{ background: item.color || color }} />
              <span>
                <strong>{item.label}</strong>
                <small>{item.description}</small>
              </span>
              <span className="category-prefix">{item.prefix || '123'}</span>
            </label>
          ))}
        </fieldset>
        {short && (
          <div className="route-palette" role="group" aria-label="Индивидуальный цвет маршрута">
            <span>
              <Palette size={16} />
              Цвет линии
            </span>
            <div>
              {ROUTE_COLORS.map((value) => (
                <button
                  key={value}
                  style={{ background: value }}
                  aria-label={`Цвет ${value}`}
                  aria-pressed={color === value}
                  onClick={() => {
                    setColor(value)
                    reset()
                  }}
                >
                  {color === value && <Check size={17} />}
                </button>
              ))}
            </div>
          </div>
        )}
        {category !== 'suburban' && category !== 'night' && category !== 'aeroexpress' ? <fieldset className="generator-section">
          <legend>
            <span>2</span>Сектор Москвы
          </legend>
          <label className="select-field sector-select">
            <select
              aria-label="Сектор Москвы"
              value={sector}
              onChange={(e) => {
                setSector(+e.target.value)
                reset()
              }}
            >
              {SECTORS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} · {s.title}
                </option>
              ))}
            </select>
            <ChevronDown size={17} />
          </label>
          <p className="sector-roads">{selected.roads}</p>
          <div className="number-formula">
            <span>{settings.prefix}</span>
            <strong>{sector}</strong>
            <span>{short ? 'Х' : 'ХХ'}</span>
            <small>{short ? '1 случайная цифра' : '2 случайные цифры'}</small>
          </div>
          <p className="generator-note">
            Секторы нумерации не совпадают с административными районами. Однозначные м1–м9 зарезервированы для диаметров
            и здесь не генерируются.
          </p>
        </fieldset> : category === 'aeroexpress' ? <fieldset className="generator-section"><legend><span>2</span>Экспресс-автобусы</legend><p className="generator-note">Предлагаются реальные номера 1185 (Домодедовская — аэропорт Домодедово), 1195 (Ховрино — Шереметьево B/C) и 1195D (Ховрино — Шереметьево D). Остановки и путь нужно задать самостоятельно; актуальность проверяйте у перевозчика.</p><a className="generator-source" href="https://www.svo.aero/ru/htgt/to-moscow/express-bus-to-moscow" target="_blank" rel="noreferrer">Экспресс-автобусы в Шереметьево <ArrowUpRight size={15}/></a></fieldset> : category === 'night' ? <fieldset className="generator-section"><legend><span>2</span>Ночной маршрут</legend>
          <p className="generator-note">Генератор предлагает номер от н1 до н99. Это условный диапазон приложения, а не официальное присвоение; секторы «Магистрали» не применяются. Категория не задаёт часы работы автоматически: их можно настроить в расписании маршрута.</p>
          <a className="generator-source" href="https://transport.mos.ru/transport/marshruty/nightroute" target="_blank" rel="noreferrer">Ночные маршруты Москвы <ArrowUpRight size={15}/></a>
        </fieldset> : <fieldset className="generator-section"><legend><span>2</span>Москва — область</legend>
          <p className="generator-note">Пригородные маршруты связывают Москву с Московской областью. Для проекта «Москва — область» используются номера тысячной серии. Здесь случайно предлагается номер от 1000 до 1999; сектор «Магистрали» не применяется.</p>
          <a className="generator-source" href="https://www.mos.ru/news/item/166889073/" target="_blank" rel="noreferrer">Примеры маршрутов на mos.ru <ArrowUpRight size={15}/></a>
        </fieldset>}
        <fieldset className="generator-section result-section">
          <legend>
            <span>3</span>Результат
          </legend>
          {result ? (
            <div
              key={attempt}
              className={`generator-result ${result.status}`}
              role={result.status === 'conflict' ? 'alert' : 'status'}
            >
              <div className="result-top">
                <RouteBadge
                  type={draft.type}
                  number={result.number}
                  color={preview.color}
                  textColor={preview.textColor}
                />
                <strong>{result.status === 'success' ? 'Номер свободен' : 'Номер занят'}</strong>
                {result.status === 'success' ? <Check size={20} /> : <CircleAlert size={20} />}
              </div>
              <p>
                {result.status === 'success'
                  ? `Номер ${result.number} установлен в настройках маршрута.`
                  : `Выпал ${result.candidate}. Конфликт: ${result.conflicts.slice(0, 5).join(', ')}${result.conflicts.length > 5 ? ' и другие' : ''}. Номер сброшен в ${result.number}.`}
              </p>
              {result.status === 'conflict' && (
                <small>Попытка завершена. Автоматического перебора нет. Маршрут с 00 нельзя запустить.</small>
              )}
            </div>
          ) : (
            <p className="generator-note">
              Одна попытка, один случайный номер. Если цифровая часть занята, результат — {settings.prefix}00.
            </p>
          )}
          <button className="secondary-button generate-button" onClick={generate}>
            <Dices size={19} />
            {result ? 'Новая попытка' : 'Сгенерировать номер'}
          </button>
        </fieldset>
        <p className="registry-note">
          Проверяются цифровые части номеров всех видов транспорта в ваших маршрутах и в локальном справочнике OSM:{' '}
          {routeRegistry.numbers.length} номеров, снимок {routeRegistry.date}. Это не онлайн-реестр: более поздние
          изменения в него не входят; справочник пригородных маршрутов неполон, реальную доступность номера нужно проверить отдельно.
        </p>
        <a className="generator-source" href={NUMBERING_SOURCE} target="_blank" rel="noreferrer">
          Правила и схема секторов
          <ArrowUpRight size={15} />
        </a>
      </div>
      <div className="panel-footer divided">
        <button className={result?.status === 'success' ? 'primary-button' : 'secondary-button'} onClick={onBack}>
          {result?.status === 'success' && <Check size={19} />}К настройкам маршрута
        </button>
      </div>
    </>
  )
}
