import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AskView } from './components/AskView'
import { GraphView } from './components/GraphView'
import { RadarView } from './components/RadarView'
import { SourcesView } from './components/SourcesView'
import { StageBar } from './components/StageBar'
import { TrendsView } from './components/TrendsView'
import { useRadarData } from './hooks/useApi'
import { useEvents } from './hooks/useEvents'
import { useFeedback } from './hooks/useFeedback'
import type { GraphMode } from './hooks/useGraph'
import { useReader } from './hooks/useReader'
import { useUrlState } from './hooks/useUrlState'
import { resolveEntityId } from './graph'
import { MOCK_ITEMS } from './mock'
import { SOURCES, STAGES } from './topics'
import { relTime, useNow } from './time'
import type { ItemOut, SourceId, StageEventOut, Tab, TopicId } from './types'

const TAB_LABEL: [Tab, string][] = [
  ['radar', 'RADAR'],
  ['trends', 'TRENDS'],
  ['graph', 'GRAPH'],
  ['ask', 'ASK'],
  ['sources', 'SOURCES'],
]

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export default function App() {
  const [url, setUrl] = useUrlState()
  const { tab, topic, q } = url
  const { data, refresh, ensureItem } = useRadarData({ topic, q })
  const now = useNow(30_000)

  const [playing, setPlaying] = useState(() => !prefersReducedMotion())
  const [speed, setSpeed] = useState(1)
  const [enabled, setEnabled] = useState<Set<SourceId>>(() => new Set(SOURCES.map((s) => s.id)))
  const [askIncoming, setAskIncoming] = useState<{ question: string; nonce: number } | null>(null)

  const pool = useMemo(() => data.items.filter((i) => enabled.has(i.source)), [data.items, enabled])
  const reader = useReader(pool, playing && tab === 'radar', speed)
  const feedback = useFeedback(data.mode)

  // 실데이터 항목 찾기: 목록 → 따로 받아 둔 것 → /items/{id}
  const dataRef = useRef(data)
  useEffect(() => {
    dataRef.current = data
  }, [data])
  const findItem = useCallback(
    async (id: number): Promise<ItemOut | null> => {
      const d = dataRef.current
      if (d.mode === 'mock') return MOCK_ITEMS.find((i) => i.id === id) ?? null
      if (d.mode !== 'real') return null
      return d.items.find((i) => i.id === id) ?? d.extra[id] ?? (await ensureItem(id))
    },
    [ensureItem],
  )

  // SSE: progress 이벤트의 item_id 는 "지금 읽는 항목"으로 줄 세우고, INDEX done 이면 목록을 새로 받는다
  const [liveQueue, setLiveQueue] = useState<number[]>([])
  const lastRefresh = useRef(0)
  const onEvent = useCallback(
    (e: StageEventOut) => {
      if (e.status === 'progress' && e.item_id !== null && dataRef.current.mode === 'real') {
        const id = e.item_id
        setLiveQueue((qq) => (qq.includes(id) ? qq : [...qq, id].slice(-5)))
      }
      if (e.stage === 'INDEX' && e.status === 'done' && Date.now() - lastRefresh.current > 3000) {
        lastRefresh.current = Date.now()
        void refresh()
      }
    },
    [refresh],
  )
  const sse = useEvents(onEvent)

  const { pin, pinnedId } = reader
  useEffect(() => {
    if (pinnedId !== null || liveQueue.length === 0) return
    const [id, ...rest] = liveQueue
    let cancelled = false
    void (async () => {
      const it = await findItem(id)
      if (cancelled) return
      setLiveQueue(rest)
      if (it && dataRef.current.mode === 'real') pin(it, true)
    })()
    return () => {
      cancelled = true
    }
  }, [liveQueue, pinnedId, findItem, pin])

  const goTab = useCallback((t: Tab) => setUrl({ tab: t }), [setUrl])
  const onPick = useCallback(
    (item: ItemOut) => {
      pin(item, false)
      setUrl({ tab: 'radar' })
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    },
    [pin, setUrl],
  )
  const onPickId = useCallback(
    (id: number) => {
      void (async () => {
        const it = await findItem(id)
        if (it) onPick(it)
      })()
    },
    [findItem, onPick],
  )
  const onFocus = useCallback((t: TopicId | null) => setUrl({ topic: t }), [setUrl])
  const onSearch = useCallback((s: string) => setUrl({ q: s }), [setUrl])
  const onAsk = useCallback(
    (question: string) => {
      setAskIncoming({ question, nonce: Date.now() })
      setUrl({ tab: 'ask' })
    },
    [setUrl],
  )
  // 리더 엔티티 칩 → GRAPH 탭. 이름으로 노드 id 를 찾고, 없으면 검색창에 이름을 채워 연다.
  const [graphMode, setGraphMode] = useState<GraphMode>('loading')
  const onEntity = useCallback(
    (name: string) => {
      void (async () => {
        const id = await resolveEntityId(name, dataRef.current.mode !== 'real')
        setUrl(id !== null ? { tab: 'graph', center: id, find: '' } : { tab: 'graph', center: null, find: name })
      })()
    },
    [setUrl],
  )

  const toggleSrc = (id: SourceId) =>
    setEnabled((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const cur = reader.cur
  const simulatedIdx = cur ? Math.min(STAGES.length - 1, Math.floor(((reader.line + 1) / Math.max(1, reader.lines.length)) * STAGES.length)) : -1
  const meta =
    data.mode === 'real'
      ? `24h ${data.stats.items_24h}건 · 대기 ${data.stats.pending}${data.stats.failed ? ` · 실패 ${data.stats.failed}` : ''}`
      : `처리 ${reader.rows.length}건 · 대기 ${reader.queue.length}`

  return (
    <div className="app">
      <header className="top">
        <h1>AI Radar</h1>
        <nav className="tabs" aria-label="화면">
          {TAB_LABEL.map(([t, label]) => (
            <a
              key={t}
              href={`?tab=${t}`}
              className={tab === t ? 'on' : ''}
              aria-current={tab === t ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault()
                goTab(t)
              }}
            >
              {label}
            </a>
          ))}
        </nav>
        {tab === 'graph' ? (
          graphMode === 'real' ? (
            <span className="badge real">실데이터 · 그래프</span>
          ) : graphMode === 'mock' ? (
            <span className="badge" title="노드·관계·수치는 모두 지어낸 예시입니다">예시 데이터</span>
          ) : graphMode === 'empty' ? (
            <span className="badge dim">엔티티 없음</span>
          ) : (
            <span className="badge dim">불러오는 중</span>
          )
        ) : data.mode === 'real' ? (
          <span className="badge real" title={data.updatedAt ? new Date(data.updatedAt).toLocaleString('ko-KR') : undefined}>
            실데이터{data.updatedAt ? ` · ${relTime(new Date(data.updatedAt).toISOString(), now)} 갱신` : ''}
          </span>
        ) : data.mode === 'mock' ? (
          <span className="badge" title="레포·모델·논문·수치는 모두 지어낸 예시입니다">예시 데이터</span>
        ) : (
          <span className="badge dim">불러오는 중</span>
        )}
        <span className={`api ${data.apiOk ? 'ok' : ''}`}>
          API {data.apiOk === null ? '…' : data.apiOk ? '연결됨' : '미연결'}
          {data.mode === 'real' && data.apiOk === false ? ' (이전 데이터)' : ''}
        </span>
        {tab === 'radar' && (
          <div className="ctrl">
            <span className={`live ${playing ? '' : 'paused'}`}>{playing ? '재생 중' : '일시정지'}</span>
            <button type="button" onClick={() => setPlaying((v) => !v)}>{playing ? '일시정지' : '재생'}</button>
            <button type="button" onClick={reader.step}>한 줄 진행</button>
            <label className="lbl" htmlFor="speed">속도</label>
            <input id="speed" type="range" min={0.5} max={4} step={0.5} value={speed} onChange={(e) => setSpeed(+e.target.value)} />
            <span className="num">{speed.toFixed(1)}×</span>
          </div>
        )}
      </header>

      <StageBar latest={sse.latest} simulatedIdx={simulatedIdx} meta={meta} now={now} />

      {tab === 'radar' && (
        <RadarView
          data={data}
          reader={reader}
          pool={pool}
          playing={playing}
          focus={topic}
          onFocus={onFocus}
          q={q}
          onSearch={onSearch}
          enabled={enabled}
          onToggleSrc={toggleSrc}
          fb={feedback.get}
          onFeedback={(id, kind) => void feedback.send(id, kind)}
          onPick={onPick}
          onPickId={onPickId}
          onAsk={onAsk}
          onEntity={onEntity}
          now={now}
        />
      )}
      {tab === 'trends' && <TrendsView trend={data.trends} surges={data.surges} focus={topic} onPick={onPickId} />}
      {tab === 'graph' && <GraphView url={url} setUrl={setUrl} now={now} onMode={setGraphMode} />}
      {tab === 'ask' && <AskView llmEnabled={data.mode === 'real' ? data.stats.llm_enabled : null} incoming={askIncoming} />}
      {tab === 'sources' && <SourcesView mode={data.mode} sources={data.sources} stats={data.stats} events={sse.events} sse={sse.state} now={now} />}

      <footer className="foot">
        <span>점수 = 새로움 · 실질성 · 관심도 → 종합(overall)</span>
        <span>색 밑줄은 단어 목록 투표다. 실제 분류(라벨)는 LLM이 맡는다.</span>
        {data.mode === 'real' && <span>60초마다 · 색인 완료 시 자동 갱신</span>}
      </footer>
    </div>
  )
}
