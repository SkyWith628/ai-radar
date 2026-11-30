import { Suspense, lazy, useCallback, useEffect, useMemo, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { KIND_NAME, fmtNpmi, invalidateEntityIndex, nodeColor } from '../graph'
import { useEntityDetail, useGraphData, useMergeSuggestions, type GraphMode } from '../hooks/useGraph'
import { DEFAULT_MIN_NPMI, ENTITY_KINDS, GRAPH_DAYS, MIN_COUNTS, type UrlState } from '../hooks/useUrlState'
import { TOPICS } from '../topics'
import { relTime } from '../time'
import type { GraphNode } from '../types'
import { EntityDetail, MergeSuggestions, type GraphChange } from './EntityPanel'

// sigma·graphology 는 크다: GRAPH 탭 데스크탑에서만 따로 받는다
const GraphCanvas = lazy(async () => ({ default: (await import('./GraphCanvas')).GraphCanvas }))

function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (cb: () => void) => {
      const m = window.matchMedia(query)
      m.addEventListener('change', cb)
      return () => m.removeEventListener('change', cb)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false)
}

interface Props {
  url: UrlState
  setUrl: (patch: Partial<UrlState>, push?: boolean) => void
  now: number
  onMode: (m: GraphMode) => void
}

const MATCH_LIMIT = 8
const MOBILE_LIST_LIMIT = 40

const byMentions = (a: GraphNode, b: GraphNode): number => b.mentions - a.mentions || a.name.localeCompare(b.name)

function findNodes(nodes: GraphNode[], q: string): GraphNode[] {
  const s = q.trim().toLowerCase()
  if (!s) return []
  const exact = nodes.filter((n) => n.name.toLowerCase() === s)
  const starts = nodes.filter((n) => n.name.toLowerCase().startsWith(s) && !exact.includes(n)).sort(byMentions)
  const rest = nodes.filter((n) => n.name.toLowerCase().includes(s) && !n.name.toLowerCase().startsWith(s)).sort(byMentions)
  return [...exact, ...starts, ...rest]
}

