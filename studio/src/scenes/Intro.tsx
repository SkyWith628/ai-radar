// 시작 0.8초: 신호 줄(파이프라인 7단계)이 위에서부터 켜지고 워드마크가 뜬다.
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from 'remotion'
import { C, FONT, LAYOUT, STAGES } from '../tokens.ts'
import { DotGrid, Wordmark } from './common.tsx'

const ROW_H = 92

export function Intro({ durationInFrames }: { durationInFrames: number }) {
  const frame = useCurrentFrame()
  const out = interpolate(frame, [durationInFrames - 6, durationInFrames], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const mark = interpolate(frame, [6, 14], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  const stripTop = LAYOUT.contentTop + 40

  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, opacity: out }}>
      <DotGrid alpha={0.06} />
      <div style={{ position: 'absolute', left: LAYOUT.x, top: stripTop, width: LAYOUT.width }}>
        {STAGES.map((code, i) => {
          const start = i * 1.6
          const on = interpolate(frame, [start, start + 4], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
          const fill = interpolate(frame, [start + 1, start + 10], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: Easing.out(Easing.cubic),
          })
          return (
            <div
              key={code}
              style={{
                height: ROW_H,
                display: 'flex',
                alignItems: 'center',
                gap: 32,
                borderTop: `2px solid ${C.lineIn}`,
                opacity: on,
                transform: `translateX(${(1 - on) * -24}px)`,
              }}
            >
              <span style={{ width: 300, fontFamily: FONT.mono, fontSize: 44, letterSpacing: '0.08em', color: fill >= 1 ? C.sec : C.faint }}>
                {code}
              </span>
              <span style={{ position: 'relative', flex: 1, height: 6, background: C.line, overflow: 'hidden' }}>
                <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${fill * 100}%`, background: C.accent }} />
              </span>
            </div>
          )
        })}
      </div>
      <div
        style={{
          position: 'absolute',
          left: LAYOUT.x,
          top: stripTop + ROW_H * STAGES.length + 70,
          opacity: mark,
          transform: `translateY(${(1 - mark) * 16}px)`,
        }}
      >
        <Wordmark size={96} color={C.strong} />
      </div>
    </AbsoluteFill>
  )
}
