import { STAGES } from '../topics'
import { relTime } from '../time'
import type { StageEventOut } from '../types'

interface Props {
  /** SSE 최신 이벤트. 없으면 리더 진행률로 흉내 낸다. */
  latest: StageEventOut | null
  simulatedIdx: number
  meta: string
  now: number
}

export function StageBar({ latest, simulatedIdx, meta, now }: Props) {
  const liveIdx = latest ? STAGES.indexOf(latest.stage as (typeof STAGES)[number]) : -1
  const live = liveIdx >= 0
  const idx = live ? liveIdx : simulatedIdx
  const status = live ? latest?.status : 'progress'

  const cls = (i: number): string => {
    if (i < idx) return 'done'
    if (i > idx) return ''
    if (status === 'error') return 'err'
    if (status === 'done') return 'done on-done'
    return 'on'
  }

  return (
    <div className="stages" aria-label="파이프라인 단계">
      {STAGES.map((s, i) => (
        <span key={s} className="stg">
          <span className={`st ${cls(i)}`}>{s}</span>
          {i < STAGES.length - 1 && <span className="arrow">—</span>}
        </span>
      ))}
      {live && latest && (
        <span className={`evt ${latest.status}`} title={latest.message ?? undefined}>
          {latest.status.toUpperCase()}
          {latest.message ? ` · ${latest.message}` : ''} · {relTime(latest.created_at, now)}
        </span>
      )}
      <span className="meta">{meta}</span>
    </div>
  )
}
