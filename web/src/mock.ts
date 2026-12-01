// 예시 데이터: 레포·모델·논문·수치는 모두 지어낸 것이다. API 가 없거나 비어 있을 때만 쓴다.
// 화면은 API 응답과 같은 모양(ItemOut 등)만 다루므로, 여기서 계약 모양으로 바꿔 내보낸다.
import { SOURCES, TOPIC_IDS } from './topics'
import type {
  EntityDetailOut,
  EntityKind,
  EntityOut,
  GraphEdge,
  GraphNode,
  GraphOut,
  ItemKind,
  ItemOut,
  LinkOut,
  MergeSuggestionOut,
  SourceId,
  SourceStat,
  StatsOut,
  SurgeOut,
  TopicId,
  TrendOut,
} from './types'

interface RawItem {
  id: string
  source: SourceId
  kind: ItemKind
  title: string
  lines: string[]
  entities: string[]
  labels: TopicId[]
  score: { novelty: number; substance: number; relevance: number }
  links: { source: SourceId; label: string }[]
  hoursAgo: number
}

const NOW = Date.now()
const ago = (h: number): string => new Date(NOW - h * 3_600_000).toISOString()

const RAW: RawItem[] = [
  {
    id: 'i1', source: 'github', kind: 'repo', hoursAgo: 3,
    title: 'loomwork — MCP 서버를 묶어 쓰는 멀티 에이전트 런타임, 하루 만에 스타 2.1k',
    lines: [
      '계획 담당 에이전트가 하위 작업을 나누고 MCP 서버의 도구 호출을 병렬로 실행한다.',
      '실패한 단계만 다시 도는 체크포인트 구조라 긴 작업에서 비용이 덜 든다.',
      '예제 저장소에 RAG 검색 에이전트와 코드 리뷰 에이전트가 들어 있다.',
      'Python SDK와 CLI를 같이 배포하고, 라이선스는 Apache-2.0이다.',
    ],
    entities: ['loomwork', 'MCP', 'Apache-2.0'],
    labels: ['AGENT', 'TOOL'],
    score: { novelty: 0.9, substance: 0.8, relevance: 0.95 },
    links: [{ source: 'github', label: '레포' }, { source: 'hn', label: 'HN 토론 312' }, { source: 'reddit', label: 'r/LocalLLaMA' }],
  },
  {
    id: 'i2', source: 'hf', kind: 'model', hoursAgo: 6,
    title: 'Halcyon-9B 오픈 웨이트 공개, 128k 컨텍스트에 도구 호출 튜닝',
    lines: [
      '9B 파라미터 모델로 가중치를 공개했고 128k 컨텍스트를 지원한다.',
      '공개 벤치마크에서 같은 크기 모델보다 도구 호출 정확도가 높다고 밝혔다.',
      '4비트 양자화 버전이 같이 올라와 단일 GPU 추론이 가능하다.',
      '라이선스에 상업 이용 조건이 붙어 있어 확인이 필요하다.',
    ],
    entities: ['Halcyon-9B'],
    labels: ['MODEL', 'SERVE'],
    score: { novelty: 0.8, substance: 0.7, relevance: 0.75 },
    links: [{ source: 'hf', label: '모델 카드' }, { source: 'blog', label: '발표 글' }],
  },
  {
    id: 'i3', source: 'arxiv', kind: 'paper', hoursAgo: 9,
    title: '검색 단계에서 리랭커를 빼도 되는가: 긴 컨텍스트 RAG 재평가',
    lines: [
      '긴 컨텍스트 모델에서는 청크를 많이 넣을수록 리랭커 효과가 줄어든다고 보고한다.',
      '임베딩 검색만으로 상위 50개를 넣은 경우가 리랭커 상위 10개와 비슷했다.',
      '다만 지연과 토큰 비용은 세 배 가까이 늘어 서빙 관점의 손익을 따로 봐야 한다.',
    ],
    entities: ['arXiv'],
    labels: ['RAG'],
    score: { novelty: 0.6, substance: 0.9, relevance: 0.9 },
    links: [{ source: 'arxiv', label: '논문' }, { source: 'hf', label: 'Daily Papers' }],
  },
  {
    id: 'i4', source: 'github', kind: 'release', hoursAgo: 12,
    title: 'swiftserve v0.9 릴리스: KV 캐시 공유로 처리량 1.6배',
    lines: [
      '요청 사이에 KV 캐시를 공유해 같은 프롬프트 접두어의 처리량을 높였다.',
      '양자화 커널을 새로 넣어 지연이 줄었고, 기존 설정 일부가 바뀌었다.',
      '릴리스 노트에 마이그레이션 가이드가 있다.',
    ],
    entities: ['swiftserve'],
    labels: ['SERVE', 'TOOL'],
    score: { novelty: 0.5, substance: 0.85, relevance: 0.7 },
    links: [{ source: 'github', label: '릴리스 노트' }],
  },
  {
    id: 'i5', source: 'blog', kind: 'post', hoursAgo: 15,
    title: '주요 연구소들, 에이전트 안전 평가 기준 초안 공동 발표',
    lines: [
      '자율 에이전트가 외부 도구 호출을 할 때 지켜야 할 안전 평가 기준 초안이다.',
      '규제 기관 의견 수렴을 거쳐 내년 상반기 확정을 목표로 한다.',
      '평가 항목에 프롬프트 인젝션 내성과 권한 분리가 들어 있다.',
    ],
    entities: [],
    labels: ['POLICY', 'AGENT'],
    score: { novelty: 0.7, substance: 0.5, relevance: 0.6 },
    links: [{ source: 'blog', label: '발표문' }, { source: 'hn', label: 'HN 토론 88' }],
  },
  {
    id: 'i6', source: 'reddit', kind: 'post', hoursAgo: 20,
    title: '실시간 영상 세그멘테이션을 노트북 GPU에서 돌린 후기',
    lines: [
      '경량 비전 모델로 영상 세그멘테이션을 초당 40프레임에 돌렸다는 후기다.',
      '검출 단계와 세그멘테이션 단계를 나누고 앞단만 양자화했다.',
      '코드는 공개됐지만 벤치마크 설정이 자세하지 않다.',
    ],
    entities: [],
    labels: ['CV', 'SERVE'],
    score: { novelty: 0.4, substance: 0.4, relevance: 0.5 },
    links: [{ source: 'reddit', label: '원문' }, { source: 'github', label: '코드' }],
  },
]


