// 쇼츠 미리보기: studio/ 의 Remotion 구성(format 에 따라 Signal3 · Signal1)을 @remotion/player 로 그대로 띄운다.
// 계약: props 는 /api/shorts/{id}/props 응답(RenderProps)을 그대로 받는다. 음성(/api/...)은 현재 페이지 주소 기준으로 푼다.
// 글꼴은 index.html 이 불러 둔 Geist · Geist Mono · IBM Plex Sans KR 을 쓴다(렌더용 글꼴 로더는 studio 쪽에만).
import { Player } from '@remotion/player'
import { useMemo } from 'react'
import { Signal1 } from '../../../studio/src/Signal1.tsx'
import { Signal3 } from '../../../studio/src/Signal3.tsx'
import { videoConfigOf, type Signal3Props } from '../../../studio/src/props.ts'
import type { RenderProps } from '../types'

export function ShortPreview({ props, showSafeArea = false }: { props: RenderProps | null; showSafeArea?: boolean }) {
  const inputProps = useMemo<Signal3Props | null>(
    () => (props ? { ...props, baseUrl: window.location.origin, showSafeArea } : null),
    [props, showSafeArea],
  )
  if (!props || !inputProps) {
    return (
      <div className="short-preview-placeholder" aria-label="쇼츠 미리보기">
        대본이 준비되면 미리보기가 나옵니다
      </div>
    )
  }
  const v = videoConfigOf(props)
  return (
    <Player
      component={props.format === 'signal1' ? Signal1 : Signal3}
      inputProps={inputProps}
      durationInFrames={v.durationInFrames}
      fps={v.fps}
      compositionWidth={v.width}
      compositionHeight={v.height}
      controls
      acknowledgeRemotionLicense
      style={{ width: '100%', maxWidth: 360, aspectRatio: `${v.width} / ${v.height}` }}
      aria-label={`쇼츠 미리보기 · ${props.beats.length}개 장면 · ${props.duration_s.toFixed(1)}초`}
    />
  )
}
