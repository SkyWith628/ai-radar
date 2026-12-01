// /api 타입 클라이언트. 엔드포인트 목록은 backend/src/ai_radar/schemas.py 문서 문자열과 같다.
import type {
  AskIn,
  CompareOut,
  ViewSnapshotOut,
  ViewsIn,
  CandidateOut,
  RenderProps,
  ScriptIn,
  ShortCreateIn,
  ShortDetailOut,
  ShortOut,
  ShortPatchIn,
  ShortStatus,
  AskOut,
  EntityDetailOut,
  EntityKind,
  EntityOut,
  FeedbackIn,
  GraphOut,
  ItemOut,
  ItemPage,
  MergeIn,
  MergeSuggestionOut,
  SourceId,
  SplitAliasIn,
  SourceStat,
  StageEventOut,
  StatsOut,
  SurgeOut,
  TimelineOut,
  TopicId,
  TrendOut,
  VisualOut,
} from './types'

const BASE = '/api'

export class ApiError extends Error {
  readonly status: number // 0 = 네트워크 오류(서버 미연결)
  readonly detail: string | null

  constructor(status: number, message: string, detail: string | null = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

type Query = Record<string, string | number | boolean | undefined | null>

function qs(q: Query): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '' || v === false) continue
    p.set(k, String(v))
  }
  const s = p.toString()
  return s ? `?${s}` : ''
}

async function readDetail(res: Response): Promise<string | null> {
  try {
    const body: unknown = await res.json()
    if (body && typeof body === 'object' && 'detail' in body) {
      const d = (body as { detail: unknown }).detail
      return typeof d === 'string' ? d : JSON.stringify(d)
    }
  } catch {
    // 본문이 JSON 이 아니면 무시
  }
  return null
}

