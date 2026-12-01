import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { KIND_NAME, dayRangeIso, dominantTopic, fmtNpmi, invalidateEntityIndex, nodeColor } from '../graph'
import { useEntityDetail, useGraphData, useMergeSuggestions, useTimeline, type GraphMode } from '../hooks/useGraph'
import { DEFAULT_MIN_NPMI, ENTITY_KINDS, GRAPH_DAYS, MIN_COUNTS, type UrlState } from '../hooks/useUrlState'
import { TOPICS, topicOf } from '../topics'
import { relTime } from '../time'
import type { GraphNode, GraphOut, TopicId } from '../types'
import { EntityDetail, MergeSuggestions, type GraphChange } from './EntityPanel'
import { FocusMap } from './FocusMap'
import { TimeBar } from './TimeBar'
import { ZoneMap } from './ZoneMap'
import { useSize } from '../graphDom'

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
const RANK_LIMIT = 10

interface StageProps {
  graph: GraphOut
  center: number | null
  topic: TopicId | null
  onSelect: (id: number) => void
  onZone: (topic: TopicId) => void
}

/** 그래프 자리: 크기를 재서 구역 지도(선택 없음) 또는 포커스 뷰(선택 있음)를 그린다 */
function GraphStage({ graph, center, topic, onSelect, onZone }: StageProps) {
  const boxRef = useRef<HTMLDivElement>(null)
  const { w, h } = useSize(boxRef)
  return (
    <div className="gmap" ref={boxRef}>
      {w > 0 && h > 0 &&
        (center !== null ? (
          <FocusMap data={graph} center={center} width={w} height={h} onSelect={onSelect} />
        ) : (
          <ZoneMap data={graph} topic={topic} width={w} height={h} onSelect={onSelect} onZone={onZone} />
        ))}
    </div>
  )
}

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
  const { days, topic, kind, minNpmi, minCount, center, find, from, to } = url
  const mobile = useMedia('(max-width: 860px)')
  const [showMock, setShowMock] = useState(false)
  const [nonce, setNonce] = useState(0)
  const [flash, setFlash] = useState<string | null>(null)

  // 포커스 뷰는 가운데 노드의 이웃이 빠짐없이 필요하다: center 를 그대로 API 에 넘겨 이웃을 먼저 받는다
  const range = useMemo(() => (from && to ? dayRangeIso(from, to) : null), [from, to])
  const g = useGraphData({ days, topic, kind, minNpmi, minCount, anchor: center, since: range?.since ?? null, until: range?.until ?? null }, showMock, nonce)
  const nodes = useMemo(() => g.graph?.nodes ?? [], [g.graph])

  const mock = g.mode === 'mock'
  useEffect(() => onMode(g.mode), [g.mode, onMode])
  const timeline = useTimeline(days, g.mode === 'real' && !mobile, nonce)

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

  const ranked = useMemo(() => [...nodes].sort(byMentions).slice(0, RANK_LIMIT), [nodes])
  const rankMax = Math.max(1, ranked[0]?.mentions ?? 1)
  const centerNode = center !== null ? nodes.find((n) => n.id === center) : undefined
  const centerTopic = centerNode ? dominantTopic(centerNode) : null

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

      {!search.trim() && !mobile && ranked.length > 0 && (
        <>
          <h2>엔티티 순위 <span>언급 수</span></h2>
          <ul className="gmatches grank">
            {ranked.map((n) => (
              <li key={n.id}>
                <button type="button" className={`nbr ${center === n.id ? 'on' : ''}`} aria-pressed={center === n.id} style={{ ['--c' as string]: nodeColor(n) }} onClick={() => goCenter(n.id)}>
                  <b>●</b><span className="nm">{n.name}</span>
                  <span className="rbar"><i style={{ width: `${(n.mentions / rankMax) * 100}%` }} /></span>
                  <span className="num z">{n.mentions}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2>기간</h2>
      <div className="seg" role="group" aria-label="기간">
        {GRAPH_DAYS.map((d) => (
          <button type="button" key={d} aria-pressed={days === d} className={days === d ? 'on' : ''} onClick={() => setUrl({ days: d, from: null, to: null })}>{d}일</button>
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
      <span>원 크기 = 언급 수 · 선 굵기 = 함께 나온 횟수</span>
      <span>◯ 고리 = 24시간 급증 · 테두리 = 늘 같이 나오는 묶음</span>
    </div>
  )

  // 그래프 위 한 줄: 지금 어디를 보고 있는지와 돌아가는 길
  const crumb = (
    <div className="gcrumb">
      {center !== null ? (
        <>
          <button type="button" className="back" onClick={() => goCenter(null)}>← 전체 지도</button>
          {centerTopic && <><span className="z">›</span><span style={{ color: topicOf(centerTopic).color }}>{topicOf(centerTopic).name}</span></>}
          <span className="z">›</span>
          <b>{centerNode?.name ?? `노드 #${center}`}</b>
        </>
      ) : topic ? (
        <>
          <button type="button" className="back" onClick={() => setUrl({ topic: null })}>← 전체 구역</button>
          <span className="z">›</span>
          <b style={{ color: topicOf(topic).color }}>{topicOf(topic).name}</b>
          <span className="z">이 주제가 한 번이라도 붙은 엔티티</span>
        </>
      ) : (
        <span className="z">구역 제목을 누르면 그 구역만 크게, 엔티티를 누르면 포커스 뷰로 연다</span>
      )}
      {from && to && <span className="gcrumb-range num">{from === to ? from : `${from} ~ ${to}`}</span>}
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
        {from && to
          ? <>고른 기간({from === to ? from : `${from} ~ ${to}`})에 조건에 맞는 노드가 없다. <button type="button" className="mini" onClick={() => setUrl({ from: null, to: null })}>전체 기간</button></>
          : <>조건에 맞는 노드가 없다 (기간 안 엔티티 {g.graph?.total_entities ?? 0}개). 종류·주제·강도 필터를 넓혀 보라.</>}
      </div>
    )
  } else if (!mobile && g.graph) {
    body = (
      <>
        {crumb}
        <GraphStage graph={g.graph} center={center} topic={topic} onSelect={goCenter} onZone={(t) => setUrl({ topic: t }, true)} />
      </>
    )
  }

  const head = g.graph && g.mode !== 'empty' && (
    <span className="num">
      노드 {nodes.length}{g.graph.total_entities > nodes.length ? `/${g.graph.total_entities}` : ''} · 연결 {g.graph.edges.length} · {from && to ? '고른 기간' : `${days}일`}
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
      {/* 선택이 없을 때(구역 지도)는 오른쪽 칸을 접어 지도를 넓게 쓴다 */}
      <div className={`ggrid ${center === null ? 'wide' : ''}`}>
        {filters}
        <div className="gmid">
          <section className="panel gmain">
            <h2>{center !== null ? '포커스 뷰' : '주제 구역 지도'} <span>{head}</span></h2>
            {body}
            {nodes.length > 0 && legend}
          </section>
          {timeline.data && (
            <TimeBar
              days={timeline.data.days}
              from={from}
              to={to}
              onChange={(a, b) => setUrl({ from: a, to: b })}
            />
          )}
          {center === null && mergeBlock}
        </div>
        {center !== null && (
          <aside className="right">
            <section className="panel">
              <h2>선택한 노드 <span><button type="button" className="mini" onClick={() => goCenter(null)}>선택 해제</button></span></h2>
              {detailBlock}
            </section>
            {mergeBlock}
          </aside>
        )}
      </div>
    </div>
  )
}