const MOCK_URL = '#mock'

export const MOCK_ITEMS: ItemOut[] = RAW.map((r, k) => {
  const id = k + 1
  const links: LinkOut[] = r.links
    .filter((l, j) => !(j === 0 && l.source === r.source))
    .map((l, j) => ({ item_id: 1000 + id * 10 + j, source: l.source, title: l.label, url: MOCK_URL }))
  const { novelty, substance, relevance } = r.score
  return {
    id,
    source: r.source,
    kind: r.kind,
    title: r.title,
    url: MOCK_URL,
    published_at: ago(r.hoursAgo),
    collected_at: ago(Math.max(0, r.hoursAgo - 0.5)),
    summary_ko: r.lines,
    labels: r.labels,
    entities: r.entities,
    score: { novelty, substance, relevance, overall: (novelty + substance + relevance) / 3 },
    metrics: {},
    cluster_id: id,
    links,
    status: 'indexed',
    off_topic: false,
    evidence: [],
    rejected: [],
  }
})

const RAW_SURGES: { name: string; kind: ItemKind; delta: number; total: number; metric: string; item?: number }[] = [
  { name: 'loomwork', kind: 'repo', delta: 2140, total: 2310, metric: 'stars', item: 1 },
  { name: 'Halcyon-9B', kind: 'model', delta: 18400, total: 18400, metric: 'downloads', item: 2 },
  { name: 'swiftserve', kind: 'repo', delta: 640, total: 21800, metric: 'stars', item: 4 },
  { name: 'tidyrag', kind: 'repo', delta: 410, total: 3900, metric: 'stars' },
  { name: 'pixelmint-seg', kind: 'repo', delta: 220, total: 1250, metric: 'stars' },
  { name: 'Corvid-1.5B', kind: 'model', delta: 5200, total: 41000, metric: 'downloads' },
  { name: 'mcp-shelf', kind: 'repo', delta: 180, total: 760, metric: 'stars' },
]