async function request<T>(path: string, init: RequestInit & { signal?: AbortSignal } = {}): Promise<T> {
  let res: Response
  // FormData 는 브라우저가 multipart 경계를 넣도록 Content-Type 을 비워 둔다
  const json = init.body !== undefined && init.body !== null && !(init.body instanceof FormData)
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { Accept: 'application/json', ...(json ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new ApiError(0, 'API에 연결할 수 없다')
  }
  if (!res.ok) {
    const detail = await readDetail(res)
    throw new ApiError(res.status, `HTTP ${res.status}`, detail)
  }
  if (res.status === 204) return undefined as T
  const ct = res.headers.get('content-type') ?? ''
  // Vite 프록시가 백엔드 없이 index.html 을 돌려주는 경우를 막는다
  if (!ct.includes('application/json')) throw new ApiError(0, 'JSON 응답이 아니다')
  return (await res.json()) as T
}

export interface ItemQuery {
  topic?: TopicId | null
  source?: SourceId | null
  q?: string | null
  limit?: number
  offset?: number
  since_hours?: number | null
  include_off_topic?: boolean
  only_off_topic?: boolean
}

export interface GraphQuery {
  days?: number // 기본 7
  topic?: TopicId | null
  kind?: EntityKind | null
  min_npmi?: number // 기본 0.1
  min_count?: number // 기본 2
  limit?: number // 기본 200
  center?: number | null
  /** 타임바 구간(ISO 시각). 주면 글이 올라온 시각 기준 [since, until) 만 쓴다 */
  since?: string | null
  until?: string | null
}

export const api = {
  health: (signal?: AbortSignal) => request<{ status: string }>('/health', { signal }),
  stages: (signal?: AbortSignal) => request<string[]>('/stages', { signal }),
  items: (q: ItemQuery = {}, signal?: AbortSignal) =>
    request<ItemPage>(`/items${qs({ limit: 50, offset: 0, ...q })}`, { signal }),
  item: (id: number, signal?: AbortSignal) => request<ItemOut>(`/items/${id}`, { signal }),
  surges: (limit = 12, signal?: AbortSignal) => request<SurgeOut[]>(`/surges${qs({ limit })}`, { signal }),
  trends: (days = 14, signal?: AbortSignal) => request<TrendOut>(`/trends${qs({ days })}`, { signal }),
  sources: (signal?: AbortSignal) => request<SourceStat[]>('/sources', { signal }),
  stats: (signal?: AbortSignal) => request<StatsOut>('/stats', { signal }),
  /** 최근 이벤트(오래된 순). 첫 화면에서 신호 줄을 채우는 데 쓴다. */
  recentEvents: (limit = 50, signal?: AbortSignal) => request<StageEventOut[]>(`/events/recent${qs({ limit })}`, { signal }),
  feedback: (body: FeedbackIn) => request<void>('/feedback', { method: 'POST', body: JSON.stringify(body) }),
  ask: (body: AskIn, signal?: AbortSignal) =>
    request<AskOut>('/ask', { method: 'POST', body: JSON.stringify(body), signal }),
  graph: (q: GraphQuery = {}, signal?: AbortSignal) => request<GraphOut>(`/graph${qs({ ...q })}`, { signal }),
  graphTimeline: (days: number, tzOffsetMin: number, signal?: AbortSignal) =>
    request<TimelineOut>(`/graph/timeline${qs({ days, tz_offset_min: tzOffsetMin })}`, { signal }),
  entity: (id: number, days = 30, signal?: AbortSignal) =>
    request<EntityDetailOut>(`/entities/${id}${qs({ days })}`, { signal }),
  mergeSuggestions: (limit = 20, signal?: AbortSignal) =>
    request<MergeSuggestionOut[]>(`/entities/merge-suggestions${qs({ limit })}`, { signal }),
  mergeEntities: (body: MergeIn) => request<EntityOut>('/entities/merge', { method: 'POST', body: JSON.stringify(body) }),
  splitAlias: (id: number, body: SplitAliasIn) =>
    request<EntityOut>(`/entities/${id}/split-alias`, { method: 'POST', body: JSON.stringify(body) }),

  // ── 쇼츠(0단계) ──
  shortCandidates: (limit = 5, signal?: AbortSignal) =>
    request<CandidateOut[]>(`/shorts/candidates${qs({ limit })}`, { signal }),
  shorts: (status?: ShortStatus | null, signal?: AbortSignal) => request<ShortOut[]>(`/shorts${qs({ status })}`, { signal }),
  createShort: (body: ShortCreateIn) => request<ShortDetailOut>('/shorts', { method: 'POST', body: JSON.stringify(body) }),
  short: (id: number, signal?: AbortSignal) => request<ShortDetailOut>(`/shorts/${id}`, { signal }),
  generateScript: (id: number) => request<ShortDetailOut>(`/shorts/${id}/script`, { method: 'POST' }),
  saveScript: (id: number, body: ScriptIn) =>
    request<ShortDetailOut>(`/shorts/${id}/script`, { method: 'PUT', body: JSON.stringify(body) }),
  checkScript: (id: number) => request<ShortDetailOut>(`/shorts/${id}/check`, { method: 'POST' }),
  patchShort: (id: number, body: ShortPatchIn) =>
    request<ShortOut>(`/shorts/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  uploadVoice: (id: number, file: File, durationS: number | null) => {
    const fd = new FormData()
    fd.append('file', file)
    if (durationS !== null) fd.append('duration_s', durationS.toFixed(3))
    return request<ShortOut>(`/shorts/${id}/voice`, { method: 'POST', body: fd })
  },
  shortCompare: (signal?: AbortSignal) => request<CompareOut>('/shorts/compare', { signal }),
  shortViews: (id: number, signal?: AbortSignal) => request<ViewSnapshotOut[]>(`/shorts/${id}/views`, { signal }),
  addShortViews: (id: number, body: ViewsIn) =>
    request<ViewSnapshotOut[]>(`/shorts/${id}/views`, { method: 'POST', body: JSON.stringify(body) }),
  shortProps: (id: number, signal?: AbortSignal) => request<RenderProps>(`/shorts/${id}/props`, { signal }),
  visuals: (id: number, signal?: AbortSignal) => request<VisualOut[]>(`/shorts/${id}/visuals`, { signal }),
  uploadVisual: (id: number, file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return request<VisualOut[]>(`/shorts/${id}/visuals`, { method: 'POST', body: fd })
  },
  deleteVisual: (id: number, name: string) =>
    request<VisualOut[]>(`/shorts/${id}/visuals/${encodeURIComponent(name)}`, { method: 'DELETE' }),
}

/** 녹음 파일 주소(<audio src>). 바뀐 파일을 다시 받도록 v 를 붙인다. */
export const voiceUrl = (id: number, v: string): string => `${BASE}/shorts/${id}/voice${qs({ v })}`

/** SSE 주소. after_id 이후 이벤트만 받는다. */
export const eventsUrl = (afterId: number | null): string => `${BASE}/events/stream${qs({ after_id: afterId })}`
