import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { FeedbackState } from '../hooks/useFeedback'
import { SRC_SHORT, TOPICS, isPending, itemTime, topicOf } from '../topics'
import { relTime, shortAgo } from '../time'
import type { Density, FeedbackKind, ItemOut, ListTab, TopicId } from '../types'
import { ItemActions } from './ItemActions'

interface Props {
  items: ItemOut[]
  list: ListTab
  onList: (t: ListTab) => void
  counts: Record<ListTab, string>
  topic: TopicId | null
  onTopic: (t: TopicId | null) => void
  density: Density
  onDensity: (d: Density) => void
  footLabel: string
  curId: number | undefined
  now: number
  mock: boolean
  fb: (id: number) => FeedbackState
  onFeedback: (id: number, kind: FeedbackKind) => void
  onPick: (item: ItemOut) => void
  notable: number // '주목' 점수 기준선(API stats.notable_threshold)
  emptyText: string
}

const TABS: [ListTab, string][] = [
  ['notable', '주목'],
  ['all', '전체'],
  ['off', '주제 밖'],
]
const DENSITIES: [Density, string, string][] = [
  ['comfortable', '요약', '요약 포함 목록'],
  ['compact', '표', '촘촘한 표'],
]

const OFF_COLOR = '#7A8E94'
const typing = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))

function rowTopic(i: ItemOut): { id: string; color: string } {
  if (i.off_topic || !i.labels[0]) return { id: 'OFF', color: OFF_COLOR }
  return { id: i.labels[0], color: topicOf(i.labels[0]).color }
}