export const MOCK_SURGES: SurgeOut[] = RAW_SURGES.map((s) => ({
  entity_key: `${s.kind}:${s.name.toLowerCase()}`,
  name: s.name,
  kind: s.kind,
  metric: s.metric,
  delta: s.delta,
  total: s.total,
  item_id: s.item ?? null,
}))

// 최근 14일 주제별 언급 수
const RAW_TREND: Record<TopicId, number[]> = {
  AGENT: [12, 14, 13, 17, 19, 18, 22, 21, 25, 27, 26, 31, 34, 38],
  RAG: [15, 14, 16, 15, 17, 16, 15, 18, 17, 16, 18, 19, 18, 20],
  MODEL: [10, 22, 12, 11, 13, 25, 12, 10, 14, 28, 13, 12, 15, 24],
  SERVE: [6, 7, 7, 8, 9, 9, 10, 11, 10, 12, 13, 13, 14, 15],
  CV: [8, 7, 8, 6, 7, 8, 7, 6, 7, 7, 6, 8, 7, 7],
  POLICY: [3, 4, 3, 5, 4, 6, 5, 4, 7, 5, 6, 9, 8, 10],
  TOOL: [9, 10, 11, 10, 12, 11, 13, 12, 14, 13, 15, 14, 16, 17],
}

export const MOCK_TREND: TrendOut = {
  days: Array.from({ length: 14 }, (_, i) => new Date(NOW - (13 - i) * 86_400_000).toISOString().slice(0, 10)),
  series: Object.fromEntries(TOPIC_IDS.map((t) => [t, RAW_TREND[t]])),
}

export const MOCK_SOURCES: SourceStat[] = SOURCES.map((s, k) => ({
  id: s.id,
  items_24h: MOCK_ITEMS.filter((i) => i.source === s.id).length * 7 + k,
  last_collected_at: ago(0.2 + k * 0.4),
}))

export const MOCK_STATS: StatsOut = {
  items_total: 1284,
  items_24h: MOCK_SOURCES.reduce((a, s) => a + s.items_24h, 0),
  enriched: 1240,
  pending: 38,
  failed: 6,
  notable_24h: MOCK_ITEMS.filter((i) => (i.score?.overall ?? 0) >= 0.7).length,
  notable_threshold: 0.7,
  off_topic: 0,
  llm_enabled: false,
  collect_interval_min: 15,
  model_bulk: '',
  prompt_version: '—',
}

// ── 지식그래프 예시: 이름·관계·수치는 모두 지어낸 것이다. id 는 실데이터와 겹치지 않게 9001부터. ──

type T = Partial<Record<TopicId, number>>
// [이름, 종류, 30일 언급 수, 주제 분포, 48시간 안 첫 등장, 24시간 증가량, 최근 7일에도 언급]
type RawNode = [string, EntityKind, number, T, boolean, number | null, boolean]

