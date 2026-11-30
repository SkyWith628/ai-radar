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
  notable_24h: number // overall >= 0.7
  llm_enabled: boolean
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

export type Tab = 'radar' | 'trends' | 'ask' | 'sources'

export type DataMode = 'loading' | 'real' | 'mock'
