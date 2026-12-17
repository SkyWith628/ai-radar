// Signal Console(레이더 시안) 토큰. 값은 web/src/index.css · web/src/topics.ts 와 같다(바꾸면 둘 다).
import type { SourceId, TopicId } from './props.ts'

export const C = {
  bg: '#05090B',
  panel: '#0A1114',
  line: '#16232A',
  lineIn: '#111C21',
  ctrl: '#1A2A31',
  track: '#1C2C33',
  barDim: '#2E4A52',
  footBg: '#070C0E',
  text: '#E6F0F2',
  strong: '#F0F7F8',
  sec: '#B3C4C8',
  body: '#9AAEB3',
  muted: '#85999F',
  faint: '#7A8E94',
  accent: '#4FD1E0',
  ok: '#7BD88F',
  warn: '#D9B36E',
  bad: '#EF8A80',
} as const

/** 시안 강조의 투명도 변형(배경 점·칩 바탕). */
export const accentA = (a: number) => `rgba(79, 209, 224, ${a})`
export const bgA = (a: number) => `rgba(5, 9, 11, ${a})`

export const FONT = {
  sans: "Geist, 'IBM Plex Sans KR', system-ui, -apple-system, 'Apple SD Gothic Neo', sans-serif",
  // 한국어가 섞이는 큰 문구는 한글 글꼴을 앞에 둔다(Geist 에 한글이 없어 대체되긴 하지만 줄 높이가 고르게).
  kr: "'IBM Plex Sans KR', Geist, system-ui, -apple-system, 'Apple SD Gothic Neo', sans-serif",
  mono: "'Geist Mono', ui-monospace, 'SF Mono', Menlo, 'IBM Plex Sans KR', monospace",
} as const

export const TOPIC: Record<TopicId, { name: string; color: string }> = {
  AGENT: { name: '에이전트', color: '#8DAEF0' },
  RAG: { name: 'RAG · 검색', color: '#9ED7A8' },
  MODEL: { name: '모델 출시', color: '#B7A3EE' },
  SERVE: { name: '추론 · 서빙', color: '#D9B36E' },
  CV: { name: '비전', color: '#E7A08A' },
  POLICY: { name: '정책 · 안전', color: '#E59BBB' },
  TOOL: { name: '개발 도구', color: '#A9AFBC' },
}

export const SOURCE_NAME: Record<SourceId, string> = {
  github: 'GitHub',
  hf: 'Hugging Face',
  arxiv: 'arXiv',
  hn: 'Hacker News',
  reddit: 'Reddit',
  blog: 'Blog',
  news: '국내 AI 뉴스',
}

/** 대표 지표 우선순위와 화면 이름(이모지·기호는 글꼴에 없을 수 있어 글자로). */
export const METRIC_LABEL: [string, string][] = [
  ['stars', 'STARS'],
  ['stars_today', 'STARS TODAY'],
  ['downloads', 'DOWNLOADS'],
  ['likes', 'LIKES'],
  ['upvotes', 'UPVOTES'],
  ['points', 'POINTS'],
  ['comments', 'COMMENTS'],
]

export const STAGES = ['INGEST', 'DEDUPE', 'EXTRACT', 'ENTITIES', 'CLASSIFY', 'SCORE', 'INDEX'] as const

/** 1080×1920 기준 쇼츠 UI 안전 영역: 위 10%, 아래 22%, 오른쪽 140px 에는 글자를 두지 않는다. */
export const SAFE = {
  top: 192, // 1920 * 0.10
  bottom: 1498, // 1920 * (1 - 0.22)
  right: 940, // 1080 - 140
  left: 72,
} as const

/** 본문 영역(안전 영역 안쪽 여백 포함). 자막은 아래쪽 CAPTION 칸을 쓴다. */
export const LAYOUT = {
  x: SAFE.left,
  width: SAFE.right - SAFE.left, // 868
  headerTop: SAFE.top + 28, // 220
  contentTop: 330,
  contentBottom: 1250,
  captionBottom: SAFE.bottom - 28, // 1470
} as const

export const MIN_TEXT = 44
export const CAPTION_SIZE = 54
