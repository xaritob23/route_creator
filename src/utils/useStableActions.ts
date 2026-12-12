import { useMemo, useRef, useEffect, useState } from 'react'

// Stable event identities without stale render closures let static panels
// remain memoized while the independently animated camera is moving.
export function useStableActions<T extends Record<string, (...args: any[]) => any>>(actions: T): T {
  const latest = useRef(actions)
  latest.current = actions
  return useMemo(
    () =>
      Object.fromEntries(
        Object.keys(actions).map((key) => [key, (...args: unknown[]) => latest.current[key](...args)])
      ) as T,
    []
  )
}

export function useSettledValue<T>(value: T, delay = 160): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return settled
}
