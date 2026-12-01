// GRAPH 탭 배치 계산(순수 함수). 같은 입력이면 같은 그림이 나온다.
// - layoutZones: 주제별 구역 지도. 구역마다 언급 상위 노드만 이름표와 함께 놓고 나머지는 접는다.
// - layoutFocus: 한 엔티티를 가운데 두고 이웃을 둘러 놓는다.
import { dominantTopic, nodeRadius } from './graph'
import { TOPICS, topicOf } from './topics'
import type { GraphEdge, GraphNode, GraphOut, TopicId } from './types'

export type ZoneId = TopicId | 'NONE'
export type Measure = (text: string) => number

export interface Placed {
  node: GraphNode
  x: number
  y: number
  r: number
  label: string
  /** 이름표 + 언급 수 폭(px) */
  labelW: number
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface Zone extends Box {
  id: ZoneId
  name: string
  color: string
  /** 이 구역에 속한 노드 수 */
  total: number
  /** 접어 둔 노드 수 */
  hidden: number
  nodes: Placed[]
  /** 서로 빠짐없이 연결된 묶음(4개 이상)의 테두리 */
  hulls: (Box & { count: number })[]
}

export interface PlacedEdge {
  a: Placed
  b: Placed
  count: number
  weight: number
  /** 서로 다른 구역을 잇는다 */
  cross: boolean
  /** 같은 묶음 테두리 안(선을 옅게 그린다) */
  inHull: boolean
}

export interface ZoneLayout {
  zones: Zone[]
  edges: PlacedEdge[]
  labeled: number
  hidden: number
}

const NO_TOPIC = { name: '주제 없음', color: '#7A8E94' }
const OUTER = 8
const GAP = 12
const TITLE_H = 30
const CHIP_H = 30
const LABEL_H = 18 // 원 아래 이름표 높이
const BOX_GAP = 10
const PACK = 1.45 // 상자 사이 여백까지 친 넓이 배율
const MAX_PER_ZONE = 48
const MAX_DROP = 24 // 겹침이 남을 때 구역마다 더 접을 수 있는 노드 수
const MIN_CROSS_COUNT = 2 // 구역을 넘는 선은 이 횟수 이상만 그린다
const MIN_HULL_COUNT = 2 // 묶음 테두리는 서로 이 횟수 이상 함께 나온 노드끼리만
const MAX_LABEL_CHARS = 26
const COUNT_W = 22 // 이름 옆 언급 수 자리

/** 글꼴을 못 쓸 때(테스트·SSR) 쓰는 폭 추정: 한글 12px, 그 밖 6.6px */
export const estimateWidth: Measure = (text) => {
  let w = 0
  for (const ch of text) w += ch.charCodeAt(0) > 0x2e7f ? 12 : 6.6
  return w
}

const short = (name: string): string => (name.length > MAX_LABEL_CHARS ? `${name.slice(0, MAX_LABEL_CHARS - 1)}…` : name)
const byMentions = (a: GraphNode, b: GraphNode): number => b.mentions - a.mentions || a.id - b.id
const clamp = (v: number, lo: number, hi: number): number => (hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)))

function place(node: GraphNode, measure: Measure): Placed {
  const label = short(node.name)
  return { node, x: 0, y: 0, r: nodeRadius(node.mentions), label, labelW: measure(label) + COUNT_W }
}

/** 원 + 아래 이름표를 감싸는 상자의 반폭·위·아래 */
const halfW = (p: Placed): number => Math.max(p.r, p.labelW / 2) + BOX_GAP / 2
const topOf = (p: Placed): number => p.r + BOX_GAP / 2
const bottomOf = (p: Placed): number => p.r + LABEL_H + BOX_GAP / 2

/** 구역 사각형 나누기: 노드가 많은 구역부터, 4개 이상이면 두 줄. 폭은 sqrt(노드 수)에 비례. */
function splitZones(groups: { id: ZoneId; nodes: GraphNode[] }[], width: number, height: number): Map<ZoneId, Box> {
  const out = new Map<ZoneId, Box>()
  if (groups.length === 0) return out
  const weight = (g: { nodes: GraphNode[] }): number => Math.sqrt(g.nodes.length) + 2.5
  const rows: (typeof groups)[] = []
  if (groups.length <= 3) {
    rows.push(groups)
  } else {
    const total = groups.reduce((s, g) => s + weight(g), 0)
    let acc = 0
    let cut = 1
    for (let i = 0; i < groups.length - 1; i++) {
      acc += weight(groups[i])
      cut = i + 1
      if (acc >= total * 0.5) break
    }
    rows.push(groups.slice(0, cut), groups.slice(cut))
  }
  const rowH = (height - OUTER * 2 - GAP * (rows.length - 1)) / rows.length
  rows.forEach((row, ri) => {
    const sum = row.reduce((s, g) => s + weight(g), 0)
    const usable = width - OUTER * 2 - GAP * (row.length - 1)
    let x = OUTER
    for (const g of row) {
      const w = (usable * weight(g)) / sum
      out.set(g.id, { x, y: OUTER + ri * (rowH + GAP), w, h: rowH })
      x += w + GAP
    }
  })
  return out
}

