// STUDIO(쇼츠 0단계) 화면 설정과 계산. 상태 규칙은 backend schemas.py 의 ShortStatus 주석과 같다.
import { ApiError } from './api'
import type { Beat, Check, RenderProps, ScriptIn, ScriptOut, ShortStatus } from './types'

export const SHORT_STATUSES: ShortStatus[] = ['approved', 'scripted', 'reviewed', 'voiced', 'rendered', 'ready', 'published']

export const STATUS_LABEL: Record<ShortStatus, string> = {
  approved: '선정',
  scripted: '대본',
  reviewed: '검토',
  voiced: '녹음',
  rendered: '렌더',
  ready: '준비',
  published: '게시',
}

/** 단계마다 "다음으로 가려면" 무엇을 해야 하는지 */
export const STATUS_HINT: Record<ShortStatus, string> = {
  approved: '대본을 생성한다',
  scripted: '대본을 검토하고 내 생각을 적는다(fail 검사 없음)',
  reviewed: '내 목소리로 녹음해 올린다',
  voiced: '렌더 명령을 실행한다',
  rendered: '업로드 전 체크리스트를 끝낸다',
  ready: 'YouTube 에 직접 올리고 주소를 붙인다',
  published: '끝',
}

export const statusIndex = (s: ShortStatus): number => SHORT_STATUSES.indexOf(s)

/** 한국어 낭독 속도(공백 제외 글자/초) */
export const CHARS_PER_SEC = 5.5
export const TARGET_MIN_S = 40
export const TARGET_MAX_S = 50
export const MY_TAKE_MAX = 120
export const HOOK_MAX = 60
export const SAY_MAX = 300
export const ON_SCREEN_MAX = 40
export const BEATS_MAX = 12
export const TITLE_MAX = 100
export const DESCRIPTION_MAX = 5000
export const HASHTAGS_MAX = 15

/** 읽는 글자 수(공백 제외): 훅 + 장면 + 내 생각 */
export function spokenChars(hook: string, beats: Beat[], myTake: string): number {
  const strip = (s: string) => s.replace(/\s+/g, '').length
  return strip(hook) + beats.reduce((a, b) => a + strip(b.say), 0) + strip(myTake)
}

export const estSeconds = (chars: number): number => chars / CHARS_PER_SEC

export interface Draft {
  hook: string
  beats: Beat[]
  title: string
  description: string
  hashtags: string // 화면에서는 한 줄로 편집하고 저장할 때 나눈다
}

export const draftOf = (s: ScriptOut): Draft => ({
  hook: s.hook,
  beats: s.beats.map((b) => ({ ...b, source_refs: [...b.source_refs] })),
  title: s.title,
  description: s.description,
  hashtags: s.hashtags.map(tagText).join(' '),
})

/** 해시태그는 '#' 없이 보낸다(받은 값에 '#' 이 있으면 그대로 둔다) */
export const parseHashtags = (s: string): string[] =>
  s
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && t !== '#')

export const tagText = (t: string): string => (t.startsWith('#') ? t : `#${t}`)

export const toScriptIn = (d: Draft): ScriptIn => ({
  hook: d.hook.trim(),
  beats: d.beats.map((b) => ({ ...b, say: b.say.trim(), on_screen: b.on_screen.trim() })),
  title: d.title.trim(),
  description: d.description,
  hashtags: parseHashtags(d.hashtags),
})

export const sameDraft = (a: Draft, b: Draft): boolean => JSON.stringify(a) === JSON.stringify(b)

/** 저장 전에 화면에서 막을 문제(서버 422 를 미리 알린다) */
export function draftProblems(d: Draft): string[] {
  const out: string[] = []
  const hook = d.hook.trim()
  if (!hook) out.push('훅이 비어 있다')
  if (hook.length > HOOK_MAX) out.push(`훅은 ${HOOK_MAX}자 이하`)
  if (d.beats.length === 0) out.push('장면이 하나 이상 있어야 한다')
  if (d.beats.length > BEATS_MAX) out.push(`장면은 ${BEATS_MAX}개 이하`)
  d.beats.forEach((b, i) => {
    if (!b.say.trim()) out.push(`장면 ${i + 1}: 읽는 문장이 비어 있다`)
    if (b.say.length > SAY_MAX) out.push(`장면 ${i + 1}: 읽는 문장은 ${SAY_MAX}자 이하`)
    if (b.on_screen.length > ON_SCREEN_MAX) out.push(`장면 ${i + 1}: 화면 문구는 ${ON_SCREEN_MAX}자 이하`)
  })
  if (!d.title.trim()) out.push('제목이 비어 있다')
  if (d.title.length > TITLE_MAX) out.push(`제목은 ${TITLE_MAX}자 이하`)
  if (d.description.length > DESCRIPTION_MAX) out.push(`설명은 ${DESCRIPTION_MAX}자 이하`)
  if (parseHashtags(d.hashtags).length > HASHTAGS_MAX) out.push(`해시태그는 ${HASHTAGS_MAX}개 이하`)
  return out
}