const RAW_NODES: RawNode[] = [
  ['loomwork', 'repo', 24, { AGENT: 14, TOOL: 6, RAG: 2 }, true, 2140, true],
  ['LoomWork Runtime', 'unknown', 3, { AGENT: 3 }, true, null, true],
  ['MCP', 'unknown', 31, { AGENT: 18, TOOL: 10 }, false, null, true],
  ['mcp-shelf', 'repo', 6, { TOOL: 4, AGENT: 2 }, false, 180, true],
  ['Halcyon-9B', 'model', 19, { MODEL: 12, SERVE: 5 }, true, 18400, true],
  ['Halcyon 9B Instruct', 'model', 4, { MODEL: 4 }, true, null, true],
  ['Corvid-1.5B', 'model', 11, { MODEL: 7, SERVE: 3 }, false, 5200, true],
  ['swiftserve', 'repo', 17, { SERVE: 13, TOOL: 3 }, false, 640, true],
  ['kvpool', 'repo', 7, { SERVE: 7 }, false, 95, true],
  ['quantlet', 'repo', 9, { SERVE: 6, MODEL: 2 }, false, 120, false],
  ['tidyrag', 'repo', 13, { RAG: 11, TOOL: 2 }, false, 410, true],
  ['shardsearch', 'repo', 8, { RAG: 7 }, false, 60, false],
  ['Rerank-Lite', 'model', 6, { RAG: 6 }, false, 900, true],
  ['Long-Context RAG Revisited', 'paper', 5, { RAG: 5 }, true, null, true],
  ['Embedding Drift in Production', 'paper', 3, { RAG: 3 }, false, null, false],
  ['pixelmint-seg', 'repo', 8, { CV: 7, SERVE: 1 }, false, 220, true],
  ['Glimmer-V', 'model', 10, { CV: 8, MODEL: 2 }, false, 3100, true],
  ['Framewise Distillation', 'paper', 4, { CV: 4 }, false, null, false],
  ['Agent Safety Eval Draft', 'paper', 9, { POLICY: 7, AGENT: 2 }, true, null, true],
  ['Open Weights Charter', 'unknown', 5, { POLICY: 5 }, false, null, false],
  ['Northwind Labs', 'unknown', 14, { MODEL: 6, POLICY: 4, AGENT: 4 }, false, null, true],
  ['Bluefin AI', 'unknown', 12, { MODEL: 7, SERVE: 3, CV: 2 }, false, null, true],
  ['taskweave', 'repo', 10, { AGENT: 8, TOOL: 2 }, false, 330, true],
  ['planbench', 'paper', 6, { AGENT: 6 }, false, null, false],
  ['toolsmith-cli', 'repo', 7, { TOOL: 7 }, true, 410, true],
  ['pyprobe', 'repo', 4, { TOOL: 4 }, false, 30, false],
  ['Apache-2.0', 'unknown', 8, { POLICY: 3, TOOL: 5 }, false, null, true],
  ['Mirth-34B', 'model', 9, { MODEL: 9 }, false, 1200, false],
  ['tokenferry', 'repo', 5, { SERVE: 4, TOOL: 1 }, true, 260, true],
  ['ChunkCraft', 'repo', 6, { RAG: 5, TOOL: 1 }, false, 140, true],
]

