import type { FeedbackState } from '../hooks/useFeedback'
import { KIND_LABEL, isPending, itemTime, srcName, topicOf } from '../topics'
import { relTime, shortAgo } from '../time'
import type { FeedbackKind, ItemOut } from '../types'
import { ItemActions } from './ItemActions'

interface Props {
  items: ItemOut[]
  total: number
  curId: number | undefined
  now: number
  mock: boolean
  fb: (id: number) => FeedbackState
  onFeedback: (id: number, kind: FeedbackKind) => void
  onPick: (item: ItemOut) => void
  title: string
  notable: number // '주목' 점수 기준선(API stats.notable_threshold)
}

/** 필터·검색 결과 목록. 휴대폰에서는 카드처럼 보인다. */
export function ItemTable({ items, total, curId, now, mock, fb, onFeedback, onPick, title, notable }: Props) {
  return (
    <section className="panel items">
      <h2>{title} <span>{items.length}{total > items.length ? ` / ${total}` : ''}건</span></h2>
      {items.length === 0 ? (
        <div className="empty">조건에 맞는 항목이 없다</div>
      ) : (
        <ul className="ilist">
          {items.map((i) => {
            const score = i.score?.overall ?? null
            return (
              <li key={i.id} className={`irow ${i.id === curId ? 'cur' : ''}`}>
                <span className="i-ago" title={relTime(itemTime(i), now)}>{shortAgo(itemTime(i), now)}</span>
                <span className="i-src">{srcName(i.source)} · {KIND_LABEL[i.kind]}</span>
                <span className={`i-score num ${score !== null && score >= notable ? 'p' : 'z'}`}>{score === null ? '—' : score.toFixed(2)}</span>
                <button type="button" className="i-title" onClick={() => onPick(i)} title="리더에서 읽기">
                  {i.title}
                  {isPending(i) && <span className="chip wait">요약 대기</span>}
                </button>
                <span className="i-labels">
                  {i.labels.map((l) => <span key={l} style={{ color: topicOf(l).color }}>{l}</span>)}
                  {i.links.length > 0 && <span className="i-links">같은 사건 {i.links.length + 1}곳</span>}
                </span>
                <ItemActions item={i} fb={fb(i.id)} onSend={onFeedback} mock={mock} compact />
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
