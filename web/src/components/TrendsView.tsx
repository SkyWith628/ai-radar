import { useState } from 'react'
import { KIND_LABEL, TOPICS, TOPIC_IDS, metricUnit } from '../topics'
import type { SurgeOut, TopicId, TrendOut } from '../types'
import { TrendChart } from './TrendChart'

interface Props {
  trend: TrendOut
  surges: SurgeOut[]
  focus: TopicId | null
  onPick: (id: number) => void
}

export function TrendsView({ trend, surges, focus, onPick }: Props) {
  const [visible, setVisible] = useState<Set<TopicId>>(() => new Set(TOPIC_IDS))
  const toggle = (id: TopicId) =>
    setVisible((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const sum = (id: TopicId) => (trend.series[id] ?? []).reduce((a, b) => a + b, 0)
  const lastDelta = (id: TopicId) => {
    const s = trend.series[id] ?? []
    return s.length >= 2 ? s[s.length - 1] - s[s.length - 2] : 0
  }
  const maxDelta = Math.max(1, ...surges.map((s) => s.delta))

  return (
    <div className="view trends">
      <div className="ttoggles" role="group" aria-label="표시할 주제">
        <button type="button" className="mini" onClick={() => setVisible(new Set(TOPIC_IDS))}>전체</button>
        <button type="button" className="mini" onClick={() => setVisible(new Set())}>지우기</button>
        {TOPICS.map((t) => (
          <button
            type="button"
            key={t.id}
            className={`tchip ${visible.has(t.id) ? 'on' : ''}`}
            aria-pressed={visible.has(t.id)}
            style={{ ['--c' as string]: t.color }}
            onClick={() => toggle(t.id)}
          >
            <b>■</b> {t.id} <span className="num">{sum(t.id)}</span>
            <span className={`num ${lastDelta(t.id) > 0 ? 'up' : 'z'}`}>{lastDelta(t.id) > 0 ? `+${lastDelta(t.id)}` : lastDelta(t.id)}</span>
          </button>
        ))}
      </div>
      <TrendChart trend={trend} focus={focus} visible={visible} height={300} showDays title={`주제별 언급량 · ${trend.days.length}일`} />

      <section className="panel">
        <h2>급상승 · 24시간 <span>{surges.length}개</span></h2>
        {surges.length === 0 ? (
          <div className="empty">급상승 데이터가 아직 없다</div>
        ) : (
          <div className="tablewrap tall">
            <table className="surges">
              <thead>
                <tr><th>#</th><th>NAME</th><th>KIND</th><th>24H</th><th>TOTAL</th><th className="hide-sm">SHARE</th></tr>
              </thead>
              <tbody>
                {surges.map((s, k) => (
                  <tr key={s.entity_key} className={s.item_id !== null ? 'pick' : ''} onClick={() => s.item_id !== null && onPick(s.item_id)}>
                    <td className="z">{k + 1}</td>
                    <td className="ttl">{s.name}</td>
                    <td className="z">{KIND_LABEL[s.kind]}</td>
                    <td className="p">+{s.delta.toLocaleString()}{metricUnit(s.metric)}</td>
                    <td>{s.total.toLocaleString()}</td>
                    <td className="hide-sm"><div className="sbar"><i style={{ width: `${(s.delta / maxDelta) * 100}%` }} /></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="hint">행을 누르면 RADAR 리더에서 그 항목을 읽는다.</div>
      </section>
    </div>
  )
}
