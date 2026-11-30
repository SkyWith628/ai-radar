import { useLayoutEffect, useRef, useState } from 'react'
import type { FeedbackState } from '../hooks/useFeedback'
import type { Votes } from '../hooks/useReader'
import type { Segment } from '../highlight'
import { KIND_LABEL, TOPICS, hostOf, isPending, itemTime, metricUnit, srcName, topicOf } from '../topics'
import { relTime } from '../time'
import type { FeedbackKind, ItemOut, TopicId } from '../types'
import { ItemActions } from './ItemActions'

interface Wire {
  d: string
  c: string
  x1: number
  y1: number
  x2: number
  y2: number
}

interface Props {
  cur: ItemOut | undefined
  live: boolean
  line: number
  lines: string[]
  segs: Segment[][]
  playing: boolean
  docKey: string
  focus: TopicId | null
  onFocus: (t: TopicId | null) => void
  totals: Record<TopicId, number>
  docVotes: Votes
  curLineVotes: Votes
  fb: FeedbackState | null
  onFeedback: (id: number, kind: FeedbackKind) => void
  mock: boolean
  now: number
  emptyText: string
  onEntity: (name: string) => void
}

/** 리더(한 줄씩 읽기) + 주제 표 + 단어→주제 연결선 */
export function Reader(p: Props) {
  const { cur, line, segs, focus } = p
  const stageRef = useRef<HTMLDivElement>(null)
  const [wires, setWires] = useState<Wire[]>([])

  useLayoutEffect(() => {
    const draw = () => {
      const wrap = stageRef.current
      if (!wrap || window.innerWidth <= 860) return setWires([])
      const box = wrap.getBoundingClientRect()
      const out: Wire[] = []
      wrap.querySelectorAll<HTMLElement>('.ln.cur .w.topic').forEach((w) => {
        const tp = w.dataset.topic as TopicId
        if (focus && tp !== focus) return
        const row = wrap.querySelector<HTMLElement>(`#tp-${tp}`)
        if (!row) return
        const a = w.getBoundingClientRect()
        const b = row.getBoundingClientRect()
        const x1 = a.right - box.left, y1 = a.top + a.height / 2 - box.top
        const x2 = b.left - box.left, y2 = b.top + 12 - box.top
        if (x2 <= x1) return
        const mx = (x1 + x2) / 2
        out.push({ d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, c: topicOf(tp).color, x1, y1, x2, y2 })
      })
      setWires(out)
    }
    draw()
    window.addEventListener('resize', draw)
    return () => window.removeEventListener('resize', draw)
  }, [line, p.docKey, focus, segs])

  const docTot = Object.values(p.docVotes).reduce((a, b) => a + (b ?? 0), 0) || 1
  const allTot = Object.values(p.totals).reduce((a, b) => a + b, 0) || 1
  const pending = cur ? isPending(cur) : false
  const metrics = cur ? Object.entries(cur.metrics).filter(([, v]) => Number.isFinite(v)).slice(0, 4) : []
  const idle = !p.playing && line < 0

  return (
    <div className="stage" ref={stageRef}>
      <svg className="wires" aria-hidden="true">
        {wires.map((w, i) => (
          <g key={i}>
            <path d={w.d} fill="none" stroke={w.c} strokeWidth={1} strokeOpacity={0.75} />
            <circle cx={w.x1} cy={w.y1} r={2.2} fill={w.c} />
            <circle cx={w.x2} cy={w.y2} r={2.6} fill={w.c} />
          </g>
        ))}
      </svg>
      <section className="panel reader" aria-live="polite" aria-busy={p.playing}>
        {cur ? (
          <>
            <div className="doc-head">
              <span className="tk">{KIND_LABEL[cur.kind]}</span>
              <span className="chip">{srcName(cur.source)}</span>
              {p.live && <span className="chip live-chip">처리 중</span>}
              {pending && <span className="chip wait">요약 대기</span>}
              <span>{relTime(itemTime(cur), p.now)}</span>
              <span className="progress"><i style={{ width: `${((line + 1) / Math.max(1, p.lines.length)) * 100}%` }} /></span>
              <span className="num">line {Math.max(0, line + 1)}/{p.lines.length}</span>
            </div>
            <div className="headline">{cur.title}</div>
            <div className="ents">
              {cur.entities.length ? cur.entities.map((e) => (
                <button type="button" key={e} className="ent ent-btn" title={`GRAPH에서 “${e}” 보기`} onClick={() => p.onEntity(e)}><b>●</b> {e}</button>
              )) : <span>인식된 엔티티 없음</span>}
              {metrics.map(([k, v]) => (
                <span key={k} className="ent metric">{metricUnit(k).trim()} {v.toLocaleString()} <i>{k}</i></span>
              ))}
            </div>
            <div className="lines">
              {segs.map((s, i) => (
                <div key={i} className={`ln ${i < line || idle ? 'read' : i === line ? 'cur' : ''}`}>
                  {s.map((g, j) =>
                    g.kind === 'text' ? <span key={j}>{g.text}</span>
                    : g.kind === 'entity' ? <span key={j} className="ent-w">{g.text}</span>
                    : <span key={j} className={`w topic ${focus && focus !== g.topic ? 'off' : ''}`} data-topic={g.topic} style={{ ['--c' as string]: topicOf(g.topic).color }}>{g.text}</span>,
                  )}
                </div>
              ))}
            </div>
            {pending && (
              <div className="raw">
                요약 전 항목: 제목만 읽는다 · {p.mock ? '예시' : hostOf(cur.url)} · 상태 {cur.status}
              </div>
            )}
            {p.fb && <ItemActions item={cur} fb={p.fb} onSend={p.onFeedback} mock={p.mock} />}
            <div className="reader-note">점선 초록 밑줄 = 엔티티(레포·모델·회사) · 색 밑줄 = 그 단어가 표를 던진 주제</div>
          </>
        ) : <div className="empty">{p.emptyText}</div>}
      </section>

      <section className="panel">
        <h2>주제 <span>{focus ? <button type="button" className="mini" onClick={() => p.onFocus(null)}>필터 해제</button> : '행을 눌러 필터'}</span></h2>
        <div className="topics">
          {TOPICS.map((t) => (
            <button
              type="button"
              key={t.id}
              id={`tp-${t.id}`}
              aria-pressed={focus === t.id}
              className={`tp ${p.curLineVotes[t.id] ? 'lit' : ''} ${focus === t.id ? 'focus' : focus ? 'dimmed' : ''}`}
              style={{ ['--c' as string]: t.color }}
              onClick={() => p.onFocus(focus === t.id ? null : t.id)}
            >
              <div className="row1"><span><span className="code">{t.id}</span>{t.name}</span><span className="n">{p.totals[t.id]}</span></div>
              <div className="bars">
                <span className="pale" style={{ width: `${(p.totals[t.id] / allTot) * 100}%` }} />
                <span className="bright" style={{ width: `${((p.docVotes[t.id] ?? 0) / docTot) * 100}%` }} />
              </div>
            </button>
          ))}
        </div>
        <div className="legend">흐린 막대 = 지금까지 전체 비율 · 밝은 막대 = 지금 항목의 표</div>
      </section>
    </div>
  )
}
