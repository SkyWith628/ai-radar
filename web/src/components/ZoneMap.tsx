import { useMemo, useState } from 'react'
import { edgeWidth, isSurging, nodeColor } from '../graph'
import { layoutZones, type Placed, type Zone } from '../graphLayout'
import type { GraphOut, TopicId } from '../types'
import { measureLabel, onKeyPress } from '../graphDom'
import { Bead, GraphDefs } from './graphParts'

interface Props {
  data: GraphOut
  /** 주제 필터가 걸려 있으면 그 주제 한 구역만 크게 그린다 */
  topic: TopicId | null
  width: number
  height: number
  onSelect: (id: number) => void
  onZone: (topic: TopicId) => void
}

/** 주제별 구역 지도: 구역마다 언급 상위 엔티티만 이름표와 함께 보이고 나머지는 "+N개 더"로 접힌다. */
export function ZoneMap({ data, topic, width, height, onSelect, onZone }: Props) {
  const layout = useMemo(() => layoutZones(data, width, height, { single: topic, measure: measureLabel }), [data, width, height, topic])
  const [hovered, setHover] = useState<number | null>(null)
  // 데이터가 바뀌어 사라진 노드를 가리키고 있으면 강조를 푼다(안 그러면 지도 전체가 흐려진 채 남는다)
  const hover = useMemo(() => (hovered !== null && layout.zones.some((z) => z.nodes.some((p) => p.node.id === hovered)) ? hovered : null), [hovered, layout.zones])
  const near = useMemo(() => {
    const s = new Set<number>()
    if (hover === null) return s
    for (const e of layout.edges) {
      if (e.a.node.id === hover) s.add(e.b.node.id)
      if (e.b.node.id === hover) s.add(e.a.node.id)
    }
    return s
  }, [hover, layout.edges])
  const dimmed = (id: number): boolean => hover !== null && id !== hover && !near.has(id)
  const canZoom = (z: Zone): z is Zone & { id: TopicId } => topic === null && z.id !== 'NONE'
  // 좁은 구역은 코드만, 이름이 코드로 시작하면(RAG · 검색) 이름만 쓴다
  const title = (z: Zone): string => (z.id === 'NONE' || z.name.startsWith(z.id) ? z.name : z.w < 190 ? z.id : `${z.id} · ${z.name}`)

  const node = (p: Placed) => (
    <g
      key={p.node.id}
      className={`gnode ${dimmed(p.node.id) ? 'dim' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`${p.node.name}, 언급 ${p.node.mentions}회. 누르면 포커스 뷰로 연다`}
      onClick={() => onSelect(p.node.id)}
      onKeyDown={onKeyPress(() => onSelect(p.node.id))}
      onMouseEnter={() => setHover(p.node.id)}
      onMouseLeave={() => setHover(null)}
      onFocus={() => setHover(p.node.id)}
      onBlur={() => setHover(null)}
    >
      <title>{p.node.name}</title>
      <Bead x={p.x} y={p.y} r={p.r} color={nodeColor(p.node)} ring={isSurging(p.node)} />
    </g>
  )

  return (
    <svg className="gsvg" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="group" aria-label={`주제 구역 지도: 구역 ${layout.zones.length}개, 이름표 ${layout.labeled}개, 접힌 노드 ${layout.hidden}개`}>
      <GraphDefs />
      {layout.zones.map((z) => (
        <g key={z.id} style={{ ['--c' as string]: z.color }}>
          <rect className="gzone" x={z.x} y={z.y} width={z.w} height={z.h} rx={10} />
          {canZoom(z) ? (
            <g className="gzone-head" role="button" tabIndex={0} aria-label={`${z.name} 구역만 크게 보기`} onClick={() => onZone(z.id)} onKeyDown={onKeyPress(() => onZone(z.id))}>
              <rect x={z.x + 4} y={z.y + 4} width={z.w - 8} height={24} rx={6} />
              <text className="gz-title" x={z.x + 14} y={z.y + 21}>{title(z)}</text>
              <text className="gz-count" x={z.x + z.w - 14} y={z.y + 21} textAnchor="end">{z.total}</text>
            </g>
          ) : (
            <>
              <text className="gz-title" x={z.x + 14} y={z.y + 21}>{title(z)}</text>
              <text className="gz-count" x={z.x + z.w - 14} y={z.y + 21} textAnchor="end">{z.total}</text>
            </>
          )}
          {z.hulls.map((h, i) => (
            <g key={i}>
              <rect className="ghull" x={h.x} y={h.y} width={h.w} height={h.h} rx={18} />
              <text className="ghull-t" x={h.x + h.w / 2} y={h.y + 3} textAnchor="middle">늘 같이 나옴 · {h.count}개</text>
            </g>
          ))}
        </g>
      ))}
      <g className="gedges">
        {layout.edges.map((e) => {
          const lit = hover !== null && (e.a.node.id === hover || e.b.node.id === hover)
          return (
            <line
              key={`${e.a.node.id}-${e.b.node.id}`}
              className={`${e.inHull ? 'in' : ''} ${e.cross ? 'cross' : ''} ${lit ? 'lit' : hover !== null ? 'dim' : ''}`}
              x1={e.a.x}
              y1={e.a.y}
              x2={e.b.x}
              y2={e.b.y}
              strokeWidth={e.inHull ? 1.2 : edgeWidth(e.count)}
            />
          )
        })}
      </g>
      <g filter="url(#bead-shadow)">{layout.zones.flatMap((z) => z.nodes.map(node))}</g>
      <g className="glabels" aria-hidden="true">
        {layout.zones.flatMap((z) =>
          z.nodes.map((p) => (
            <text key={p.node.id} className={`gl ${dimmed(p.node.id) ? 'dim' : ''} ${p.node.id === hover ? 'on' : ''}`} x={p.x} y={p.y + p.r + 14} textAnchor="middle">
              {p.label} <tspan className="gl-n">{p.node.mentions}</tspan>
            </text>
          )),
        )}
      </g>
      {layout.zones.filter((z) => z.hidden > 0).map((z) => {
        const text = `+${z.hidden}개 더`
        const w = measureLabel(text) + 22
        const chip = (
          <>
            <rect x={z.x + 10} y={z.y + z.h - 27} width={w} height={20} rx={10} />
            <text x={z.x + 10 + w / 2} y={z.y + z.h - 13} textAnchor="middle">{text}</text>
          </>
        )
        return canZoom(z) ? (
          <g key={z.id} className="gchip on" role="button" tabIndex={0} aria-label={`${z.name} 구역의 접힌 노드 ${z.hidden}개 펼쳐 보기`} onClick={() => onZone(z.id)} onKeyDown={onKeyPress(() => onZone(z.id))}>
            {chip}
          </g>
        ) : (
          <g key={z.id} className="gchip">{chip}</g>
        )
      })}
    </svg>
  )
}
