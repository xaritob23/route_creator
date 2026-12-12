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
  const bus = type === 'bus' || type === 'electrobus'
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      {type === 'marshrutka' ? (
        <>
          <path
            fillRule="evenodd"
            d="M1 14 4.7 6.5Q5.4 5 7 5h13q3 0 3 3v9q0 1-2 1h-1a3.4 3.4 0 0 0-6.8 0H10a3.4 3.4 0 0 0-6.8 0H2q-1 0-1-1Zm3-1h5V7H7Zm7-6v6h4V7Zm6 0v6h4V8q0-1-1-1Z"
          />
          <circle cx="6.6" cy="18" r="2.4" />
          <circle cx="16.6" cy="18" r="2.4" />
        </>
      ) : (
        <>
          {type === 'tram' && (
            <path
              d="m9 6 6-4H8m0 17-3 4m11-4 3 4M6 21h12"
              stroke="currentColor"
              fill="none"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
          )}
          {type === 'trolleybus' && (
            <path d="m9 6-3-5m9 5 3-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          )}
          <g transform={bus ? 'translate(0 2) scale(1 .95)' : 'translate(1.2 5) scale(.9 .76)'}>
            <path
              fillRule="evenodd"
              d="M3 4Q3 1.4 6.5.8Q12-.2 17.5.8Q21 1.4 21 4v11.8Q21 18 18.5 18H5.4Q3 18 3 15.8ZM5.5 6q0-1 1-1h11q1 0 1 1v5h-13Zm3-3h7V1.9h-7Zm-3 11.5a1.45 1.45 0 1 0 2.9 0 1.45 1.45 0 1 0-2.9 0m10.1 0a1.45 1.45 0 1 0 2.9 0 1.45 1.45 0 1 0-2.9 0"
            />
            {type !== 'tram' && <path d="M4.8 17h3.4v3.2q0 1-1 1H5.8q-1 0-1-1Zm11 0h3.4v3.2q0 1-1 1h-1.4q-1 0-1-1Z" />}
          </g>
          {type === 'electrobus' && (
            <path
              d="m22 .4-6 7.8h3l-1.2 5.6L24 5.2h-3.2Z"
              stroke="#ffcc06"
              strokeWidth="2.5"
              strokeLinejoin="round"
              paintOrder="stroke"
            />
          )}
        </>
      )}
    </svg>
  )
}

export function RouteBadge({
  type,
  number,
  color,
  textColor,
}: {
  type: TransportType
  number: string
  color?: string
  textColor?: string
}) {
  const meta = TRANSPORT_META[type]
  return (
    <span className={`route-badge ${color === '#ffdc33' ? 'suburban-badge' : ''}`} style={{ backgroundColor: color || meta.color, color: textColor || meta.textColor }}>
      {color === '#ed1c24' ? <img src={aeroexpressMark} width={19} height={19} alt="" style={{objectFit: 'contain', background: 'white', borderRadius: '50%'}} /> : <TransportGlyph type={type} size={18} />}
      {number}
    </span>
  )
}
