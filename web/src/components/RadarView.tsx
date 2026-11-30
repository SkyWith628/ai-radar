import type { RadarData } from '../hooks/useApi'
import type { FeedbackState } from '../hooks/useFeedback'
import type { useReader } from '../hooks/useReader'
import { rangeOf } from '../topics'
import { relTime } from '../time'
import type { Density, FeedbackKind, ItemOut, ListTab, RangeId, TopicId } from '../types'
import { ItemTable } from './ItemTable'
import { SourcesPanel, SurgePanel, TopicMixPanel } from './Panels'
import { Reader } from './Reader'

interface Props {
  data: RadarData
  reader: ReturnType<typeof useReader>
  playing: boolean
  onToggle: () => void
  reducedMotion: boolean
  focus: TopicId | null
  onFocus: (t: TopicId | null) => void
  q: string
  range: RangeId
  list: ListTab
  onList: (t: ListTab) => void
  density: Density
  onDensity: (d: Density) => void
  fb: (id: number) => FeedbackState
  onFeedback: (id: number, kind: FeedbackKind) => void
  onPick: (item: ItemOut) => void
  onPickId: (id: number) => void
  onEntity: (name: string) => void
  /** 가장 최근 파이프라인 이벤트 시각 */
  lastEventAt: string | null
  now: number
}

const WEEK = ['일', '월', '화', '수', '목', '금', '토']
const dateLabel = (t: number): string => {
  const d = new Date(t)
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${WEEK[d.getDay()]}`
}

interface Kpi {
  code: string
  value: number
  label: string
  note: string
  accent?: boolean
  tag?: string
}

export function RadarView(p: Props) {
  const { data, reader, focus, list } = p
  const { stats } = data
  const threshold = stats.notable_threshold
  const r = rangeOf(p.range)
  const cur = reader.cur

  const isNotable = (i: ItemOut) => (i.score?.overall ?? -1) >= threshold
  const notableItems = data.items.filter(isNotable)
  // 점수 내림차순으로 받으므로, 받은 것 중에 주목 아닌 항목이 있으면 주목 건수는 정확하다
  const notableExact = notableItems.length < data.items.length || data.items.length >= data.total
  const rows = list === 'notable' ? notableItems : list === 'all' ? data.items : (data.off?.items ?? [])
  const counts: Record<ListTab, string> = {
    notable: `${notableItems.length}${notableExact ? '' : '+'}`,
    all: data.total.toLocaleString(),
    off: (data.off?.total ?? stats.off_topic).toLocaleString(),
  }
  const total = list === 'notable' ? null : list === 'all' ? data.total : (data.off?.total ?? null)
  const footLabel = `${rows.length} ROWS · ${total !== null && total > rows.length ? `전체 ${total.toLocaleString()}건 중 상위 ${rows.length}` : 'SCORE DESC'}`
  const emptyText =
    data.mode === 'loading' || (list === 'off' && data.off === null)
      ? '불러오는 중…'
      : '이 조건에 맞는 항목이 없습니다'

  const activeSources = data.sources.filter((s) => s.items_24h > 0).length
  const kpis: Kpi[] = [
    { code: 'ITEMS', value: stats.items_24h, label: '수집', note: `24H · 소스 ${activeSources}곳 · 누적 ${stats.items_total.toLocaleString()}` },
    { code: 'NOTABLE', value: stats.notable_24h, label: '주목', note: `최근 7일 상위 15% · ${threshold.toFixed(2)} 이상`, accent: true, tag: 'REL' },
    { code: 'QUEUE', value: stats.pending, label: '보강 대기', note: `보강 완료 ${stats.enriched.toLocaleString()}${stats.failed ? ` · 실패 ${stats.failed}` : ''}` },
    { code: 'OFF-TOPIC', value: stats.off_topic, label: '주제 밖', note: '목록·그래프에서 제외됨' },
  ]

  return (
    <main className="radar">
      <div className="title-row">
        <h1>오늘의 시그널</h1>
        <span>
          {dateLabel(p.now)} · {r.name}
          {p.lastEventAt ? ` · 마지막 사이클 ${relTime(p.lastEventAt, p.now)}` : data.mode === 'mock' ? ' · 예시 데이터' : ''}
        </span>
      </div>

      <section className="panel kpis" aria-label="요약 지표">
        {kpis.map((k) => (
          <div key={k.code} className="kpi">
            <div className="kpi-top"><span>{k.code}</span>{k.tag && <span className="kpi-tag">{k.tag}</span>}</div>
            <div className="kpi-mid">
              <span className={`kpi-v ${k.accent ? 'acc' : ''}`}>{k.value.toLocaleString()}</span>
              <span className="kpi-l">{k.label}</span>
            </div>
            <div className="kpi-note">{k.note}</div>
          </div>
        ))}
      </section>

      <Reader
        cur={cur}
        live={reader.live}
        line={reader.line}
        lines={reader.lines}
        segs={reader.segs}
        playing={p.playing}
        onToggle={p.onToggle}
        onStep={reader.step}
        reducedMotion={p.reducedMotion}
        docKey={reader.docKey}
        focus={focus}
        onFocus={p.onFocus}
        totals={reader.totals}
        docVotes={reader.docVotes}
        curLineVotes={reader.curLineVotes}
        now={p.now}
        emptyText={data.mode === 'loading' ? '불러오는 중…' : p.q || focus ? '조건에 맞는 항목이 없다' : '아직 수집된 항목이 없다'}
        onEntity={p.onEntity}
      />

      <div className="radar-cols">
        <ItemTable
          items={rows}
          list={list}
          onList={p.onList}
          counts={counts}
          topic={focus}
          onTopic={p.onFocus}
          density={p.density}
          onDensity={p.onDensity}
          footLabel={footLabel}
          curId={cur?.id}
          now={p.now}
          mock={data.mode !== 'real'}
          fb={p.fb}
          onFeedback={p.onFeedback}
          onPick={p.onPick}
          notable={threshold}
          emptyText={emptyText}
        />
        <div className="radar-side">
          <SurgePanel surges={data.surges} onPick={p.onPickId} />
          <TopicMixPanel trend={data.trends} days={r.days} focus={focus} onFocus={p.onFocus} />
          <SourcesPanel sources={data.sources} />
        </div>
      </div>
    </main>
  )
}
