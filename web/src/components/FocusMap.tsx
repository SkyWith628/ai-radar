import { useMemo } from 'react'
import { edgeWidth, fmtNpmi, isSurging, nodeColor } from '../graph'
import { layoutFocus } from '../graphLayout'
import type { GraphOut } from '../types'
import { measureLabel, onKeyPress } from '../graphDom'
import { Bead, GraphDefs } from './graphParts'

interface Props {
  data: GraphOut
  center: number
  width: number
  height: number
  onSelect: (id: number) => void
}

/** 포커스 뷰: 엔티티 하나를 가운데 두고 함께 나온 이웃만 둘러 놓는다. 선마다 함께 나온 횟수를 적는다. */
export function FocusMap({ data, center, width, height, onSelect }: Props) {
  const layout = useMemo(() => layoutFocus(data, center, width, height, measureLabel), [data, center, width, height])
  if (!layout) return <div className="empty gempty">이 노드가 지금 그래프에 없다. 불러오는 중이거나, 합쳐졌거나 지워진 노드다. 위의 “← 전체 지도”로 돌아갈 수 있다.</div>
  const c = layout.center
  const none = layout.neighbors.length === 0

  return (
    <svg className="gsvg" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="group" aria-label={`${c.node.name} 포커스 뷰: 이웃 ${layout.neighbors.length}개`}>
      <GraphDefs />
      {!none && <circle className="gguide" cx={c.x} cy={c.y} r={layout.ring} />}
      <g className="gedges">
        {layout.cross.map((e) => (
          <line key={`x${e.a.node.id}-${e.b.node.id}`} className="between" x1={e.a.x} y1={e.a.y} x2={e.b.x} y2={e.b.y} />
        ))}
        {layout.neighbors.map((p) => (
          <line key={p.node.id} className="spoke" x1={c.x} y1={c.y} x2={p.x} y2={p.y} strokeWidth={edgeWidth(p.count)} />
        ))}
      </g>
      <g className="gpills" aria-hidden="true">
        {layout.neighbors.map((p) => {
          const text = `${p.count}회`
          const w = measureLabel(text) + 16
          // 가운데 구슬과 이웃 구슬 사이의 중간(선 위)에 놓는다
          const t = 0.52
          const x = c.x + (p.x - c.x) * t
          const y = c.y + (p.y - c.y) * t
          return (
            <g key={p.node.id}>
              <rect x={x - w / 2} y={y - 10} width={w} height={20} rx={10} />
              <text x={x} y={y + 4} textAnchor="middle">{text}</text>
            </g>
          )
        })}
      </g>
      <g filter="url(#bead-shadow)">
        {layout.neighbors.map((p) => (
          <g
            key={p.node.id}
            className="gnode"
            role="button"
            tabIndex={0}
            aria-label={`${p.node.name}, 함께 ${p.count}회. 누르면 이 엔티티를 가운데로 옮긴다`}
            onClick={() => onSelect(p.node.id)}
            onKeyDown={onKeyPress(() => onSelect(p.node.id))}
          >
            <title>{p.node.name}</title>
            <Bead x={p.x} y={p.y} r={p.r} color={nodeColor(p.node)} ring={isSurging(p.node)} />
          </g>
        ))}
        <Bead x={c.x} y={c.y} r={c.r} color={nodeColor(c.node)} ring={isSurging(c.node)} selected />
      </g>
      <g className="glabels" aria-hidden="true">
        <text className="gl-c" x={c.x} y={c.y + c.r + 24} textAnchor="middle">{c.label}</text>
        <text className="gl-m" x={c.x} y={c.y + c.r + 41} textAnchor="middle">언급 {c.node.mentions}</text>
        {layout.neighbors.map((p) => (
          <g key={p.node.id}>
            <text className="gl-b" x={p.lx} y={p.ly} textAnchor={p.anchor}>{p.label}</text>
            <text className="gl-m" x={p.lx} y={p.ly + 15} textAnchor={p.anchor}>언급 {p.node.mentions} · 연관 {fmtNpmi(p.weight)}</text>
          </g>
        ))}
      </g>
      <text className="gfoot" x={width / 2} y={height - 14} textAnchor="middle">
        {none
          ? '이 기간·조건에서는 함께 나온 엔티티가 없다. 기간을 넓히거나 강도 필터를 낮춰 보라.'
          : `이웃을 누르면 그 엔티티가 가운데로 온다 · 점선은 이웃끼리의 연결${layout.hidden > 0 ? ` · 이웃 ${layout.hidden}개는 접었다` : ''}`}
      </text>
    </svg>
  )
}