/** 구역 안 배치: 격자에서 시작해 연결된 노드끼리 당기고, 겹친 상자는 밀어낸다. */
function arrange(nodes: Placed[], edges: GraphEdge[], box: Box, hasChip: boolean): void {
  const n = nodes.length
  if (n === 0) return
  const inner = { x0: box.x + 8, x1: box.x + box.w - 8, y0: box.y + TITLE_H + 6, y1: box.y + box.h - (hasChip ? CHIP_H : 8) - 6 }
  const iw = Math.max(1, inner.x1 - inner.x0)
  const ih = Math.max(1, inner.y1 - inner.y0)
  const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt((n * iw) / ih / 1.9))))
  const rowsN = Math.ceil(n / cols)
  const cx = (inner.x0 + inner.x1) / 2
  const cy = (inner.y0 + inner.y1) / 2
  // 가운데에서 가까운 칸부터 언급이 많은 노드를 놓는다
  const cells: { x: number; y: number }[] = []
  for (let r = 0; r < rowsN; r++) {
    for (let c = 0; c < cols; c++) {
      // 홀수 줄은 반 칸 밀어 이름표가 위아래로 겹치지 않게
      const shift = r % 2 === 1 && cols > 1 ? 0.25 : -0.25
      cells.push({ x: inner.x0 + ((c + 0.5 + (cols > 1 ? shift : 0)) * iw) / cols, y: inner.y0 + ((r + 0.5) * ih) / rowsN })
    }
  }
  cells.sort((a, b) => Math.hypot(a.x - cx, (a.y - cy) * 1.4) - Math.hypot(b.x - cx, (b.y - cy) * 1.4) || a.y - b.y || a.x - b.x)
  nodes.forEach((p, i) => {
    p.x = cells[i].x
    p.y = cells[i].y - LABEL_H / 2
  })

  const index = new Map(nodes.map((p, i) => [p.node.id, i]))
  const links = edges
    .map((e) => [index.get(e.source), index.get(e.target), e.count] as const)
    .filter((l): l is readonly [number, number, number] => l[0] !== undefined && l[1] !== undefined)
  const keepIn = (p: Placed): void => {
    p.x = clamp(p.x, inner.x0 + halfW(p), inner.x1 - halfW(p))
    p.y = clamp(p.y, inner.y0 + topOf(p), inner.y1 - bottomOf(p))
  }
  // 마지막 40회는 당기지 않고 겹침만 푼다(당김과 구역 벽 사이에서 겹친 채 끝나지 않게)
  for (let iter = 0; iter < 200; iter++) {
    const pull = iter < 160 ? 0.06 * (1 - iter / 160) : 0
    for (const [i, j, count] of pull > 0 ? links : []) {
      const a = nodes[i]
      const b = nodes[j]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const dist = Math.hypot(dx, dy) || 1
      const ideal = a.r + b.r + 64
      const f = ((dist - ideal) / dist) * pull * Math.min(1.6, 0.6 + count / 8)
      a.x += dx * f
      a.y += dy * f
      b.x -= dx * f
      b.y -= dy * f
    }
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = nodes[i]
        const b = nodes[j]
        const ox = halfW(a) + halfW(b) - Math.abs(b.x - a.x)
        if (ox <= 0) continue
        const up = a.y <= b.y ? a : b
        const down = up === a ? b : a
        const oy = bottomOf(up) + topOf(down) - (down.y - up.y)
        if (oy <= 0) continue
        if (ox < oy) {
          const s = (a.x <= b.x ? -1 : 1) * (ox / 2)
          a.x += s
          b.x -= s
        } else {
          up.y -= oy / 2
          down.y += oy / 2
        }
      }
    }
    for (const p of nodes) keepIn(p)
  }
}

