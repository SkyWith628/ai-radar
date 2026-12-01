import { useEffect, useState } from 'react'
import { api } from '../api'
import { graphErrorKo, isUnavailable } from '../graph'
import { MOCK_MERGE_SUGGESTIONS, mockEntityDetail, mockGraph } from '../mock'
import type { EntityDetailOut, EntityKind, GraphOut, MergeSuggestionOut, TimelineOut, TopicId } from '../types'

/**
 * real  = API 응답(노드가 0개여도 필터 때문이면 real)
 * empty = API 는 닿지만 엔티티가 하나도 없다(LLM 보강 전)
 * mock  = 예시 그래프 (API 미연결이거나, empty 에서 사용자가 "예시 그래프 보기"를 켰을 때)
 */
export type GraphMode = 'loading' | 'real' | 'empty' | 'mock'

export interface GraphState {
  mode: GraphMode
  graph: GraphOut | null
  /** mock 인 이유 */
  reason: 'offline' | 'toggle' | null
  error: string | null
  updatedAt: number | null
}

export interface GraphFilters {
  days: number
  topic: TopicId | null
  kind: EntityKind | null
  minNpmi: number
  minCount: number
  /** API 에 넘길 center (이웃을 우선해서 받는다) */
  anchor: number | null
  /** 타임바 구간(ISO). 둘 다 null 이면 최근 days 일 */
  since: string | null
  until: string | null
}

const GRAPH_LIMIT = 200

/** /graph 를 받는다. 한 화면에 예시·실데이터를 섞지 않는다: mode 가 mock 이면 상세·제안도 예시만 쓴다. */
export function useGraphData(f: GraphFilters, showMock: boolean, nonce: number): GraphState {
  const [state, setState] = useState<GraphState>({ mode: 'loading', graph: null, reason: null, error: null, updatedAt: null })
  const { days, topic, kind, minNpmi, minCount, anchor, since, until } = f

  useEffect(() => {
    const ctl = new AbortController()
    const mockFilter = { days, topic, kind, minNpmi }
    void (async () => {
      try {
        const g = await api.graph({ days, topic, kind, min_npmi: minNpmi, min_count: minCount, limit: GRAPH_LIMIT, center: anchor, since, until }, ctl.signal)
        if (ctl.signal.aborted) return
        // 타임바 구간을 골랐을 때의 0개는 "그 기간에 글이 없다"일 뿐이다: empty(엔티티가 아예 없음)로 보지 않는다
        if (g.nodes.length === 0 && g.total_entities === 0 && since === null && until === null) {
          setState(
            showMock
              ? { mode: 'mock', graph: mockGraph(mockFilter), reason: 'toggle', error: null, updatedAt: null }
              : { mode: 'empty', graph: g, reason: null, error: null, updatedAt: Date.now() },
          )
          return
        }
        setState({ mode: 'real', graph: g, reason: null, error: null, updatedAt: Date.now() })
      } catch (e) {
        if (ctl.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return
        if (isUnavailable(e)) {
          setState((prev) =>
            prev.mode === 'real'
              ? { ...prev, error: `갱신 실패: ${graphErrorKo(e)} (이전 데이터)` }
              : { mode: 'mock', graph: mockGraph(mockFilter), reason: 'offline', error: null, updatedAt: null },
          )
          return
        }
        setState((prev) => ({ ...prev, mode: prev.mode === 'loading' ? 'empty' : prev.mode, error: graphErrorKo(e) }))
      }
    })()
    return () => ctl.abort()
  }, [days, topic, kind, minNpmi, minCount, anchor, since, until, showMock, nonce])

  return state
}

/** /graph/timeline (타임바 막대). 실데이터일 때만 부른다. 실패하면 막대 없이 그래프만 보인다. */
export function useTimeline(days: number, enabled: boolean, nonce: number): Loadable<TimelineOut> {
  const [state, setState] = useState<Loadable<TimelineOut>>({ data: null, loading: false, error: null })

  useEffect(() => {
    if (!enabled) return
    const ctl = new AbortController()
    void (async () => {
      try {
        const d = await api.graphTimeline(days, -new Date().getTimezoneOffset(), ctl.signal)
        if (!ctl.signal.aborted) setState({ data: d, loading: false, error: null })
      } catch (e) {
        if (ctl.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return
        setState({ data: null, loading: false, error: graphErrorKo(e) })
      }
    })()
    return () => ctl.abort()
  }, [days, enabled, nonce])

  return enabled ? state : { data: null, loading: false, error: null }
}

export interface Loadable<T> {
  data: T | null
  loading: boolean
  error: string | null
}

/** /entities/{id}. mock 이면 예시 상세. */
export function useEntityDetail(id: number | null, mock: boolean, days: number, nonce: number): Loadable<EntityDetailOut> {
  const [state, setState] = useState<Loadable<EntityDetailOut> & { key: string }>({ data: null, loading: false, error: null, key: '' })
  const key = `${id}|${mock}|${days}|${nonce}`

  useEffect(() => {
    if (id === null || mock) return
    const ctl = new AbortController()
    void (async () => {
      try {
        const d = await api.entity(id, days, ctl.signal)
        if (!ctl.signal.aborted) setState({ data: d, loading: false, error: null, key })
      } catch (e) {
        if (ctl.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return
        setState({ data: null, loading: false, error: graphErrorKo(e), key })
      }
    })()
    return () => ctl.abort()
  }, [id, mock, days, key])

  if (id === null) return { data: null, loading: false, error: null }
  if (mock) {
    const d = mockEntityDetail(id)
    return { data: d, loading: false, error: d ? null : '예시 그래프에 없는 노드다' }
  }
  if (state.key !== key) return { data: state.data?.entity.id === id ? state.data : null, loading: true, error: null }
  return state
}

/** /entities/merge-suggestions. mock 이면 예시, empty·loading 이면 부르지 않는다. */
export function useMergeSuggestions(mode: GraphMode, nonce: number): Loadable<MergeSuggestionOut[]> {
  const [state, setState] = useState<Loadable<MergeSuggestionOut[]>>({ data: null, loading: false, error: null })
  const real = mode === 'real'

  useEffect(() => {
    if (!real) return
    const ctl = new AbortController()
    void (async () => {
      try {
        const d = await api.mergeSuggestions(20, ctl.signal)
        if (!ctl.signal.aborted) setState({ data: d, loading: false, error: null })
      } catch (e) {
        if (ctl.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return
        setState({ data: null, loading: false, error: graphErrorKo(e) })
      }
    })()
    return () => ctl.abort()
  }, [real, nonce])

  if (mode === 'mock') return { data: MOCK_MERGE_SUGGESTIONS, loading: false, error: null }
  if (!real) return { data: null, loading: false, error: null }
  return state
}