// [a, b, NPMI, 함께 나온 사건 수]
const RAW_EDGES: [string, string, number, number][] = [
  ['loomwork', 'MCP', 0.72, 9], ['loomwork', 'LoomWork Runtime', 0.81, 3], ['loomwork', 'taskweave', 0.41, 4],
  ['loomwork', 'Apache-2.0', 0.33, 3], ['loomwork', 'tidyrag', 0.22, 2], ['loomwork', 'Northwind Labs', 0.18, 2],
  ['MCP', 'mcp-shelf', 0.66, 5], ['MCP', 'taskweave', 0.48, 5], ['MCP', 'toolsmith-cli', 0.39, 3],
  ['MCP', 'Agent Safety Eval Draft', 0.27, 3], ['MCP', 'LoomWork Runtime', 0.35, 2], ['mcp-shelf', 'toolsmith-cli', 0.44, 2],
  ['Halcyon-9B', 'Halcyon 9B Instruct', 0.84, 4], ['Halcyon-9B', 'Bluefin AI', 0.62, 7], ['Halcyon-9B', 'quantlet', 0.37, 3],
  ['Halcyon-9B', 'swiftserve', 0.31, 4], ['Halcyon-9B', 'Corvid-1.5B', 0.24, 3], ['Halcyon-9B', 'MCP', 0.15, 2],
  ['Corvid-1.5B', 'Northwind Labs', 0.58, 5], ['Corvid-1.5B', 'quantlet', 0.42, 3], ['Corvid-1.5B', 'tokenferry', 0.29, 2],
  ['swiftserve', 'kvpool', 0.69, 5], ['swiftserve', 'quantlet', 0.46, 4], ['swiftserve', 'tokenferry', 0.38, 3],
  ['swiftserve', 'Mirth-34B', 0.26, 2], ['kvpool', 'tokenferry', 0.33, 2], ['tidyrag', 'shardsearch', 0.57, 4],
  ['tidyrag', 'Rerank-Lite', 0.61, 5], ['tidyrag', 'ChunkCraft', 0.49, 3], ['tidyrag', 'Long-Context RAG Revisited', 0.35, 2],
  ['Rerank-Lite', 'Long-Context RAG Revisited', 0.52, 3], ['shardsearch', 'Embedding Drift in Production', 0.44, 2],
  ['ChunkCraft', 'Embedding Drift in Production', 0.28, 2], ['Rerank-Lite', 'Bluefin AI', 0.21, 2],
  ['pixelmint-seg', 'Glimmer-V', 0.63, 4], ['pixelmint-seg', 'Framewise Distillation', 0.47, 2], ['Glimmer-V', 'Bluefin AI', 0.55, 5],
  ['Glimmer-V', 'Framewise Distillation', 0.39, 2], ['pixelmint-seg', 'quantlet', 0.19, 2],
  ['Agent Safety Eval Draft', 'Northwind Labs', 0.53, 4], ['Agent Safety Eval Draft', 'Open Weights Charter', 0.46, 3],
  ['Agent Safety Eval Draft', 'planbench', 0.31, 2], ['Open Weights Charter', 'Apache-2.0', 0.43, 3],
  ['Open Weights Charter', 'Mirth-34B', 0.34, 2], ['Northwind Labs', 'Mirth-34B', 0.64, 5], ['Northwind Labs', 'Bluefin AI', 0.12, 2],
  ['taskweave', 'planbench', 0.51, 3], ['taskweave', 'toolsmith-cli', 0.27, 2], ['toolsmith-cli', 'pyprobe', 0.48, 2],
  ['pyprobe', 'Apache-2.0', 0.22, 2], ['Mirth-34B', 'Halcyon-9B', 0.17, 2], ['tokenferry', 'toolsmith-cli', 0.2, 2],
]

const MOCK_ID0 = 9001
const mockIdOf = new Map(RAW_NODES.map((n, k) => [n[0], MOCK_ID0 + k]))
const idOf = (name: string): number => {
  const id = mockIdOf.get(name)
  if (id === undefined) throw new Error(`mock graph: unknown node ${name}`)
  return id
}

const ALL_NODES: (GraphNode & { recent: boolean })[] = RAW_NODES.map(([name, kind, mentions, topics, isNew, surge, recent], k) => ({
  id: MOCK_ID0 + k,
  name,
  kind,
  mentions,
  topics,
  is_new: isNew,
  surge,
  recent,
}))

const ALL_EDGES: GraphEdge[] = RAW_EDGES.map(([a, b, weight, count]) => ({ source: idOf(a), target: idOf(b), weight, count }))

export interface MockGraphFilter {
  days: number
  topic: TopicId | null
  kind: EntityKind | null
  minNpmi: number
}

