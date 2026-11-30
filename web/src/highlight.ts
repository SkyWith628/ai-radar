import type { Topic, TopicId } from './types'

export type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'topic'; text: string; topic: TopicId }
  | { kind: 'entity'; text: string }

interface Hit {
  start: number
  end: number
  seg: Segment
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 한 줄에서 엔티티와 주제 단어를 찾아 구간으로 나눈다. 긴 단어가 겹침에서 이긴다. */
export function segment(line: string, topics: Topic[], entities: string[]): Segment[] {
  const terms: { term: string; topic?: TopicId }[] = [
    ...entities.map((term) => ({ term })),
    ...topics.flatMap((t) => t.terms.map((term) => ({ term, topic: t.id }))),
  ].sort((a, b) => b.term.length - a.term.length)

  const hits: Hit[] = []
  const lower = line.toLowerCase()
  for (const { term, topic } of terms) {
    const re = new RegExp(esc(term.toLowerCase()), 'g')
    for (const m of lower.matchAll(re)) {
      const start = m.index
      const end = start + term.length
      if (hits.some((h) => start < h.end && end > h.start)) continue
      const text = line.slice(start, end)
      hits.push({ start, end, seg: topic ? { kind: 'topic', text, topic } : { kind: 'entity', text } })
    }
  }
  hits.sort((a, b) => a.start - b.start)

  const out: Segment[] = []
  let p = 0
  for (const h of hits) {
    if (h.start > p) out.push({ kind: 'text', text: line.slice(p, h.start) })
    out.push(h.seg)
    p = h.end
  }
  if (p < line.length) out.push({ kind: 'text', text: line.slice(p) })
  return out
}

export function lineVotes(segs: Segment[]): Partial<Record<TopicId, number>> {
  const v: Partial<Record<TopicId, number>> = {}
  for (const s of segs) if (s.kind === 'topic') v[s.topic] = (v[s.topic] ?? 0) + 1
  return v
}
