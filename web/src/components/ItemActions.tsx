import type { FeedbackState } from '../hooks/useFeedback'
import type { FeedbackKind, ItemOut } from '../types'

interface Props {
  item: ItemOut
  fb: FeedbackState
  onSend: (id: number, kind: FeedbackKind) => void
  mock: boolean
  /** 원문 열기 링크를 같이 그릴지 */
  withOpen?: boolean
}

const Up = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M7 11v9H4v-9h3zm0 0l4-8a2 2 0 0 1 3 2l-1 5h6a2 2 0 0 1 2 2l-2 7a2 2 0 0 1-2 1H7" /></svg>
)
const Down = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" style={{ transform: 'scaleY(-1)' }}><path d="M7 11v9H4v-9h3zm0 0l4-8a2 2 0 0 1 3 2l-1 5h6a2 2 0 0 1 2 2l-2 7a2 2 0 0 1-2 1H7" /></svg>
)
const Mark = ({ on }: { on: boolean }) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z" /></svg>
)

/** 👍 / 👎 / 북마크 (+ 원문 열기) */
export function ItemActions({ item, fb, onSend, mock, withOpen = true }: Props) {
  return (
    <span className="acts" role="group" aria-label="항목 피드백">
      <span className="acts-ic">
        <button type="button" className={`ic ${fb.vote === 'up' ? 'on' : ''}`} aria-pressed={fb.vote === 'up'} aria-label="좋아요" title="좋아요" onClick={() => onSend(item.id, 'up')}>
          <Up />
        </button>
        <button type="button" className={`ic ${fb.vote === 'down' ? 'on neg' : ''}`} aria-pressed={fb.vote === 'down'} aria-label="별로" title="별로" onClick={() => onSend(item.id, 'down')}>
          <Down />
        </button>
        <button type="button" className={`ic ${fb.bookmark ? 'on' : ''}`} aria-pressed={fb.bookmark} aria-label="북마크" title="북마크 (B)" onClick={() => onSend(item.id, 'bookmark')}>
          <Mark on={fb.bookmark} />
        </button>
      </span>
      {withOpen &&
        (mock ? (
          <span className="open disabled" title="예시 데이터라 원문이 없다">원문 열기</span>
        ) : (
          <a className={`open ${fb.read ? 'visited' : ''}`} href={item.url} target="_blank" rel="noopener noreferrer" onClick={() => onSend(item.id, 'read')}>
            원문 열기 ↗
          </a>
        ))}
      {fb.error && <span className="act-err" role="status">전송 실패</span>}
    </span>
  )
}