/** 구역 안에서 서로 빠짐없이 연결된 묶음(4개 이상) */
function cliques(nodes: Placed[], edges: GraphEdge[]): Placed[][] {
  const byId = new Map(nodes.map((p) => [p.node.id, p]))
  const adj = new Map<number, Set<number>>()
  for (const e of edges) {
    // 한 번 같이 나온 것만으로는 "늘 같이 나온다"고 하지 않는다
    if (e.count < MIN_HULL_COUNT || !byId.has(e.source) || !byId.has(e.target)) continue
    if (!adj.has(e.source)) adj.set(e.source, new Set())
    if (!adj.has(e.target)) adj.set(e.target, new Set())
    adj.get(e.source)?.add(e.target)
    adj.get(e.target)?.add(e.source)
  }
  // 연결이 많은 노드부터 씨앗으로 삼아, 지금까지 모은 모두와 연결된 노드만 더한다(탐욕).
  // 묶음에 바깥 연결이 하나 붙어 있어도 묶음은 잡힌다. 한 노드는 한 묶음에만 든다.
  const order = [...adj.keys()].sort((a, b) => (adj.get(b)?.size ?? 0) - (adj.get(a)?.size ?? 0) || a - b)
  const used = new Set<number>()
  const out: Placed[][] = []
  for (const seed of order) {
    if (used.has(seed)) continue
    const members = [seed]
    for (const cand of order) {
      if (cand === seed || used.has(cand)) continue
      if (members.every((m) => adj.get(m)?.has(cand))) members.push(cand)
    }
    if (members.length < 4) continue
    for (const m of members) used.add(m)
    out.push(members.map((id) => byId.get(id) as Placed))
  }
  return out
}

/** 원 + 이름표 상자가 서로 겹친 쌍이 남아 있는가 */
function overlapping(nodes: Placed[]): boolean {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]
      const b = nodes[j]
      if (halfW(a) + halfW(b) - Math.abs(b.x - a.x) <= 0.5) continue
      const up = a.y <= b.y ? a : b
      const down = up === a ? b : a
      if (bottomOf(up) + topOf(down) - (down.y - up.y) > 0.5) return true
    }
  }
  return false
}

/**
 * 주제별 구역 지도.
 * single 을 주면(주제 필터가 걸린 상태) 구역을 나누지 않고 그 주제 한 구역에 모두 놓는다.
 */
export function layoutZones(
  data: GraphOut,
  width: number,
  height: number,
  opts: { single?: TopicId | null; measure?: Measure } = {},
): ZoneLayout {
  const measure = opts.measure ?? estimateWidth
  const groupsMap = new Map<ZoneId, GraphNode[]>()
  for (const n of data.nodes) {
    const id: ZoneId = opts.single ?? dominantTopic(n) ?? 'NONE'
    const list = groupsMap.get(id)
    if (list) list.push(n)
    else groupsMap.set(id, [n])
  }
  const order: ZoneId[] = [...TOPICS.map((t) => t.id as ZoneId), 'NONE']
  const groups = [...groupsMap.entries()]
    .map(([id, nodes]) => ({ id, nodes: [...nodes].sort(byMentions) }))
    .sort((a, b) => b.nodes.length - a.nodes.length || order.indexOf(a.id) - order.indexOf(b.id))
  const boxes = splitZones(groups, width, height)

  const zones: Zone[] = []
  const placedById = new Map<number, Placed>()
  const hullOf = new Map<number, number>()
  let hullSeq = 0
  for (const g of groups) {
    const box = boxes.get(g.id)
    if (!box) continue
    // 상자(원 + 이름표) 넓이를 언급 많은 순으로 더해 구역 넓이의 PACK 배율 안에 드는 만큼만 보인다
    const area = Math.max(0, box.w - 16) * Math.max(0, box.h - TITLE_H - CHIP_H)
    const shown: Placed[] = []
    let used = 0
    for (const n of g.nodes) {
      const p = place(n, measure)
      used += 2 * halfW(p) * (topOf(p) + bottomOf(p)) * PACK
      if (shown.length > 0 && (used > area || shown.length >= MAX_PER_ZONE)) break
      shown.push(p)
    }
    const innerOf = (): GraphEdge[] => {
      const ids = new Set(shown.map((p) => p.node.id))
      return data.edges.filter((e) => ids.has(e.source) && ids.has(e.target))
    }
    let inner = innerOf()
    arrange(shown, inner, box, g.nodes.length > shown.length)
    // 넓이 계산은 어림이다: 배치하고도 겹침이 남으면 언급이 가장 적은 노드부터 접고 다시 놓는다
    for (let tries = 0; tries < MAX_DROP && shown.length > 1 && overlapping(shown); tries++) {
      shown.pop()
      inner = innerOf()
      arrange(shown, inner, box, true)
    }
    const hidden = g.nodes.length - shown.length
    for (const p of shown) placedById.set(p.node.id, p)
    const hulls = cliques(shown, inner).map((members) => {
      const seq = hullSeq++
      let x0 = Infinity
      let y0 = Infinity
      let x1 = -Infinity
      let y1 = -Infinity
      for (const p of members) {
        hullOf.set(p.node.id, seq)
        x0 = Math.min(x0, p.x - halfW(p))
        x1 = Math.max(x1, p.x + halfW(p))
        y0 = Math.min(y0, p.y - topOf(p))
        y1 = Math.max(y1, p.y + bottomOf(p))
      }
      return { x: x0 - 4, y: y0 - 4, w: x1 - x0 + 8, h: y1 - y0 + 8, count: members.length }
    })
    const meta = g.id === 'NONE' ? NO_TOPIC : topicOf(g.id)
    zones.push({ ...box, id: g.id, name: meta.name, color: meta.color, total: g.nodes.length, hidden, nodes: shown, hulls })
  }

  const zoneOf = new Map<number, ZoneId>()
  for (const z of zones) for (const p of z.nodes) zoneOf.set(p.node.id, z.id)
  const edges: PlacedEdge[] = []
  for (const e of data.edges) {
    const a = placedById.get(e.source)
    const b = placedById.get(e.target)
    if (!a || !b) continue
    const ha = hullOf.get(e.source)
    const cross = zoneOf.get(e.source) !== zoneOf.get(e.target)
    if (cross && e.count < MIN_CROSS_COUNT) continue
    edges.push({
      a,
      b,
      count: e.count,
      weight: e.weight,
      cross,
      inHull: ha !== undefined && ha === hullOf.get(e.target),
    })
  }
  edges.sort((x, y) => x.count - y.count)
  const labeled = zones.reduce((s, z) => s + z.nodes.length, 0)
  return { zones, edges, labeled, hidden: data.nodes.length - labeled }
}

