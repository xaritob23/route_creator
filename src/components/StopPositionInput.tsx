import { useEffect, useRef, useState } from 'react'

export function StopPositionInput({ position, min, max, name, onMove }: {
  position: number
  min: number
  max: number
  name: string
  onMove: (position: number) => void
}) {
  const [value, setValue] = useState(String(position))
  const cancelled = useRef(false)
  useEffect(() => setValue(String(position)), [position])
  const locked = min >= max
  return (
    <input
      className="edit-index edit-position"
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      aria-label={`Позиция остановки ${name}`}
      title={locked ? 'Позицию этой остановки изменить нельзя' : `Позиция от ${min} до ${max}. Введите число и нажмите Enter`}
      value={value}
      disabled={locked}
      style={{ width: `${Math.max(23, String(max).length * 9 + 12)}px` }}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => { if (/^\d*$/.test(event.target.value)) setValue(event.target.value) }}
      onBlur={() => {
        const target = Number(value)
        setValue(String(position))
        if (!cancelled.current && value && Number.isSafeInteger(target) && target >= min && target <= max && target !== position) onMove(target)
        cancelled.current = false
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelled.current = true; event.currentTarget.blur() }
      }}
    />
  )
}

