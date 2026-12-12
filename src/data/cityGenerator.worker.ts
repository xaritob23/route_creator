import { generateCityMap, type CityRequest, type OsmData } from './cityGenerator'

self.onmessage = async ({ data: city }: MessageEvent<CityRequest>) => {
  try {
    const latDelta = city.radius / 111340, lonDelta = city.radius / (111340 * Math.cos(city.lat * Math.PI / 180))
    const box = `${city.lat - latDelta},${city.lon - lonDelta},${city.lat + latDelta},${city.lon + lonDelta}`
    // A bounded query limits load on the public service. Nodes of selected ways
    // are included recursively, so shared OSM references remain connected.
    const query = `[out:json][timeout:180];(way[highway](${box});way[railway=tram](${box});way[building](${box});way[natural](${box});way[landuse](${box});way[leisure=park](${box});node[highway=bus_stop](${box});node[public_transport=stop_position](${box});node[railway=tram_stop](${box});node[station=subway](${box});node[place](${box}););out body;>;out skel qt;`
    self.postMessage({ status: 'Загружаем дороги и остановки OpenStreetMap…' })
    const response = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: query }) })
    if (!response.ok) throw new Error(`Сервис Overpass ответил ${response.status}. Попробуйте позже или выберите меньшую область.`)
    const osm = await response.json() as OsmData
    if ('remark' in osm) throw new Error('Сервис OpenStreetMap не завершил запрос. Попробуйте меньшую область или повторите позже.')
    if (!Array.isArray(osm.elements)) throw new Error('Некорректный ответ сервиса OpenStreetMap.')
    self.postMessage({ status: 'Строим карту и транспортную сеть в браузере…' })
    const binary = generateCityMap(osm, city)
    self.postMessage({ binary }, { transfer: [binary.buffer] })
  } catch (error) { self.postMessage({ error: error instanceof Error ? error.message : String(error) }) }
}
