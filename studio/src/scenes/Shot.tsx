// signal1 장면: 첫 프레임 훅(글자만) · 실물 화면 장면(문구 + 이미지 + 숫자 + 출처).
// 참고한 관찰: 조회수 높은 기술 쇼츠는 로고·인트로 없이 숫자 한 줄로 시작하고 실제 화면을 가운데 둔다.
import type { ReactNode } from 'react'
import { AbsoluteFill, Easing, Img, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion'
import type { RenderBeat, RenderItem } from '../props.ts'
import { C, FONT, LAYOUT, METRIC_LABEL, SAFE, SOURCE_NAME, TOPIC, accentA } from '../tokens.ts'
import { DotGrid, enterStyle, fitSize, useEnter, useExit } from './common.tsx'
import { NUM_RE, countUp, fmtMetric } from './Item.tsx'

const TOP = SAFE.top + 28
const BOTTOM = LAYOUT.contentBottom

/** 숫자(단위 포함)만 강조색으로. "초당 15,000 토큰" → 15,000 이 시안색. */
export function emphasize(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(new RegExp(`${NUM_RE.source}[%배xX]?`, 'g'))) {
    const at = m.index ?? 0
    if (at > last) out.push(text.slice(last, at))
    out.push(
      <span key={at} style={{ color: C.accent, fontVariantNumeric: 'tabular-nums' }}>
        {m[0]}
      </span>,
    )
    last = at + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** 튀어나오는 진입(0→1, 살짝 넘쳤다 돌아온다). */
function usePop(delay: number): number {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  return spring({ frame: frame - delay, fps, config: { damping: 14, mass: 0.7, stiffness: 160 } })
}

/** 이 길이(프레임)를 넘는 장면은 중간에 한 번 화면을 끊는다(가까이 당겨 다른 곳을 보여 준다). */
const RESET_MIN = 120

/**
 * 실물 화면 카메라: 천천히 다가가다(켄 번스) 긴 장면은 중간에 8프레임 만에 가까이 당긴다.
 * 숏츠는 2~3초마다 화면이 바뀌어야 시선이 남는다는 관찰을 따른다. 반환: scale · 기준점 y(%).
 */
export function camera(frame: number, from: number, to: number): { scale: number; originY: number } {
  const len = Math.max(1, to - from)
  const f = frame - from
  if (len < RESET_MIN) {
    return { scale: interpolate(f, [0, len], [1, 1.1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }), originY: 25 }
  }
  const mid = Math.round(len * 0.5)
  const snap = interpolate(f, [mid, mid + 8], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) })
  const drift = interpolate(f, [0, len], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  return { scale: 1 + 0.06 * drift + 0.22 * snap, originY: 20 + 40 * snap }
}

function Frame({ src, maxHeight, from, to, pop }: { src: string; maxHeight: number; from: number; to: number; pop: number }) {
  const frame = useCurrentFrame()
  const cam = camera(frame, from, to)
  return (
    <div
      style={{
        opacity: Math.min(1, pop * 1.4),
        transform: `scale(${0.9 + 0.1 * pop})`,
        borderRadius: 20,
        overflow: 'hidden',
        border: `2px solid ${C.ctrl}`,
        background: C.panel,
        boxShadow: `0 24px 80px ${accentA(0.1)}`,
        maxHeight,
        display: 'flex',
      }}
    >
      <Img
        src={src}
        style={{
          width: '100%',
          height: 'auto',
          maxHeight,
          objectFit: 'cover',
          objectPosition: 'top',
          transform: `scale(${cam.scale})`,
          transformOrigin: `50% ${cam.originY}%`,
        }}
      />
    </div>
  )
}

/** 훅: 첫 프레임부터 글자가 보인다(진입 애니메이션으로 비워 두지 않는다). 0.8초 뒤 첫 실물 화면이 튀어나온다. */
export function HookOne({ beat, visual, durationInFrames }: { beat: RenderBeat; visual: string | null; durationInFrames: number }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const text = beat.on_screen || beat.say
  const size = fitSize(text, [[8, 150], [12, 128], [18, 108], [26, 92]], 80)
  const settle = interpolate(frame, [0, 8], [1.04, 1], { extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) })
  const popAt = Math.round(0.8 * fps)
  const pop = usePop(popAt)
  const exit = useExit(durationInFrames)

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <div
        style={{
          position: 'absolute',
          left: LAYOUT.x,
          width: LAYOUT.width,
          top: TOP,
          height: BOTTOM - TOP,
          display: 'flex',
          flexDirection: 'column',
          // 글자 위치를 고정한다: 실물 화면이 튀어나와도 훅 문구가 밀리지 않게 위에서부터 쌓는다
          justifyContent: 'flex-start',
          paddingTop: 200,
          gap: 56,
        }}
      >
        <div
          style={{
            transform: `scale(${settle})`,
            transformOrigin: '0 50%',
            fontFamily: FONT.kr,
            fontSize: size,
            fontWeight: 700,
            lineHeight: 1.14,
            letterSpacing: '-0.03em',
            color: C.strong,
            wordBreak: 'keep-all',
            textWrap: 'balance',
          }}
        >
          {emphasize(text)}
        </div>
        {visual && frame >= popAt && <Frame src={visual} maxHeight={520} from={popAt} to={durationInFrames} pop={pop} />}
      </div>
    </AbsoluteFill>
  )
}