export const checksFor = (checks: Check[], beatIndex: number): Check[] => checks.filter((c) => c.beat_index === beatIndex)

export const CHECK_LABEL: Record<Check['status'], string> = { ok: 'OK', warn: '경고', fail: '실패' }
export const CHECK_KIND: Record<Check['kind'], string> = { number: '숫자', support: '근거' }

export const refKey = (itemId: number, sentenceId: string): string => `${itemId}:${sentenceId}`

/** 화면에 띄울 오류 문장. 409 는 서버 detail 을 그대로, 503 은 LLM 키 안내. */
export function errText(e: unknown, what = '요청'): string {
  if (e instanceof ApiError) {
    if (isOffline(e)) return 'API 연결 필요 — 백엔드(/api)가 켜져 있는지 확인한다'
    if (e.status === 503) return `LLM 키 필요 — 서버에 LLM API 키가 설정되지 않아 ${what} 불가. backend .env 에 키를 넣고 API 를 다시 켠다${e.detail ? ` (${e.detail})` : ''}`
    if (e.status === 404) return e.detail === null || e.detail === 'Not Found' ? '찾을 수 없다(백엔드에 쇼츠 API 가 없으면 업데이트 필요)' : e.detail
    if (e.status === 422) return `입력값 오류${e.detail ? `: ${e.detail}` : ''}`
    return e.detail ?? `${what} 실패 (HTTP ${e.status})`
  }
  return `${what} 실패`
}

/** 서버에 닿지 못함: 네트워크 오류, 또는 개발 프록시가 백엔드에 못 붙어 돌려준 502/504(본문 없음) */
export const isOffline = (e: unknown): boolean =>
  e instanceof ApiError && (e.status === 0 || ((e.status === 502 || e.status === 504) && e.detail === null))

export const fmtSec = (s: number): string => `${s.toFixed(1)}초`

/** 렌더 명령(레포 루트에서 실행) */
export const renderCommand = (id: number): string => `npm --prefix studio run render -- --short ${id}`

/** 오디오 파일 길이를 브라우저에서 잰다(메타데이터만 읽는다) */
export function measureAudio(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const a = new Audio()
    a.preload = 'metadata'
    const done = () => URL.revokeObjectURL(url)
    a.onloadedmetadata = () => {
      const d = a.duration
      done()
      if (Number.isFinite(d) && d > 0) resolve(d)
      else reject(new Error('길이를 알 수 없는 파일'))
    }
    a.onerror = () => {
      done()
      reject(new Error('브라우저가 읽을 수 없는 오디오 파일'))
    }
    a.src = url
  })
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // http(비보안) 접속이면 clipboard API 가 없다 → 임시 textarea 로
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(ta)
      return ok
    } catch {
      return false
    }
  }
}


/** 숏츠 화면 품질 점검 기준: 훅 화면 문구는 한눈에(한 줄 반), 장면은 이 초를 넘기면 화면 변화가 늦게 느껴진다. */
export const HOOK_SCREEN_MAX = 18
export const SCREEN_TEXT_MAX = 16
export const SLOW_BEAT_S = 8

/**
 * 렌더 props 로 보는 품질 경고(막지는 않는다). 레퍼런스 숏츠 관찰: 첫 프레임 숫자 훅,
 * 2~3초마다 화면 리셋, 화면 문구는 짧게, 실물 화면이 가운데.
 */
export function qualityHints(p: RenderProps): string[] {
  const out: string[] = []
  const hook = p.beats.find((b) => b.kind === 'hook')
  const hookText = hook ? hook.on_screen || hook.say : ''
  if (hook && [...hookText].length > HOOK_SCREEN_MAX) out.push(`훅 화면 문구가 ${[...hookText].length}자다. ${HOOK_SCREEN_MAX}자 안이면 첫 프레임에 한눈에 읽힌다`)
  if (hook && !/\d/.test(hookText)) out.push('훅에 숫자가 없다. 숫자 한 줄로 시작하면 멈춰 보게 할 이유가 생긴다')
  p.beats.forEach((b, i) => {
    const sec = b.end_s - b.start_s
    if (b.kind === 'item' && [...b.on_screen].length > SCREEN_TEXT_MAX) out.push(`장면 ${i}: 화면 문구 ${[...b.on_screen].length}자. 자막과 겹쳐 읽히니 ${SCREEN_TEXT_MAX}자 안으로`)
    if (b.kind === 'item' && sec > SLOW_BEAT_S) out.push(`장면 ${i}: ${sec.toFixed(1)}초. 길면 장면을 나눠 화면을 한 번 더 바꾼다`)
  })
  const items = p.beats.filter((b) => b.kind === 'item').length
  if (p.format === 'signal1') {
    const vis = p.visuals?.length ?? 0
    if (vis === 0) out.push('실물 화면이 없다. 캡처를 올리면 글자만 있는 장면보다 오래 본다')
    else if (vis < items) out.push(`캡처 ${vis}장을 ${items}장면에 돌려 쓴다. 장면마다 다른 화면이면 덜 지루하다`)
  }
  return out
}