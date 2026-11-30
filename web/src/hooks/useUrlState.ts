import { useCallback, useEffect, useRef, useState } from 'react'
import { isTopicId } from '../topics'
import type { Tab, TopicId } from '../types'

const TABS: Tab[] = ['radar', 'trends', 'ask', 'sources']

export interface UrlState {
  tab: Tab
  topic: TopicId | null
  q: string
}

function read(): UrlState {
  const p = new URLSearchParams(window.location.search)
  const tab = p.get('tab')
  const topic = p.get('topic')
  return {
    tab: TABS.includes(tab as Tab) ? (tab as Tab) : 'radar',
    topic: isTopicId(topic) ? topic : null,
    q: p.get('q') ?? '',
  }
}

function write(s: UrlState, push: boolean): void {
  const p = new URLSearchParams()
  if (s.tab !== 'radar') p.set('tab', s.tab)
  if (s.topic) p.set('topic', s.topic)
  if (s.q) p.set('q', s.q)
  const qs = p.toString()
  const url = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`
  if (push) window.history.pushState(null, '', url)
  else window.history.replaceState(null, '', url)
}

/** ?tab=&topic=&q= 와 화면 상태를 맞춘다. 탭 이동은 기록에 남기고(뒤로 가기), 필터 변경은 덮어쓴다. */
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

  const update = useCallback((patch: Partial<UrlState>) => {
    const prev = cur.current
    const next = { ...prev, ...patch }
    cur.current = next
    write(next, patch.tab !== undefined && patch.tab !== prev.tab)
    setState(next)
  }, [])

  return [state, update] as const
}
