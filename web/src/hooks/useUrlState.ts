import { useCallback, useEffect, useRef, useState } from 'react'
import { isTopicId } from '../topics'
import type { EntityKind, ListTab, RangeId, Tab, TopicId } from '../types'

const TABS: Tab[] = ['radar', 'trends', 'graph', 'ask', 'sources', 'studio']
const RANGE_IDS: RangeId[] = ['24h', '7d', '30d']
const LIST_TABS: ListTab[] = ['notable', 'all', 'off']
export const ENTITY_KINDS: EntityKind[] = ['repo', 'model', 'paper', 'unknown']

export const GRAPH_DAYS = [7, 30] as const
export const DEFAULT_MIN_NPMI = 0.1
/** 함께 나온 사건 수 하한. 데이터가 적을 땐 1, 쌓이면 2~3 으로 올려 잡음을 줄인다 */
export const MIN_COUNTS = [1, 2, 3] as const
export const DEFAULT_MIN_COUNT = 1

export interface UrlState {
  tab: Tab
  topic: TopicId | null
  q: string
  /** RADAR 항목 목록 기간 → since_hours */
  range: RangeId
  /** RADAR 항목 목록 탭 */
  list: ListTab
  // GRAPH 탭 전용 (그 탭일 때만 주소에 쓴다)
  days: number
  kind: EntityKind | null
  minNpmi: number
  minCount: number
  center: number | null
  /** GRAPH 타임바 구간(현지 날짜 YYYY-MM-DD, 양 끝 포함). 둘 다 null 이면 전체 기간 */
  from: string | null
  to: string | null
  /** GRAPH 검색창 미리 채우기 (리더에서 넘어왔는데 노드를 못 찾았을 때) */
  find: string
  /** STUDIO 탭에서 연 쇼츠 id (?short=) */
  short: number | null
}

const isKind = (v: string | null): v is EntityKind => v !== null && (ENTITY_KINDS as string[]).includes(v)
const isDay = (v: string | null): v is string => v !== null && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))

function read(): UrlState {
  const p = new URLSearchParams(window.location.search)
  const tab = p.get('tab')
  const topic = p.get('topic')
  const kind = p.get('kind')
  const days = Number(p.get('days'))
  const npmi = Number.parseFloat(p.get('min_npmi') ?? '')
  const center = Number.parseInt(p.get('center') ?? '', 10)
  const minCount = Number(p.get('min_count'))
  const range = p.get('range')
  const list = p.get('list')
  const short = Number.parseInt(p.get('short') ?? '', 10)
  const from = p.get('from')
  const to = p.get('to')
  const span = isDay(from) && isDay(to) && from <= to
  return {
    from: span ? from : null,
    to: span ? to : null,
    tab: TABS.includes(tab as Tab) ? (tab as Tab) : 'radar',
    topic: isTopicId(topic) ? topic : null,
    q: p.get('q') ?? '',
    range: RANGE_IDS.includes(range as RangeId) ? (range as RangeId) : '24h',
    list: LIST_TABS.includes(list as ListTab) ? (list as ListTab) : 'notable',
    days: (GRAPH_DAYS as readonly number[]).includes(days) ? days : 7,
    kind: isKind(kind) ? kind : null,
    minNpmi: Number.isFinite(npmi) ? Math.min(1, Math.max(-1, npmi)) : DEFAULT_MIN_NPMI,
    minCount: (MIN_COUNTS as readonly number[]).includes(minCount) ? minCount : DEFAULT_MIN_COUNT,
    center: Number.isSafeInteger(center) && center > 0 ? center : null,
    find: p.get('find') ?? '',
    short: Number.isSafeInteger(short) && short > 0 ? short : null,
  }
}

function write(s: UrlState, push: boolean): void {
  const p = new URLSearchParams()
  if (s.tab !== 'radar') p.set('tab', s.tab)
  if (s.topic) p.set('topic', s.topic)
  if (s.q) p.set('q', s.q)
  if (s.range !== '24h') p.set('range', s.range)
  if (s.tab === 'radar' && s.list !== 'notable') p.set('list', s.list)
  if (s.tab === 'graph') {
    if (s.days !== 7) p.set('days', String(s.days))
    if (s.kind) p.set('kind', s.kind)
    if (s.minNpmi !== DEFAULT_MIN_NPMI) p.set('min_npmi', s.minNpmi.toFixed(2))
    if (s.minCount !== DEFAULT_MIN_COUNT) p.set('min_count', String(s.minCount))
    if (s.center !== null) p.set('center', String(s.center))
    if (s.from && s.to) {
      p.set('from', s.from)
      p.set('to', s.to)
    }
    if (s.find) p.set('find', s.find)
  }
  if (s.tab === 'studio' && s.short !== null) p.set('short', String(s.short))
  const qs = p.toString()
  const url = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`
  if (push) window.history.pushState(null, '', url)
  else window.history.replaceState(null, '', url)
}

/**
 * ?tab=&topic=&q=&range= (+ RADAR: list, GRAPH: days, kind, min_npmi, center, from, to, find, STUDIO: short) 와 화면 상태를 맞춘다.
 * 탭 이동은 기록에 남기고(뒤로 가기), 필터 변경은 덮어쓴다. push 를 주면 필터 변경도 기록에 남긴다.
 */
export function useUrlState() {
  const [state, setState] = useState<UrlState>(read)
  const cur = useRef(state)

  useEffect(() => {
    const onPop = () => {
      cur.current = read()
      setState(cur.current)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const update = useCallback((patch: Partial<UrlState>, push?: boolean) => {
    const prev = cur.current
    const next = { ...prev, ...patch }
    cur.current = next
    write(next, push ?? (patch.tab !== undefined && patch.tab !== prev.tab))
    setState(next)
  }, [])

  return [state, update] as const
}
