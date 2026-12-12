import {
  ChevronDown,
  CircleHelp,
  Expand,
  Layers3,
  LocateFixed,
  MapPin,
  MapPinPlus,
  Minus,
  MousePointer2,
  Move,
  Navigation,
  Pause,
  Play,
  Plus,
  Route,
  TrainTrack,
  TramFront,
  Type,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { TRANSPORT_META, TRANSPORT_ORDER, type Layers, type View } from '../types/transit'
import { maxZoom, minZoom } from '../map/useCamera'
import { formatDistance } from '../utils/simulation'
import { TransportGlyph } from './TransportIcons'

interface ControlsProps {
  layers: Layers
  onLayers: (next: Layers) => void
  speed: number
  paused: boolean
  onPause: () => void
  onSpeed: (n: number) => void
  isTram: boolean
  building: boolean
  view: View
  onZoom: (n: number) => void
  onLocate: () => void
  locating: boolean
  onReset: () => void
  hasRoute: boolean
  onHelp: () => void
  creatingStop: boolean
  onCreateStop: () => void
  createStopDisabled: boolean
}

const options = [
  ['stops', 'Остановки', MapPin],
  ['routes', 'Линии маршрутов', Route],
  ['rails', 'Трамвайные пути', TrainTrack],
  ['names', 'Названия остановок', Type],
  ['numbers', 'Номера маршрутов', Route],
  ['metro', 'Станции метро', TramFront],
] as const

export function MapControls({
  layers,
  onLayers,
  speed,
  paused,
  onPause,
  onSpeed,
  isTram,
  building,
  view,
  onZoom,
  onLocate,
  locating,
  onReset,
  hasRoute,
  onHelp,
  creatingStop,
  onCreateStop,
  createStopDisabled,
}: ControlsProps) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        e.stopPropagation()
      }
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  const scale = [2000, 1000, 500, 300, 200, 100, 50, 25, 10].find((m) => m * view.zoom <= 105) || 10
  return (
    <>
      <div className="toolbar">
        <div className="map-control speed-bar" role="group" aria-label="Управление симуляцией">
          <button className="play-control" title={paused ? 'Продолжить движение' : 'Пауза'} onClick={onPause}>
            {paused ? (
              <Play size={17} strokeWidth={2.5} fill="currentColor" />
            ) : (
              <Pause size={17} strokeWidth={3} fill="currentColor" />
            )}
          </button>
          <span className="separator" />
          {[0.5, 1, 2, 5].map((n) => (
            <button
              key={n}
              className="speed"
              aria-pressed={speed === n}
              onClick={() => onSpeed(n)}
              title={
                n === 1 ? 'Обычная скорость' : n < 1 ? 'Вдвое медленнее' : `Ускорить в ${n} ${n === 2 ? 'раза' : 'раз'}`
              }
            >
              {String(n).replace('.', ',')}×
            </button>
          ))}
        </div>
        <button
          className="map-control create-stop-control"
          aria-label="Создать остановку"
          title="Создать остановку"
          aria-pressed={creatingStop}
          disabled={createStopDisabled}
          onClick={onCreateStop}
        >
          <MapPinPlus size={20} strokeWidth={2} />
          <span>Создать остановку</span>
        </button>
        <div className="relative" ref={wrap}>
          <button
            className="map-control layers-button"
            title="Слои карты"
            aria-expanded={open}
            onClick={() => setOpen((x) => !x)}
          >
            <Layers3 size={21} strokeWidth={2.05} />
            <span>Слои</span>
            <ChevronDown className="layer-arrow" size={15} strokeWidth={2.2} />
          </button>
          {open && (
            <div className="map-control layers-menu">
              {options.map(([key, name, Icon]) => {
                const fixed = (key === 'stops' && building) || (key === 'rails' && isTram)
                return (
                  <button
                    key={key}
                    role="switch"
                    aria-checked={fixed || layers[key]}
                    disabled={fixed}
                    onClick={() => onLayers({ ...layers, [key]: !layers[key] })}
                  >
                    <Icon size={18} className="muted" />
                    <span>{name}</span>
                    <span className="switch" />
                  </button>
                )
              })}
              {building && <p>Остановки {isTram ? 'и пути ' : ''}показаны для построения маршрута.</p>}
              {layers.names && !building && view.zoom < 0.46 && <p>Названия остановок видны при приближении.</p>}
            </div>
          )}
        </div>
      </div>
      <div className="map-navigation">
        <div className="map-control zoom-buttons">
          <button onClick={() => onZoom(1.5)} title="Приблизить" disabled={view.zoom >= maxZoom}>
            <Plus size={23} />
          </button>
          <button onClick={() => onZoom(1 / 1.5)} title="Отдалить" disabled={view.zoom <= minZoom(view)}>
            <Minus size={23} />
          </button>
        </div>
        <button className="map-control" title="Моё местоположение" onClick={onLocate} disabled={locating}>
          {locating ? (
            <LocateFixed className="animate-spin" size={21} />
          ) : (
            <Navigation size={21} fill="currentColor" strokeWidth={1.5} />
          )}
        </button>
        <button
          className="map-control"
          title={hasRoute ? 'Показать весь маршрут' : 'К центру карты'}
          onClick={onReset}
        >
          <Expand size={21} />
        </button>
      </div>
      <button className="map-control compact-help" title="Как это работает" onClick={onHelp}>
        <CircleHelp size={21} />
      </button>
      <div className="map-caption">
        <span className="map-scale" style={{ width: scale * view.zoom }}>
          {formatDistance(scale)}
        </span>
        <a target="_blank" rel="noreferrer" href="https://www.openstreetmap.org/copyright">
          © OpenStreetMap contributors
        </a>
      </div>
    </>
  )
}