export interface FocusNeighbor extends Placed {
  count: number
  weight: number
  /** 이름표 자리 */
  lx: number
  ly: number
  anchor: 'start' | 'middle' | 'end'
}

export interface FocusLayout {
  center: Placed
  ring: number
  neighbors: FocusNeighbor[]
  /** 이웃끼리의 연결 */
  cross: { a: FocusNeighbor; b: FocusNeighbor; count: number }[]
  /** 자리가 없어 그리지 않은 이웃 수 */
  hidden: number
}

export const FOCUS_MAX = 14
const FOCUS_FILL = 8

/** 가운데 엔티티와 그 이웃(함께 나온 횟수순, 최대 FOCUS_MAX)을 원형으로 놓는다. 가운데가 그래프에 없으면 null. */
export function layoutFocus(data: GraphOut, centerId: number, width: number, height: number, measure: Measure = estimateWidth): FocusLayout | null {
  const byId = new Map(data.nodes.map((n) => [n.id, n]))
  const c = byId.get(centerId)
  if (!c) return null
  const cx = width / 2
  const cy = height / 2
  const center: Placed = { ...place(c, measure), x: cx, y: cy, r: Math.max(26, nodeRadius(c.mentions) + 6) }

  const incident = data.edges
    .filter((e) => e.source === centerId || e.target === centerId)
    .map((e) => ({ other: byId.get(e.source === centerId ? e.target : e.source), count: e.count, weight: e.weight }))
    .filter((x): x is { other: GraphNode; count: number; weight: number } => x.other !== undefined)
    .sort((a, b) => b.count - a.count || b.weight - a.weight || a.other.id - b.other.id)
  // 여러 번 함께 나온 이웃을 먼저. 한 번뿐인 이웃은 자리가 남을 때 FOCUS_FILL 개까지만 채운다
  const strong = incident.filter((x) => x.count >= 2).slice(0, FOCUS_MAX)
  const shown = strong.length >= FOCUS_FILL ? strong : incident.slice(0, FOCUS_FILL)
  const ring = Math.max(120, Math.min(height / 2 - 78, width / 2 - 190))
  const n = shown.length
  const neighbors: FocusNeighbor[] = shown.map((s, i) => {
    const angle = -Math.PI / 3 + (i * 2 * Math.PI) / Math.max(n, 1)
    // 이웃이 많으면 한 칸씩 안쪽으로 당겨 이름표가 엇갈리게 한다
    const radius = n > 8 && i % 2 === 1 ? ring * 0.66 : ring
    const p = place(s.other, measure)
    const x = cx + Math.cos(angle) * radius
    const y = cy + Math.sin(angle) * radius
    const cos = Math.cos(angle)
    const side = cos > 0.35 ? 'start' : cos < -0.35 ? 'end' : 'middle'
    const lx = side === 'start' ? x + p.r + 8 : side === 'end' ? x - p.r - 8 : x
    const ly = side === 'middle' ? (Math.sin(angle) > 0 ? y + p.r + 18 : y - p.r - 24) : y - 2
    return { ...p, x, y, count: s.count, weight: s.weight, lx, ly, anchor: side }
  })
  const pos = new Map(neighbors.map((p) => [p.node.id, p]))
  const cross = data.edges
    .map((e) => ({ a: pos.get(e.source), b: pos.get(e.target), count: e.count }))
    .filter((x): x is { a: FocusNeighbor; b: FocusNeighbor; count: number } => x.a !== undefined && x.b !== undefined && x.count >= 2)
  return { center, ring, neighbors, cross, hidden: incident.length - shown.length }
}
