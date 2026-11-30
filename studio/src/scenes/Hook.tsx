// 훅: 큰 한 줄 + 날짜. 오늘 다룰 세 항목의 주제 칩을 아래에 미리 보여준다.
import { AbsoluteFill } from 'remotion'
import type { RenderBeat, TopicId } from '../props.ts'
import { C, FONT, accentA } from '../tokens.ts'
import { Content, DotGrid, Header, enterStyle, fitSize, useEnter, useExit } from './common.tsx'
import { TopicChip } from './TopicChip.tsx'

export function Hook({
  beat,
  dateLabel,
  topics,
  delay,
  durationInFrames,
}: {
  beat: RenderBeat
  dateLabel: string
  topics: (TopicId | null)[]
  delay: number
  durationInFrames: number
}) {
  const a = useEnter(delay)
  const b = useEnter(delay + 4)
  const c = useEnter(delay + 10)
  const exit = useExit(durationInFrames)
  const size = fitSize(beat.on_screen, [[10, 128], [16, 112], [24, 96], [34, 84]], 72)

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <DotGrid alpha={0.11} />
      <Header right={dateLabel} opacity={a} />
      <Content style={{ justifyContent: 'center', gap: 48 }}>
        <div style={{ ...enterStyle(a), display: 'flex', alignItems: 'center', gap: 20 }}>
          <span style={{ width: 56, height: 6, background: C.accent }} />
          <span style={{ fontFamily: FONT.mono, fontSize: 44, letterSpacing: '0.1em', color: C.accent }}>오늘의 시그널 3</span>
        </div>
        <div
          style={{
            ...enterStyle(b, 32),
            fontFamily: FONT.kr,
            fontSize: size,
            fontWeight: 600,
            lineHeight: 1.18,
            letterSpacing: '-0.02em',
            color: C.strong,
            wordBreak: 'keep-all',
            textWrap: 'balance',
          }}
        >
          {beat.on_screen || beat.say}
        </div>
        <div style={{ ...enterStyle(c), display: 'flex', flexWrap: 'wrap', gap: 16 }}>
          {topics.map((t, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <span
                style={{
                  fontFamily: FONT.mono,
                  fontSize: 44,
                  color: C.bg,
                  background: accentA(0.9),
                  borderRadius: 6,
                  padding: '0 12px',
                  lineHeight: '60px',
                }}
              >
                {i + 1}
              </span>
              <TopicChip topic={t} />
            </div>
          ))}
        </div>
      </Content>
    </AbsoluteFill>
  )
}
