import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AskView } from './components/AskView'
import { GraphView } from './components/GraphView'
import { RadarView } from './components/RadarView'
import { SourcesView } from './components/SourcesView'
import { StageBar } from './components/StageBar'
import { StudioView } from './components/StudioView'
import { TrendsView } from './components/TrendsView'
import { useRadarData } from './hooks/useApi'
import { latestEvent, useEvents } from './hooks/useEvents'
import { useFeedback } from './hooks/useFeedback'
import type { GraphMode } from './hooks/useGraph'
import { useReader } from './hooks/useReader'
import { useUrlState } from './hooks/useUrlState'
import { resolveEntityId } from './graph'
import { MOCK_ITEMS } from './mock'
import { RANGES, STAGES } from './topics'
import { relTime, useNow } from './time'
import type { Density, ItemOut, ListTab, StageEventOut, Tab, TopicId } from './types'

const TAB_LABEL: [Tab, string][] = [
  ['radar', 'RADAR'],
  ['trends', 'TRENDS'],
  ['graph', 'GRAPH'],
  ['ask', 'ASK'],
  ['sources', 'SOURCES'],
  ['studio', 'STUDIO'],
]

const DENSITY_KEY = 'ai-radar.density.v1'
const loadDensity = (): Density => {
  try {
    return window.localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable'
  } catch {
    return 'comfortable'
  }
}

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

