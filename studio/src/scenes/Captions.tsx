// 자막: 장면의 say 를 1~2줄 덩어리로 나눠 장면 길이에 고르게 배분한다(음성 정렬 정보가 없어서).
import { interpolate, useCurrentFrame } from 'remotion'
import { C, CAPTION_SIZE, FONT, LAYOUT, bgA } from '../tokens.ts'

/** 한 줄에 들어가는 폭(한글 1칸 기준). 54px · 폭 812px ≈ 15칸, 여유를 둬 14. */
const LINE_UNITS = 14

/** 글자 폭 어림: 한글·전각 1, 그 밖(영문·숫자·기호) 0.55. */
export function units(s: string): number {
  let n = 0
  for (const ch of s) n += /[ᄀ-ᇿ　-鿿가-힯＀-￯]/.test(ch) ? 1 : 0.55
  return n
}

/** 단어를 줄로 채운다(한 단어가 한 줄보다 길면 그대로 한 줄). */
function toLines(words: string[]): string[] {
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    if (cur && units(next) > LINE_UNITS) {
      lines.push(cur)
      cur = w
    } else cur = next
  }
  if (cur) lines.push(cur)
  return lines
}

/**
 * say → 덩어리 목록. 각 덩어리는 1~2줄. 문장 끝(. ? ! 。)에서는 덩어리를 끊는다.
 * 반환값은 줄 배열의 배열.
 */
export function chunkCaption(say: string): string[][] {
  const sentences = say
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.?!。])\s+/)
    .filter(Boolean)
  const chunks: string[][] = []
  for (const s of sentences) {
    const words = s.split(' ')
    const lines = toLines(words)
    if (lines.length <= 2) {
      chunks.push(lines)
      continue
    }
    // 3줄 이상이면 덩어리 수를 정하고 글자 폭을 고르게 나눈다(마지막에 한 단어만 남는 것을 막음).
    const k = Math.ceil(lines.length / 2)
    const target = units(s) / k
    const groups: string[][] = [[]]
    for (const w of words) {
      const g = groups[groups.length - 1]
      if (g.length && groups.length < k && units([...g, w].join(' ')) > target * 1.08) groups.push([w])
      else g.push(w)
    }
    for (const g of groups) {
      const gl = toLines(g)
      for (let i = 0; i < gl.length; i += 2) chunks.push(gl.slice(i, i + 2))
    }
  }
  // 1줄짜리 덩어리가 짧게 홀로 남으면 앞 덩어리(1줄)와 합친다.
  const merged: string[][] = []
  for (const c of chunks) {
    const prev = merged[merged.length - 1]
    if (prev && prev.length === 1 && c.length === 1 && units(c[0]) < 6) prev.push(c[0])
    else merged.push([...c])
  }
  return merged
}

export function Captions({ say, durationInFrames }: { say: string; durationInFrames: number }) {
  const frame = useCurrentFrame()
  const chunks = chunkCaption(say)
  if (chunks.length === 0) return null
  const per = durationInFrames / chunks.length
  const idx = Math.min(chunks.length - 1, Math.floor(frame / per))
  const local = frame - idx * per
  const fade = interpolate(local, [0, 4], [0.0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  const first = idx === 0
  const last = idx === chunks.length - 1
  const out = last ? interpolate(frame, [durationInFrames - 4, durationInFrames], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) : 1
  const lines = chunks[idx]

  return (
    <div
      style={{
        position: 'absolute',
        left: LAYOUT.x,
        width: LAYOUT.width,
        bottom: 1920 - LAYOUT.captionBottom,
        display: 'flex',
        justifyContent: 'center',
        opacity: (first ? fade : Math.max(0.6, fade)) * out,
      }}
    >
      <div
        style={{
          maxWidth: LAYOUT.width,
          padding: '18px 28px',
          borderRadius: 12,
          background: bgA(0.78),
          border: `2px solid ${C.line}`,
          fontFamily: FONT.kr,
          fontSize: CAPTION_SIZE,
          fontWeight: 500,
          lineHeight: 1.32,
          color: C.strong,
          textAlign: 'center',
          wordBreak: 'keep-all',
          overflowWrap: 'anywhere',
        }}
      >
        {lines.map((l, i) => (
          <div key={i}>{l}</div>
        ))}
      </div>
    </div>
  )
}
