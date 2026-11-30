import type { TopicId } from '../props.ts'
import { C, FONT, TOPIC } from '../tokens.ts'

/** 주제 칩: 주제 색 점 + 한국어 이름. 주제가 없으면 '기타'. */
export function TopicChip({ topic }: { topic: TopicId | null }) {
  const t = topic ? TOPIC[topic] : null
  const color = t?.color ?? C.faint
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 14,
        height: 64,
        padding: '0 20px',
        border: `2px solid ${color}`,
        borderRadius: 8,
        fontFamily: FONT.kr,
        fontSize: 44,
        fontWeight: 500,
        color,
        whiteSpace: 'nowrap',
      }}
    >
      <span style={{ width: 16, height: 16, borderRadius: '50%', background: color }} />
      {t?.name ?? '기타'}
    </span>
  )
}
