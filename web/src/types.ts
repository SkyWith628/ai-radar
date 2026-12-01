// API 계약: backend/src/ai_radar/schemas.py, topics.py 와 1:1로 맞춘다. datetime 은 ISO 문자열로 온다.

export type TopicId = 'AGENT' | 'RAG' | 'MODEL' | 'SERVE' | 'CV' | 'POLICY' | 'TOOL'

export type SourceId = 'github' | 'hf' | 'arxiv' | 'hn' | 'reddit' | 'blog'

export type ItemKind = 'repo' | 'model' | 'paper' | 'post' | 'release'

export interface Score {
  novelty: number // 0~1, 처음 보는 엔티티인가
  substance: number // 0~1, 코드·논문·벤치마크가 있는가
  relevance: number // 0~1, 내 관심사와 가까운가
  overall: number // 0~1
}

export interface LinkOut {
  item_id: number
  source: SourceId
  title: string
  url: string
}

export interface ItemOut {
  id: number
  source: SourceId
  kind: ItemKind
  title: string
  url: string
  published_at: string | null
  collected_at: string
  summary_ko: string[] // 보강 전이면 []
  labels: TopicId[]
  entities: string[]
  score: Score | null // 보강 전이면 null
  metrics: Record<string, number>
  cluster_id: number | null
  links: LinkOut[] // 같은 클러스터의 다른 항목
  status: string
  off_topic: boolean // AI·ML 기술과 무관(API 가 기본으로 목록에서 뺀다)
}

export interface ItemPage {
  items: ItemOut[]
  total: number
}

export interface SurgeOut {
  entity_key: string
  name: string
  kind: ItemKind
  metric: string
  delta: number
  total: number
  item_id: number | null
}

export interface TrendOut {
  days: string[] // YYYY-MM-DD
  series: Partial<Record<TopicId, number[]>>
}

export interface SourceStat {
  id: SourceId
  items_24h: number
  last_collected_at: string | null
}

export interface StatsOut {
  items_total: number
  items_24h: number
  enriched: number
  pending: number
  failed: number
  notable_24h: number // overall >= notable_threshold
  notable_threshold: number // 최근 7일 점수 상위 15% 경계(표본이 적으면 0.7)
  off_topic: number // 주제 밖으로 판단된 항목 수(목록·그래프에서 제외)
  llm_enabled: boolean
  // 상태 바용 런타임 정보
  collect_interval_min: number
  model_bulk: string // LLM 꺼짐이면 ""
  prompt_version: string
}

export type FeedbackKind = 'up' | 'down' | 'bookmark' | 'read'

export interface FeedbackIn {
  item_id: number
  kind: FeedbackKind
}

export interface AskIn {
  question: string // 2~500자
  days?: number // 1~90, 기본 7
}

export interface AskOut {
  answer: string
  sources: LinkOut[]
}

export type StageStatus = 'start' | 'progress' | 'done' | 'error'

export interface StageEventOut {
  id: number
  run_id: string
  stage: string
  status: StageStatus
  item_id: number | null
  message: string | null
  data: Record<string, unknown>
  created_at: string
}

// ── 지식그래프 (1단계: 동시 언급 그래프) ──

export type EntityKind = 'repo' | 'model' | 'paper' | 'unknown'

export interface GraphNode {
  id: number
  name: string
  kind: EntityKind
  mentions: number // 기간 안 언급 사건 수
  topics: Partial<Record<TopicId, number>> // 언급된 항목들의 주 주제 분포
  is_new: boolean // first_seen 이 48시간 이내
  surge: number | null // entity_key 가 있으면 24시간 증가량, 없으면 null
}

export interface GraphEdge {
  source: number
  target: number
  weight: number // -1~1, 시간 가중 NPMI
  count: number // 함께 나온 사건 수
}

export interface GraphOut {
  nodes: GraphNode[]
  edges: GraphEdge[]
  days: number
  total_entities: number // 필터 전 기간 안 엔티티 수
}

export interface TimelineDay {
  day: string // 현지 날짜 YYYY-MM-DD
  items: number // 그날 올라온 글 중 엔티티가 언급된 글 수
}

export interface TimelineOut {
  days: TimelineDay[] // 오래된 날부터, 오늘 포함
  tz_offset_min: number
}

export interface EntityOut {
  id: number
  name: string
  kind: EntityKind
  entity_key: string | null
  aliases: string[]
  first_seen: string
  last_seen: string
  mention_count: number
}

export interface NeighborOut {
  entity: GraphNode
  weight: number
  count: number
}

export interface EntityDetailOut {
  entity: EntityOut
  items: LinkOut[] // 최근 언급 항목(최신순, 최대 30)
  neighbors: NeighborOut[] // 강도순 최대 20
}

export interface MergeSuggestionOut {
  a: EntityOut
  b: EntityOut
  similarity: number
}

export interface MergeIn {
  from_id: number
  into_id: number
}

export interface SplitAliasIn {
  alias: string // 1~256자
}

// ── 화면 전용 ──