/** 실물 화면 장면. 이미지가 없으면 자료 카드(출처·지표)를, 항목도 없으면 숫자·문구만 크게 보여 준다. */
export function Shot({ beat, visual, durationInFrames }: { beat: RenderBeat; visual: string | null; durationInFrames: number }) {
  const frame = useCurrentFrame()
  const head = useEnter(0)
  const pop = usePop(3)
  const num = useEnter(10)
  const meta = useEnter(14)
  const exit = useExit(durationInFrames)
  const headline = beat.on_screen || beat.item?.title || ''
  // 숫자에는 단위가 없다("40", "33.9"). 실물 화면이 있으면 문구와 화면이 근거이므로 따로 크게 띄우지 않고,
  // 화면이 없을 때만 문구에 없는 숫자 하나를 크게 보여 준다.
  const numbers = visual || beat.item || /\d/.test(headline) ? [] : beat.numbers.slice(0, 1)
  const count = interpolate(frame, [10, 34], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) })
  const headSize = fitSize(headline, [[8, 116], [12, 100], [16, 88]], 76)
  const longest = Math.max(1, ...numbers.map((n) => [...n].length))
  const numSize = Math.max(64, Math.min(visual ? 112 : 200, Math.floor((numbers.length > 1 ? 400 : 820) / (0.62 * longest))))
  const item = beat.item
  const card = !visual && item !== null

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <div
        style={{
          position: 'absolute',
          left: LAYOUT.x,
          width: LAYOUT.width,
          top: TOP,
          height: BOTTOM - TOP,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: visual || beat.item ? 'flex-start' : 'center',
          gap: 36,
        }}
      >
        <div
          style={{
            ...enterStyle(Math.max(head, 0.35), 20),
            fontFamily: FONT.kr,
            fontSize: headSize,
            fontWeight: 700,
            lineHeight: 1.14,
            letterSpacing: '-0.03em',
            color: C.strong,
            wordBreak: 'keep-all',
            textWrap: 'balance',
          }}
        >
          {emphasize(headline)}
        </div>
        {visual && <Frame src={visual} maxHeight={numbers.length ? 540 : 680} from={0} to={durationInFrames} pop={pop} />}
        {card && item && <DataCard item={item} pop={pop} count={count} />}
        {numbers.length > 0 && (
          <div style={{ ...enterStyle(num), display: 'flex', flexWrap: 'wrap', gap: '8px 48px' }}>
            {numbers.map((n, i) => (
              <span
                key={i}
                style={{
                  fontFamily: FONT.mono,
                  fontSize: numSize,
                  fontWeight: 500,
                  lineHeight: 1.05,
                  letterSpacing: '-0.03em',
                  color: C.accent,
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                }}
              >
                {countUp(n, count)}
              </span>
            ))}
          </div>
        )}
        {item && !card && (
          <div
            style={{
              ...enterStyle(meta, 12),
              display: 'flex',
              alignItems: 'center',
              gap: 18,
              fontFamily: FONT.mono,
              fontSize: 44,
              color: C.muted,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
            }}
          >
            <span style={{ flex: 'none', width: 14, height: 14, borderRadius: '50%', background: C.accent }} />
            <span style={{ flex: 'none', color: C.sec }}>{SOURCE_NAME[item.source] ?? item.source}</span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.title}</span>
          </div>
        )}
      </div>
    </AbsoluteFill>
  )
}

export function Backdrop() {
  return <DotGrid alpha={0.035} />
}

/**
 * 캡처가 없을 때 빈 화면 대신 띄우는 자료 카드: 출처·제목·주제 + 지표 최대 2개(카운트업, 막대).
 * 실물 화면처럼 같은 자리에 같은 크기로 튀어나와 장면 구성이 캡처가 있을 때와 같다.
 */
export function DataCard({ item, pop, count }: { item: RenderItem; pop: number; count: number }) {
  const metrics = METRIC_LABEL.map(([k, label]) => [label, item.metrics[k]] as const)
    .filter((m): m is readonly [string, number] => typeof m[1] === 'number' && m[1] > 0)
    .slice(0, 2)
  const max = Math.max(1, ...metrics.map((m) => m[1]))
  const topic = item.topic ? TOPIC[item.topic] : null
  return (
    <div
      style={{
        opacity: Math.min(1, pop * 1.4),
        transform: `scale(${0.9 + 0.1 * pop})`,
        borderRadius: 20,
        border: `2px solid ${C.ctrl}`,
        background: C.panel,
        boxShadow: `0 24px 80px ${accentA(0.1)}`,
        padding: '40px 44px',
        display: 'flex',
        flexDirection: 'column',
        gap: 34,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 18, fontFamily: FONT.mono, fontSize: 40, color: C.sec }}>
        <span style={{ width: 18, height: 18, borderRadius: '50%', background: C.accent }} />
        {SOURCE_NAME[item.source] ?? item.source}
        {topic && (
          <span style={{ marginLeft: 'auto', fontFamily: FONT.kr, fontSize: 36, color: topic.color, border: `2px solid ${topic.color}`, borderRadius: 999, padding: '2px 22px' }}>
            {topic.name}
          </span>
        )}
      </div>
      <div style={{ fontFamily: FONT.mono, fontSize: 54, fontWeight: 500, color: C.strong, wordBreak: 'break-all', lineHeight: 1.15 }}>{item.title}</div>
      {metrics.map(([label, v]) => (
        <div key={label} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontFamily: FONT.mono }}>
            <span style={{ fontSize: 36, color: C.muted, letterSpacing: '0.08em' }}>{label}</span>
            <span style={{ fontSize: 72, color: C.accent, fontVariantNumeric: 'tabular-nums' }}>{countUp(fmtMetric(v), count)}</span>
          </div>
          <div style={{ height: 14, borderRadius: 7, background: C.track }}>
            <div style={{ width: `${Math.max(4, (v / max) * 100 * count)}%`, height: '100%', borderRadius: 7, background: C.accent }} />
          </div>
        </div>
      ))}
    </div>
  )
}