export function GraphView({ url, setUrl, now, onMode }: Props) {
  const { days, topic, kind, minNpmi, minCount, center, find } = url
  const mobile = useMedia('(max-width: 860px)')
  const reducedMotion = useMedia('(prefers-reduced-motion: reduce)')
  const [showMock, setShowMock] = useState(false)
  const [nonce, setNonce] = useState(0)
  const [flash, setFlash] = useState<string | null>(null)

  // API 에 넘길 center: 지금 그래프에 없는 노드로 옮길 때만 바꿔 다시 받는다(클릭마다 다시 배치하지 않게)
  const [anchor, setAnchor] = useState<number | null>(center)
  const g = useGraphData({ days, topic, kind, minNpmi, minCount, anchor }, showMock, nonce)
  const nodes = useMemo(() => g.graph?.nodes ?? [], [g.graph])
  const nodeIds = useMemo(() => new Set(nodes.map((n) => n.id)), [nodes])
  if (g.mode === 'real' && center !== null && !nodeIds.has(center) && anchor !== center) setAnchor(center)

  const mock = g.mode === 'mock'
  useEffect(() => onMode(g.mode), [g.mode, onMode])

  const detail = useEntityDetail(center, mock, Math.max(days, 30), nonce)
  const suggestions = useMergeSuggestions(g.mode, nonce)

  // 최소 강도: 슬라이더는 바로 보이고 URL·요청은 0.3초 뒤에
  const [npmiDraft, setNpmiDraft] = useState(minNpmi)
  const [prevNpmi, setPrevNpmi] = useState(minNpmi)
  if (prevNpmi !== minNpmi) {
    setPrevNpmi(minNpmi)
    setNpmiDraft(minNpmi)
  }
  useEffect(() => {
    if (npmiDraft === minNpmi) return
    const t = window.setTimeout(() => setUrl({ minNpmi: npmiDraft }), 300)
    return () => window.clearTimeout(t)
  }, [npmiDraft, minNpmi, setUrl])

  // 검색: 리더에서 넘어온 이름(find)으로 미리 채운다
  const [search, setSearch] = useState(find)
  const [prevFind, setPrevFind] = useState(find)
  if (prevFind !== find) {
    setPrevFind(find)
    setSearch(find)
  }
  const matches = useMemo(() => findNodes(nodes, search), [nodes, search])

  const goCenter = useCallback((id: number | null) => setUrl({ center: id, find: '' }, true), [setUrl])
  // 좁은 화면: 목록 ↔ 상세를 오갈 때 맨 위부터 보이게
  useEffect(() => {
    if (mobile) window.scrollTo({ top: 0 })
  }, [center, mobile])

  // find 가 정확히 맞는 노드가 있으면 바로 가운데로
  useEffect(() => {
    if (!find || g.mode === 'loading') return
    const hit = findNodes(nodes, find)[0]
    if (hit && hit.name.toLowerCase() === find.trim().toLowerCase()) setUrl({ center: hit.id, find: '' })
  }, [find, nodes, g.mode, setUrl])

  const submitSearch = (e: FormEvent) => {
    e.preventDefault()
    if (matches[0]) {
      goCenter(matches[0].id)
      setSearch(matches[0].name)
    }
  }

  const onChanged = useCallback(
    (c: GraphChange) => {
      invalidateEntityIndex()
      setFlash(c.message)
      if (c.removed !== undefined && c.removed === center) setUrl({ center: c.keep ?? null })
      setNonce((n) => n + 1)
    },
    [center, setUrl],
  )
  useEffect(() => {
    if (!flash) return
    const t = window.setTimeout(() => setFlash(null), 6000)
    return () => window.clearTimeout(t)
  }, [flash])

  const filters = (
    <aside className="panel left gfilters">
      <h2>노드 찾기</h2>
      <form onSubmit={submitSearch} role="search">
        <input
          className="search"
          type="search"
          value={search}
          placeholder="이름으로 찾기 (엔터 = 가운데로)"
          aria-label="노드 이름 검색"
          onChange={(e) => setSearch(e.target.value)}
        />
      </form>
      {search.trim() && !mobile && (
        <ul className="gmatches">
          {matches.slice(0, MATCH_LIMIT).map((n) => (
            <li key={n.id}>
              <button type="button" className="nbr" style={{ ['--c' as string]: nodeColor(n) }} onClick={() => { goCenter(n.id); setSearch(n.name) }}>
                <b>●</b><span className="nm">{n.name}</span><span className="num z">{n.mentions}</span>
              </button>
            </li>
          ))}
          {matches.length === 0 && g.mode !== 'loading' && <li className="empty">지금 그래프에 “{search.trim()}” 노드가 없다. 기간·필터를 넓혀 보라.</li>}
        </ul>
      )}

      <h2>기간</h2>
      <div className="seg" role="group" aria-label="기간">
        {GRAPH_DAYS.map((d) => (
          <button type="button" key={d} aria-pressed={days === d} className={days === d ? 'on' : ''} onClick={() => setUrl({ days: d })}>{d}일</button>
        ))}
      </div>

      <h2>종류 {kind && <span><button type="button" className="mini" onClick={() => setUrl({ kind: null })}>전체</button></span>}</h2>
      <div className="seg wrap" role="group" aria-label="엔티티 종류">
        <button type="button" aria-pressed={kind === null} className={kind === null ? 'on' : ''} onClick={() => setUrl({ kind: null })}>전체</button>
        {ENTITY_KINDS.map((k) => (
          <button type="button" key={k} aria-pressed={kind === k} className={kind === k ? 'on' : ''} onClick={() => setUrl({ kind: kind === k ? null : k })}>{KIND_NAME[k]}</button>
        ))}
      </div>

      <h2>주제 {topic && <span><button type="button" className="mini" onClick={() => setUrl({ topic: null })}>해제</button></span>}</h2>
      <div className="gtopics" role="group" aria-label="주제">
        {TOPICS.map((t) => (
          <button
            type="button"
            key={t.id}
            className={`tchip ${!topic || topic === t.id ? 'on' : ''}`}
            aria-pressed={topic === t.id}
            style={{ ['--c' as string]: t.color }}
            onClick={() => setUrl({ topic: topic === t.id ? null : t.id })}
            title={t.name}
          >
            <b>■</b> {t.id}
          </button>
        ))}
      </div>

      <h2>함께 나온 횟수 <span className="num">≥ {minCount}회</span></h2>
      <div className="seg" role="group" aria-label="함께 나온 사건 수 하한">
        {MIN_COUNTS.map((c) => (
          <button type="button" key={c} aria-pressed={minCount === c} className={minCount === c ? 'on' : ''} onClick={() => setUrl({ minCount: c })}>{c}회+</button>
        ))}
      </div>
      <div className="hint">1회 = 한 글에 같이 나오기만 해도 연결. 데이터가 쌓이면 2~3회로 올려 잡음을 줄인다.</div>

      <h2>최소 강도 <span className="num">NPMI ≥ {fmtNpmi(npmiDraft)}</span></h2>
      <input
        className="grange"
        type="range"
        min={0}
        max={0.8}
        step={0.05}
        value={npmiDraft}
        aria-label="최소 연결 강도 (NPMI)"
        onChange={(e) => setNpmiDraft(+e.target.value)}
      />
      <div className="hint">
        연결선 = 같은 사건에 함께 나온 쌍. 강도 = 시간 가중 NPMI(최근일수록 무겁다).
        {npmiDraft !== DEFAULT_MIN_NPMI && <> <button type="button" className="mini" onClick={() => setNpmiDraft(DEFAULT_MIN_NPMI)}>기본값</button></>}
      </div>
    </aside>
  )

  const banner = (
    <>
      {g.mode === 'mock' && (
        <div className="gbanner">
          <span className="badge" title="노드·관계·수치는 모두 지어낸 예시입니다">예시 데이터</span>
          {g.reason === 'offline' ? 'API 미연결 또는 그래프 엔드포인트 없음 · 지어낸 예시 그래프를 보여준다' : '엔티티가 아직 없어 지어낸 예시 그래프를 보여준다'}
          {g.reason === 'toggle' && <button type="button" className="mini" onClick={() => setShowMock(false)}>예시 끄기</button>}
        </div>
      )}
      {g.error && <div className="act-err" role="alert">{g.error}</div>}
      {flash && <div className="gflash" role="status">{flash}</div>}
    </>
  )

  const legend = (
    <div className="legend glegend">
      {TOPICS.map((t) => <span key={t.id} style={{ color: t.color }}>● <span className="z">{t.id}</span></span>)}
      <span>◯ 테 = 48시간 안 첫 등장·증가량↑</span>
      <span>크기 = log(언급 수) · 선 굵기 = 강도</span>
    </div>
  )

  let body: ReactNode = null
  if (g.mode === 'loading') {
    body = <div className="empty gempty">그래프 불러오는 중…</div>
  } else if (g.mode === 'empty') {
    body = (
      <div className="gempty">
        <p>아직 그래프에 엔티티가 없다.</p>
        <p className="z">
          노드(레포·모델·논문·회사)는 LLM 보강 단계에서 항목마다 뽑은 엔티티로 만들어진다. <code>.env</code>에{' '}
          <code>ANTHROPIC_API_KEY</code>와 <code>MODEL_BULK</code>를 넣고 워커가 한 바퀴 돌면 그래프가 채워진다.
        </p>
        <button type="button" onClick={() => setShowMock(true)}>예시 그래프 보기</button>
      </div>
    )
  } else if (nodes.length === 0) {
    body = (
      <div className="empty gempty">
        조건에 맞는 노드가 없다 (기간 안 엔티티 {g.graph?.total_entities ?? 0}개). 종류·주제·강도 필터를 넓혀 보라.
      </div>
    )
  } else if (!mobile && g.graph) {
    body = (
      <Suspense fallback={<div className="empty gempty">그래프 엔진 불러오는 중…</div>}>
        <GraphCanvas data={g.graph} selected={center !== null && nodeIds.has(center) ? center : null} onSelect={(id) => setUrl({ center: id, find: '' })} reducedMotion={reducedMotion} />
      </Suspense>
    )
  }

  const head = g.graph && g.mode !== 'empty' && (
    <span className="num">
      노드 {nodes.length}{g.graph.total_entities > nodes.length ? `/${g.graph.total_entities}` : ''} · 연결 {g.graph.edges.length} · {days}일
      {g.updatedAt ? ` · ${relTime(new Date(g.updatedAt).toISOString(), now)}` : ''}
    </span>
  )

  const detailBlock = (
    <EntityDetail detail={detail} mock={mock} now={now} onCenter={goCenter} onChanged={onChanged} />
  )
  const mergeBlock = (g.mode === 'real' || g.mode === 'mock') && (
    <MergeSuggestions suggestions={suggestions} mock={mock} selected={center} onCenter={goCenter} onChanged={onChanged} />
  )

  if (mobile) {
    const list = (search.trim() ? matches : [...nodes].sort(byMentions)).slice(0, MOBILE_LIST_LIMIT)
    return (
      <div className="view graph-m">
        {banner}
        {center !== null ? (
          <section className="panel">
            <h2>
              <button type="button" className="back" onClick={() => goCenter(null)}>← 목록</button>
              <span>노드 #{center}</span>
            </h2>
            {detailBlock}
          </section>
        ) : (
          <>
            {filters}
            <section className="panel">
              <h2>노드 <span>{head}</span></h2>
              {body}
              {nodes.length > 0 && (
                <ul className="nlist">
                  {list.map((n) => (
                    <li key={n.id}>
                      <button type="button" className="nrow" style={{ ['--c' as string]: nodeColor(n) }} onClick={() => goCenter(n.id)}>
                        <b>●</b>
                        <span className="nm">{n.name}{n.is_new && <i className="hot">NEW</i>}{(n.surge ?? 0) > 0 && <i className="hot up" title="24시간 증가량">↑{n.surge?.toLocaleString()}</i>}</span>
                        <span className="z">{KIND_NAME[n.kind]}</span>
                        <span className="num">{n.mentions}</span>
                      </button>
                    </li>
                  ))}
                  {list.length === 0 && <li className="empty">“{search.trim()}” 노드가 없다</li>}
                </ul>
              )}
            </section>
          </>
        )}
        {mergeBlock}
      </div>
    )
  }

  return (
    <div className="view">
      {banner}
      <div className="ggrid">
        {filters}
        <section className="panel gmain">
          <h2>엔티티 그래프 <span>{head}</span></h2>
          {body}
          {nodes.length > 0 && legend}
        </section>
        <aside className="right">
          <section className="panel">
            <h2>선택한 노드 {center !== null && <span><button type="button" className="mini" onClick={() => goCenter(null)}>선택 해제</button></span>}</h2>
            {detailBlock}
          </section>
          {mergeBlock}
        </aside>
      </div>
    </div>
  )
}
