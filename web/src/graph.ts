// 지식그래프 화면 공용: 노드 색·크기, 종류 이름, API 오류 한국어 문구, 리더 → GRAPH 이름 조회 캐시.
import { ApiError, api } from './api'
import { mockEntityIdByName } from './mock'
import { TOPICS, topicOf } from './topics'
import type { EntityKind, GraphNode, GraphOut, TopicId } from './types'

export const KIND_NAME: Record<EntityKind, string> = { repo: '레포', model: '모델', paper: '논문', unknown: '기타' }
export const KIND_CODE: Record<EntityKind, string> = { repo: 'REPO', model: 'MODEL', paper: 'PAPER', unknown: '—' }

export const NO_TOPIC_COLOR = '#7A8E94'

/** 언급이 가장 많은 주제. 동률이면 TOPICS 순서가 앞선 것. */
export function dominantTopic(n: GraphNode): TopicId | null {
  let best: TopicId | null = null
  let max = 0
  for (const t of TOPICS) {
    const v = n.topics[t.id] ?? 0
    if (v > max) {
      max = v
      best = t.id
    }
  }
  return best
}

export const nodeColor = (n: GraphNode): string => {
  const t = dominantTopic(n)
  return t ? topicOf(t).color : NO_TOPIC_COLOR
}

/** 노드 반지름(px): 제곱근이라 언급 1회(8px)와 25회(21px)가 눈으로 구분된다 */
export const nodeRadius = (mentions: number): number => Math.min(24, 5 + 3.2 * Math.sqrt(Math.max(0, mentions)))

/** 24시간 증가량이 양수. 고리는 이것만 표시한다(is_new 는 DB 를 새로 시작하면 전부 참이라 신호가 안 된다) */
export const isSurging = (n: GraphNode): boolean => (n.surge ?? 0) > 0

/** 연결선 굵기(px): 함께 나온 횟수의 제곱근 */
export const edgeWidth = (count: number): number => 0.6 + 1.35 * Math.sqrt(Math.max(1, count))

export const fmtNpmi = (w: number): string => w.toFixed(2)

/** 현지 날짜(YYYY-MM-DD) 구간 → /graph 의 since·until(ISO). until 은 to 다음 날 0시(포함하지 않음). */
export function dayRangeIso(from: string, to: string): { since: string; until: string } {
  const a = new Date(`${from}T00:00:00`)
  const b = new Date(`${to}T00:00:00`)
  b.setDate(b.getDate() + 1)
  return { since: a.toISOString(), until: b.toISOString() }
}

/** 엔티티 API 오류를 한국어 한 줄로 */
export function graphErrorKo(e: unknown): string {
  if (e instanceof ApiError) {
    const d = e.detail ? ` (${e.detail})` : ''
    switch (e.status) {
      case 0:
        return 'API에 연결할 수 없다. 서버가 켜져 있는지 확인하라.'
      case 400:
        return `요청이 올바르지 않다${d}`
      case 404:
        return `대상 엔티티를 찾을 수 없다. 이미 합쳐졌거나 지워졌을 수 있다${d}`
      case 409:
        return `충돌: 다른 변경과 겹쳤다. 새로고침한 뒤 다시 시도하라${d}`
      case 422:
        return `입력값이 계약과 맞지 않는다${d}`
      default:
        return `서버 오류 HTTP ${e.status}${d}`
    }
  }
  return e instanceof Error ? e.message : '알 수 없는 오류'
}

/** 엔드포인트가 없거나 서버가 닿지 않아 예시로 대신해야 하는 오류인가 */
export const isUnavailable = (e: unknown): boolean =>
  e instanceof ApiError && (e.status === 0 || e.status === 404 || e.status === 405 || e.status >= 500)

// ── 리더 엔티티 칩 → 노드 id. 백엔드에 이름 조회가 없어 /graph?days=30&limit=500 을 받아 둔다. ──

const INDEX_TTL_MS = 5 * 60_000
let indexCache: { at: number; byName: Map<string, number> } | null = null
let indexPending: Promise<Map<string, number> | null> | null = null

const normName = (s: string): string => s.trim().toLowerCase()

async function loadIndex(): Promise<Map<string, number> | null> {
  if (indexCache && Date.now() - indexCache.at < INDEX_TTL_MS) return indexCache.byName
  if (!indexPending) {
    indexPending = (async () => {
      try {
        const g: GraphOut = await api.graph({ days: 30, limit: 500, min_npmi: -1, min_count: 1 })
        const byName = new Map<string, number>()
        for (const n of g.nodes) if (!byName.has(normName(n.name))) byName.set(normName(n.name), n.id)
        indexCache = { at: Date.now(), byName }
        return byName
      } catch {
        return null
      } finally {
        indexPending = null
      }
    })()
  }
  return indexPending
}

/** 그래프 데이터가 바뀌었을 때(합치기·떼어내기) 이름 캐시를 버린다. */
export const invalidateEntityIndex = (): void => {
  indexCache = null
}

/** 이름(대소문자 무시)으로 노드 id. mock 이면 예시 그래프에서 찾는다. 못 찾으면 null. */
export async function resolveEntityId(name: string, mock: boolean): Promise<number | null> {
  if (mock) return mockEntityIdByName(name)
  const idx = await loadIndex()
  return idx?.get(normName(name)) ?? null
}
