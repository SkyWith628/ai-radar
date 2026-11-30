import { useEffect, useRef, useState } from 'react'
import { api, eventsUrl } from '../api'
import { STAGES, isStage, type StageName } from '../topics'
import type { StageEventOut } from '../types'

const KEEP = 200
const MAX_BACKOFF_MS = 30_000

export type SseState = 'connecting' | 'open' | 'retrying'

/** 단계별 마지막 이벤트와 마지막 done 이벤트 */
export type StageLatest = Partial<Record<StageName, { last: StageEventOut; done: StageEventOut | null }>>

const SEED_LIMIT = 500

export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** done 이벤트 data 에서 단계별 대표 건수 */
export function doneCount(stage: StageName, e: StageEventOut | null): number | null {
  if (!e) return null
  const d = e.data
  switch (stage) {
    case 'INGEST':
      return num(d.collected) ?? num(d.new)
    case 'DEDUPE':
    case 'EXTRACT':
      return num(d.total)
    case 'INDEX':
      return num(d.items)
    default:
      return num(d.enriched) ?? num(d.total)
  }
}

/** 모든 단계 중 가장 최근 이벤트 */
export function latestEvent(stages: StageLatest): StageEventOut | null {
  let best: StageEventOut | null = null
  for (const s of STAGES) {
    const e = stages[s]?.last
    if (e && (!best || e.id > best.id)) best = e
  }
  return best
}


function foldStages(prev: StageLatest, evs: StageEventOut[]): StageLatest {
  const next: StageLatest = { ...prev }
  for (const e of evs) {
    if (!isStage(e.stage)) continue
    const cur = next[e.stage]
    if (cur && cur.last.id >= e.id) continue
    next[e.stage] = { last: e, done: e.status === 'done' ? e : (cur?.done ?? null) }
  }
  return next
}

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
  const [stages, setStages] = useState<StageLatest>({})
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
      if (stopped || es) return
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
        setStages((prev) => foldStages(prev, [e]))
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

    // 첫 화면: /events/recent 로 신호 줄을 채운 뒤 그 뒤부터 SSE 로 받는다(onEvent 는 부르지 않는다)
    const seedCtrl = new AbortController()
    api
      .recentEvents(SEED_LIMIT, seedCtrl.signal)
      .then((evs) => {
        if (stopped || !Array.isArray(evs) || evs.length === 0) return
        const sorted = [...evs].sort((a, b) => a.id - b.id)
        lastId = sorted[sorted.length - 1].id
        setStages((prev) => foldStages(prev, sorted))
        setEvents((prev) => {
          const seen = new Set(prev.map((e) => e.id))
          return [...prev, ...sorted.filter((e) => !seen.has(e.id)).reverse()].sort((a, b) => b.id - a.id).slice(0, KEEP)
        })
      })
      .catch(() => {
        // 이벤트 기록이 없거나 API 미연결: SSE 만 쓴다
      })
      .finally(() => {
        if (!stopped) connect()
      })
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      seedCtrl.abort()
      window.clearTimeout(timer)
      es?.close()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  return { events, latest: events[0] ?? null, state, stages }
}