/** 항목 패널: 주목/전체/주제 밖 탭 · 주제 칩 · 요약 ↔ 표 · J/K/O/B */
export function ItemTable(p: Props) {
  const { items, notable } = p
  const [sel, setSel] = useState(-1)
  const listRef = useRef<HTMLDivElement>(null)
  const selIdx = Math.min(sel, items.length - 1)
  const selItem = selIdx >= 0 ? items[selIdx] : undefined

  // 키보드: J/K 이동 · O 원문 · B 북마크 (입력 중이거나 조합키면 무시)
  const live = useRef({ items, selIdx, mock: p.mock, onFeedback: p.onFeedback })
  useEffect(() => {
    live.current = { items, selIdx, mock: p.mock, onFeedback: p.onFeedback }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return
      const { items: its, selIdx: i, mock, onFeedback } = live.current
      const k = e.key.toLowerCase()
      if (k === 'j' || k === 'k') {
        if (!its.length) return
        e.preventDefault()
        setSel(k === 'j' ? Math.min(its.length - 1, i + 1) : Math.max(0, i - 1))
      } else if (k === 'o' && i >= 0 && its[i]) {
        e.preventDefault()
        if (mock) return
        window.open(its[i].url, '_blank', 'noopener,noreferrer')
        onFeedback(its[i].id, 'read')
      } else if (k === 'b' && i >= 0 && its[i]) {
        e.preventDefault()
        onFeedback(its[i].id, 'bookmark')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (selIdx < 0) return
    listRef.current?.querySelector<HTMLElement>(`[data-row="${selIdx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selIdx])

  const pick = (i: ItemOut, k: number) => {
    setSel(k)
    p.onPick(i)
  }
  const scoreOf = (i: ItemOut) => i.score?.overall ?? null
  const scoreColor = (s: number | null) => (s !== null && s >= notable ? 'var(--accent)' : 'var(--muted)')
  const rank = (k: number) => String(k + 1).padStart(2, '0')
  const rowCls = (i: ItemOut, k: number) => `${k === selIdx ? 'sel' : ''} ${i.id === p.curId ? 'cur' : ''}`

  return (
    <section className="panel items" aria-label="항목">
      <div className="it-head">
        <div role="tablist" aria-label="목록" className="it-tabs">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" role="tab" id={`it-tab-${id}`} aria-selected={p.list === id} aria-controls="it-panel" className={`tab ${p.list === id ? 'on' : ''}`} onClick={() => { setSel(-1); p.onList(id) }}>
              {label}<span className="cnt">{p.counts[id]}</span>
            </button>
          ))}
        </div>
        <div className="it-tools">
          <div role="group" aria-label="밀도" className="seg2 bordered">
            {DENSITIES.map(([id, label, aria]) => (
              <button key={id} type="button" aria-pressed={p.density === id} aria-label={aria} className={p.density === id ? 'on' : ''} onClick={() => p.onDensity(id)}>{label}</button>
            ))}
          </div>
        </div>
      </div>
      <div role="group" aria-label="주제 필터" className="it-chips">
        {[{ id: null, name: '전체', color: OFF_COLOR }, ...TOPICS].map((t) => {
          const on = p.topic === t.id
          return (
            <button key={t.id ?? 'all'} type="button" aria-pressed={on} className={`tchip2 ${on ? 'on' : ''}`} style={{ ['--c' as string]: t.color } as CSSProperties} onClick={() => p.onTopic(t.id)}>
              <span className="dot" />{t.name}
            </button>
          )
        })}
      </div>

      <div id="it-panel" role="tabpanel" aria-labelledby={`it-tab-${p.list}`} ref={listRef}>
        {items.length === 0 ? (
          <div className="it-empty">{p.emptyText}</div>
        ) : p.density === 'comfortable' ? (
          <ol className="it-rows">
            {items.map((i, k) => {
              const s = scoreOf(i)
              const tp = rowTopic(i)
              return (
                <li key={i.id} data-row={k} className={rowCls(i, k)}>
                  <span className="rk">{rank(k)}</span>
                  <div className="mid">
                    <div className="meta">
                      <span style={{ color: tp.color }}>● {tp.id}</span>
                      <span>{SRC_SHORT[i.source]}</span>
                      <span title={relTime(itemTime(i), p.now)}>{shortAgo(itemTime(i), p.now)}</span>
                      {i.links.length > 0 && <span className="tag">+{i.links.length} SOURCE</span>}
                      {isPending(i) && <span className="tag wait">요약 대기</span>}
                      {i.id === p.curId && <span className="tag acc">READING</span>}
                    </div>
                    <button type="button" className="ttl" onClick={() => pick(i, k)} title="분류 근거 패널에서 읽기">{i.title}</button>
                    {i.summary_ko[0] && <p className="sum">{i.summary_ko[0]}</p>}
                  </div>
                  <div className="side">
                    <span className="sc" style={{ color: scoreColor(s) }}>{s === null ? '—' : s.toFixed(2)}</span>
                    <span className="sbar2"><span style={{ width: `${Math.round((s ?? 0) * 100)}%`, background: scoreColor(s) }} /></span>
                    <ItemActions item={i} fb={p.fb(i.id)} onSend={p.onFeedback} mock={p.mock} />
                  </div>
                </li>
              )
            })}
          </ol>
        ) : (
          <div className="it-scroll">
            <table className="it-table">
              <thead>
                <tr>
                  <th scope="col" className="c-rk">#</th>
                  <th scope="col">TOPIC</th>
                  <th scope="col">TITLE</th>
                  <th scope="col">SRC</th>
                  <th scope="col" className="r">AGE</th>
                  <th scope="col" className="r c-sc">SCORE</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i, k) => {
                  const s = scoreOf(i)
                  const tp = rowTopic(i)
                  return (
                    <tr key={i.id} data-row={k} className={rowCls(i, k)}>
                      <td className="c-rk mono">{rank(k)}</td>
                      <td className="mono tp" style={{ color: tp.color }}>● {tp.id}</td>
                      <td className="c-ttl"><button type="button" className="ttl" onClick={() => pick(i, k)} title={i.title}>{i.title}</button></td>
                      <td className="muted nw">{SRC_SHORT[i.source]}</td>
                      <td className="r mono muted nw">{shortAgo(itemTime(i), p.now)}</td>
                      <td className="r mono c-sc" style={{ color: scoreColor(s) }}>{s === null ? '—' : s.toFixed(2)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="it-foot">
        <span>{p.footLabel}{selItem ? ` · SEL ${String(selIdx + 1).padStart(2, '0')}` : ''}</span>
        <span className="keys">J / K 이동 · O 원문 · B 북마크</span>
      </div>
    </section>
  )
}
