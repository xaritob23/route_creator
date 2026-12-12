import type { RouteDraft, ServiceSchedule, ServiceTrip } from '../types/transit'
import { newServiceSchedule, newServiceTrip, validSchedule } from '../utils/scheduledService'
import { TRANSPORT_META } from '../types/transit'

export function TripEditor({ draft, direction, onUpdate }: { draft: RouteDraft; direction: ServiceTrip['direction']; onUpdate: (change: Partial<RouteDraft>, undoable?: boolean) => void }) {
  const schedule = draft.serviceSchedule
  if (!schedule) return null
  const trips = schedule.trips.filter(t => t.direction === direction)
  const set = (trips: ServiceTrip[]) => onUpdate({ serviceSchedule: { ...schedule, trips } })
  return <div className="compact-trips">
    <div className="compact-row"><strong>Рейсы {direction === 'forward' ? 'туда' : 'обратно'}</strong><button type="button" className="link-button" onClick={() => set([...schedule.trips, newServiceTrip(direction, draft.category)])}>+ Рейс</button></div>
    {trips.map((trip, i) => <div className="compact-row" key={trip.id}>
      <span className="trip-index">{i + 1}</span>
      <input aria-label={`Описание рейса ${direction === 'forward' ? 'туда' : 'обратно'} ${i + 1}`} value={trip.description} placeholder="Например, от Областной больницы" maxLength={120} onChange={e => set(schedule.trips.map(t => t.id === trip.id ? { ...t, description: e.target.value } : t))} />
      <button type="button" className="icon-button mini danger" title="Удалить рейс" disabled={schedule.trips.length <= 1} onClick={() => set(schedule.trips.filter(t => t.id !== trip.id))}>×</button>
    </div>)}
  </div>
}

export function ScheduleEditor({ draft, onUpdate }: { draft: RouteDraft; onUpdate: (change: Partial<RouteDraft>, undoable?: boolean) => void }) {
  const schedule = draft.serviceSchedule
  const set = (next: ServiceSchedule) => onUpdate({ serviceSchedule: next })
  return <details className="compact-panel">
    <summary><strong>Расписание</strong><span>{schedule ? `${schedule.trips.length} рейсов` : 'Выключено'} · настроить</span></summary>
    <div className="compact-panel-body">
      <label className="compact-row"><input type="checkbox" checked={!!schedule} onChange={e => onUpdate({ serviceSchedule: e.target.checked ? newServiceSchedule(draft.direction === 'bidirectional', draft.category, draft.forwardDescription, draft.returnDescription) : undefined }, true)} /> Учитывать рабочее время</label>
      {schedule && <>
        <label className="compact-row">Время <select aria-label="Источник времени" value={schedule.clock} onChange={e => set({ ...schedule, clock: e.target.value as ServiceSchedule['clock'] })}><option value="simulated">Симуляция</option><option value="real">Часы устройства</option></select></label>
        {schedule.clock === 'simulated' && <label className="compact-row">Начало симуляции <input aria-label="Время в начале симуляции" type="time" value={schedule.simulatedStart ?? ''} onChange={e => set({ ...schedule, simulatedStart: e.target.value || undefined })} /></label>}
        {schedule.trips.map((trip, index) => <div className="schedule-compact-row" key={trip.id}>
          <div><strong>{TRANSPORT_META[draft.type].label} {draft.number || '—'}</strong><small>{trip.direction === 'forward' ? 'Туда' : 'Обратно'} · {trip.description || `рейс ${index + 1}`}</small></div>
          <input aria-label={`Начало рейса ${index + 1}`} type="time" value={trip.start} onChange={e => set({ ...schedule, trips: schedule.trips.map(t => t.id === trip.id ? { ...t, start: e.target.value } : t) })} />
          <span>–</span><input aria-label={`Конец рейса ${index + 1}`} type="time" value={trip.end} onChange={e => set({ ...schedule, trips: schedule.trips.map(t => t.id === trip.id ? { ...t, end: e.target.value } : t) })} />
        </div>)}
        <p className="compact-hint">Рейсы добавляются в направлениях ниже. Конец не включается; время через полночь поддерживается.</p>
        {!validSchedule(schedule, draft.direction === 'bidirectional') && <p className="message" role="alert">Проверьте рейсы, направления и рабочее время.</p>}
      </>}
    </div>
  </details>
}
