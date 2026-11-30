import type { ReactNode } from 'react'
import { SOURCES, TOPICS, metricUnit, srcName } from '../topics'
import type { SourceStat, SurgeOut, TopicId, TrendOut } from '../types'

const compact = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n))

/** 오른쪽 열 패널 머리: 제목 + 오른쪽 메타 */
function Box({ title, meta, children, label }: { title: string; meta: ReactNode; children: ReactNode; label: string }) {
  return (
    <section className="panel side-box" aria-label={label}>
      <div className="ph-row">
        <h2 className="ph">{title}</h2>
        <span className="ph-meta">{meta}</span>
      </div>
      {children}
    </section>
  )
}

/** SURGE · 급상승 (24시간 증가량) */
export function SurgePanel({ surges, onPick, limit = 8 }: { surges: SurgeOut[]; onPick: (id: number) => void; limit?: number }) {
  const shown = surges.slice(0, limit)
  const max = Math.max(1, ...shown.map((s) => s.delta))
  return (
    <Box title="SURGE · 급상승" meta="★ 24H" label="급상승">
      {shown.length === 0 ? (
        <div className="empty pad">급상승 데이터가 아직 없다</div>
      ) : (
        <ol className="surge">
          {shown.map((s, k) => (
            <li key={s.entity_key}>
              <span className="rk">{String(k + 1).padStart(2, '0')}</span>
              {s.item_id !== null ? (
                <button type="button" className="nm" title={`${s.name} · 분류 근거 패널에서 읽기`} onClick={() => s.item_id !== null && onPick(s.item_id)}>{s.name}</button>
              ) : (
                <span className="nm" title={s.name}>{s.name}</span>
              )}
              <span className="d">+{compact(s.delta)}{metricUnit(s.metric).trim() === '★' ? '' : metricUnit(s.metric)}</span>
              <span />
              <span className="bar"><span style={{ width: `${Math.round((s.delta / max) * 100)}%` }} /></span>
              <span className="t">{compact(s.total)}</span>
            </li>
          ))}
        </ol>
      )}
    </Box>
  )
}

/** TOPIC MIX · 주 주제 (기간 안 /trends 합) */
export function TopicMixPanel({ trend, days, focus, onFocus }: { trend: TrendOut; days: number; focus: TopicId | null; onFocus: (t: TopicId | null) => void }) {
  const rows = TOPICS.map((t) => ({ ...t, count: (trend.series[t.id] ?? []).slice(-days).reduce((a, b) => a + b, 0) }))
  const total = rows.reduce((a, r) => a + r.count, 0)
  return (
    <Box title="TOPIC MIX · 주 주제" meta={`N=${total.toLocaleString()}`} label="주제 분포">
      <div className="mixp">
        <div className="mixstack" aria-hidden="true">
          {rows.filter((r) => r.count > 0).map((r) => (
            <span key={r.id} style={{ width: `${((r.count / Math.max(1, total)) * 100).toFixed(1)}%`, background: r.color }} />
          ))}
        </div>
        <div className="mixlist">
          {rows.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={focus === r.id}
              className={`mixrow ${focus && focus !== r.id ? 'dimmed' : ''}`}
              onClick={() => onFocus(focus === r.id ? null : r.id)}
              title={`${r.name}만 보기`}
            >
              <span className="id" style={{ color: r.color }}>{r.id}</span>
              <span className="nm">{r.name}</span>
              <span className="n">{r.count.toLocaleString()}</span>
            </button>
          ))}
        </div>
      </div>
    </Box>
  )
}

/** SOURCES · 출처 (24시간 수집) */
export function SourcesPanel({ sources }: { sources: SourceStat[] }) {
  const byId = new Map(sources.map((s) => [s.id, s.items_24h]))
  const rows = SOURCES.map((s) => ({ id: s.id, n: byId.get(s.id) ?? 0 })).sort((a, b) => b.n - a.n)
  const max = Math.max(1, ...rows.map((r) => r.n))
  return (
    <Box title="SOURCES · 출처" meta={`24H · ${rows.reduce((a, r) => a + r.n, 0).toLocaleString()}`} label="출처">
      <ul className="srcbars">
        {rows.map((r) => (
          <li key={r.id}>
            <span className="nm">{srcName(r.id)}</span>
            <span className="bar"><span style={{ width: `${Math.round((r.n / max) * 100)}%` }} /></span>
            <span className="n">{r.n}</span>
          </li>
        ))}
      </ul>
    </Box>
  )
}
