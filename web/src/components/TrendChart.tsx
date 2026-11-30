import { useLayoutEffect, useRef, useState } from 'react'
import { TOPICS } from '../topics'
import type { TopicId, TrendOut } from '../types'

interface Props {
  trend: TrendOut
  focus: TopicId | null
  /** 보여줄 주제(없으면 전체) */
  visible?: Set<TopicId>
  height?: number
  title?: string
  showDays?: boolean
}

export function TrendChart({ trend, focus, visible, height = 130, title = '주제별 언급량 · 14일', showDays = false }: Props) {
  // 실제 폭으로 viewBox 를 잡아 글자가 늘어나지 않게 한다
  const wrap = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(640)
  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const measure = () => setW(Math.max(200, Math.round(el.clientWidth)))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const H = height
  const pad = 26
  const bottom = showDays ? 26 : 14
  const n = trend.days.length
  const shown = TOPICS.filter((t) => (!visible || visible.has(t.id)) && trend.series[t.id]?.length)
  const max = Math.max(1, ...shown.flatMap((t) => trend.series[t.id] ?? []))
  const x = (i: number) => pad + (n > 1 ? i / (n - 1) : 0.5) * (W - pad - 8)
  const y = (v: number) => H - bottom - (v / max) * (H - bottom - 14)
  const tickEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(W / 70))))

  return (
    <section className="panel chart">
      <h2>{title} <span>{focus ?? '전체'}</span></h2>
      <div ref={wrap}>
      {n === 0 || shown.length === 0 ? (
        <div className="empty">추세 데이터가 아직 없다</div>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`주제별 최근 ${n}일 언급량`} style={{ height: H }}>
          <line x1={pad} x2={W - 8} y1={H - bottom} y2={H - bottom} className="axis" />
          <line x1={pad} x2={W - 8} y1={y(max)} y2={y(max)} className="axis" />
          <text x={2} y={y(max) + 4} className="tick">{max}</text>
          <text x={2} y={H - bottom + 3} className="tick">0</text>
          {showDays &&
            trend.days.map((d, i) =>
              (i % tickEvery === 0 && n - 1 - i >= tickEvery / 2) || i === n - 1 ? (
                <text key={d} x={x(i)} y={H - 8} className="tick" textAnchor={i === n - 1 ? 'end' : i === 0 ? 'start' : 'middle'}>{d.slice(5)}</text>
              ) : null,
            )}
          {shown.map((t) => {
            const pts = trend.series[t.id] ?? []
            const on = !focus || focus === t.id
            const last = pts.length - 1
            return (
              <g key={t.id} opacity={on ? 1 : 0.15}>
                <polyline fill="none" stroke={t.color} strokeWidth={focus === t.id ? 2.2 : 1.3} vectorEffect="non-scaling-stroke" points={pts.map((v, i) => `${x(i)},${y(v)}`).join(' ')}>
                  <title>{`${t.id}: ${pts.join(', ')}`}</title>
                </polyline>
                {last >= 0 && <circle cx={x(last)} cy={y(pts[last])} r={2.6} fill={t.color} />}
              </g>
            )
          })}
        </svg>
      )}
      </div>
      <div className="legend">
        {TOPICS.map((t) => <span key={t.id}><b style={{ color: t.color }}>■</b> {t.id}</span>)}
      </div>
    </section>
  )
}
