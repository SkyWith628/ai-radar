// 쇼츠 미리보기 자리. studio/ 의 Remotion 구성을 @remotion/player 로 띄우는 구현은 스튜디오 담당이 채운다.
// 계약: props 는 /api/shorts/{id}/props 응답(RenderProps)을 그대로 받는다.
import type { RenderProps } from '../types'

export function ShortPreview({ props }: { props: RenderProps | null }) {
  return (
    <div className="short-preview-placeholder" aria-label="쇼츠 미리보기">
      {props ? `${props.beats.length}개 장면 · ${props.duration_s.toFixed(1)}초` : '대본이 준비되면 미리보기가 나옵니다'}
    </div>
  )
}
