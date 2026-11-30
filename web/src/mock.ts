// 예시 데이터: 레포·모델·논문·수치는 모두 지어낸 것이다. API 가 없거나 비어 있을 때만 쓴다.
// 화면은 API 응답과 같은 모양(ItemOut 등)만 다루므로, 여기서 계약 모양으로 바꿔 내보낸다.
import { SOURCES, TOPIC_IDS } from './topics'
import type { ItemKind, ItemOut, LinkOut, SourceId, SourceStat, StatsOut, SurgeOut, TopicId, TrendOut } from './types'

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
  llm_enabled: false,
}
