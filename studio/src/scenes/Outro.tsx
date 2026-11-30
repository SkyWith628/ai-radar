// 마무리: 다음 회 예고 + 워드마크. (뉴스레터가 생기기 전까지 없는 채널을 안내하지 않는다) 신호 줄 7칸이 모두 켜진 상태로 끝난다.
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion'
import { C, FONT, STAGES } from '../tokens.ts'
import { Content, DotGrid, enterStyle, useEnter, Wordmark } from './common.tsx'

export function Outro() {
  const frame = useCurrentFrame()
  const a = useEnter(0)
  const b = useEnter(6)

  return (
    <AbsoluteFill>
      <DotGrid alpha={0.08} />
      <Content style={{ justifyContent: 'center', gap: 56 }}>
        <div style={{ ...enterStyle(a), display: 'flex', gap: 10 }}>
          {STAGES.map((s, i) => {
            const on = interpolate(frame, [4 + i * 2, 10 + i * 2], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
            return <span key={s} style={{ flex: 1, height: 10, background: on > 0.5 ? C.accent : C.track, opacity: 0.4 + on * 0.6 }} />
          })}
        </div>
        <div style={enterStyle(a)}>
          <Wordmark size={104} color={C.strong} />
        </div>
        <div
          style={{
            ...enterStyle(b, 28),
            fontFamily: FONT.kr,
            fontSize: 76,
            fontWeight: 600,
            lineHeight: 1.2,
            letterSpacing: '-0.02em',
            color: C.strong,
            wordBreak: 'keep-all',
          }}
        >
          내일도
          <br />
          <span style={{ color: C.accent }}>시그널 3</span>로 만나요
        </div>
      </Content>
    </AbsoluteFill>
  )
}
