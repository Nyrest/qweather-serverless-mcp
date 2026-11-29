/** Decorative, animated weather art. Everything here is aria-hidden. */

export type SkyPhase = 'dawn' | 'day' | 'dusk' | 'night'

export function skyPhase(date = new Date()): SkyPhase {
  const hour = date.getHours()
  if (hour >= 5 && hour < 8) return 'dawn'
  if (hour >= 8 && hour < 17) return 'day'
  if (hour >= 17 && hour < 20) return 'dusk'
  return 'night'
}

export function SkyBackdrop() {
  return <div className="sky" aria-hidden="true">
    <div className="sky-blob b1" />
    <div className="sky-blob b2" />
    <div className="sky-blob b3" />
    <div className="sky-stars" />
    <div className="sky-grain" />
  </div>
}

export function BrandMark({ size = 36 }: { size?: number }) {
  return <span className="brand-mark" style={{ width: size, height: size }} aria-hidden="true">
    <svg viewBox="0 0 40 40" width={size} height={size}>
      <defs>
        <linearGradient id="bm-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--brand-a)" />
          <stop offset="1" stopColor="var(--brand-b)" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="12" fill="url(#bm-bg)" />
      <g className="bm-sun">
        <circle cx="15" cy="15" r="5.2" fill="#ffd66b" />
        {Array.from({ length: 8 }, (_, index) => <line key={index} x1="15" y1="6.4" x2="15" y2="4.6" stroke="#ffd66b" strokeWidth="1.7"
          strokeLinecap="round" transform={`rotate(${index * 45} 15 15)`} />)}
      </g>
      <path className="bm-cloud" d="M13.5 30.5h14.2a5.3 5.3 0 0 0 .6-10.56 7.2 7.2 0 0 0-13.6 1.7 4.45 4.45 0 0 0-1.2 8.86z" fill="#fff" />
    </svg>
  </span>
}

/** Big illustrated scene: sun or moon, layered clouds, gentle rain. */
export function WeatherScene({ className }: { className?: string }) {
  return <div className={`scene ${className ?? ''}`} aria-hidden="true">
    <div className="scene-orb">
      <div className="orb-halo" />
      <div className="orb-core" />
      <div className="orb-rays" />
    </div>
    <Cloud className="scene-cloud c1" />
    <Cloud className="scene-cloud c2" />
    <Cloud className="scene-cloud c3" />
    <div className="scene-rain">{Array.from({ length: 14 }, (_, index) => <i key={index} style={{ '--i': index } as React.CSSProperties} />)}</div>
  </div>
}

/** Small floating cloud illustration for empty states. */
export function EmptyArt({ children }: { children: React.ReactNode }) {
  return <div className="empty-art" aria-hidden="true">
    <Cloud className="empty-cloud" />
    <span className="empty-glyph">{children}</span>
  </div>
}

/** Puffy cloud composed of shapes that stay fully inside the viewBox (no clipped tops). */
function Cloud({ className }: { className: string }) {
  return <svg className={className} viewBox="0 0 220 120" overflow="visible">
    <g>
      <rect x="18" y="62" width="184" height="46" rx="23" />
      <circle cx="68" cy="66" r="32" />
      <circle cx="122" cy="54" r="42" />
      <circle cx="172" cy="76" r="27" />
    </g>
  </svg>
}