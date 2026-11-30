import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { MOCK_ITEMS, MOCK_SOURCES, MOCK_STATS, MOCK_SURGES, MOCK_TREND } from '../mock'
import type { DataMode, ItemOut, SourceStat, StatsOut, SurgeOut, TopicId, TrendOut } from '../types'

export const REFRESH_MS = 60_000

export interface RadarData {
  mode: DataMode
  /** 마지막 요청이 성공했는가 (실데이터 모드에서 갱신 실패 시 false, 이전 데이터 유지) */
  apiOk: boolean | null
  items: ItemOut[]
  total: number
  surges: SurgeOut[]
  trends: TrendOut
  sources: SourceStat[]
  stats: StatsOut
  updatedAt: number | null
  /** 실데이터 모드에서 목록 밖 항목을 /items/{id} 로 가져와 보관한 것 */
  extra: Record<number, ItemOut>
}

interface Filters {
  topic: TopicId | null
  q: string
}

const mockItems = (f: Filters): ItemOut[] => {
  const q = f.q.trim().toLowerCase()
  return MOCK_ITEMS.filter(
    (i) =>
      (!f.topic || i.labels.includes(f.topic)) &&
      (!q || [i.title, ...i.summary_ko, ...i.entities].some((s) => s.toLowerCase().includes(q))),
  )
}

const mockData = (f: Filters, apiOk: boolean | null): RadarData => {
  const items = mockItems(f)
  return {
    mode: 'mock',
    apiOk,
    items,
    total: items.length,
    surges: MOCK_SURGES,
    trends: MOCK_TREND,
    sources: MOCK_SOURCES,
    stats: MOCK_STATS,
    updatedAt: null,
    extra: {},
  }
}

const settled = <T,>(r: PromiseSettledResult<T>): T | null => (r.status === 'fulfilled' ? r.value : null)

/**
 * 대시보드 데이터. API 가 닿지 않거나 항목이 0건이면 예시 데이터로 대체한다.
 * 한 화면에 예시·실데이터를 섞지 않는다: 모드가 real 이면 모든 패널이 API 값만 쓴다.
 */
export function useRadarData(filters: Filters) {
  const [data, setData] = useState<RadarData>(() => ({ ...mockData(filters, null), mode: 'loading' }))
  const modeRef = useRef<DataMode>('loading')
  const filtersRef = useRef(filters)
  const seq = useRef(0)

  const refresh = useCallback(async () => {
    const my = ++seq.current
    const f = filtersRef.current
    const filtered = Boolean(f.topic || f.q.trim())
    const [itemsR, surgesR, trendsR, sourcesR, statsR] = await Promise.allSettled([
      api.items({ topic: f.topic, q: f.q.trim() || null, limit: 100 }),
      api.surges(12),
      api.trends(14),
      api.sources(),
      api.stats(),
    ])
    if (my !== seq.current) return // 더 새 요청이 있다
    const page = settled(itemsR)
    const stats = settled(statsR)

    // 실데이터 판정: 항목이 있거나, 필터 때문에 0건일 뿐 DB 에는 항목이 있을 때
    const hasReal =
      page !== null &&
      (page.total > 0 || page.items.length > 0 || (filtered && ((stats?.items_total ?? 0) > 0 || modeRef.current === 'real')))

    if (hasReal) {
      modeRef.current = 'real'
      setData((prev) => ({
        mode: 'real',
        apiOk: true,
        items: page.items,
        total: page.total,
        surges: settled(surgesR) ?? (prev.mode === 'real' ? prev.surges : []),
        trends: settled(trendsR) ?? (prev.mode === 'real' ? prev.trends : { days: [], series: {} }),
        sources: settled(sourcesR) ?? (prev.mode === 'real' ? prev.sources : []),
        stats:
          stats ??
          (prev.mode === 'real'
            ? prev.stats
            : { items_total: page.total, items_24h: 0, enriched: 0, pending: 0, failed: 0, notable_24h: 0, notable_threshold: 0.7, llm_enabled: false }),
        updatedAt: Date.now(),
        extra: prev.mode === 'real' ? prev.extra : {},
      }))
      return
    }
    if (modeRef.current === 'real' && page === null) {
      // 실데이터를 보던 중 갱신만 실패: 이전 실데이터를 유지하고 연결 상태만 표시
      setData((prev) => ({ ...prev, apiOk: false }))
      return
    }
    modeRef.current = 'mock'
    setData(mockData(f, page !== null))
  }, [])

  // 필터가 바뀌면 바로, 그 뒤로는 주기적으로 갱신
  const { topic, q } = filters
  useEffect(() => {
    filtersRef.current = { topic, q }
    void refresh()
    const t = window.setInterval(() => void refresh(), REFRESH_MS)
    return () => window.clearInterval(t)
  }, [refresh, topic, q])

  /** 실데이터 모드에서 항목 하나를 확보한다(목록에 없으면 /items/{id}). */
  const ensureItem = useCallback(async (id: number): Promise<ItemOut | null> => {
    if (modeRef.current !== 'real') return null
    try {
      const it = await api.item(id)
      if (modeRef.current !== 'real') return null
      setData((prev) => (prev.mode === 'real' ? { ...prev, extra: { ...prev.extra, [id]: it } } : prev))
      return it
    } catch {
      return null
    }
  }, [])

  return { data, refresh, ensureItem }
}
