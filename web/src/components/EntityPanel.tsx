import { useState } from 'react'
import { api } from '../api'
import { KIND_NAME, fmtNpmi, graphErrorKo, nodeColor } from '../graph'
import type { Loadable } from '../hooks/useGraph'
import { srcName } from '../topics'
import { relTime } from '../time'
import type { EntityDetailOut, EntityOut, MergeSuggestionOut } from '../types'

export interface GraphChange {
  /** 합치기로 사라진 노드 */
  removed?: number
  /** 남은(또는 새로 생긴) 노드 */
  keep?: number
  message: string
}

const MOCK_BLOCK = '예시 데이터에서는 실행하지 않는다'

interface DetailProps {
  detail: Loadable<EntityDetailOut>
  mock: boolean
  now: number
  onCenter: (id: number) => void
  onChanged: (c: GraphChange) => void
}

/** 선택한 노드 상세: 이름·종류·별칭(떼어내기)·처음/마지막 등장·이웃·최근 항목 */
export function EntityDetail({ detail, mock, now, onCenter, onChanged }: DetailProps) {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const d = detail.data

  if (detail.loading && !d) return <div className="empty">불러오는 중…</div>
  if (detail.error) return <div className="act-err">{detail.error}</div>
  if (!d) return <div className="empty">노드를 누르면 상세가 보인다</div>
  const e = d.entity

  const split = async (alias: string) => {
    if (mock) return
    if (!window.confirm(`"${alias}" 별칭을 "${e.name}"에서 떼어 새 노드로 만든다. 이 별칭으로 기록된 언급도 함께 옮겨진다.`)) return
    setBusy(alias)
    setErr(null)
    try {
      const created = await api.splitAlias(e.id, { alias })
      onChanged({ keep: e.id, message: `"${alias}"을(를) 새 노드 #${created.id}로 떼어냈다` })
    } catch (x) {
      setErr(graphErrorKo(x))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="ent-detail">
      <h3>{e.name}</h3>
      <div className="ent-meta">
        <span className="tk">{KIND_NAME[e.kind]}</span>
        {e.entity_key && <span className="chip" title="entity_key">{e.entity_key}</span>}
        <span className="chip">언급 {e.mention_count}</span>
      </div>
      <dl className="kv">
        <dt>처음 등장</dt>
        <dd title={e.first_seen}>{relTime(e.first_seen, now)}</dd>
        <dt>마지막 등장</dt>
        <dd title={e.last_seen}>{relTime(e.last_seen, now)}</dd>
      </dl>

      <h2>별칭 <span>{e.aliases.length}</span></h2>
      <ul className="aliases">
        {e.aliases.map((a) => (
          <li key={a}>
            <span className="alias">{a}</span>
            <button
              type="button"
              className="mini"
              disabled={mock || busy !== null || e.aliases.length < 2}
              title={mock ? MOCK_BLOCK : e.aliases.length < 2 ? '별칭이 하나뿐이면 뗄 수 없다' : '이 별칭을 새 노드로 분리'}
              onClick={() => void split(a)}
            >
              {busy === a ? '떼는 중…' : '떼어내기'}
            </button>
          </li>
        ))}
      </ul>
      {err && <div className="act-err" role="alert">{err}</div>}

      <h2>이웃 <span>{d.neighbors.length}개 · 강도순</span></h2>
      {d.neighbors.length === 0 ? (
        <div className="empty">함께 언급된 엔티티가 없다</div>
      ) : (
        <ul className="nbrs">
          {d.neighbors.map((nb) => (
            <li key={nb.entity.id}>
              <button type="button" className="nbr" onClick={() => onCenter(nb.entity.id)} style={{ ['--c' as string]: nodeColor(nb.entity) }}>
                <b>●</b>
                <span className="nm">{nb.entity.name}</span>
                <span className="z">{KIND_NAME[nb.entity.kind]}</span>
                <span className="num">{fmtNpmi(nb.weight)}</span>
                <span className="num z">×{nb.count}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <h2>최근 언급 항목 <span>{d.items.length}건</span></h2>
      {d.items.length === 0 ? (
        <div className="empty">언급 항목이 없다</div>
      ) : (
        <ul className="links">
          {d.items.map((l) => (
            <li key={`${l.item_id}-${l.url}`} className="ent-item">
              <span className="chip">{srcName(l.source)}</span> <span className="t">{l.title}</span>{' '}
              {mock ? (
                <span className="faint">예시</span>
              ) : (
                <a className="act open" href={l.url} target="_blank" rel="noopener noreferrer">원문 열기 ↗</a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

interface MergeProps {
  suggestions: Loadable<MergeSuggestionOut[]>
  mock: boolean
  selected: number | null
  onCenter: (id: number) => void
  onChanged: (c: GraphChange) => void
}

/** 언급이 많은 쪽으로 합친다 (동률이면 먼저 생긴 쪽) */
function direction(s: MergeSuggestionOut): { from: EntityOut; into: EntityOut } {
  const aFirst =
    s.a.mention_count > s.b.mention_count ||
    (s.a.mention_count === s.b.mention_count && Date.parse(s.a.first_seen) <= Date.parse(s.b.first_seen))
  return aFirst ? { from: s.b, into: s.a } : { from: s.a, into: s.b }
}

/** 이름이 비슷한 노드 합치기 제안. 자동 병합은 없다: 사람이 누를 때만 합친다. */
export function MergeSuggestions({ suggestions, mock, selected, onCenter, onChanged }: MergeProps) {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const list = suggestions.data ?? []
  // 선택한 노드가 들어간 제안을 먼저
  const sorted = selected === null ? list : [...list].sort((x, y) => Number(y.a.id === selected || y.b.id === selected) - Number(x.a.id === selected || x.b.id === selected))

  const merge = async (s: MergeSuggestionOut) => {
    if (mock) return
    const { from, into } = direction(s)
    const ok = window.confirm(
      `"${from.name}"을(를) "${into.name}"(으)로 합친다.\n\n` +
        `"${from.name}"의 별칭·언급이 "${into.name}"로 옮겨지고 "${from.name}" 노드는 삭제된다.\n` +
        '자동으로 되돌릴 수 없다. 잘못 합쳤다면 별칭을 하나씩 "떼어내기"로 다시 분리해야 한다.',
    )
    if (!ok) return
    const key = `${s.a.id}-${s.b.id}`
    setBusy(key)
    setErr(null)
    try {
      const kept = await api.mergeEntities({ from_id: from.id, into_id: into.id })
      onChanged({ removed: from.id, keep: kept.id, message: `"${from.name}"을(를) "${kept.name}"(으)로 합쳤다` })
    } catch (x) {
      setErr(graphErrorKo(x))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="panel merge">
      <h2>합치기 제안 <span>{suggestions.loading ? '…' : `${list.length}건`}</span></h2>
      {suggestions.error && <div className="act-err">{suggestions.error}</div>}
      {!suggestions.error && list.length === 0 && <div className="empty">이름이 비슷한 노드가 없다 (유사도 0.92↑만 제안)</div>}
      <ul className="msugs">
        {sorted.map((s) => {
          const { from, into } = direction(s)
          const key = `${s.a.id}-${s.b.id}`
          const mine = selected !== null && (s.a.id === selected || s.b.id === selected)
          return (
            <li key={key} className={mine ? 'mine' : ''}>
              <div className="pair">
                <button type="button" className="link" onClick={() => onCenter(from.id)}>{from.name}</button>
                <span className="z">→</span>
                <button type="button" className="link" onClick={() => onCenter(into.id)}>{into.name}</button>
              </div>
              <div className="row">
                <span className="z num">유사도 {s.similarity.toFixed(2)} · 언급 {from.mention_count}→{into.mention_count}</span>
                <button
                  type="button"
                  className="mini warn-btn"
                  disabled={mock || busy !== null}
                  title={mock ? MOCK_BLOCK : `${from.name} → ${into.name}`}
                  onClick={() => void merge(s)}
                >
                  {busy === key ? '합치는 중…' : '합치기'}
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      {err && <div className="act-err" role="alert">{err}</div>}
      {mock && <div className="hint">{MOCK_BLOCK}. 실데이터에서는 합친 뒤 그래프를 새로 받는다.</div>}
    </section>
  )
}
