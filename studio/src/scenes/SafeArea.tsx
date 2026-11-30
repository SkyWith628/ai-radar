// 쇼츠 UI 가 덮는 영역 안내(showSafeArea 일 때만). 렌더 결과물에는 넣지 않는다.
import { AbsoluteFill } from 'remotion'
import { FONT, SAFE } from '../tokens.ts'

const band = 'rgba(239, 138, 128, 0.22)'
const edge = 'rgba(239, 138, 128, 0.9)'

export function SafeArea() {
  const label = { position: 'absolute', fontFamily: FONT.mono, fontSize: 28, color: edge } as const
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: SAFE.top, background: band, borderBottom: `2px dashed ${edge}` }} />
      <div style={{ position: 'absolute', left: 0, right: 0, top: SAFE.bottom, bottom: 0, background: band, borderTop: `2px dashed ${edge}` }} />
      <div
        style={{ position: 'absolute', left: SAFE.right, right: 0, top: SAFE.top, height: SAFE.bottom - SAFE.top, background: band, borderLeft: `2px dashed ${edge}` }}
      />
      <span style={{ ...label, left: 24, top: SAFE.top - 40 }}>TOP 10%</span>
      <span style={{ ...label, left: 24, top: SAFE.bottom + 12 }}>BOTTOM 22%</span>
      <span style={{ ...label, left: SAFE.right + 12, top: SAFE.top + 12 }}>140px</span>
    </AbsoluteFill>
  )
}