export function Help({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      className="help-dialog"
      ref={dialog}
      onCancel={close}
      aria-label="Как это работает"
      onClick={(e) => {
        if (e.currentTarget === e.target) close()
      }}
    >
      <div className="help-content">
        <div className="flex items-center justify-between gap-3">
          <h2>Как это работает</h2>
          <button className="icon-button" title="Закрыть" onClick={close}>
            <X size={22} />
          </button>
        </div>
        <div className="help-step">
          <Route />
          <div>
            <h3>Создайте маршрут</h3>
            <p>Выберите вид транспорта, номер и количество машин. Для трамвая доступны только остановки на рельсах.</p>
          </div>
        </div>
        <div className="help-step">
          <MousePointer2 />
          <div>
            <h3>Отметьте остановки</h3>
            <p>
              Нажимайте на значки остановок по порядку или найдите нужную в поиске. Приблизьте карту, чтобы увидеть
              больше остановок. Чтобы добавить свою, нажмите «Создать остановку». Обычная остановка привязывается к
              дороге, трамвайная только к рельсам. При необходимости платформу можно изменить в редакторе маршрута.
            </p>
          </div>
        </div>
        <div className="help-step">
          <Move />
          <div>
            <h3>Измените путь</h3>
            <p>Зажмите линию и перетяните на нужную дорогу. Нажмите на белую точку, чтобы убрать её.</p>
          </div>
        </div>
        <div className="help-step">
          <Play />
          <div>
            <h3>Запустите транспорт</h3>
            <p>
              Нажмите на машину, чтобы следить за ней, или на остановку для прогноза. Это симуляция, а не данные
              перевозчиков.
            </p>
          </div>
        </div>
        <p className="help-info mt-4">
          В настройках маршрута доступен генератор «Магистраль»: категория, один из девяти секторов Москвы и случайный
          номер. Цифровая часть проверяется без учёта букв. Если она занята, генерация заканчивается номером 00.
        </p>
        <div className="legend">
          {TRANSPORT_ORDER.map((t) => (
            <span key={t}>
              <span style={{ color: TRANSPORT_META[t].color }}>
                <TransportGlyph type={t} size={17} />
              </span>
              {TRANSPORT_META[t].label}
            </span>
          ))}
        </div>
        <p className="help-info">
          Маршруты сохраняются в этом браузере. Подложка и дорожная сеть:{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            OpenStreetMap, ODbL
          </a>
          . Доступна карта в пределах загруженного фрагмента; другие области можно подготовить в разделе «Города и карты».
        </p>
        <button className="primary-button mt-5" onClick={close}>
          Понятно
        </button>
      </div>
    </dialog>
  )
}
