import { useCallback, useEffect, useMemo, useState } from 'react'
import { lineVotes, segment, type Segment } from '../highlight'
import { TOPICS, itemTime, readerLines } from '../topics'
import type { ItemOut, TopicId } from '../types'

export interface ReadRow {
  key: string
  itemId: number
  title: string
  topic: TopicId | null
  score: number | null
  at: string
}

export type Votes = Partial<Record<TopicId, number>>

const zeroTotals = (): Record<TopicId, number> =>
  Object.fromEntries(TOPICS.map((t) => [t.id, 0])) as Record<TopicId, number>

const addVotes = (into: Votes, v: Votes) => {
  for (const [k, n] of Object.entries(v) as [TopicId, number][]) into[k] = (into[k] ?? 0) + n
}

/**
 * 리더 애니메이션: pool 을 한 항목씩, 한 줄씩 읽는다.
 * pin(item) 으로 SSE 에서 지금 처리 중인 항목(또는 사용자가 고른 항목)을 끼워 넣을 수 있다.
 */
export function useReader(pool: ItemOut[], playing: boolean, speed: number) {
  const [cursor, setCursor] = useState(0) // 몇 번째 항목인지 (누적)
  const [line, setLine] = useState(-1)
  const [pinned, setPinned] = useState<{ item: ItemOut; live: boolean } | null>(null)
  const [rows, setRows] = useState<ReadRow[]>([])
  const [totals, setTotals] = useState<Record<TopicId, number>>(zeroTotals)
  const [seq, setSeq] = useState(0)

  const cur: ItemOut | undefined = pinned?.item ?? (pool.length ? pool[cursor % pool.length] : undefined)
  const lines = useMemo(() => (cur ? readerLines(cur) : []), [cur])
  const segs = useMemo<Segment[][]>(() => (cur ? lines.map((l) => segment(l, TOPICS, cur.entities)) : []), [cur, lines])
  const ln = Math.min(line, lines.length - 1) // 갱신으로 줄 수가 줄어든 경우

  const finishDoc = useCallback(() => {
    if (!cur) return
    const v: Votes = {}
    for (const s of segs) addVotes(v, lineVotes(s))
    setTotals((t) => {
      const next = { ...t }
      for (const [k, n] of Object.entries(v) as [TopicId, number][]) next[k] += n
      return next
    })
    // 근거(v3)가 있으면 LLM 판정을, 없으면 키워드 집계 1위를 기록한다
    const kwTop = Object.entries(v).sort((a, b) => b[1] - a[1])[0]?.[0] as TopicId | undefined
    const top = cur.evidence.length ? (cur.labels[0] ?? null) : (kwTop ?? cur.labels[0] ?? null)
    setRows((r) =>
      [{ key: `${seq}-${cur.id}`, itemId: cur.id, title: cur.title, topic: top, score: cur.score?.overall ?? null, at: itemTime(cur) }, ...r].slice(0, 40),
    )
    setSeq((n) => n + 1)
  }, [cur, segs, seq])

  const step = useCallback(() => {
    if (!cur) return
    if (ln < lines.length - 1) setLine(ln + 1)
    else {
      finishDoc()
      if (pinned) setPinned(null)
      else setCursor((c) => c + 1)
      setLine(-1)
    }
  }, [cur, ln, lines.length, finishDoc, pinned])

  useEffect(() => {
    if (!playing) return
    const t = window.setTimeout(step, 1400 / speed)
    return () => window.clearTimeout(t)
  }, [playing, speed, step])

  /** 이 항목을 지금 읽는다. live = 파이프라인이 실제로 처리 중인 항목 */
  const pin = useCallback((item: ItemOut, live: boolean) => {
    setPinned((p) => (p && p.item.id === item.id ? { item, live: p.live || live } : { item, live }))
    setLine((l) => (pinned && pinned.item.id === item.id ? l : -1))
  }, [pinned])

  const docVotes = useMemo(() => {
    const v: Votes = {}
    segs.slice(0, ln + 1).forEach((s) => addVotes(v, lineVotes(s)))
    return v
  }, [segs, ln])
  const curLineVotes: Votes = ln >= 0 && segs[ln] ? lineVotes(segs[ln]) : {}

  const queue = useMemo(() => {
    if (!pool.length) return []
    const start = pinned ? cursor : cursor + 1
    const n = Math.min(4, pinned ? pool.length : pool.length - 1)
    return Array.from({ length: n }, (_, k) => pool[(start + k) % pool.length]).filter((i) => i.id !== pinned?.item.id)
  }, [pool, cursor, pinned])

  return {
    cur,
    live: pinned?.live ?? false,
    pinnedId: pinned?.item.id ?? null,
    line: ln,
    lines,
    segs,
    rows,
    totals,
    docVotes,
    curLineVotes,
    queue,
    step,
    pin,
    docKey: `${cursor}-${cur?.id ?? 'none'}-${pinned ? 'p' : ''}`,
  }
}
