import { doneCount, latestEvent, num, type StageLatest } from '../hooks/useEvents'
import { STAGES, STAGE_NAME, type StageName } from '../topics'
import { relTime } from '../time'

type CellState = 'idle' | 'wait' | 'run' | 'done' | 'err'

interface Cell {
  stage: StageName
  state: CellState
  count: number | null
  /** 0~1. null = 진행률을 모른다(움직이는 막대) */
  fill: number | null
  title: string
}

interface Props {
  stages: StageLatest
  /** SSE·기록이 하나도 없을 때(예시 데이터) 리더 진행률로 흉내 낸 단계 */
  simulatedIdx: number
  intervalMin: number
  now: number
}

function cells({ stages, simulatedIdx, intervalMin, now }: Props): Cell[] {
  const latest = latestEvent(stages)
  if (!latest) {
    return STAGES.map((stage, i) => ({
      stage,
      state: simulatedIdx < 0 ? 'idle' : i < simulatedIdx ? 'done' : i === simulatedIdx ? 'run' : 'wait',
      count: null,
      fill: i < simulatedIdx ? 1 : i === simulatedIdx ? null : 0,
      title: '이벤트 기록 없음 · 리더 진행으로 흉내 낸 단계',
    }))
  }
  // 워커가 사이클 도중 죽었으면 "진행 중"으로 남겨 두지 않는다
  const stale = now - Date.parse(latest.created_at) > 2 * Math.max(1, intervalMin) * 60_000
  const run = latest.run_id
  const idx = stages.INDEX?.last
  const runActive = !stale && !(idx && idx.run_id === run && (idx.status === 'done' || idx.status === 'error'))

  return STAGES.map((stage) => {
    const info = stages[stage]
    if (!info) return { stage, state: 'idle', count: null, fill: 0, title: '기록 없음' }
    const { last, done } = info
    const prevCount = doneCount(stage, done)
    const title = `${last.status.toUpperCase()}${last.message ? ` · ${last.message}` : ''} · ${relTime(last.created_at, now)}`
    if (last.status === 'error') return { stage, state: 'err', count: prevCount, fill: 1, title }
    if ((last.status === 'start' || last.status === 'progress') && !stale) {
      const d = num(last.data.done)
      const t = num(last.data.total)
      return { stage, state: 'run', count: d ?? prevCount, fill: d !== null && t ? Math.min(1, d / t) : null, title }
    }
    if (runActive && last.run_id !== run) return { stage, state: 'wait', count: prevCount, fill: 0, title: `이번 사이클 대기 · 지난 값 ${relTime(last.created_at, now)}` }
    if (done) return { stage, state: 'done', count: prevCount, fill: 1, title }
    return { stage, state: 'idle', count: prevCount, fill: 0, title }
  })
}

/** 01 INGEST … 07 INDEX 신호 줄 */
export function StageBar(p: Props) {
  return (
    <section className="sig" aria-label="파이프라인">
      {cells(p).map((c, i) => (
        <div key={c.stage} className={`sig-cell ${c.state}`} title={c.title}>
          <div className="sig-top">
            <span>{String(i + 1).padStart(2, '0')}</span>
            <span className="sig-code">{c.stage}</span>
            {c.state === 'done' && (
              <svg className="sig-ic" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#7BD88F" strokeWidth="2.6" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
            )}
            {c.state === 'err' && (
              <svg className="sig-ic" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--bad)" strokeWidth="2.6" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            )}
            {c.state === 'run' && <span className="sig-run">RUN</span>}
            <span className="sr-only">{c.state === 'done' ? '완료' : c.state === 'run' ? '진행 중' : c.state === 'err' ? '오류' : c.state === 'wait' ? '대기' : ''}</span>
          </div>
          <div className="sig-mid">
            <span className="sig-n">{c.count === null ? '—' : c.count.toLocaleString()}</span>
            <span className="sig-name">{STAGE_NAME[c.stage]}</span>
          </div>
          <div className="sig-bar">
            {c.fill === null ? <i className="indet" /> : <i style={{ width: `${c.fill * 100}%` }} />}
          </div>
        </div>
      ))}
    </section>
  )
}
