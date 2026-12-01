import { useEffect, useRef, useState } from 'react'
import type { TimelineDay } from '../types'

interface Props {
  days: TimelineDay[]
  from: string | null
  to: string | null
  onChange: (from: string | null, to: string | null) => void
}

const PLAY_MS = 1600
const md = (day: string): string => day.slice(5)

/**
 * 타임바: 글이 올라온 날짜별 막대. 막대를 누르거나 끌어 구간을 고르면 그래프가 그 기간의 연결만 남긴다.
 * Shift+누르기 = 구간 늘리기, 같은 하루를 다시 누르기 = 해제, 재생 = 구간을 하루씩 옮긴다.
 */
export function TimeBar({ days, from, to, onChange }: Props) {
  const [drag, setDrag] = useState<{ start: number; end: number } | null>(null)
  const [playing, setPlaying] = useState(false)
  const last = days.length - 1
  const iFrom = from ? days.findIndex((d) => d.day === from) : -1
  const iTo = to ? days.findIndex((d) => d.day === to) : -1
  const hasSel = iFrom >= 0 && iTo >= iFrom
  // 주소의 구간이 막대 범위를 벗어났다(공유 링크, 자정 넘김): 그래프는 걸러진 상태라 풀 길을 보여준다
  const outside = !hasSel && from !== null && to !== null
  const lo = drag ? Math.min(drag.start, drag.end) : hasSel ? iFrom : -1
  const hi = drag ? Math.max(drag.start, drag.end) : hasSel ? iTo : -1
  const max = Math.max(1, ...days.map((d) => d.items))
  const total = days.reduce((s, d) => s + d.items, 0)
  const picked = lo >= 0 ? days.slice(lo, hi + 1).reduce((s, d) => s + d.items, 0) : total

  // 끌기 끝: 창 어디서 손을 떼도 확정한다
  const live = useRef({ drag, iFrom, iTo, hasSel, days, onChange })
  useEffect(() => {
    live.current = { drag, iFrom, iTo, hasSel, days, onChange }
  })
  useEffect(() => {
    if (!drag) return
    const up = () => {
      const s = live.current
      if (!s.drag) return
      const a = Math.min(s.drag.start, s.drag.end)
      const b = Math.max(s.drag.start, s.drag.end)
      setDrag(null)
      if (a === b && s.hasSel && s.iFrom === a && s.iTo === a) s.onChange(null, null)
      else s.onChange(s.days[a].day, s.days[b].day)
    }
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [drag])

  // 재생: 구간 길이를 유지한 채 하루씩 뒤로. 끝에 닿으면 멈춘다
  useEffect(() => {
    if (!playing) return
    const t = window.setInterval(() => {
      const s = live.current
      const len = s.hasSel ? s.iTo - s.iFrom : 0
      const next = s.hasSel ? s.iFrom + 1 : 0
      if (next + len > s.days.length - 1) {
        setPlaying(false)
        return
      }
      s.onChange(s.days[next].day, s.days[next + len].day)
    }, PLAY_MS)
    return () => window.clearInterval(t)
  }, [playing])

  const togglePlay = () => {
    if (playing) {
      setPlaying(false)
      return
    }
    // 끝에 닿아 있거나 고른 구간이 없으면 처음부터
    const len = hasSel ? iTo - iFrom : 0
    if (!hasSel || iTo >= last) onChange(days[0].day, days[Math.min(last, len)].day)
    setPlaying(true)
  }

  const pickByKey = (i: number, extend: boolean) => {
    if (extend && hasSel) onChange(days[Math.min(iFrom, i)].day, days[Math.max(iTo, i)].day)
    else if (hasSel && iFrom === i && iTo === i) onChange(null, null)
    else onChange(days[i].day, days[i].day)
  }

  if (days.length === 0) return null
  const dense = days.length > 10

  return (
    <section className="panel gtime" aria-label="타임바: 날짜별 글 수">
      <div className="gtime-head">
        <button type="button" className="gplay" aria-label={playing ? '재생 멈춤' : '구간을 하루씩 옮기며 재생'} aria-pressed={playing} onClick={togglePlay} disabled={days.length < 2}>
          {playing ? '❚❚' : '▶'}
        </button>
        <span className="lbl">날짜별 글 수</span>
        <span className="gtime-sum num">
          {lo >= 0
            ? `${md(days[lo].day)}${hi > lo ? ` ~ ${md(days[hi].day)}` : ''} · 글 ${picked}건`
            : outside
              ? `${from} ~ ${to} · 막대 범위 밖의 기간`
              : `전체 ${days.length}일 · 글 ${total}건`}
        </span>
        {(hasSel || outside) && <button type="button" className="mini" onClick={() => { setPlaying(false); onChange(null, null) }}>전체 기간</button>}
      </div>
      <div className={`gbars ${dense ? 'dense' : ''}`} role="group" aria-label="날짜 고르기. 끌면 구간, Shift 로 늘리기">
        {days.map((d, i) => {
          const on = lo >= 0 && i >= lo && i <= hi
          const showLabel = !dense || i % 5 === 0 || i === last
          return (
            <button
              type="button"
              key={d.day}
              className={`gbar ${on ? 'on' : ''} ${lo >= 0 && !on ? 'off' : ''}`}
              aria-pressed={on}
              aria-label={`${d.day}${i === last ? ' 오늘' : ''}, 글 ${d.items}건`}
              title={`${d.day} · 글 ${d.items}건`}
              onPointerDown={(e) => {
                if (e.button !== 0) return
                setPlaying(false)
                setDrag({ start: e.shiftKey && hasSel ? iFrom : i, end: i })
              }}
              onPointerEnter={() => setDrag((prev) => (prev ? { ...prev, end: i } : prev))}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return
                e.preventDefault()
                setPlaying(false)
                pickByKey(i, e.shiftKey)
              }}
            >
              <span className="n num">{d.items > 0 ? d.items : ''}</span>
              <span className="col"><i style={{ height: `${Math.max(d.items > 0 ? 4 : 0, (d.items / max) * 100)}%` }} /></span>
              <span className="d num">{showLabel ? `${md(d.day)}${i === last ? ' 오늘' : ''}` : ''}</span>
            </button>
          )
        })}
      </div>
      <div className="hint">막대 = 그날 올라온 글(수집한 날이 아니라 원문이 올라온 날). 고르면 위 그래프가 그 기간의 연결만 남긴다.</div>
    </section>
  )
}