/** /graph 와 같은 모양의 예시 그래프. 필터는 화면에서 흉내만 낸다. */
export function mockGraph(f: MockGraphFilter): GraphOut {
  const short = f.days <= 7
  const nodes: GraphNode[] = ALL_NODES.filter(
    (n) => (!short || n.recent) && (!f.kind || n.kind === f.kind) && (!f.topic || (n.topics[f.topic] ?? 0) > 0),
  ).map(({ recent: _recent, ...n }) => (short ? { ...n, mentions: Math.max(1, Math.round(n.mentions * 0.45)) } : n))
  const ids = new Set(nodes.map((n) => n.id))
  const edges = ALL_EDGES.filter((e) => e.weight >= f.minNpmi && ids.has(e.source) && ids.has(e.target)).map((e) =>
    short ? { ...e, count: Math.max(1, Math.round(e.count * 0.5)) } : e,
  )
  return { nodes, edges, days: f.days, total_entities: ALL_NODES.length }
}

const MOCK_ALIASES: Record<string, string[]> = {
  loomwork: ['loomwork', 'Loomwork', 'loom-work'],
  MCP: ['MCP', 'Model Context Protocol'],
  'Halcyon-9B': ['Halcyon-9B', 'halcyon 9b'],
  swiftserve: ['swiftserve', 'SwiftServe'],
  tidyrag: ['tidyrag', 'TidyRAG'],
}

function mockEntity(n: GraphNode, k: number): EntityOut {
  return {
    id: n.id,
    name: n.name,
    kind: n.kind,
    entity_key: n.kind === 'repo' ? `github:example/${n.name.toLowerCase()}` : n.kind === 'model' ? `hf:example/${n.name.toLowerCase()}` : null,
    aliases: MOCK_ALIASES[n.name] ?? [n.name],
    first_seen: ago(n.is_new ? 20 + (k % 5) * 4 : 24 * (4 + (k % 20))),
    last_seen: ago(1 + (k % 9)),
    mention_count: n.mentions,
  }
}

/** /entities/{id} 와 같은 모양의 예시 상세. */
export function mockEntityDetail(id: number): EntityDetailOut | null {
  const k = ALL_NODES.findIndex((n) => n.id === id)
  if (k < 0) return null
  const node = ALL_NODES[k]
  const neighbors = ALL_EDGES.filter((e) => e.source === id || e.target === id)
    .map((e) => {
      const other = ALL_NODES.find((n) => n.id === (e.source === id ? e.target : e.source))
      return other ? { entity: other, weight: e.weight, count: e.count } : null
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.weight - a.weight)
    .map(({ entity: { recent: _recent, ...entity }, weight, count }) => ({ entity, weight, count }))
  const fromItems: LinkOut[] = MOCK_ITEMS.filter((i) => i.entities.includes(node.name)).map((i) => ({
    item_id: i.id,
    source: i.source,
    title: i.title,
    url: MOCK_URL,
  }))
  const srcs: SourceId[] = ['github', 'hn', 'hf', 'arxiv', 'blog', 'reddit']
  const generated: LinkOut[] = neighbors.slice(0, 3).map((nb, j) => ({
    item_id: 2000 + id * 10 + j,
    source: srcs[(k + j) % srcs.length],
    title: `${node.name} · ${nb.entity.name} 함께 언급된 예시 항목`,
    url: MOCK_URL,
  }))
  const { recent: _recent, ...plain } = node
  return { entity: mockEntity(plain, k), items: [...fromItems, ...generated], neighbors }
}

/** /entities/merge-suggestions 예시 */
export const MOCK_MERGE_SUGGESTIONS: MergeSuggestionOut[] = (
  [
    ['loomwork', 'LoomWork Runtime', 0.95],
    ['Halcyon-9B', 'Halcyon 9B Instruct', 0.93],
  ] as const
).map(([a, b, similarity]) => {
  const ka = ALL_NODES.findIndex((n) => n.name === a)
  const kb = ALL_NODES.findIndex((n) => n.name === b)
  return { a: mockEntity(ALL_NODES[ka], ka), b: mockEntity(ALL_NODES[kb], kb), similarity }
})

/** 리더 → GRAPH 이동 때 이름으로 예시 노드 id 찾기 */
export const mockEntityIdByName = (name: string): number | null => {
  const low = name.trim().toLowerCase()
  return ALL_NODES.find((n) => n.name.toLowerCase() === low)?.id ?? null
}
