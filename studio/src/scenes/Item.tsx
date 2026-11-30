// 항목 장면: 주제 칩 · 제목(최대 3줄) · 화면 문구 · 강조 숫자(카운트업) · 출처/점수/지표 · 진행 표시.
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from 'remotion'
import type { RenderBeat, RenderItem } from '../props.ts'
import { C, FONT, METRIC_LABEL, SOURCE_NAME } from '../tokens.ts'
import { Content, DotGrid, Header, enterStyle, fitSize, useEnter, useExit } from './common.tsx'
import { TopicChip } from './TopicChip.tsx'

export const NUM_RE = /\d[\d,]*(?:\.\d+)?/g

/** "39%→55%", "73,123", "2.8~9.8%p" 같은 문자열 안의 숫자만 0 에서 목표값까지 올린다(형식은 그대로). */
export function countUp(text: string, t: number): string {
  if (t >= 1) return text
  return text.replace(NUM_RE, (m) => {
    const commas = m.includes(',')
    const dec = m.includes('.') ? m.split('.')[1].length : 0
    const v = Number(m.replace(/,/g, '')) * t
    return v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: commas })
  })
}

export function fmtMetric(v: number): string {
  if (v >= 100_000) return `${(v / 1000).toFixed(0)}K`
  return Math.round(v).toLocaleString('en-US')
}

/** 대표 지표 하나(우선순위 순). */
export function keyMetric(item: RenderItem): [string, string] | null {
  for (const [k, label] of METRIC_LABEL) {
    const v = item.metrics[k]
    if (typeof v === 'number' && v > 0) return [label, fmtMetric(v)]
  }
  return null
}

function MetaRow({ label, value, color = C.text }: { label: string; value: string; color?: string }) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        height: 76,
        padding: '0 28px',
        borderTop: `2px solid ${C.lineIn}`,
      }}
    >
      <span style={{ fontFamily: FONT.mono, fontSize: 44, letterSpacing: '0.08em', color: C.muted }}>{label}</span>
      <span style={{ fontFamily: FONT.mono, fontSize: 44, fontWeight: 500, color, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
    </div>
  )
}

function Progress({ index, total }: { index: number; total: number }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 18 }}>
      <span style={{ display: 'inline-flex', gap: 8 }}>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} style={{ width: 36, height: 8, background: i <= index ? C.accent : C.track }} />
        ))}
      </span>
      <span style={{ color: C.sec }}>
        {index + 1}/{total}
      </span>
    </span>
  )
}

export function Item({
  beat,
  index,
  total,
  durationInFrames,
}: {
  beat: RenderBeat
  index: number
  total: number
  durationInFrames: number
}) {
  const frame = useCurrentFrame()
  const exit = useExit(durationInFrames)
  const e = [useEnter(0), useEnter(3), useEnter(6), useEnter(10), useEnter(14)]
  const count = interpolate(frame, [10, 34], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  })
  const item = beat.item
  const headline = beat.on_screen || item?.title || ''
  const headSize = fitSize(headline, [[12, 88], [20, 80], [30, 68]], 60)
  const numbers = beat.numbers.slice(0, 2)
  const longest = Math.max(1, ...numbers.map((n) => [...n].length))
  const numSize = Math.max(56, Math.min(96, Math.floor((numbers.length > 1 ? 400 : 820) / (0.62 * longest))))
  const metric = item ? keyMetric(item) : null

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <DotGrid alpha={0.045} />
      <Header right={<Progress index={index} total={total} />} opacity={e[0]} />
      <Content style={{ gap: 0 }}>
        <div style={{ ...enterStyle(e[0]), display: 'flex', alignItems: 'center', gap: 20, marginBottom: 24 }}>
          <TopicChip topic={item?.topic ?? null} />
          <span style={{ fontFamily: FONT.mono, fontSize: 44, letterSpacing: '0.1em', color: C.faint }}>SIGNAL {index + 1}</span>
        </div>
        {item && (
          <div
            style={{
              ...enterStyle(e[1]),
              fontFamily: FONT.sans,
              fontSize: 44,
              lineHeight: 1.3,
              color: C.sec,
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              overflowWrap: 'anywhere',
              marginBottom: 28,
            }}
          >
            {item.title}
          </div>
        )}
        <div
          style={{
            ...enterStyle(e[2], 32),
            fontFamily: FONT.kr,
            fontSize: headSize,
            fontWeight: 600,
            lineHeight: 1.16,
            letterSpacing: '-0.02em',
            color: C.strong,
            wordBreak: 'keep-all',
            textWrap: 'balance',
            marginBottom: 32,
          }}
        >
          {headline}
        </div>
        {numbers.length > 0 && (
          <div style={{ ...enterStyle(e[3]), display: 'flex', flexWrap: 'wrap', gap: '8px 48px', marginBottom: 32 }}>
            {numbers.map((n, i) => (
              <span
                key={i}
                style={{
                  fontFamily: FONT.mono,
                  fontSize: numSize,
                  fontWeight: 500,
                  lineHeight: 1.1,
                  letterSpacing: '-0.03em',
                  color: C.accent,
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                }}
              >
                {countUp(n, count)
                  .split(/(→|->|~)/)
                  .map((part, j) =>
                    j % 2 === 1 ? (
                      <span key={j} style={{ fontFamily: FONT.sans, color: C.muted, margin: '0 0.12em' }}>
                        {part === '->' ? '→' : part}
                      </span>
                    ) : (
                      part
                    ),
                  )}
              </span>
            ))}
          </div>
        )}
        {item && (
          <div
            style={{
              ...enterStyle(e[4]),
              marginTop: 'auto',
              background: C.panel,
              border: `2px solid ${C.line}`,
              borderRadius: 12,
              boxShadow: 'inset 0 2px 0 rgba(255, 255, 255, 0.03)',
              overflow: 'hidden',
            }}
          >
            <div style={{ marginTop: -2 }}>
              <MetaRow label="SOURCE" value={SOURCE_NAME[item.source] ?? item.source} />
              {item.score !== null && <MetaRow label="SCORE" value={item.score.toFixed(2)} color={C.accent} />}
              {metric && <MetaRow label={metric[0]} value={metric[1]} />}
            </div>
          </div>
        )}
      </Content>
    </AbsoluteFill>
  )
}
