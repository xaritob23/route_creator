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
  routes: Pick<RouteData, 'id' | 'number'>[],
  editingId?: string,
  random: () => number = Math.random
): GeneratedNumber {
  if (!Number.isInteger(sector) || sector < 1 || sector > 9) throw new Error('Неизвестный сектор')
  const prefix = CATEGORIES[category].prefix
  const short = category === 'magistral' || category === 'express'
  const range = category === 'suburban' ? 1000 : short ? 10 : 100
  const suffix = Math.min(range - 1, Math.max(0, Math.floor(random() * range)))
  // Project Moscow–Region uses numbers in the 1000 series; this is a
  // proposed number, not an official allocation or a sector rule.
  const numeric = String(category === 'suburban' ? 1000 + Math.min(999, Math.max(0, suffix)) : sector * range + suffix)
  const candidate = prefix + numeric
  const custom = routes
    .filter((r) => r.id !== editingId && numericNumber(r.number) === numeric)
    .map((r) => `ваш ${r.number}`)
  const conflicts = [...(cityNumbers.get(numeric) || []), ...custom]
  return {
    status: conflicts.length ? 'conflict' : 'success',
    candidate,
    number: conflicts.length ? `${prefix}00` : candidate,
    conflicts,
  }
}

export const isPlaceholderNumber = (number: string) => numericNumber(number) === '0'
