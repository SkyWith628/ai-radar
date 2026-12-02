import type { CSSProperties, ReactNode } from 'react'
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion'
import { C, FONT, LAYOUT, accentA } from '../tokens.ts'

/** 장면 진입: delay 프레임 뒤 짧은 스프링(튀지 않게 damping 높게). 0→1 */
export function useEnter(delay = 0): number {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  return spring({ frame: frame - delay, fps, config: { damping: 200, mass: 0.6 }, durationInFrames: 14 })
}

/** 요소 하나의 진입 스타일(투명도 + 아래에서 살짝). */
export function enterStyle(p: number, dy = 24): CSSProperties {
  return { opacity: p, transform: `translateY(${(1 - p) * dy}px)` }
}

/** 장면 끝 6프레임 페이드아웃. fadeOut=false 면 끝까지 유지. */
export function useExit(durationInFrames: number, fadeOut = true): number {
  const frame = useCurrentFrame()
  if (!fadeOut) return 1
  return interpolate(frame, [durationInFrames - 6, durationInFrames], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
}

/** 본문 영역(안전 영역 안). */
export function Content({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div
      style={{
        position: 'absolute',
        left: LAYOUT.x,
        top: LAYOUT.contentTop,
        width: LAYOUT.width,
        height: LAYOUT.contentBottom - LAYOUT.contentTop,
        display: 'flex',
        flexDirection: 'column',
        ...style,
      }}
    >
      {children}
    </div>
  )
}

/** 위쪽 머리줄: 워드마크 + 오른쪽 표시(날짜·진행). */
export function Header({ right, opacity = 1 }: { right?: ReactNode; opacity?: number }) {
  return (
    <div
      style={{
        position: 'absolute',
        left: LAYOUT.x,
        top: LAYOUT.headerTop,
        width: LAYOUT.width,
        height: 64,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderBottom: `2px solid ${C.line}`,
        paddingRight: 8,
        opacity,
      }}
    >
      <Wordmark size={44} />
      <div style={{ fontFamily: FONT.mono, fontSize: 44, color: C.muted, letterSpacing: '0.06em' }}>{right}</div>
    </div>
  )
}

export function Wordmark({ size, color = C.text }: { size: number; color?: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: size * 0.36 }}>
      <span
        style={{
          width: size * 0.32,
          height: size * 0.32,
          borderRadius: '50%',
          background: C.accent,
          boxShadow: `0 0 0 ${size * 0.14}px ${accentA(0.18)}`,
        }}
      />
      <span style={{ fontFamily: FONT.mono, fontSize: size, fontWeight: 500, letterSpacing: '0.14em', color }}>AI RADAR</span>
    </div>
  )
}

/** 시안 점 격자 배경. */
export function DotGrid({ alpha }: { alpha: number }) {
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        backgroundImage: `radial-gradient(${accentA(alpha)} 2px, transparent 2px)`,
        backgroundSize: '48px 48px',
      }}
    />
  )
}

/** 글자 수에 따라 큰 문구 크기를 고른다(휴대폰에서 줄 수가 넘치지 않게). */
export function fitSize(text: string, steps: [number, number][], min: number): number {
  const n = [...text].length
  for (const [maxLen, size] of steps) if (n <= maxLen) return size
  return min
}

/** 맨 위 진행 바(글자 아님, 안전 영역 밖이어도 된다): 영상이 얼마 남았는지 보여 줘 끝까지 보게 한다. */
export function ProgressBar() {
  const frame = useCurrentFrame()
  const { durationInFrames } = useVideoConfig()
  const p = Math.min(1, (frame + 1) / durationInFrames)
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: 10, background: accentA(0.12) }}>
      <div style={{ width: `${p * 100}%`, height: '100%', background: C.accent, boxShadow: `0 0 18px ${accentA(0.6)}` }} />
    </div>
  )
}

/** 화면 문구와 읽는 문장이 사실상 같은지(같으면 자막을 겹쳐 띄우지 않는다). */
export function sameText(a: string, b: string): boolean {
  const n = (s: string) => s.replace(/[\s\p{P}]/gu, '')
  return n(a) !== '' && n(a) === n(b)
}
