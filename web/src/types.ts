export type TopicId = 'AGENT' | 'RAG' | 'MODEL' | 'SERVE' | 'CV' | 'POLICY' | 'TOOL'

export type SourceId = 'github' | 'hf' | 'arxiv' | 'hn' | 'reddit' | 'blog'

export type ItemKind = 'repo' | 'model' | 'paper' | 'post' | 'release'

export interface Topic {
  id: TopicId
  name: string
  color: string
  terms: string[]
}

export interface Source {
  id: SourceId
  name: string
}

export interface Score {
  novelty: number // 0~1, 처음 보는 엔티티인가
  substance: number // 0~1, 코드·논문·벤치마크가 있는가
  relevance: number // 0~1, 내 관심사와 가까운가
}

export interface RadarItem {
  id: string
  source: SourceId
  kind: ItemKind
  title: string
  lines: string[] // 한국어 요약 문장
  entities: string[]
  labels: TopicId[] // LLM이 매긴 정답 라벨(학습 루프 비교용)
  score: Score
  links: { source: SourceId; label: string }[]
  hoursAgo: number
}

export interface Surge {
  name: string
  kind: ItemKind
  delta: number // 24시간 증가량
  total: number
  unit: string
}
