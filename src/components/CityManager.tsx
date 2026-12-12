import { useEffect, useRef, useState } from 'react'
import GeneratorWorker from '../data/cityGenerator.worker?worker&inline'
import { activeCityKey, deleteCity, listCities, saveCity, type StoredCity } from '../data/cityStorage'
import { info } from '../data/cityMapData'

type Place = { display_name: string; lat: string; lon: string; place_id: number }

export function CityManager() {
  const [cities, setCities] = useState<StoredCity[]>([])
  const [query, setQuery] = useState('')
  const [places, setPlaces] = useState<Place[]>([])
  const [selected, setSelected] = useState<Place>()
  const [radius, setRadius] = useState(3000)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const worker = useRef<Worker | null>(null)
  const abort = useRef<AbortController | null>(null)
  const job = useRef(0)
  useEffect(() => {
    void listCities().then(setCities).catch(() => setStatus('Локальное хранилище карт недоступно в этом браузере.'))
    return () => { worker.current?.terminate(); abort.current?.abort() }
  }, [])
  async function search() {
    if (!query.trim()) return
    setBusy(true); setStatus('Ищем населённый пункт…'); setPlaces([]); setSelected(undefined)
    try {
      const controller = new AbortController(); abort.current = controller
      const params = new URLSearchParams({ q: query.trim(), format: 'jsonv2', limit: '5', 'accept-language': 'ru' })
      const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, { signal: controller.signal })
      if (!response.ok) throw new Error(`Сервис поиска ответил ${response.status}`)
      const result = await response.json() as Place[]
      setPlaces(result)
      setStatus(result.length ? 'Выберите результат поиска.' : 'Ничего не найдено. Уточните название.')
    } catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) setStatus(`Поиск недоступен: ${error instanceof Error ? error.message : String(error)}`) }
    finally { setBusy(false); abort.current = null }
  }
  function cancel() {
    job.current++; abort.current?.abort(); worker.current?.terminate(); worker.current = null
    setBusy(false); setStatus('Создание карты отменено.')
  }
  function generate() {
    if (!selected) return
    const lat = Number(selected.lat), lon = Number(selected.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 80 || Math.abs(lon) > 180) return setStatus('Эта область не поддерживается.')
    if (!window.confirm(`Создать карту вокруг «${selected.display_name}»?\n\nЗапрос и обработка могут занять несколько минут и использовать много памяти. Данные загружаются из OpenStreetMap через сторонний сервис. Существующие карты и маршруты сохранятся.`)) return
    setBusy(true); setStatus('Подготавливаем запрос…')
    const currentJob = ++job.current
    const id = `city-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
    const name = selected.display_name.split(',').slice(0, 2).join(',')
    try {
      const w = new GeneratorWorker(); worker.current = w
      w.onmessage = ({ data }: MessageEvent<{ status?: string; error?: string; binary?: Uint8Array }>) => {
        if (currentJob !== job.current) return
        if (data.status) setStatus(data.status)
        if (data.error) { setStatus(`Не удалось создать карту: ${data.error}`); setBusy(false); w.terminate(); worker.current = null }
        if (data.binary) {
          setStatus('Сохраняем готовую карту…')
          void saveCity({ id, name, binary: data.binary, created: Date.now() }).then(() => {
            if (currentJob !== job.current) return
            localStorage.setItem(activeCityKey, id)
            window.location.reload()
          }).catch((error: unknown) => { setStatus(`Не удалось сохранить карту: ${error instanceof Error ? error.message : String(error)}. Проверьте свободное место.`); setBusy(false) }).finally(() => { w.terminate(); worker.current = null })
        }
      }
      w.onerror = () => { setStatus('Не удалось запустить обработку. Проверьте память и попробуйте меньшую область.'); setBusy(false); w.terminate(); worker.current = null }
      w.postMessage({ name, lat, lon, radius, id })
    } catch { setStatus('Браузер не поддерживает создание карты в фоновом потоке.'); setBusy(false) }
  }
  function activate(id?: string) {
    if (!window.confirm('Переключить карту? Незавершённое редактирование маршрута будет закрыто.')) return
    if (id) localStorage.setItem(activeCityKey, id); else localStorage.removeItem(activeCityKey)
    window.location.reload()
  }
  return (
    <details className="city-manager">
      <summary>Города и карты · {info.city ?? 'Москва'}</summary>
      <p>Карта создаётся на устройстве. Для поиска и скачивания нужен интернет; подготовка может занять несколько минут и потребовать много памяти. Готовая карта сохраняется в браузере.</p>
      <p>Поиск отправляет название в Nominatim, а координаты выбранной области — в Overpass API. Публичные сервисы могут временно ограничивать запросы.</p>
      <div className="city-saved">
        <button className="link-button" disabled={busy || !info.city} onClick={() => activate()}>Встроенная Москва{!info.city ? ' ✓' : ''}</button>
        {cities.map((city) => <div key={city.id}><button className="link-button" disabled={busy || info.date === city.id} onClick={() => activate(city.id)}>{city.name}{info.date === city.id ? ' ✓' : ''}</button>{' '}<button className="link-button" disabled={busy || info.date === city.id} onClick={() => { if (window.confirm(`Удалить карту «${city.name}»? Маршруты этой карты отдельно останутся в браузере, но без неё не откроются.`)) void deleteCity(city.id).then(() => setCities((items) => items.filter((c) => c.id !== city.id))).catch(() => setStatus('Не удалось удалить карту.')) }}>Удалить</button></div>)}
      </div>
      <label>Город или населённый пункт<input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !busy) { e.preventDefault(); void search() } }} placeholder="Например, Подольск" disabled={busy}/></label>
      <button className="secondary-button" disabled={busy || !query.trim()} onClick={() => void search()}>Найти</button>
      {places.map((place) => <label className="city-result" key={place.place_id}><input type="radio" name="city-place" checked={selected?.place_id === place.place_id} onChange={() => setSelected(place)} disabled={busy}/>{place.display_name}</label>)}
      <label>Размер области (от центра в каждую сторону)<select value={radius} onChange={(e) => setRadius(Number(e.target.value))} disabled={busy}><option value={1500}>1,5 км · быстрее</option><option value={3000}>3 км</option><option value={5000}>5 км · медленнее</option></select></label>
      <button className="secondary-button" disabled={!selected || busy} onClick={generate}>Создать карту</button>
      {busy && <button className="link-button" onClick={cancel}>Отменить</button>}
      {status && <p role="status">{status}</p>}
      <p>Данные © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">участники OpenStreetMap</a>, ODbL. Качество и полнота зависят от исходных данных.</p>
    </details>
  )
}
