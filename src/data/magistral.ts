// Sector order follows the official Moscow Transport diagram, not borough borders.
// https://transport.mos.ru/transport/marshruty/magistral/new_route_numbers
export const SECTORS = [
  { id: 1, title: 'Юго-запад', roads: 'Ленинский проспект, Профсоюзная улица' },
  { id: 2, title: 'Запад', roads: 'Кутузовский проспект, Можайское шоссе' },
  { id: 3, title: 'Северо-запад', roads: 'Волоколамское, Звенигородское шоссе' },
  { id: 4, title: 'Север', roads: 'Ленинградское, Дмитровское шоссе' },
  { id: 5, title: 'Северо-восток', roads: 'Проспект Мира, Ярославское шоссе' },
  { id: 6, title: 'Восток', roads: 'Щёлковское шоссе, шоссе Энтузиастов' },
  { id: 7, title: 'Юго-восток', roads: 'Рязанский, Волгоградский проспекты' },
  { id: 8, title: 'Юг и юго-восток', roads: 'Каширское шоссе, Андропова, Липецкая' },
  { id: 9, title: 'Юг', roads: 'Варшавское шоссе, Севастопольский проспект' },
]

export const NUMBERING_SOURCE = 'https://transport.mos.ru/transport/marshruty/magistral/new_route_numbers'
export const COLOR_SOURCES = [
  'https://transport.mos.ru/common/upload/img2/highway/new_route_numbers/ikonka_4.svg',
  'https://transport.mos.ru/common/upload/img2/highway/new_route_numbers/ikonka_5.svg',
]
