// 자막: 장면의 say 를 2~4단어 "페이지"로 나누고, 지금 읽는 단어만 강조색으로 띄운다(숏츠 단어 단위 자막).
// 음성 정렬 정보가 없어서 단어 시각은 글자 폭(말하는 길이) + 문장부호 쉼으로 어림한다.
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion'
import { C, CAPTION_SIZE, FONT, LAYOUT, bgA } from '../tokens.ts'

/** 한 페이지 최대 폭(한글 1칸 기준). 76px · 폭 868px ≈ 11칸/줄, 2줄까지. */
const PAGE_UNITS = 13
const PAGE_WORDS = 4

/** 글자 폭 어림: 한글·전각 1, 그 밖(영문·숫자·기호) 0.55. */
export function units(s: string): number {
  let n = 0
  for (const ch of s) n += /[ᄀ-ᇿ　-鿿가-힯＀-￯]/.test(ch) ? 1 : 0.55
  return n
}

export type Word = { text: string; start: number; end: number }
export type Page = { words: Word[]; start: number; end: number }

/** 말하는 길이 가중치: 글자 폭 + 문장부호 뒤 쉼. */
function weight(w: string): number {
  const spoken = units(w.replace(/[.,?!。、·…"'()]/g, ''))
  const pause = /[.?!。…]$/.test(w) ? 2.2 : /[,、]$/.test(w) ? 1.2 : 0.25
  return Math.max(0.6, spoken) + pause
}

/** 화면에 보일 단어: 끝의 쉼표·마침표는 뺀다(물음표·느낌표는 말투라 남긴다). */
function display(w: string): string {
  return w.replace(/[.,。、]+$/, '')
}

/**
 * say → 단어 시각(프레임) → 페이지. 문장 끝·쉼표에서 페이지를 끊고, 폭·단어 수를 넘으면 끊는다.
 * 앞뒤 3프레임 여유를 둔다(장면 전환과 겹치지 않게).
 */
export function captionPages(say: string, durationInFrames: number): Page[] {
  const raw = say.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (raw.length === 0) return []
  const lead = Math.min(3, Math.floor(durationInFrames / 10))
  const span = Math.max(1, durationInFrames - lead * 2)
  const ws = raw.map(weight)
  const total = ws.reduce((a, b) => a + b, 0)
  let t = lead
  const words: (Word & { breakAfter: boolean })[] = raw.map((w, i) => {
    const start = t
    t += (ws[i] / total) * span
    return { text: display(w), start, end: t, breakAfter: /[.,?!。、…]$/.test(w) }
  })
  const pages: Page[] = []
  let cur: Word[] = []
  const flush = () => {
    if (cur.length) pages.push({ words: cur, start: cur[0].start, end: cur[cur.length - 1].end })
    cur = []
  }
  for (const w of words) {
    const next = [...cur, w]
    if (cur.length && (next.length > PAGE_WORDS || units(next.map((x) => x.text).join(' ')) > PAGE_UNITS)) flush()
    cur.push({ text: w.text, start: w.start, end: w.end })
    if (w.breakAfter) flush()
  }
  flush()
  // 한 단어짜리 짧은 페이지는 앞 페이지에 붙인다(폭이 허락하면).
  const merged: Page[] = []
  for (const p of pages) {
    const prev = merged[merged.length - 1]
    const joined = prev ? [...prev.words, ...p.words] : []
    if (prev && p.words.length === 1 && units(p.words[0].text) < 4 && units(joined.map((x) => x.text).join(' ')) <= PAGE_UNITS + 2) {
      prev.words = joined
      prev.end = p.end
    } else merged.push({ ...p, words: [...p.words] })
  }
  return merged
}

/** 숫자·영문 단어는 말하기 전에도 살짝 밝게(정보 단어가 먼저 눈에 들어오게). */
const KEY = /\d|[A-Za-z]{2,}/

export function Captions({ say, durationInFrames }: { say: string; durationInFrames: number }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const pages = captionPages(say, durationInFrames)
  if (pages.length === 0) return null
  const pi = pages.findIndex((p, i) => frame < p.end || i === pages.length - 1)
  const page = pages[Math.max(0, pi)]
  if (frame < page.start - 1) return null
  const pop = spring({ frame: frame - page.start, fps, config: { damping: 15, mass: 0.5, stiffness: 220 }, durationInFrames: 8 })
  const out = interpolate(frame, [durationInFrames - 4, durationInFrames], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })

  return (
    <div
      style={{
        position: 'absolute',
        left: LAYOUT.x,
        width: LAYOUT.width,
        bottom: 1920 - LAYOUT.captionBottom,
        display: 'flex',
        justifyContent: 'center',
        opacity: out,
      }}
    >
      <div
        style={{
          transform: `scale(${0.86 + 0.14 * pop}) translateY(${(1 - pop) * 14}px)`,
          transformOrigin: '50% 100%',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          maxWidth: LAYOUT.width,
          fontFamily: FONT.kr,
          fontSize: CAPTION_SIZE,
          fontWeight: 700,
          lineHeight: 1.2,
          letterSpacing: '-0.02em',
          textAlign: 'center',
          wordBreak: 'keep-all',
          // 외곽선 + 그림자: 어떤 화면 위에서도 읽히게(박스 없이)
          WebkitTextStroke: `12px ${bgA(0.92)}`,
          paintOrder: 'stroke fill',
          textShadow: `0 6px 24px ${bgA(0.9)}`,
        }}
      >
        {page.words.map((w, i) => {
          const active = frame >= w.start && frame < w.end
          const said = frame >= w.end
          const lift = active ? spring({ frame: frame - w.start, fps, config: { damping: 12, stiffness: 260, mass: 0.4 }, durationInFrames: 6 }) : 0
          return (
            <span
              key={i}
              style={{
                display: 'inline-block',
                margin: '0 0.16em',
                color: active ? C.accent : said || KEY.test(w.text) ? C.strong : 'rgba(240, 247, 248, 0.62)',
                transform: `scale(${1 + 0.08 * lift})`,
              }}
            >
              {w.text}
            </span>
          )
        })}
      </div>
    </div>
  )
}
