// 그래프 SVG 가 쓰는 브라우저 도우미(이름표 폭 재기, 상자 크기, 키보드 누르기).
import { useEffect, useState, type KeyboardEvent, type RefObject } from 'react'
import { estimateWidth, type Measure } from './graphLayout'

const LABEL_FONT = "12px Geist, 'IBM Plex Sans KR', system-ui, sans-serif"
let ctx: CanvasRenderingContext2D | null | undefined

/** 이름표 폭(px). 캔버스를 못 쓰면 추정값. */
export const measureLabel: Measure = (text) => {
  if (ctx === undefined) ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return estimateWidth(text)
  ctx.font = LABEL_FONT
  return ctx.measureText(text).width
}

/** 요소의 안쪽 크기(px). 처음 재기 전에는 0. */
export function useSize(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const apply = () => {
      const w = Math.floor(el.clientWidth)
      const h = Math.floor(el.clientHeight)
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
    }
    apply()
    const ro = new ResizeObserver(apply)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return size
}

/** SVG 안의 role="button" 요소용: Enter·Space 로 누른다 */
export const onKeyPress = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    fn()
  }
}