export interface Topic {
  id: TopicId
  name: string
  color: string
  terms: string[] // 하이라이트용 단어 목록
}

export interface Source {
  id: SourceId
  name: string
}

export type Tab = 'radar' | 'trends' | 'graph' | 'ask' | 'sources' | 'studio'

export type DataMode = 'loading' | 'real' | 'mock'

/** 항목 목록 기간 (since_hours) */
export type RangeId = '24h' | '7d' | '30d'

/** 항목 목록 탭: 주목(점수 ≥ notable_threshold) · 전체 · 주제 밖 */
export type ListTab = 'notable' | 'all' | 'off'

export type Density = 'comfortable' | 'compact'

// ── 쇼츠(0단계): backend/src/ai_radar/schemas.py 와 1:1. ──
/** signal3: 항목 1~3개 묶음 / signal1: 항목 1개 + 실물 화면(인트로·마무리 없음) */
export type ShortFormat = 'signal3' | 'signal1'

/** approved → scripted → reviewed → voiced → rendered → ready → published. 뒤로는 언제나, 앞으로는 한 단계씩(조건 불만족 409). */
export type ShortStatus = 'approved' | 'scripted' | 'reviewed' | 'voiced' | 'rendered' | 'ready' | 'published'

export interface SourceSentence {
  id: string // s1, s2 ... (항목마다 1부터)
  text: string
}

export interface ShortSource {
  item_id: number
  title: string
  url: string
  source: SourceId
  topic: TopicId | null
  score: number | null
  metrics: Record<string, number>
  sentences: SourceSentence[]
}

export interface Beat {
  item_id: number | null // 훅·마무리는 null
  say: string // 1~300자
  on_screen: string // ≤ 40자
  source_refs: string[] // "<item_id>:s3"
}

export interface Check {
  beat_index: number // -1 = 훅
  kind: 'number' | 'support'
  status: 'ok' | 'warn' | 'fail'
  detail: string
}

export interface ScriptOut {
  version: number
  hook: string
  beats: Beat[]
  title: string
  description: string
  hashtags: string[]
  checks: Check[]
  edited: boolean
  model: string | null
  created_at: string
}

export interface ScriptIn {
  hook: string // 1~60자
  beats: Beat[] // 1~12개
  title: string // 1~100자
  description: string // ≤ 5000자
  hashtags: string[] // ≤ 15개
}

export interface ShortOut {
  id: number
  format: ShortFormat
  status: ShortStatus
  item_ids: number[]
  title: string | null
  my_take: string | null
  has_voice: boolean
  voice_duration_s: number | null
  render_path: string | null
  published_url: string | null
  published_at: string | null // published 로 들어간 시각(조회수 비교 기준)
  ai_disclosed: boolean
  created_at: string
  updated_at: string
}

export interface ViewsIn {
  views: number
  likes?: number | null
  checked_at?: string | null
}

export interface ViewSnapshotOut {
  views: number
  likes: number | null
  checked_at: string
  age_days: number
}

export type ViewCheckpoint = 'd1' | 'd2' | 'd7'

export interface CompareRow {
  short_id: number
  format: ShortFormat
  title: string | null
  published_url: string | null
  published_at: string
  age_days: number
  latest_views: number | null
  views_at: Record<ViewCheckpoint, number | null>
}

export interface CompareFormat {
  format: ShortFormat
  count: number
  median_at: Record<ViewCheckpoint, number | null>
}

export interface CompareOut {
  rows: CompareRow[]
  formats: CompareFormat[]
  note: string
}

export interface ShortDetailOut {
  short: ShortOut
  script: ScriptOut | null
  sources: ShortSource[]
  blocking: string[] // 다음 단계로 못 가는 이유(한국어)
}

export interface ShortCreateIn {
  format?: ShortFormat
  item_ids: number[] // 1~3개 (signal1 은 정확히 1개)
}

export interface VisualOut {
  name: string // 서버가 붙인 파일 이름(올린 순서)
  url: string // /api/shorts/{id}/visuals/{name}
}

export interface ShortPatchIn {
  status?: ShortStatus
  my_take?: string // ≤ 120자
  title?: string
  render_path?: string
  published_url?: string
  ai_disclosed?: boolean
}

export interface CandidateOut {
  item: ItemOut
  candidate_score: number // 0~1
  suggested_format: ShortFormat
  reasons: string[]
}

export interface RenderItem {
  item_id: number
  title: string
  source: SourceId
  topic: TopicId | null
  score: number | null
  metrics: Record<string, number>
}

export interface RenderBeat {
  kind: 'hook' | 'item' | 'take' | 'outro'
  say: string
  on_screen: string
  start_s: number
  end_s: number
  item: RenderItem | null
  numbers: string[]
}

export interface RenderProps {
  short_id: number
  format: ShortFormat
  fps: number
  width: number
  height: number
  duration_s: number
  beats: RenderBeat[]
  my_take: string
  voice_url: string | null
  date_label: string
  visuals: string[] // 실물 화면 이미지 상대 경로(signal1)
}
