// 화면 설정: 주제 색·하이라이트 단어, 소스 이름, 단계. 값은 backend topics.py / stages.py 와 같다.
import type { ItemKind, ItemOut, RangeId, Source, SourceId, Topic, TopicId } from './types'

export const TOPICS: Topic[] = [
  { id: 'AGENT', name: '에이전트', color: '#8DAEF0', terms: ['에이전트', 'agent', '도구 호출', '멀티 에이전트', 'MCP', '계획', 'tool use'] },
  { id: 'RAG', name: 'RAG · 검색', color: '#9ED7A8', terms: ['RAG', '검색', '임베딩', '리랭커', '리랭킹', '벡터', '청크', 'retrieval', 'embedding'] },
  { id: 'MODEL', name: '모델 출시', color: '#B7A3EE', terms: ['모델', '파라미터', '가중치', '벤치마크', '오픈 웨이트', '컨텍스트', 'benchmark', 'weights'] },
  { id: 'SERVE', name: '추론 · 서빙', color: '#D9B36E', terms: ['추론', '서빙', '양자화', 'KV 캐시', '처리량', '지연', 'GPU', 'inference', 'quantization'] },
  { id: 'CV', name: '비전', color: '#E7A08A', terms: ['비전', '이미지', '검출', '세그멘테이션', '영상', '멀티모달', 'vision', 'image', 'video'] },
  { id: 'POLICY', name: '정책 · 안전', color: '#E59BBB', terms: ['규제', '안전', '라이선스', '저작권', '평가 기준', 'safety', 'license'] },
  { id: 'TOOL', name: '개발 도구', color: '#A9AFBC', terms: ['CLI', 'SDK', '프레임워크', '라이브러리', '에디터', '릴리스', 'framework', 'library'] },
]

export const TOPIC_IDS: TopicId[] = TOPICS.map((t) => t.id)

export const SOURCES: Source[] = [
  { id: 'github', name: 'GitHub' },
  { id: 'hf', name: 'Hugging Face' },
  { id: 'arxiv', name: 'arXiv' },
  { id: 'hn', name: 'Hacker News' },
  { id: 'reddit', name: 'Reddit' },
  { id: 'blog', name: '기업 블로그' },
  { id: 'news', name: '국내 AI 뉴스' },
]

/** 짧은 소스 이름(목록·표 안) */
export const SRC_SHORT: Record<SourceId, string> = { github: 'GitHub', hf: 'Hugging Face', arxiv: 'arXiv', hn: 'HN', reddit: 'Reddit', blog: 'Blog', news: '국내 뉴스' }

export const RANGES: { id: RangeId; label: string; name: string; hours: number; days: number }[] = [
  { id: '24h', label: '24H', name: '최근 24시간', hours: 24, days: 1 },
  { id: '7d', label: '7D', name: '최근 7일', hours: 168, days: 7 },
  { id: '30d', label: '30D', name: '최근 30일', hours: 720, days: 30 },
]
export const rangeOf = (id: RangeId) => RANGES.find((r) => r.id === id) ?? RANGES[0]

export const STAGES = ['INGEST', 'DEDUPE', 'EXTRACT', 'ENTITIES', 'CLASSIFY', 'SCORE', 'INDEX'] as const
export type StageName = (typeof STAGES)[number]
export const STAGE_NAME: Record<StageName, string> = {
  INGEST: '수집', DEDUPE: '중복 제거', EXTRACT: '본문 추출', ENTITIES: '엔티티', CLASSIFY: '분류', SCORE: '점수', INDEX: '정리',
}
export const isStage = (v: string): v is StageName => (STAGES as readonly string[]).includes(v)

export const KIND_LABEL: Record<ItemKind, string> = { repo: 'REPO', model: 'MODEL', paper: 'PAPER', post: 'POST', release: 'RELEASE' }

export const topicOf = (id: TopicId): Topic => TOPICS.find((t) => t.id === id) ?? TOPICS[0]
export const srcName = (id: SourceId): string => SOURCES.find((s) => s.id === id)?.name ?? id
export const isTopicId = (v: string | null): v is TopicId => v !== null && (TOPIC_IDS as string[]).includes(v)

const METRIC_UNIT: Record<string, string> = { stars: '★', stars_today: '★', downloads: '↓', likes: '♥', points: '▲', comments: '💬' }
export const metricUnit = (m: string): string => METRIC_UNIT[m] ?? ` ${m}`

/** 항목의 대표 시각: 발행 시각이 없으면 수집 시각. */
export const itemTime = (i: ItemOut): string => i.published_at ?? i.collected_at

export const isPending = (i: ItemOut): boolean => i.score === null || i.summary_ko.length === 0

/** 리더에 줄 단위로 보여줄 문장. 요약 전이면 제목 한 줄. */
export const readerLines = (i: ItemOut): string[] => (i.summary_ko.length ? i.summary_ko : [i.title])

export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return url
  }
}
