import registry from '../data/occupied-routes.json'
import { CATEGORIES } from './routeAppearance'
import type { RouteCategory, RouteData } from '../types/transit'

export { registry as routeRegistry }

export function numericNumber(ref: string): string | undefined {
  const digits = ref.match(/\d+/g)
  if (digits?.length !== 1) return
  return String(Number(digits[0]))
}

const cityNumbers = new Map<string, string[]>()
for (const ref of registry.numbers) {
  const n = numericNumber(ref)
  if (n) cityNumbers.set(n, [...(cityNumbers.get(n) || []), ref])
}

export type GeneratedNumber = {
  status: 'success' | 'conflict'
  candidate: string
  number: string
  conflicts: string[]
}

// Exactly one draw. A collision is terminal for this attempt, not a retry loop.
export function generateNumber(
  category: RouteCategory,
  sector: number,
  routes: (Pick<RouteData, 'id' | 'number'> & Partial<Pick<RouteData, 'category'>>)[],
  editingId?: string,
  random: () => number = Math.random
): GeneratedNumber {
  if (!Number.isInteger(sector) || sector < 1 || sector > 9) throw new Error('Неизвестный сектор')
  if (category === 'aeroexpress') {
    const candidates = ['1185', '1195', '1195D']
    const candidate = candidates[Math.min(2, Math.max(0, Math.floor(random() * 3)))]
    const conflicts = routes.filter((r) => r.id !== editingId && r.category === 'aeroexpress' && r.number.trim().toUpperCase() === candidate).map((r) => `ваш ${r.number}`)
    return { status: conflicts.length ? 'conflict' : 'success', candidate, number: conflicts.length ? '00' : candidate, conflicts }
  }
  const prefix = CATEGORIES[category].prefix
  const short = category === 'magistral' || category === 'express'
  const range = category === 'suburban' ? 1000 : category === 'night' ? 99 : short ? 10 : 100
  const suffix = Math.min(range - 1, Math.max(0, Math.floor(random() * range)))
  // Project Moscow–Region uses numbers in the 1000 series; this is a
  // proposed number, not an official allocation or a sector rule.
  const numeric = String(category === 'suburban' ? 1000 + suffix : category === 'night' ? suffix + 1 : sector * range + suffix)
  const candidate = prefix + numeric
  const custom = routes
    .filter((r) => r.id !== editingId && (category === 'night' ? r.category === 'night' && r.number.trim().toLowerCase() === candidate : numericNumber(r.number) === numeric))
    .map((r) => `ваш ${r.number}`)
  const conflicts = [...(category === 'night' ? (cityNumbers.get(numeric) || []).filter((ref) => ref.toLowerCase() === candidate) : cityNumbers.get(numeric) || []), ...custom]
  return {
    status: conflicts.length ? 'conflict' : 'success',
    candidate,
    number: conflicts.length ? `${prefix}00` : candidate,
    conflicts,
  }
}

export const isPlaceholderNumber = (number: string) => numericNumber(number) === '0'
