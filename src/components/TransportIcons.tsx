import { BusFront, TramFront, Zap } from 'lucide-react'
import aeroexpressMark from '../assets/aeroexpress-mark.png'
import { TRANSPORT_META, type TransportType } from '../types/transit'

export function TransportGlyph({
  type,
  size = 20,
  className,
}: {
  type: TransportType
  size?: number
  className?: string
}) {
  const rail = type === 'tram' || type === 'trolleybus'
  const Icon = rail ? TramFront : BusFront
  return <span className={className} style={{ display: 'inline-flex', position: 'relative', width: size, height: size }} aria-hidden="true">
    <Icon size={size} strokeWidth={2.2} />
    {type === 'trolleybus' && <svg style={{ position: 'absolute', top: -2, left: size * .24 }} width={size * .52} height={size * .3} viewBox="0 0 12 7"><path d="M2 1 5 6M10 1 7 6" fill="none" stroke="currentColor" strokeWidth="1.7" /></svg>}
    {type === 'electrobus' && <Zap size={size * .44} fill="currentColor" style={{ position: 'absolute', right: -2, top: -2 }} />}
  </span>
}

export function RouteBadge({
  type,
  number,
  color,
  textColor,
  isAeroexpress = false,
}: {
  type: TransportType
  number: string
  color?: string
  textColor?: string
  isAeroexpress?: boolean
}) {
  const meta = TRANSPORT_META[type]
  return (
    <span className={`route-badge ${color === '#ffdc33' ? 'suburban-badge' : ''}`} style={{ backgroundColor: color || meta.color, color: textColor || meta.textColor }}>
      {isAeroexpress ? <img src={aeroexpressMark} width={19} height={19} alt="" style={{objectFit: 'contain', background: 'white', borderRadius: '50%'}} /> : <TransportGlyph type={type} size={18} />}
      {number}
    </span>
  )
}
