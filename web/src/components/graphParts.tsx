import { NO_TOPIC_COLOR } from '../graph'
import { TOPICS } from '../topics'

const beadId = (color: string): string => `bead-${color.replace('#', '')}`

/** 구슬 음영(주제 색마다 방사형 그라디언트)과 그림자. 그래프 SVG 마다 한 번 넣는다. */
export function GraphDefs() {
  const colors = [...TOPICS.map((t) => t.color), NO_TOPIC_COLOR]
  return (
    <defs>
      {colors.map((c) => (
        <radialGradient key={c} id={beadId(c)} cx="35%" cy="30%" r="78%">
          <stop offset="0%" style={{ stopColor: `color-mix(in srgb, ${c} 50%, white)` }} />
          <stop offset="52%" style={{ stopColor: c }} />
          <stop offset="100%" style={{ stopColor: `color-mix(in srgb, ${c} 52%, black)` }} />
        </radialGradient>
      ))}
      <filter id="bead-shadow" x="-30%" y="-30%" width="160%" height="170%">
        <feDropShadow dx="0" dy="2.5" stdDeviation="2.5" floodColor="#000" floodOpacity="0.6" />
      </filter>
    </defs>
  )
}

interface BeadProps {
  x: number
  y: number
  r: number
  color: string
  /** 24시간 급증 고리 */
  ring?: boolean
  /** 가운데(선택) 노드 */
  selected?: boolean
}

/** 구슬 하나: 급증 고리 → 몸통 → 윗면 반사광 */
export function Bead({ x, y, r, color, ring, selected }: BeadProps) {
  return (
    <>
      {ring && <circle className="gring" cx={x} cy={y} r={r + 4.5} />}
      {selected && <circle className="gsel" cx={x} cy={y} r={r + 6} />}
      <circle className="gbead" cx={x} cy={y} r={r} fill={`url(#${beadId(color)})`} />
      <ellipse className="gshine" cx={x - r * 0.3} cy={y - r * 0.4} rx={r * 0.36} ry={r * 0.2} />
    </>
  )
}
