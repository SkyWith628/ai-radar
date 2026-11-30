import type { SseState } from '../hooks/useEvents'
import { SOURCES, srcName } from '../topics'
import { clock, relTime } from '../time'
import type { DataMode, SourceStat, StageEventOut, StatsOut } from '../types'

interface Props {
  mode: DataMode
  sources: SourceStat[]
  stats: StatsOut
  events: StageEventOut[]
  sse: SseState
  now: number
}

export function SourcesView({ mode, sources, stats, events, sse, now }: Props) {
  const byId = new Map(sources.map((s) => [s.id, s]))
  const rows = SOURCES.map((s) => byId.get(s.id) ?? { id: s.id, items_24h: 0, last_collected_at: null })
  const max = Math.max(1, ...rows.map((r) => r.items_24h))
  const cards: [string, number | string, string?][] = [
    ['전체 항목', stats.items_total],
    ['24시간 수집', stats.items_24h],
    ['보강 완료', stats.enriched],
    ['보강 대기', stats.pending, stats.pending > 0 ? 'warn' : undefined],
    ['실패', stats.failed, stats.failed > 0 ? 'bad' : undefined],
    [`주목 (${stats.notable_threshold.toFixed(2)}↑) 24h`, stats.notable_24h],
    ['LLM', stats.llm_enabled ? '켜짐' : '꺼짐', stats.llm_enabled ? undefined : 'warn'],
  ]

  return (
    <div className="view sources-view">
      <section className="panel">
        <h2>파이프라인 상태 {mode === 'mock' && <span>예시 수치</span>}</h2>
        <div className="cards">
          {cards.map(([k, v, tone]) => (
            <div key={k} className={`card ${tone ?? ''}`}>
              <b className="num">{typeof v === 'number' ? v.toLocaleString() : v}</b>
              <span>{k}</span>
            </div>
          ))}
        </div>
        {stats.items_total > 0 && (
          <div className="mix" title="보강 완료 / 대기 / 실패 비율">
            <i style={{ width: `${(stats.enriched / stats.items_total) * 100}%`, background: 'var(--pos)' }} />
            <i style={{ width: `${(stats.pending / stats.items_total) * 100}%`, background: 'var(--warn)' }} />
            <i style={{ width: `${(stats.failed / stats.items_total) * 100}%`, background: 'var(--bad)' }} />
          </div>
        )}
      </section>

      <section className="panel">
        <h2>소스별 · 24시간 <span>{rows.reduce((a, r) => a + r.items_24h, 0)}건</span></h2>
        <table className="srctable">
          <thead><tr><th>SOURCE</th><th>24H</th><th className="hide-sm">VOLUME</th><th>LAST</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const stale = !r.last_collected_at || now - Date.parse(r.last_collected_at) > 6 * 3_600_000
              return (
                <tr key={r.id}>
                  <td>{srcName(r.id)}</td>
                  <td className="num">{r.items_24h}</td>
                  <td className="hide-sm"><div className="sbar"><i style={{ width: `${(r.items_24h / max) * 100}%` }} /></div></td>
                  <td className={stale ? 'warn-t' : 'z'} title={r.last_collected_at ?? '수집 기록 없음'}>
                    {r.last_collected_at ? relTime(r.last_collected_at, now) : '수집 기록 없음'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <div className="hint">마지막 수집이 6시간보다 오래되면 노란색.</div>
      </section>

      <section className="panel">
        <h2>파이프라인 이벤트 <span>SSE {sse === 'open' ? '연결됨' : sse === 'retrying' ? '재연결 중' : '연결 중'} · {events.length}건</span></h2>
        {events.length === 0 ? (
          <div className="empty">
            {sse === 'open' ? '아직 받은 이벤트가 없다. 다음 수집 주기에 표시된다.' : '이벤트 스트림에 연결되지 않았다.'}
          </div>
        ) : (
          <div className="tablewrap tall">
            <table className="evtable">
              <thead><tr><th>TIME</th><th>STAGE</th><th>STATUS</th><th className="hide-sm">ITEM</th><th>MESSAGE</th></tr></thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <td className="z" title={relTime(e.created_at, now)}>{clock(e.created_at)}</td>
                    <td>{e.stage}</td>
                    <td className={`ev-${e.status}`}>{e.status}</td>
                    <td className="hide-sm z">{e.item_id ?? '—'}</td>
                    <td className="ttl" title={e.message ?? undefined}>{e.message ?? (Object.keys(e.data).length ? JSON.stringify(e.data) : '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
