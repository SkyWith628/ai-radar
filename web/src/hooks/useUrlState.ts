import { useCallback, useEffect, useRef, useState } from 'react'
import { isTopicId } from '../topics'
import type { EntityKind, Tab, TopicId } from '../types'

const TABS: Tab[] = ['radar', 'trends', 'graph', 'ask', 'sources']
export const ENTITY_KINDS: EntityKind[] = ['repo', 'model', 'paper', 'unknown']

export const GRAPH_DAYS = [7, 30] as const
export const DEFAULT_MIN_NPMI = 0.1

export interface UrlState {
  tab: Tab
  topic: TopicId | null
  q: string
  // GRAPH 탭 전용 (그 탭일 때만 주소에 쓴다)
  days: number
  kind: EntityKind | null
  minNpmi: number
  center: number | null
  /** GRAPH 검색창 미리 채우기 (리더에서 넘어왔는데 노드를 못 찾았을 때) */
  find: string
}

const isKind = (v: string | null): v is EntityKind => v !== null && (ENTITY_KINDS as string[]).includes(v)

function read(): UrlState {
  const p = new URLSearchParams(window.location.search)
  const tab = p.get('tab')
  const topic = p.get('topic')
  const kind = p.get('kind')
  const days = Number(p.get('days'))
  const npmi = Number.parseFloat(p.get('min_npmi') ?? '')
  const center = Number.parseInt(p.get('center') ?? '', 10)
  return {
    tab: TABS.includes(tab as Tab) ? (tab as Tab) : 'radar',
    topic: isTopicId(topic) ? topic : null,
    q: p.get('q') ?? '',
    days: (GRAPH_DAYS as readonly number[]).includes(days) ? days : 7,
    kind: isKind(kind) ? kind : null,
    minNpmi: Number.isFinite(npmi) ? Math.min(1, Math.max(-1, npmi)) : DEFAULT_MIN_NPMI,
    center: Number.isSafeInteger(center) && center > 0 ? center : null,
    find: p.get('find') ?? '',
  }
}

function write(s: UrlState, push: boolean): void {
  const p = new URLSearchParams()
  if (s.tab !== 'radar') p.set('tab', s.tab)
  if (s.topic) p.set('topic', s.topic)
  if (s.q) p.set('q', s.q)
  if (s.tab === 'graph') {
    if (s.days !== 7) p.set('days', String(s.days))
    if (s.kind) p.set('kind', s.kind)
    if (s.minNpmi !== DEFAULT_MIN_NPMI) p.set('min_npmi', s.minNpmi.toFixed(2))
    if (s.center !== null) p.set('center', String(s.center))
    if (s.find) p.set('find', s.find)
  }
  const qs = p.toString()
  const url = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`
  if (push) window.history.pushState(null, '', url)
  else window.history.replaceState(null, '', url)
}

/**
 * ?tab=&topic=&q= (+ GRAPH: days, kind, min_npmi, center, find) 와 화면 상태를 맞춘다.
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
