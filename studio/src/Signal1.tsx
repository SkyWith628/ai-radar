// "시그널 1" (format signal1) 구성: 한 편에 항목 하나. 인트로·마무리 없이
// 훅(글자) → 실물 화면 장면들 → 내 생각(머리줄은 여기만)으로 끝난다.
// 실물 화면: 훅과 첫 장면이 1번 이미지를 같이 쓰고, 이후 장면은 순서대로 돌려 쓴다. 장면 배치는 Signal3 와 같은 규칙(placeBeats).
import { AbsoluteFill, Html5Audio, Sequence, useVideoConfig } from 'remotion'
import { resolveMediaUrl, type Signal3Props } from './props.ts'
import { Captions } from './scenes/Captions.tsx'
import { SafeArea } from './scenes/SafeArea.tsx'
import { ProgressBar, sameText } from './scenes/common.tsx'
import { Backdrop, HookOne, Shot } from './scenes/Shot.tsx'
import { Take } from './scenes/Take.tsx'
import { placeBeats } from './Signal3.tsx'
import { C, FONT } from './tokens.ts'

export function Signal1(props: Signal3Props) {
  const { fps, durationInFrames } = useVideoConfig()
  const placed = placeBeats(props.beats, fps, durationInFrames)
  const voice = resolveMediaUrl(props.voice_url, props.baseUrl)
  const visuals = (props.visuals ?? []).map((v) => resolveMediaUrl(v, props.baseUrl)).filter((v): v is string => v !== null)
  const pick = (i: number) => (visuals.length ? visuals[i % visuals.length] : null)
  const lastIndex = placed.length - 1
  const takeText = (b: (typeof placed)[number]['beat']) => props.my_take || b.on_screen || b.say
  // 내 생각 장면은 본문 글자가 곧 읽는 문장이면 자막을 겹치지 않고 본문을 단어 순서대로 밝힌다
  const karaoke = (b: (typeof placed)[number]['beat']) => b.kind === 'take' && sameText(takeText(b), b.say)

  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, color: C.text, fontFamily: FONT.sans }}>
      <Backdrop />
      {placed.map(({ beat, from, dur, itemIndex }, i) => (
        <Sequence key={i} from={from} durationInFrames={dur} name={`${beat.kind}${itemIndex >= 0 ? ` ${itemIndex + 1}` : ''}`}>
          {beat.kind === 'hook' && <HookOne beat={beat} visual={pick(0)} durationInFrames={dur} />}
          {beat.kind === 'item' && <Shot beat={beat} visual={pick(itemIndex)} durationInFrames={dur} />}
          {beat.kind === 'take' && <Take text={takeText(beat)} durationInFrames={dur} fadeOut={i !== lastIndex} karaoke={karaoke(beat)} />}
        </Sequence>
      ))}
      {placed.map(({ beat, from, dur }, i) => !karaoke(beat) && (
        <Sequence key={`cap${i}`} from={from} durationInFrames={dur} name={`caption ${i + 1}`}>
          <Captions say={beat.say} durationInFrames={dur} />
        </Sequence>
      ))}
      <ProgressBar />
      {voice && <Html5Audio src={voice} />}
      {props.showSafeArea && <SafeArea />}
    </AbsoluteFill>
  )
}
