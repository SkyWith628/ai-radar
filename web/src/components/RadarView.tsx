import { useEffect, useState, type FormEvent } from 'react'
import type { FeedbackState } from '../hooks/useFeedback'
import type { RadarData } from '../hooks/useApi'
import type { useReader } from '../hooks/useReader'
import { KIND_LABEL, SOURCES, srcName } from '../topics'
import type { FeedbackKind, ItemOut, SourceId, TopicId } from '../types'
import { ItemTable } from './ItemTable'
import { ReadLog, ScorePanel, SurgeStrip } from './Panels'
import { Reader } from './Reader'
import { TrendChart } from './TrendChart'

interface Props {
  data: RadarData
  reader: ReturnType<typeof useReader>
  pool: ItemOut[]
  playing: boolean
  focus: TopicId | null
  onFocus: (t: TopicId | null) => void
  q: string
  onSearch: (q: string) => void
  enabled: Set<SourceId>
  onToggleSrc: (id: SourceId) => void
  fb: (id: number) => FeedbackState
  onFeedback: (id: number, kind: FeedbackKind) => void
  onPick: (item: ItemOut) => void
  onPickId: (id: number) => void
  onAsk: (q: string) => void
  onEntity: (name: string) => void
  now: number
}

export function RadarView(p: Props) {
  const { data, reader, focus } = p
  const mock = data.mode !== 'real'
  const cur = reader.cur

  // 검색어: 입력은 바로 보이고, URL·요청은 0.35초 뒤에
  const [draft, setDraft] = useState(p.q)
  const [prevQ, setPrevQ] = useState(p.q)
  if (prevQ !== p.q) {
    setPrevQ(p.q)
    setDraft(p.q)
  }
  const { onSearch, q } = p
  useEffect(() => {
    if (draft === q) return
    const t = window.setTimeout(() => onSearch(draft), 350)
    return () => window.clearTimeout(t)
  }, [draft, q, onSearch])

  const [askDraft, setAskDraft] = useState('')
  const submitAsk = (e: FormEvent) => {
    e.preventDefault()
    if (askDraft.trim().length >= 2) p.onAsk(askDraft.trim())
  }

  const threshold = data.stats.notable_threshold
  const notable = data.mode === 'real' ? data.stats.notable_24h : reader.rows.filter((r) => (r.score ?? 0) >= threshold).length
  const processed = data.mode === 'real' ? data.stats.items_24h : reader.rows.length
  const emptyText = data.mode === 'loading'
    ? '불러오는 중…'
    : p.enabled.size === 0
      ? '소스를 하나 이상 켜라'
      : p.q || focus
        ? '조건에 맞는 항목이 없다'
        : '아직 수집된 항목이 없다'

  return (
    <>
      <div className="grid">
        <aside className="panel left">
          <h2>검색 {p.q && <span><button type="button" className="mini" onClick={() => { setDraft(''); onSearch('') }}>지우기</button></span>}</h2>
          <input
            className="search"
            type="search"
            value={draft}
            placeholder="제목·요약·엔티티 검색"
            aria-label="항목 검색"
            onChange={(e) => setDraft(e.target.value)}
          />
          <h2>소스 <span>{p.enabled.size}/{SOURCES.length}</span></h2>
          <div className="srcs">
            {SOURCES.map((s) => (
              <label key={s.id} className="src">
                <input type="checkbox" checked={p.enabled.has(s.id)} onChange={() => p.onToggleSrc(s.id)} /> {s.name}
              </label>
            ))}
          </div>
          <h2>대기열 <span>{reader.queue.length}</span></h2>
          <div className="queue">
            {cur && (
              <div className="q reading"><div className="k"><span>{srcName(cur.source)} · {KIND_LABEL[cur.kind]}</span><b>{reader.live ? 'LIVE' : 'READING'}</b></div><div className="t">{cur.title}</div></div>
            )}
            {reader.queue.map((d, k) => (
              <button type="button" key={`${d.id}-${k}`} className="q" onClick={() => p.onPick(d)}>
                <div className="k"><span>{srcName(d.source)} · {KIND_LABEL[d.kind]}</span><b>QUEUED</b></div><div className="t">{d.title}</div>
              </button>
            ))}
            {!cur && <div className="empty">{emptyText}</div>}
          </div>
          <div className="stats">
            <div className="stat"><b>{processed}</b><span>{data.mode === 'real' ? '24시간 수집' : '처리한 항목'}</span></div>
            <div className="stat"><b>{notable}</b><span title={`최근 7일 점수 상위 15% (기준 ${threshold.toFixed(2)})`}>주목 ({threshold.toFixed(2)}↑)</span></div>
          </div>
        </aside>

        <Reader
          cur={cur}
          live={reader.live}
          line={reader.line}
          lines={reader.lines}
          segs={reader.segs}
          playing={p.playing}
          docKey={reader.docKey}
          focus={focus}
          onFocus={p.onFocus}
          totals={reader.totals}
          docVotes={reader.docVotes}
          curLineVotes={reader.curLineVotes}
          fb={cur ? p.fb(cur.id) : null}
          onFeedback={p.onFeedback}
          mock={mock}
          now={p.now}
          emptyText={emptyText}
          onEntity={p.onEntity}
        />

        <aside className="right">
          <ScorePanel cur={cur} docVotes={reader.docVotes} mock={mock} />
          <ReadLog rows={reader.rows} focus={focus} now={p.now} onPick={p.onPickId} notable={threshold} />
        </aside>
      </div>

      <div className="h2 lbl">급상승 · 24시간</div>
      <SurgeStrip surges={data.surges} cur={cur} onPick={p.onPickId} />

      <ItemTable
        items={p.pool}
        total={data.total}
        curId={cur?.id}
        now={p.now}
        mock={mock}
        fb={p.fb}
        onFeedback={p.onFeedback}
        onPick={p.onPick}
        title={`항목${focus ? ` · ${focus}` : ''}${p.q ? ` · “${p.q}”` : ''}`}
        notable={threshold}
      />

      <div className="bottom">
        <TrendChart trend={data.trends} focus={focus} />
        <section className="panel ask">
          <h2>질문하기 <span>RAG</span></h2>
          <form onSubmit={submitAsk}>
            <input type="text" value={askDraft} maxLength={500} onChange={(e) => setAskDraft(e.target.value)} placeholder="이번 주 에이전트 프레임워크 동향은?" aria-label="질문" />
          </form>
          <div className="hint">엔터를 누르면 ASK 탭에서 수집한 항목을 근거로 출처를 달아 답한다.</div>
        </section>
      </div>
    </>
  )
}
