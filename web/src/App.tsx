import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { lineVotes, segment, type Segment } from './highlight'
import { ITEMS, SOURCES, SURGES, TOPICS, TREND } from './mock'
import type { RadarItem, SourceId, TopicId } from './types'

const STAGES = ['INGEST', 'DEDUPE', 'EXTRACT', 'ENTITIES', 'CLASSIFY', 'SCORE', 'INDEX'] as const
const KIND_LABEL: Record<RadarItem['kind'], string> = { repo: 'REPO', model: 'MODEL', paper: 'PAPER', post: 'POST', release: 'RELEASE' }
const topicOf = (id: TopicId) => TOPICS.find((t) => t.id === id) ?? TOPICS[0]
const srcName = (id: SourceId) => SOURCES.find((s) => s.id === id)?.name ?? id
const overall = (i: RadarItem) => (i.score.novelty + i.score.substance + i.score.relevance) / 3

interface Row {
  key: string
  title: string
  topic: TopicId
  score: number
  hoursAgo: number
}

export default function App() {
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [enabled, setEnabled] = useState<Set<SourceId>>(() => new Set(SOURCES.map((s) => s.id)))
  const [cursor, setCursor] = useState(0) // 몇 번째 문서를 읽는 중인지 (누적)
  const [line, setLine] = useState(-1)
  const [focus, setFocus] = useState<TopicId | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [totals, setTotals] = useState<Record<TopicId, number>>(
    () => Object.fromEntries(TOPICS.map((t) => [t.id, 0])) as Record<TopicId, number>,
  )
  const [apiOk, setApiOk] = useState<boolean | null>(null)

  const pool = useMemo(() => ITEMS.filter((i) => enabled.has(i.source)), [enabled])
  const cur: RadarItem | undefined = pool.length ? pool[cursor % pool.length] : undefined
  const segs = useMemo<Segment[][]>(
    () => (cur ? cur.lines.map((l) => segment(l, TOPICS, cur.entities)) : []),
    [cur],
  )

  useEffect(() => {
    fetch('/api/health')
      .then((r) => setApiOk(r.ok))
      .catch(() => setApiOk(false))
  }, [])

  const finishDoc = useCallback(() => {
    if (!cur) return
    const v: Partial<Record<TopicId, number>> = {}
    for (const s of segs) for (const [k, n] of Object.entries(lineVotes(s))) v[k as TopicId] = (v[k as TopicId] ?? 0) + n
    setTotals((t) => {
      const next = { ...t }
      for (const [k, n] of Object.entries(v)) next[k as TopicId] += n
      return next
    })
    const top = (Object.entries(v).sort((a, b) => b[1] - a[1])[0]?.[0] as TopicId | undefined) ?? cur.labels[0]
    setRows((r) => [{ key: `${cursor}-${cur.id}`, title: cur.title, topic: top, score: overall(cur), hoursAgo: cur.hoursAgo }, ...r].slice(0, 40))
  }, [cur, segs, cursor])

  const step = useCallback(() => {
    if (!cur) return
    if (line < cur.lines.length - 1) setLine((l) => l + 1)
    else {
      finishDoc()
      setCursor((c) => c + 1)
      setLine(-1)
    }
  }, [cur, line, finishDoc])

  useEffect(() => {
    if (!playing) return
    const t = window.setTimeout(step, 1400 / speed)
    return () => window.clearTimeout(t)
  }, [playing, speed, step])

  // 문서 안에서 지금까지 읽은 줄의 주제 표
  const docVotes = useMemo(() => {
    const v: Partial<Record<TopicId, number>> = {}
    segs.slice(0, line + 1).forEach((s) => {
      for (const [k, n] of Object.entries(lineVotes(s))) v[k as TopicId] = (v[k as TopicId] ?? 0) + n
    })
    return v
  }, [segs, line])
  const curLineVotes = line >= 0 && segs[line] ? lineVotes(segs[line]) : {}
  const docTot = Object.values(docVotes).reduce((a, b) => a + (b ?? 0), 0) || 1
  const allTot = Object.values(totals).reduce((a, b) => a + b, 0) || 1
  const stageIdx = cur ? Math.min(STAGES.length - 1, Math.floor(((line + 1) / cur.lines.length) * STAGES.length)) : -1

  // 단어 → 주제 연결선
  const stageRef = useRef<HTMLDivElement>(null)
  const [wires, setWires] = useState<{ d: string; c: string; x1: number; y1: number; x2: number; y2: number }[]>([])
  useLayoutEffect(() => {
    const draw = () => {
      const wrap = stageRef.current
      if (!wrap || window.innerWidth < 860) return setWires([])
      const box = wrap.getBoundingClientRect()
      const out: typeof wires = []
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
  }, [line, cursor, focus])

  const toggleSrc = (id: SourceId) =>
    setEnabled((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const queue = pool.length ? Array.from({ length: Math.min(4, pool.length - 1) }, (_, k) => pool[(cursor + 1 + k) % pool.length]) : []

  return (
    <div className="app">
      <header className="top">
        <h1>AI Radar</h1>
        <nav className="tabs" aria-hidden="true">
          <span className="on">RADAR</span><span>TRENDS</span><span>ASK</span><span>SOURCES</span>
        </nav>
        <span className="badge" title="레포·모델·논문·수치는 모두 지어낸 예시입니다">예시 데이터</span>
        <span className={`api ${apiOk ? 'ok' : ''}`}>API {apiOk === null ? '…' : apiOk ? '연결됨' : '미연결'}</span>
        <div className="ctrl">
          <span className={`live ${playing ? '' : 'paused'}`}>{playing ? '재생 중' : '일시정지'}</span>
          <button type="button" onClick={() => setPlaying((p) => !p)}>{playing ? '일시정지' : '재생'}</button>
          <button type="button" onClick={step}>한 줄 진행</button>
          <label className="lbl" htmlFor="speed">속도</label>
          <input id="speed" type="range" min={0.5} max={4} step={0.5} value={speed} onChange={(e) => setSpeed(+e.target.value)} />
          <span className="num">{speed.toFixed(1)}×</span>
        </div>
      </header>

      <div className="stages">
        {STAGES.map((s, i) => (
          <span key={s} className="stg">
            <span className={`st ${i === stageIdx ? 'on' : i < stageIdx ? 'done' : ''}`}>{s}</span>
            {i < STAGES.length - 1 && <span className="arrow">—</span>}
          </span>
        ))}
        <span className="meta">처리 {rows.length}건 · 대기 {queue.length}</span>
      </div>

      <div className="grid">
        <aside className="panel left">
          <h2>소스 <span>{enabled.size}/{SOURCES.length}</span></h2>
          <div className="srcs">
            {SOURCES.map((s) => (
              <label key={s.id} className="src">
                <input type="checkbox" checked={enabled.has(s.id)} onChange={() => toggleSrc(s.id)} /> {s.name}
              </label>
            ))}
          </div>
          <h2>대기열 <span>{queue.length}</span></h2>
          <div className="queue">
            {cur && (
              <div className="q reading"><div className="k"><span>{srcName(cur.source)} · {KIND_LABEL[cur.kind]}</span><b>READING</b></div><div className="t">{cur.title}</div></div>
            )}
            {queue.map((d, k) => (
              <div key={`${d.id}-${k}`} className="q"><div className="k"><span>{srcName(d.source)} · {KIND_LABEL[d.kind]}</span><b>QUEUED</b></div><div className="t">{d.title}</div></div>
            ))}
            {!cur && <div className="empty">켜진 소스가 없다</div>}
          </div>
          <div className="stats">
            <div className="stat"><b>{rows.length}</b><span>처리한 항목</span></div>
            <div className="stat"><b>{rows.filter((r) => r.score >= 0.7).length}</b><span>주목 (점수 0.7↑)</span></div>
          </div>
        </aside>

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
          <section className="panel reader" aria-live="polite">
            {cur ? (
              <>
                <div className="doc-head">
                  <span className="tk">{KIND_LABEL[cur.kind]}</span>
                  <span className="chip">{srcName(cur.source)}</span>
                  <span>{cur.hoursAgo}시간 전</span>
                  <span className="progress"><i style={{ width: `${((line + 1) / cur.lines.length) * 100}%` }} /></span>
                  <span className="num">line {Math.max(0, line + 1)}/{cur.lines.length}</span>
                </div>
                <div className="headline">{cur.title}</div>
                <div className="ents">
                  {cur.entities.length ? cur.entities.map((e) => <span key={e} className="ent"><b>●</b> {e}</span>) : <span>인식된 엔티티 없음</span>}
                </div>
                <div className="lines">
                  {segs.map((s, i) => (
                    <div key={i} className={`ln ${i < line ? 'read' : i === line ? 'cur' : ''}`}>
                      {s.map((g, j) =>
                        g.kind === 'text' ? <span key={j}>{g.text}</span>
                        : g.kind === 'entity' ? <span key={j} className="ent-w">{g.text}</span>
                        : <span key={j} className={`w topic ${focus && focus !== g.topic ? 'off' : ''}`} data-topic={g.topic} style={{ ['--c' as string]: topicOf(g.topic).color }}>{g.text}</span>,
                      )}
                    </div>
                  ))}
                </div>
                <div className="reader-note">점선 초록 밑줄 = 엔티티(레포·모델·회사) · 색 밑줄 = 그 단어가 표를 던진 주제</div>
              </>
            ) : <div className="empty">소스를 하나 이상 켜라</div>}
          </section>

          <section className="panel">
            <h2>주제 <span>{focus ? <button type="button" className="mini" onClick={() => setFocus(null)}>포커스 해제</button> : '행을 눌러 포커스'}</span></h2>
            <div className="topics">
              {TOPICS.map((t) => (
                <div
                  key={t.id}
                  id={`tp-${t.id}`}
                  className={`tp ${curLineVotes[t.id] ? 'lit' : ''} ${focus === t.id ? 'focus' : focus ? 'dimmed' : ''}`}
                  style={{ ['--c' as string]: t.color }}
                  onClick={() => setFocus((f) => (f === t.id ? null : t.id))}
                >
                  <div className="row1"><span><span className="code">{t.id}</span>{t.name}</span><span className="n">{totals[t.id]}</span></div>
                  <div className="bars">
                    <span className="pale" style={{ width: `${(totals[t.id] / allTot) * 100}%` }} />
                    <span className="bright" style={{ width: `${((docVotes[t.id] ?? 0) / docTot) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
            <div className="legend">흐린 막대 = 지금까지 전체 비율 · 밝은 막대 = 지금 항목의 표</div>
          </section>
        </div>

        <aside className="right">
          <section className="panel sum">
            <h2>요약 · 점수</h2>
            {cur && (
              <>
                <h3>{cur.title}</h3>
                {(['novelty', 'substance', 'relevance'] as const).map((k) => (
                  <div key={k} className="score">
                    <div className="lbl">{k === 'novelty' ? '새로움' : k === 'substance' ? '실질성' : '관심도'}<span className="num">{cur.score[k].toFixed(2)}</span></div>
                    <div className="sbar"><i style={{ width: `${cur.score[k] * 100}%` }} /></div>
                  </div>
                ))}
                <div className="mix">
                  {TOPICS.filter((t) => docVotes[t.id]).map((t) => <i key={t.id} style={{ width: `${((docVotes[t.id] ?? 0) / docTot) * 100}%`, background: t.color }} />)}
                </div>
                <h2 style={{ marginTop: 12 }}>같은 사건 <span>{cur.links.length}곳</span></h2>
                <ul className="links">
                  {cur.links.map((l) => <li key={l.label}><span className="chip">{srcName(l.source)}</span> {l.label}</li>)}
                </ul>
              </>
            )}
          </section>
          <section className="panel">
            <h2>처리 기록 <span>{focus ? `${focus}만` : `${rows.length} rows`}</span></h2>
            <div className="tablewrap">
              <table>
                <thead><tr><th>AGO</th><th>TOPIC</th><th>SCORE</th><th>TITLE</th></tr></thead>
                <tbody>
                  {rows.filter((r) => !focus || r.topic === focus).map((r) => (
                    <tr key={r.key} className="new">
                      <td>{r.hoursAgo}h</td>
                      <td style={{ color: topicOf(r.topic).color }}>{r.topic}</td>
                      <td className={r.score >= 0.7 ? 'p' : 'z'}>{r.score.toFixed(2)}</td>
                      <td className="ttl">{r.title}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </aside>
      </div>

      <div className="h2 lbl">급상승 · 24시간</div>
      <div className="tickers">
        {SURGES.map((s) => (
          <div key={s.name} className={`tkc ${cur?.entities.includes(s.name) ? 'cur' : ''}`}>
            <div className="r"><b>{s.name}</b><span className="up">+{s.delta.toLocaleString()}{s.unit}</span></div>
            <div className="r sub"><span>{KIND_LABEL[s.kind]}</span><span>{s.total.toLocaleString()}</span></div>
            <div className="sbar"><i style={{ width: `${Math.min(100, (s.delta / s.total) * 100)}%` }} /></div>
          </div>
        ))}
      </div>

      <div className="bottom">
        <TrendChart focus={focus} />
        <section className="panel ask">
          <h2>질문하기 <span>v2 · RAG</span></h2>
          <input type="text" disabled placeholder="이번 주 에이전트 프레임워크 동향은?" />
          <div className="hint">수집한 항목을 근거로 출처를 달아 답한다. 인덱스·검색 구현 후 켜진다.</div>
        </section>
      </div>
      <footer className="foot">
        <span>점수 = (새로움 + 실질성 + 관심도) ÷ 3</span>
        <span>주제는 단어 목록 투표로 표시한다. 실제 분류는 LLM이 맡는다.</span>
      </footer>
    </div>
  )
}

function TrendChart({ focus }: { focus: TopicId | null }) {
  const W = 640, H = 130, pad = 22
  const max = Math.max(...Object.values(TREND).flat())
  const x = (i: number) => pad + (i / 13) * (W - pad - 8)
  const y = (v: number) => H - 14 - (v / max) * (H - 28)
  return (
    <section className="panel chart">
      <h2>주제별 언급량 · 14일 <span>{focus ?? '전체'}</span></h2>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="주제별 최근 14일 언급량">
        <line x1={pad} x2={W - 8} y1={H - 14} y2={H - 14} className="axis" />
        <text x={2} y={y(max) + 4} className="tick">{max}</text>
        <text x={2} y={H - 11} className="tick">0</text>
        {TOPICS.map((t) => {
          const pts = TREND[t.id]
          const on = !focus || focus === t.id
          return (
            <g key={t.id} opacity={on ? 1 : 0.15}>
              <polyline fill="none" stroke={t.color} strokeWidth={focus === t.id ? 2 : 1.3} points={pts.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
              <circle cx={x(13)} cy={y(pts[13])} r={2.6} fill={t.color} />
            </g>
          )
        })}
      </svg>
      <div className="legend">
        {TOPICS.map((t) => <span key={t.id}><b style={{ color: t.color }}>■</b> {t.id}</span>)}
      </div>
    </section>
  )
}
