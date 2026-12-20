import { TRANSPORT_META, type RouteCategory, type RouteDraft } from '../types/transit'

export const CATEGORIES: Record<RouteCategory, { label: string; prefix: string; description: string; color?: string }> =
  {
    aeroexpress: { label: 'Аэроэкспресс', prefix: '', color: '#ed1c24', description: 'Экспресс-автобусы в аэропорты' },
    night: { label: 'Ночной', prefix: 'н', color: '#263f78', description: 'Ночные рейсы, номера н1–н99' },
    suburban: { label: 'Пригородный', prefix: '', color: '#ffdc33', description: 'Москва — область, четырёхзначный номер' },
    social: { label: 'Социальный', prefix: 'с', color: '#f5b5d2', description: 'Три цифры, по отдельному расписанию' },
    local: { label: 'Районный', prefix: '', color: '#afd3e8', description: 'Три цифры, без буквенного префикса' },
    magistral: { label: 'Магистральный', prefix: 'м', description: 'Две цифры, индивидуальный цвет' },
    express: { label: 'Экспресс', prefix: 'е', description: 'Две цифры, индивидуальный цвет' },
  }

export const ROUTE_COLORS = ['#208a58', '#e8414d', '#275eaf', '#e38026', '#8e4cac', '#14a1a2', '#91602f', '#b4c227']

export function routeAppearance(route: Pick<RouteDraft, 'type' | 'category' | 'routeColor' | 'customColor' | 'hideCategoryColor'>) {
  const meta = TRANSPORT_META[route.type]
  if (route.customColor && /^#[0-9a-f]{6}$/i.test(route.customColor)) {
    const hex = route.customColor.slice(1)
    const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    return { ...meta, color: route.customColor, textColor: (0.2126 * r + 0.7152 * g + 0.0722 * b) > 0.179 ? '#20242b' : 'white' }
  }
  if (!route.category || route.hideCategoryColor) return meta
  const category = CATEGORIES[route.category]
  const color = category.color || route.routeColor || ROUTE_COLORS[0]
  return { ...meta, color, textColor: route.category === 'night' || route.category === 'aeroexpress' ? 'white' : category.color || color === '#b4c227' ? '#20242b' : 'white' }
}
