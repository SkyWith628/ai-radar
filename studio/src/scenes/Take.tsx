// 내 생각: 사람이 쓴 한 줄. 격자 없는 단색 바탕 + 흰 세로선으로 AI 요약 장면과 구분한다.
import { AbsoluteFill } from 'remotion'
import { C, FONT, accentA } from '../tokens.ts'
import { Content, Header, enterStyle, fitSize, useEnter, useExit } from './common.tsx'

/** fadeOut=false: 영상의 마지막 장면일 때 끝까지 보여 준다(반복 재생이 검은 화면으로 끊기지 않게). */
export function Take({ text, durationInFrames, fadeOut = true }: { text: string; durationInFrames: number; fadeOut?: boolean }) {
  const a = useEnter(0)
  const b = useEnter(5)
  const exit = useExit(durationInFrames, fadeOut)
  const size = fitSize(text, [[24, 92], [44, 80], [70, 68], [96, 58]], 52)

  return (
    <AbsoluteFill style={{ opacity: exit, backgroundColor: C.footBg }}>
      <Header right="MY TAKE" opacity={a} />
      <Content style={{ justifyContent: 'center', gap: 44 }}>
        <div style={{ ...enterStyle(a), display: 'flex', alignItems: 'center', gap: 20 }}>
          <span
            style={{
              fontFamily: FONT.kr,
              fontSize: 44,
              fontWeight: 600,
              color: C.bg,
              background: C.strong,
              borderRadius: 8,
              padding: '0 22px',
              lineHeight: '68px',
            }}
          >
            내 생각
          </span>
          <span style={{ flex: 1, height: 2, background: C.line }} />
        </div>
        <div style={{ ...enterStyle(b, 32), display: 'flex', gap: 36 }}>
          <span style={{ flex: 'none', width: 8, borderRadius: 4, background: C.strong }} />
          <div
            style={{
              fontFamily: FONT.kr,
              fontSize: size,
              fontWeight: 500,
              lineHeight: 1.3,
              letterSpacing: '-0.015em',
              color: C.strong,
              wordBreak: 'keep-all',
              overflowWrap: 'anywhere',
            }}
          >
            {text}
          </div>
        </div>
        <div style={{ ...enterStyle(b), fontFamily: FONT.kr, fontSize: 44, color: C.muted }}>
          <span style={{ fontFamily: FONT.mono, color: accentA(0.9) }}>{'//'}</span> 사람이 쓴 한 줄
        </div>
      </Content>
    </AbsoluteFill>
  )
}
