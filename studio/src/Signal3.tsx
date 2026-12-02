// "오늘의 시그널 3" (format signal3) 구성. 장면은 RenderBeat 의 start_s/end_s 그대로 배치한다.
// 웹 대시보드의 @remotion/player 미리보기도 이 컴포넌트를 그대로 쓴다(글꼴은 페이지가 이미 불러 둔 것을 씀).
import { AbsoluteFill, Html5Audio, Sequence, useVideoConfig } from 'remotion'
import { INTRO_S, resolveVoiceUrl, type RenderBeat, type Signal3Props } from './props.ts'
import { Captions } from './scenes/Captions.tsx'
import { Hook } from './scenes/Hook.tsx'
import { Intro } from './scenes/Intro.tsx'
import { Item } from './scenes/Item.tsx'
import { Outro } from './scenes/Outro.tsx'
import { SafeArea } from './scenes/SafeArea.tsx'
import { Take } from './scenes/Take.tsx'
import { ProgressBar, sameText } from './scenes/common.tsx'
import { C, FONT } from './tokens.ts'

type Placed = { beat: RenderBeat; from: number; dur: number; itemIndex: number }

/** 장면 시각(초) → 프레임. 겹치거나 비는 곳 없이 이어지게 이전 장면 끝에서 시작한다. */
export function placeBeats(beats: RenderBeat[], fps: number, totalFrames: number): Placed[] {
  let itemIndex = 0
  const out: Placed[] = []
  beats.forEach((beat, i) => {
    const from = i === 0 ? 0 : out[i - 1].from + out[i - 1].dur
    const end = i === beats.length - 1 ? totalFrames : Math.round(beat.end_s * fps)
    const dur = Math.max(1, Math.min(totalFrames, end) - from)
    out.push({ beat, from, dur, itemIndex: beat.kind === 'item' ? itemIndex++ : -1 })
  })
  return out.filter((p) => p.from < totalFrames)
}

export function Signal3(props: Signal3Props) {
  const { fps, durationInFrames } = useVideoConfig()
  const placed = placeBeats(props.beats, fps, durationInFrames)
  const totalItems = placed.filter((p) => p.beat.kind === 'item').length
  const topics = props.beats.filter((b) => b.kind === 'item').map((b) => b.item?.topic ?? null)
  const introFrames = Math.min(durationInFrames, Math.round(INTRO_S * fps))
  const voice = resolveVoiceUrl(props.voice_url, props.baseUrl)
  const takeText = (b: RenderBeat) => props.my_take || b.on_screen || b.say
  const karaoke = (b: RenderBeat) => b.kind === 'take' && sameText(takeText(b), b.say)

  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, color: C.text, fontFamily: FONT.sans }}>
      {placed.map(({ beat, from, dur, itemIndex }, i) => (
        <Sequence key={i} from={from} durationInFrames={dur} name={`${beat.kind}${itemIndex >= 0 ? ` ${itemIndex + 1}` : ''}`}>
          {beat.kind === 'hook' && (
            <Hook beat={beat} dateLabel={props.date_label} topics={topics} delay={Math.max(0, introFrames - 6 - from)} durationInFrames={dur} />
          )}
          {beat.kind === 'item' && <Item beat={beat} index={itemIndex} total={totalItems} durationInFrames={dur} />}
          {beat.kind === 'take' && <Take text={takeText(beat)} durationInFrames={dur} karaoke={karaoke(beat)} />}
          {beat.kind === 'outro' && <Outro />}
        </Sequence>
      ))}
      <Sequence from={0} durationInFrames={introFrames} name="intro">
        <Intro durationInFrames={introFrames} />
      </Sequence>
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
