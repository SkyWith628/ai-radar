// RenderProps 의 TS 거울. 원본: backend/src/ai_radar/schemas.py (RenderProps · RenderBeat · RenderItem),
// web/src/types.ts 와 같은 모양. Remotion 의 Props 제약(Record<string, unknown>) 때문에 interface 대신 type 을 쓴다.

export type TopicId = 'AGENT' | 'RAG' | 'MODEL' | 'SERVE' | 'CV' | 'POLICY' | 'TOOL'
export type SourceId = 'github' | 'hf' | 'arxiv' | 'hn' | 'reddit' | 'blog'

export type RenderItem = {
  item_id: number
  title: string
  source: SourceId
  topic: TopicId | null
  score: number | null
  metrics: Record<string, number>
}

export type RenderBeat = {
  kind: 'hook' | 'item' | 'take' | 'outro'
  say: string
  on_screen: string
  start_s: number
  end_s: number
  item: RenderItem | null
  numbers: string[]
}

export type RenderProps = {
  short_id: number
  format: 'signal3'
  fps: number
  width: number
  height: number
  duration_s: number
  beats: RenderBeat[]
  my_take: string
  voice_url: string | null
  date_label: string
}

/** 구성 입력 = 서버 props + 화면 전용 옵션. */
export type Signal3Props = RenderProps & {
  /** voice_url(/api/...) 을 풀 기준 주소. 없으면 브라우저의 window.location.origin. */
  baseUrl?: string | null
  /** 쇼츠 UI 안전 영역 안내선(기본 꺼짐). */
  showSafeArea?: boolean
}

export const COMPOSITION_ID = 'signal3'
export const INTRO_S = 0.8

/** Player · Composition 공통 영상 설정. */
export function videoConfigOf(p: RenderProps) {
  const fps = p.fps || 30
  return {
    fps,
    width: p.width || 1080,
    height: p.height || 1920,
    durationInFrames: Math.max(1, Math.ceil(p.duration_s * fps)),
  }
}

/** 상대 경로 voice_url 을 절대 주소로. 풀 수 없으면 null(소리 없이 렌더). */
export function resolveVoiceUrl(voiceUrl: string | null, baseUrl?: string | null): string | null {
  if (!voiceUrl) return null
  if (/^https?:\/\//.test(voiceUrl)) return voiceUrl
  const base = baseUrl || (typeof window !== 'undefined' ? window.location.origin : '')
  if (!base) return null
  return new URL(voiceUrl, base.endsWith('/') ? base : `${base}/`).toString()
}
