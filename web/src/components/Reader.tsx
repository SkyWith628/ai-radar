import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { Votes } from '../hooks/useReader'
import type { Segment } from '../highlight'
import { KIND_LABEL, TOPICS, isPending, itemTime, srcName, topicOf } from '../topics'
import { relTime } from '../time'
import type { ItemOut, TopicId } from '../types'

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
  onToggle: () => void
  onStep: () => void
  reducedMotion: boolean
  docKey: string
  focus: TopicId | null
  onFocus: (t: TopicId | null) => void
  totals: Record<TopicId, number>
  docVotes: Votes
  curLineVotes: Votes
  now: number
  emptyText: string
  onEntity: (name: string) => void
}

const cssVar = (c: string): CSSProperties => ({ ['--c' as string]: c })

/** CLASSIFY · 분류 근거: 한 줄씩 읽기 + 주제 목록 + 근거 단어 → 주제 연결선 + LLM 판정 */
export function Reader(p: Props) {
  const { cur, line, segs, focus } = p
  const rootRef = useRef<HTMLElement>(null)
  const [wires, setWires] = useState<Wire[]>([])
  const [shown, setShown] = useState(true)

  useLayoutEffect(() => {
    let fade = 0
    const draw = () => {
      const root = rootRef.current
      if (!root) return
      const box = root.getBoundingClientRect()
      const out: Wire[] = []
      root.querySelectorAll<HTMLElement>('[data-wire]').forEach((w) => {
        const tp = w.dataset.wire as TopicId
        if (focus && tp !== focus) return
        const row = root.querySelector<HTMLElement>(`[data-topic="${tp}"]`)
        if (!row) return
        const a = w.getBoundingClientRect()
        const b = row.getBoundingClientRect()
        if (b.left <= a.right) return // 좁아서 주제 목록이 아래로 내려가면 선을 긋지 않는다
        const x1 = a.right - box.left, y1 = a.top + a.height / 2 - box.top
        const x2 = b.left - box.left, y2 = b.top + 12 - box.top
        const mx = (x1 + x2) / 2
        out.push({ d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, c: topicOf(tp).color, x1, y1, x2, y2 })
      })
      setWires(out)
      return out.length
    }
    const n = draw() ?? 0
    if (n > 0 && !p.reducedMotion) {
      setShown(false)
      fade = window.setTimeout(() => setShown(true), 30)
    } else setShown(true)
    const onResize = () => void draw()
    window.addEventListener('resize', onResize)
    const ro = typeof ResizeObserver !== 'undefined' && rootRef.current ? new ResizeObserver(onResize) : null
    if (ro && rootRef.current) ro.observe(rootRef.current)
    return () => {
      window.clearTimeout(fade)
      window.removeEventListener('resize', onResize)
      ro?.disconnect()
    }
  }, [line, p.docKey, focus, segs, p.reducedMotion])

  const docTot = Object.values(p.docVotes).reduce((a, b) => a + (b ?? 0), 0) || 1
  const allTot = Object.values(p.totals).reduce((a, b) => a + b, 0) || 1
  const pending = cur ? isPending(cur) : false
  const done = p.lines.length > 0 && line >= p.lines.length - 1
  const idle = !p.playing && line < 0
  const status = p.live ? '처리 중' : p.playing ? '읽는 중' : '일시정지'

  return (
    <section className="panel cls" aria-label="분류 근거" ref={rootRef}>
      <div className="cls-head">
        <h2 className="ph">CLASSIFY · 분류 근거</h2>
        <span className="cls-live"><i style={{ background: p.playing || p.live ? 'var(--ok)' : 'var(--faint)' }} />{status}</span>
        <div className="cls-btns">
          <button type="button" className="btn" aria-pressed={!p.playing} onClick={p.onToggle}>{p.playing ? '일시정지' : '재생'}</button>
          <button type="button" className="btn" onClick={p.onStep} disabled={!cur}>한 줄 진행</button>
        </div>
      </div>

      <div className="cls-body">
        <div className="cls-doc">
          {cur ? (
            <>
              <div className="cls-meta">
                <span className="cls-kind">{KIND_LABEL[cur.kind]}</span>
                <span className="cls-src">{srcName(cur.source)}</span>
                {p.live && <span className="cls-src live">LIVE</span>}
                {pending && <span className="cls-src wait">요약 대기</span>}
                <span>{relTime(itemTime(cur), p.now)}</span>
                <span className="cls-prog"><i style={{ width: `${((line + 1) / Math.max(1, p.lines.length)) * 100}%` }} /></span>
                <span className="mono">line {Math.max(0, line + 1)}/{p.lines.length}</span>
              </div>
              <div className="cls-title">{cur.title}</div>
              {cur.entities.length > 0 && (
                <div className="cls-ents">
                  {cur.entities.map((e) => (
                    <button type="button" key={e} className="cls-ent" title={`GRAPH에서 “${e}” 보기`} onClick={() => p.onEntity(e)}>
                      <span aria-hidden="true">●</span> {e}
                    </button>
                  ))}
                </div>
              )}
              <div className="cls-lines" aria-live="polite">
                {segs.map((s, i) => {
                  const st = i < line || idle ? 'read' : i === line ? 'cur' : 'next'
                  return (
                    <p key={i} className={`cls-ln ${st}`}>
                      {s.map((g, j) =>
                        g.kind === 'text' ? <span key={j}>{g.text}</span>
                        : g.kind === 'entity' ? <span key={j} className="hw-ent">{g.text}</span>
                        : st === 'next' || (focus && focus !== g.topic) ? <span key={j}>{g.text}</span>
                        : <span key={j} className={`hw ${st}`} data-wire={st === 'cur' ? g.topic : undefined} style={cssVar(topicOf(g.topic).color)}>{g.text}</span>,
                      )}
                    </p>
                  )
                })}
              </div>
              <div className="cls-legend">
                <span>색 밑줄 = 그 단어가 가리키는 주제</span>
                <span>점선 밑줄 = 엔티티</span>
                <span>선 = 지금 읽는 줄의 근거 단어 → 주제</span>
              </div>
            </>
          ) : (
            <div className="empty">{p.emptyText}</div>
          )}
        </div>

        <div className="cls-topics">
          <div className="cls-th"><span>주제</span><span>{focus ? <button type="button" className="linkbtn" onClick={() => p.onFocus(null)}>필터 해제</button> : '누적'}</span></div>
          {TOPICS.map((t) => (
            <button
              type="button"
              key={t.id}
              data-topic={t.id}
              aria-pressed={focus === t.id}
              title={`${t.name}만 보기`}
              className={`cls-tp ${p.curLineVotes[t.id] && !done ? 'lit' : ''} ${focus === t.id ? 'focus' : focus ? 'dimmed' : ''}`}
              style={cssVar(t.color)}
              onClick={() => p.onFocus(focus === t.id ? null : t.id)}
            >
              <span className="r1">
                <span><span className="code">{t.id}</span>{t.name}</span>
                <span className="n">{p.totals[t.id]}</span>
              </span>
              <span className="bars">
                <span className="pale" style={{ width: `${Math.round((p.totals[t.id] / allTot) * 100)}%` }} />
                <span className="bright" style={{ width: `${Math.round(((p.docVotes[t.id] ?? 0) / docTot) * 100)}%` }} />
              </span>
            </button>
          ))}
          <div className="cls-note">흐린 막대 = 지금까지 전체 비율 · 밝은 막대 = 지금 글의 근거</div>
        </div>
      </div>

      <div className={`cls-verdict ${done ? 'done' : ''}`}>
        <span className="k">근거 분포</span>
        <span className="mixbar" aria-hidden="true">
          {TOPICS.filter((t) => p.docVotes[t.id]).map((t) => (
            <span key={t.id} style={{ width: `${((p.docVotes[t.id] ?? 0) / docTot) * 100}%`, background: t.color }} />
          ))}
        </span>
        <span className="k" style={{ marginLeft: 8 }}>LLM 판정</span>
        {cur && cur.labels.length > 0 ? (
          cur.labels.map((l, i) => (
            <span key={l} className="vchip" style={cssVar(topicOf(l).color)}>{i === 0 ? '주 주제 ' : '보조 '}{l}</span>
          ))
        ) : (
          <span className="vchip none">{cur?.off_topic ? '주제 밖' : '판정 대기'}</span>
        )}
        <span className="cls-note">근거 단어는 설명용이고, 분류는 글 전체를 읽고 정한다</span>
      </div>

      <div className="cls-wires" aria-hidden="true">
        <svg>
          {wires.map((w, i) => (
            <g key={i} className="wire" style={{ opacity: shown ? 0.75 : 0 }}>
              <path d={w.d} fill="none" stroke={w.c} strokeWidth={1} />
              <circle cx={w.x1} cy={w.y1} r={2.2} fill={w.c} />
              <circle cx={w.x2} cy={w.y2} r={2.6} fill={w.c} />
            </g>
          ))}
        </svg>
      </div>
    </section>
  )
}
