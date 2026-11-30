import { useCallback, useState } from 'react'
import { api } from '../api'
import type { DataMode, FeedbackKind } from '../types'

export interface FeedbackState {
  vote: 'up' | 'down' | null
  bookmark: boolean
  read: boolean
  error: boolean
}

const EMPTY: FeedbackState = { vote: null, bookmark: false, read: false, error: false }
const STORE_KEY = 'ai-radar.feedback.v1'

type Store = Record<number, FeedbackState>

function load(): Store {
  try {
    const raw = window.localStorage.getItem(STORE_KEY)
    if (!raw) return {}
    const v: unknown = JSON.parse(raw)
    return v && typeof v === 'object' ? (v as Store) : {}
  } catch {
    return {}
  }
}

function save(s: Store): void {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(s))
  } catch {
    // 저장소를 못 쓰면 이번 세션에서만 기억한다
  }
}

/**
 * 👍/👎/북마크/읽음. 화면에 먼저 반영하고(낙관적) POST /feedback 이 실패하면 되돌린다.
 * 계약에 취소 엔드포인트가 없어서, 이미 켜진 것을 다시 누르면 화면에서만 끈다.
 * 예시 데이터 모드에서는 서버로 보내지 않는다(예시 id 는 DB 에 없다).
 */
export function useFeedback(mode: DataMode) {
  const [store, setStore] = useState<Store>(() => (mode === 'real' ? load() : {}))
  const [loadedFor, setLoadedFor] = useState<DataMode>(mode)
  if (loadedFor !== mode) {
    // 모드가 바뀌면 그 모드의 기록으로 갈아탄다(예시·실데이터 id 가 섞이지 않게)
    setLoadedFor(mode)
    setStore(mode === 'real' ? load() : {})
  }

  const get = useCallback((id: number): FeedbackState => store[id] ?? EMPTY, [store])

  const send = useCallback(
    async (id: number, kind: FeedbackKind) => {
      const before = store[id] ?? EMPTY
      let next: FeedbackState
      let post = true
      if (kind === 'up' || kind === 'down') {
        post = before.vote !== kind
        next = { ...before, vote: before.vote === kind ? null : kind, error: false }
      } else if (kind === 'bookmark') {
        post = !before.bookmark
        next = { ...before, bookmark: !before.bookmark, error: false }
      } else {
        post = !before.read
        next = { ...before, read: true, error: false }
      }
      const apply = (s: FeedbackState) =>
        setStore((prev) => {
          const n = { ...prev, [id]: s }
          if (mode === 'real') save(n)
          return n
        })
      apply(next)
      if (!post || mode !== 'real') return
      try {
        await api.feedback({ item_id: id, kind })
      } catch {
        apply({ ...before, error: true })
      }
    },
    [store, mode],
  )

  return { get, send }
}