export default function App() {
  const [url, setUrl] = useUrlState()
  const { tab, topic, q, range, list } = url
  const { data, refresh, ensureItem } = useRadarData({ topic, q, range, withOff: tab === 'radar' && list === 'off' })
  const now = useNow(15_000)

  const [reducedMotion] = useState(prefersReducedMotion)
  const [playing, setPlaying] = useState(() => !prefersReducedMotion())
  const [density, setDensityState] = useState<Density>(loadDensity)
  const setDensity = useCallback((d: Density) => {
    setDensityState(d)
    try {
      window.localStorage.setItem(DENSITY_KEY, d)
    } catch {
      // 저장소를 못 쓰면 이번 세션에서만 기억한다
    }
  }, [])

  const reader = useReader(data.items, playing && tab === 'radar', 1)
  const feedback = useFeedback(data.mode)

  // 실데이터 항목 찾기: 목록 → 주제 밖 목록 → 따로 받아 둔 것 → /items/{id}
  const dataRef = useRef(data)
  useEffect(() => {
    dataRef.current = data
  }, [data])
  const findItem = useCallback(
    async (id: number): Promise<ItemOut | null> => {
      const d = dataRef.current
      if (d.mode === 'mock') return MOCK_ITEMS.find((i) => i.id === id) ?? null
      if (d.mode !== 'real') return null
      return d.items.find((i) => i.id === id) ?? d.off?.items.find((i) => i.id === id) ?? d.extra[id] ?? (await ensureItem(id))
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
      document.querySelector('.cls')?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' })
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
  const onList = useCallback((l: ListTab) => setUrl({ list: l }), [setUrl])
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

  // 검색: 입력은 바로 보이고, URL·요청은 0.35초 뒤에. ⌘K / Ctrl+K / '/' 로 포커스
  const searchRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(q)
  const [prevQ, setPrevQ] = useState(q)
  if (prevQ !== q) {
    setPrevQ(q)
    setDraft(q)
  }
  useEffect(() => {
    if (draft === q) return
    const t = window.setTimeout(() => setUrl(tab === 'radar' ? { q: draft } : { q: draft, tab: 'radar' }), 350)
    return () => window.clearTimeout(t)
  }, [draft, q, tab, setUrl])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target
      const typing = el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
      if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      } else if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        searchRef.current?.focus()
      } else if (e.key === 'Escape' && el === searchRef.current) {
        searchRef.current?.blur()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const cur = reader.cur
  const simulatedIdx = cur ? Math.min(STAGES.length - 1, Math.floor(((reader.line + 1) / Math.max(1, reader.lines.length)) * STAGES.length)) : -1
  const last = useMemo(() => latestEvent(sse.stages), [sse.stages])
  const lastAt = last?.created_at ?? sse.latest?.created_at ?? null
  const interval = data.stats.collect_interval_min
  const workerAge = lastAt ? now - Date.parse(lastAt) : null
  const worker =
    data.mode !== 'real' || workerAge === null
      ? { tone: 'idle', text: 'worker —' }
      : workerAge < 2 * interval * 60_000
        ? { tone: 'ok', text: 'worker ok' }
        : workerAge < 6 * interval * 60_000
          ? { tone: 'warn', text: `worker late · ${relTime(lastAt, now)}` }
          : { tone: 'bad', text: `worker stale · ${relTime(lastAt, now)}` }
  const clockText = new Date(now).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
  const sseOpen = sse.state === 'open'

  const badge =
    tab === 'graph' ? (
      graphMode === 'real' ? <span className="badge real">실데이터 · 그래프</span>
      : graphMode === 'mock' ? <span className="badge warn" title="노드·관계·수치는 모두 지어낸 예시입니다">예시 데이터</span>
      : graphMode === 'empty' ? <span className="badge">엔티티 없음</span>
      : <span className="badge">불러오는 중</span>
    ) : data.mode === 'real' ? (
      <span className="badge real" title={data.updatedAt ? `갱신 ${new Date(data.updatedAt).toLocaleString('ko-KR')}` : undefined}>
        실데이터{data.updatedAt ? ` · ${relTime(new Date(data.updatedAt).toISOString(), now)}` : ''}
      </span>
    ) : data.mode === 'mock' ? (
      <span className="badge warn" title="레포·모델·논문·수치는 모두 지어낸 예시입니다">예시 데이터</span>
    ) : (
      <span className="badge">불러오는 중</span>
    )

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4.5" /><path d="M12 12l6.5-6.5" /></svg>
          <span className="wordmark">AI RADAR</span>
        </div>
        <nav className="tabs" aria-label="보기">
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
        <div className="top-r">
          <label className="kbar" onMouseDown={(e) => { if (e.target !== searchRef.current) { e.preventDefault(); searchRef.current?.focus() } }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
            <input
              ref={searchRef}
              type="search"
              value={draft}
              placeholder="항목 검색 (제목·요약)"
              aria-label="항목 검색"
              aria-keyshortcuts={isMac ? 'Meta+K /' : 'Control+K /'}
              onChange={(e) => setDraft(e.target.value)}
            />
            {draft ? (
              <button type="button" className="kbar-x" aria-label="검색어 지우기" onClick={() => { setDraft(''); setUrl({ q: '' }) }}>×</button>
            ) : (
              <kbd>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
            )}
          </label>
          <div role="group" aria-label="기간" className="seg2 bordered panelbg">
            {RANGES.map((r) => (
              <button key={r.id} type="button" aria-pressed={range === r.id} className={range === r.id ? 'on' : ''} title={r.name} onClick={() => setUrl({ range: r.id })}>{r.label}</button>
            ))}
          </div>
          <span className={`livechip ${sseOpen ? 'on' : ''}`} title={sseOpen ? '이벤트 스트림 연결됨' : sse.state === 'retrying' ? '이벤트 스트림 재연결 중' : '이벤트 스트림 연결 중'}>
            <i aria-hidden="true" />
            <span>{sseOpen ? 'LIVE' : 'OFFLINE'}</span> <span className="num">{clockText}</span>
          </span>
          {badge}
          {data.apiOk === false && <span className="badge bad">API 미연결{data.mode === 'real' ? ' · 이전 데이터' : ''}</span>}
        </div>
      </header>

      <StageBar stages={sse.stages} simulatedIdx={sse.events.length || data.mode === 'real' ? -1 : simulatedIdx} intervalMin={interval} now={now} />

      <div className="content">
        {tab === 'radar' && (
          <RadarView
            data={data}
            reader={reader}
            playing={playing}
            onToggle={() => setPlaying((v) => !v)}
            reducedMotion={reducedMotion}
            focus={topic}
            onFocus={onFocus}
            q={q}
            range={range}
            list={list}
            onList={onList}
            density={density}
            onDensity={setDensity}
            fb={feedback.get}
            onFeedback={(id, kind) => void feedback.send(id, kind)}
            onPick={onPick}
            onPickId={onPickId}
            onEntity={onEntity}
            lastEventAt={lastAt}
            now={now}
          />
        )}
        {tab === 'trends' && <TrendsView trend={data.trends} surges={data.surges} focus={topic} onPick={onPickId} />}
        {tab === 'graph' && <GraphView url={url} setUrl={setUrl} now={now} onMode={setGraphMode} />}
        {tab === 'ask' && <AskView llmEnabled={data.mode === 'real' ? data.stats.llm_enabled : null} incoming={null} />}
        {tab === 'studio' && <StudioView url={url} setUrl={setUrl} />}
        {tab === 'sources' && <SourcesView mode={data.mode} sources={data.sources} stats={data.stats} events={sse.events} sse={sse.state} now={now} />}
      </div>

      <footer className="statusbar">
        <span className={`wk ${worker.tone}`}><i aria-hidden="true" />{worker.text}</span>
        <span>cycle {interval}m</span>
        <span>model {data.mode === 'real' ? data.stats.model_bulk || 'off (LLM 꺼짐)' : '—'}</span>
        <span>prompt {data.mode === 'real' ? data.stats.prompt_version || '—' : '—'}</span>
        <span>db postgres+pgvector</span>
        <span className="sb-r">{data.mode === 'mock' ? '예시 데이터 · ' : ''}access {typeof window !== 'undefined' ? window.location.hostname : ''}</span>
      </footer>
    </div>
  )
}
