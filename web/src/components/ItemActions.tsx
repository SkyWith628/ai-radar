import type { FeedbackState } from '../hooks/useFeedback'
import type { FeedbackKind, ItemOut } from '../types'

interface Props {
  item: ItemOut
  fb: FeedbackState
  onSend: (id: number, kind: FeedbackKind) => void
  mock: boolean
  compact?: boolean
}

/** 👍 / 👎 / 북마크 / 원문 열기 */
export function ItemActions({ item, fb, onSend, mock, compact = false }: Props) {
  return (
    <div className={`acts ${compact ? 'compact' : ''}`} role="group" aria-label="항목 피드백">
      <button type="button" className={`act ${fb.vote === 'up' ? 'on' : ''}`} aria-pressed={fb.vote === 'up'} title="좋아요" onClick={() => onSend(item.id, 'up')}>
        👍
      </button>
      <button type="button" className={`act ${fb.vote === 'down' ? 'on neg' : ''}`} aria-pressed={fb.vote === 'down'} title="별로" onClick={() => onSend(item.id, 'down')}>
        👎
      </button>
      <button type="button" className={`act ${fb.bookmark ? 'on' : ''}`} aria-pressed={fb.bookmark} title="북마크" onClick={() => onSend(item.id, 'bookmark')}>
        {fb.bookmark ? '★' : '☆'}{compact ? '' : ' 북마크'}
      </button>
      {mock ? (
        <span className="act open disabled" title="예시 데이터라 원문이 없다">원문 열기</span>
      ) : (
        <a className={`act open ${fb.read ? 'visited' : ''}`} href={item.url} target="_blank" rel="noopener noreferrer" onClick={() => onSend(item.id, 'read')}>
          원문 열기 ↗
        </a>
      )}
      {fb.error && <span className="act-err" role="status">전송 실패</span>}
    </div>
  )
}
