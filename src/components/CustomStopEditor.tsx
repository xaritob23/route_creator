import { ArrowLeft, Check, Crosshair, MapPin, MapPinPlus, TrainTrack } from 'lucide-react'
import type { CSSProperties } from 'react'
import type { Point, StopAttachment, ViaPoint } from '../types/transit'
import { TransportGlyph } from './TransportIcons'

export interface CustomStopForm {
  id?: string
  name: string
  hasTram: boolean
  position?: StopAttachment
  clicked?: Point
}

export function CustomStopEditor({
  form,
  point,
  locked,
  inRoute,
  compatible,
  onChange,
  onCancel,
  onSave,
}: {
  form: CustomStopForm
  point?: ViaPoint
  locked: boolean
  inRoute: boolean
  compatible: boolean
  onChange: (change: Partial<CustomStopForm>) => void
  onCancel: () => void
  onSave: () => void
}) {
  const tram = form.hasTram
  const invalid = !!form.clicked && !point
  const locationText = locked ? 'Положение закреплено' : point ? 'Место выбрано' : 'Отметьте место на карте'
  return (
    <>
      <div className="panel-head">
        <button className="icon-button" title="Назад" aria-label="Закрыть редактор остановки" onClick={onCancel}>
          <ArrowLeft size={21} />
        </button>
        <h2>{form.id ? 'Изменить остановку' : 'Новая остановка'}</h2>
      </div>
      <div
        className="scroll-body px-panel custom-stop-editor"
        style={{ '--stop-accent': tram ? '#cd493b' : '#2166c7' } as CSSProperties}
      >
        <div className="stop-editor-types" role="group" aria-label="Тип остановки">
          {([false, true] as const).map((rail) => (
            <button
              key={String(rail)}
              className={`stop-editor-type ${rail ? 'tram' : ''}`}
              aria-pressed={tram === rail}
              disabled={locked && tram !== rail}
              onClick={() => onChange({ hasTram: rail })}
            >
              <span className="stop-symbol">
                <TransportGlyph type={rail ? 'tram' : 'bus'} size={19} />
              </span>
              <span>
                <strong>{rail ? 'Трамвайная' : 'Обычная'}</strong>
                <small>{rail ? 'На рельсах' : 'На дороге'}</small>
              </span>
            </button>
          ))}
        </div>
        <label className="stop-editor-name">
          Название
          <input
            value={form.name}
            onChange={(e) => onChange({ name: e.target.value })}
            maxLength={70}
            placeholder="Например, Сиреневый сквер"
            autoComplete="off"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                onCancel()
              }
              if (e.key === 'Enter' && point && form.name.trim()) onSave()
            }}
          />
        </label>
        <div className={`stop-place-status ${invalid ? 'invalid' : ''}`} aria-live="polite">
          <span className="stop-place-icon">
            {invalid ? (
              <Crosshair size={21} />
            ) : point ? (
              <Check size={21} />
            ) : tram ? (
              <TrainTrack size={21} />
            ) : (
              <MapPin size={21} />
            )}
          </span>
          <div>
            <strong>{invalid ? (tram ? 'Рядом нет трамвайных путей' : 'Рядом нет дороги') : locationText}</strong>
            <p>
              {invalid
                ? tram
                  ? 'Нажмите ближе к подсвеченным рельсам.'
                  : 'Нажмите ближе к проезжей части.'
                : point
                  ? point.roadName
                  : tram
                    ? 'Нажмите на подсвеченные рельсы. Точка привяжется к ближайшему пути.'
                    : 'Нажмите на дорогу. Точка привяжется к проезжей части.'}
            </p>
            {point && !locked && <small>Чтобы переместить точку, нажмите на карте ещё раз.</small>}
          </div>
        </div>
        {locked ? (
          <p className="stop-editor-note">
            Остановка уже используется в маршруте. Можно изменить название, но не тип и место.
          </p>
        ) : inRoute && !compatible ? (
          <p className="stop-editor-note">
            Остановка сохранится в списке ваших остановок, но не будет добавлена в маршрут другого типа.
          </p>
        ) : (
          !form.id && (
            <p className="stop-editor-note">
              Свои остановки сохраняются в этом браузере и не изменяют карту OpenStreetMap.
            </p>
          )
        )}
      </div>
      <div className="panel-footer divided">
        <button className="primary-button" disabled={!point || !form.name.trim()} onClick={onSave}>
          {form.id ? <Check size={20} /> : <MapPinPlus size={20} />}
          {form.id
            ? 'Сохранить изменения'
            : inRoute && compatible
              ? 'Сохранить и добавить в маршрут'
              : 'Сохранить остановку'}
        </button>
      </div>
    </>
  )
}
