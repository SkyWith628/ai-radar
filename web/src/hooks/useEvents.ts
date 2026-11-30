import { useEffect, useRef, useState } from 'react'
import { eventsUrl } from '../api'
import type { StageEventOut } from '../types'

const KEEP = 200
const MAX_BACKOFF_MS = 30_000

export type SseState = 'connecting' | 'open' | 'retrying'

function parseEvent(raw: string): StageEventOut | null {
  try {
    const v: unknown = JSON.parse(raw)
    if (!v || typeof v !== 'object') return null
    const e = v as Partial<StageEventOut>
    if (typeof e.id !== 'number' || typeof e.stage !== 'string' || typeof e.status !== 'string') return null
    return {
      id: e.id,
      run_id: typeof e.run_id === 'string' ? e.run_id : '',
      stage: e.stage,
      status: e.status,
      item_id: typeof e.item_id === 'number' ? e.item_id : null,
      message: typeof e.message === 'string' ? e.message : null,
      data: e.data && typeof e.data === 'object' ? e.data : {},
      created_at: typeof e.created_at === 'string' ? e.created_at : new Date().toISOString(),
    }
  } catch {
    return null
  }
}

/**
 * /api/events/stream 구독. 끊기면 지수 백오프로 다시 붙고, 마지막으로 받은 id 를 after_id 로 넘긴다.
 * onEvent 는 매 이벤트마다 호출된다(최신 콜백을 ref 로 들고 있어 재구독하지 않는다).
 */
export function useEvents(onEvent: (e: StageEventOut) => void) {
  const [events, setEvents] = useState<StageEventOut[]>([]) // 최신이 앞
  const [state, setState] = useState<SseState>('connecting')
  const cb = useRef(onEvent)
  useEffect(() => {
    cb.current = onEvent
  }, [onEvent])

  useEffect(() => {
    if (typeof EventSource === 'undefined') return
    let es: EventSource | null = null
    let timer: number | undefined
    let lastId: number | null = null
    let backoff = 1000
    let stopped = false

    const connect = () => {
      if (stopped) return
      es = new EventSource(eventsUrl(lastId))
      es.onopen = () => {
        backoff = 1000
        setState('open')
      }
      es.onmessage = (m: MessageEvent<string>) => {
        const e = parseEvent(m.data)
        if (!e) return
        if (lastId !== null && e.id <= lastId) return // 재연결 중복
        lastId = e.id
        setEvents((prev) => [e, ...prev].slice(0, KEEP))
        cb.current(e)
      }
      es.onerror = () => {
        // 브라우저 자동 재연결은 after_id 를 못 바꾸므로 직접 닫고 다시 연다
        es?.close()
        es = null
        if (stopped) return
        setState('retrying')
        timer = window.setTimeout(connect, backoff)
        backoff = Math.min(MAX_BACKOFF_MS, backoff * 2)
      }
    }

    const onVisible = () => {
      // 휴대폰에서 탭을 다시 열면 기다리지 않고 바로 붙는다
      if (document.visibilityState === 'visible' && !es) {
        window.clearTimeout(timer)
        backoff = 1000
        connect()
      }
    }

    connect()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      window.clearTimeout(timer)
      es?.close()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  return { events, latest: events[0] ?? null, state }
}
