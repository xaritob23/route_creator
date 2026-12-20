import { memo, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowUpRight, Check, MapPin, Navigation2 } from 'lucide-react'
import { getStop, unproject } from '../data/cityMapData'
import { platformsAt, type Platform } from '../utils/platforms'
import { formatDistance } from '../utils/simulation'
import { distance } from '../utils/routingEngine'
import type { RouteDraft } from '../types/transit'

export type PlatformRequest = { stopId: string; index?: number; returnOnly?: boolean; itineraryId?: string; append?: boolean; initialPlatform?: number }

export function PlatformPicker({
  request,
  draft,
  preview,
  onPreview,
  onApply,
  onCancel,
}: {
  request: PlatformRequest
  draft: RouteDraft
  preview?: Platform
  onPreview: (p?: Platform) => void
  onApply: (id: string, forward: number | null, backward: number | null) => void
  onCancel: () => void
}) {
  const index = request.index
  const origin = getStop(request.stopId)
  const options = useMemo(() => platformsAt(request.stopId), [request.stopId])
  const [stopId, setStopId] = useState(request.stopId)
  const [forward, setForward] = useState<number | null>(index == null ? (request.initialPlatform ?? null) : request.returnOnly ? (draft.returnStopPlatforms?.[index] ?? null) : (draft.platforms?.[index] ?? null))
  const [backward, setBackward] = useState<number | null>(() => {
    if (index == null) return null
    const returnIds = draft.returnStopIds ?? [...draft.stopIds].reverse()
    const returnIndex = returnIds.indexOf(request.stopId)
    return draft.returnStopPlatforms && returnIndex >= 0
      ? draft.returnStopPlatforms[returnIndex] ?? null
      : draft.returnPlatforms?.[index] ?? null
  })
  const [tab, setTab] = useState<'forward' | 'backward'>('forward')
  const selected = tab === 'forward' ? forward : backward
  const sameStop = options
  useEffect(() => {
    if (!preview) return
    if (tab === 'forward') {
      setForward(preview.node)
      if (preview.stopId !== stopId) {
        setStopId(preview.stopId)
        setBackward(null)
      }
    } else setBackward(preview.node)
  }, [preview?.node, preview?.stopId])
  function choose(p?: Platform) {
    if (!p && tab === 'forward') setStopId(request.stopId)
    if (p && tab === 'forward' && p.stopId !== stopId) {
      setStopId(p.stopId)
      setBackward(null)
    }
    if (tab === 'forward') setForward(p?.node ?? null)
    else setBackward(p?.node ?? null)
    onPreview(p)
  }
  const pick = options.find((p) => p.stopId === stopId && p.node === selected)
  return (
    <>
      <div className="panel-head">
        <button className="icon-button" title="Назад к маршруту" onClick={onCancel}>
          <ArrowLeft size={21} />
        </button>
        <h2>Выбор платформы</h2>
      </div>
      <div className="scroll-body px-panel platform-picker">
        <h3>{origin.name}</h3>
        <p className="subtle">
          {request.append ? 'Выберите платформу для повторного посещения остановки. Можно также использовать автовыбор.' : 'По умолчанию включён автовыбор. Можно оставить его или вручную указать сторону улицы и конкретную платформу — изменить это можно в любой момент.'}
        </p>
        {draft.direction === 'bidirectional' && !request.returnOnly && (
          <div className="platform-tabs" role="tablist" aria-label="Направление платформы">
            <button
              role="tab"
              aria-selected={tab === 'forward'}
              onClick={() => {
                setTab('forward')
                onPreview(options.find((p) => p.stopId === stopId && p.node === forward))
              }}
            >
              Туда
            </button>
            <button
              role="tab"
              aria-selected={tab === 'backward'}
              onClick={() => {
                setTab('backward')
                onPreview(options.find((p) => p.stopId === stopId && p.node === backward))
              }}
            >
              Обратно
            </button>
          </div>
        )}
        <label className="platform-option auto-platform">
          <input type="radio" name="platform-choice" checked={selected == null} onChange={() => choose()} />
          <span>
            <strong>Автовыбор</strong>
            <small>Включён по умолчанию: подходящая платформа по ходу маршрута</small>
          </span>
        </label>
        <p className="platform-count">{sameStop.length} вариантов с этим названием</p>
        {sameStop.map((p) => (
          <label key={`${p.stopId}:${p.node}`} className={`platform-option ${selected === p.node && stopId === p.stopId ? 'active' : ''}`}>
            <input type="radio" name="platform-choice" checked={selected === p.node && stopId === p.stopId} onChange={() => choose(p)} />
            <span className="platform-letter">{p.label}</span>
            <span className="min-w-0">
              <strong>{p.direction}</strong>
              <small>{p.street}</small>
              <small>
                {formatDistance(distance(origin, p))} от выбранной точки · {unproject(p).lat.toFixed(5)},{' '}
                {unproject(p).lon.toFixed(5)}
              </small>
            </span>
            <Navigation2 size={16} className="muted" style={{ transform: `rotate(${p.angle + Math.PI / 4}rad)` }} />
          </label>
        ))}
        <p className="generator-note">
          Позиции платформ взяты из OSM. Цифры — условные метки для выбора, не официальные номера. Прямое и обратное
          направления сохраняются отдельно.
        </p>
      </div>
      <div className="panel-footer divided">
        {pick && (
          <button className="show-platform" onClick={() => onPreview(pick)}>
            <MapPin size={16} />
            Показать платформу {pick.label}
            <ArrowUpRight size={15} />
          </button>
        )}
        <button className="primary-button" onClick={() => onApply(stopId, forward, backward)}>
          <Check size={20} />
          {index == null
            ? selected == null
              ? 'Добавить с автовыбором'
              : 'Добавить остановку'
            : selected == null
              ? 'Оставить автовыбор'
              : 'Сохранить платформу'}
        </button>
      </div>
    </>
  )
}

export const MemoPlatformPicker = memo(PlatformPicker)
