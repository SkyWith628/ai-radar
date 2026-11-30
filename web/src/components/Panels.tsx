import type { ReadRow, Votes } from '../hooks/useReader'
import { KIND_LABEL, TOPICS, metricUnit, srcName, topicOf } from '../topics'
import { shortAgo } from '../time'
import type { ItemOut, LinkOut, SurgeOut, TopicId } from '../types'

const SCORE_KEYS = [
  ['novelty', '새로움'],
  ['substance', '실질성'],
  ['relevance', '관심도'],
  ['overall', '종합'],
] as const

function LinkRow({ l, mock }: { l: LinkOut; mock: boolean }) {
  return (
    <li>
      <span className="chip">{srcName(l.source)}</span>{' '}
      {mock ? <span>{l.title}</span> : <a href={l.url} target="_blank" rel="noopener noreferrer">{l.title}</a>}
    </li>
  )
}

/** 요약 · 점수 · 같은 사건 링크 */
export function ScorePanel({ cur, docVotes, mock }: { cur: ItemOut | undefined; docVotes: Votes; mock: boolean }) {
  const docTot = Object.values(docVotes).reduce((a, b) => a + (b ?? 0), 0) || 1
  return (
    <section className="panel sum">
      <h2>요약 · 점수 {cur?.labels.length ? <span>{cur.labels.join(' · ')}</span> : null}</h2>
      {cur ? (
        <>
          <h3>{cur.title}</h3>
          {cur.score ? (
            SCORE_KEYS.map(([k, name]) => {
              const v = cur.score?.[k] ?? 0
              return (
                <div key={k} className={`score ${k === 'overall' ? 'ov' : ''}`}>
                  <div className="lbl">{name}<span className="num">{v.toFixed(2)}</span></div>
                  <div className="sbar"><i style={{ width: `${v * 100}%` }} /></div>
                </div>
              )
            })
          ) : (
            <div className="empty"><span className="chip wait">요약 대기</span> 점수는 LLM 보강 뒤에 매겨진다</div>
          )}
          <div className="mix">
            {TOPICS.filter((t) => docVotes[t.id]).map((t) => <i key={t.id} style={{ width: `${((docVotes[t.id] ?? 0) / docTot) * 100}%`, background: t.color }} />)}
          </div>
          <h2 style={{ marginTop: 12 }}>같은 사건 <span>{cur.links.length + 1}곳</span></h2>
          <ul className="links">
            <LinkRow l={{ item_id: cur.id, source: cur.source, title: '이 항목 원문', url: cur.url }} mock={mock} />
            {cur.links.map((l) => <LinkRow key={`${l.item_id}-${l.url}`} l={l} mock={mock} />)}
          </ul>
        </>
      ) : <div className="empty">읽는 항목 없음</div>}
    </section>
  )
}

/** 리더가 읽고 지나간 항목 기록 */
export function ReadLog({ rows, focus, now, onPick, notable }: { rows: ReadRow[]; focus: TopicId | null; now: number; onPick: (id: number) => void; notable: number }) {
  const shown = rows.filter((r) => !focus || r.topic === focus)
  return (
    <section className="panel">
      <h2>처리 기록 <span>{focus ? `${focus}만` : `${rows.length} rows`}</span></h2>
      <div className="tablewrap">
        <table className="log">
          <thead><tr><th>AGO</th><th>TOPIC</th><th>SCORE</th><th>TITLE</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.key} className="new pick" onClick={() => onPick(r.itemId)}>
                <td>{shortAgo(r.at, now)}</td>
                <td style={{ color: r.topic ? topicOf(r.topic).color : undefined }}>{r.topic ?? '—'}</td>
                <td className={r.score !== null && r.score >= notable ? 'p' : 'z'}>{r.score === null ? '—' : r.score.toFixed(2)}</td>
                <td className="ttl">{r.title}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <div className="empty">아직 읽은 항목이 없다</div>}
      </div>
    </section>
  )
}

/** 급상승 · 24시간 티커 */
export function SurgeStrip({ surges, cur, onPick }: { surges: SurgeOut[]; cur: ItemOut | undefined; onPick: (id: number) => void }) {
  if (!surges.length) return <div className="empty">급상승 데이터가 아직 없다</div>
  return (
    <div className="tickers">
      {surges.map((s) => {
        const on = cur ? s.item_id === cur.id || cur.entities.includes(s.name) : false
        const body = (
          <>
            <div className="r"><b>{s.name}</b><span className="up">+{s.delta.toLocaleString()}{metricUnit(s.metric)}</span></div>
            <div className="r sub"><span>{KIND_LABEL[s.kind]}</span><span>{s.total.toLocaleString()}</span></div>
            <div className="sbar"><i style={{ width: `${s.total > 0 ? Math.min(100, (s.delta / s.total) * 100) : 0}%` }} /></div>
          </>
        )
        return s.item_id !== null ? (
          <button type="button" key={s.entity_key} className={`tkc ${on ? 'cur' : ''}`} onClick={() => s.item_id !== null && onPick(s.item_id)}>{body}</button>
        ) : (
          <div key={s.entity_key} className={`tkc ${on ? 'cur' : ''}`}>{body}</div>
        )
      })}
    </div>
  )
}
