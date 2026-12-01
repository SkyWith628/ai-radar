// 게시한 쇼츠의 조회수 기록(편집기)과 형식 비교(STUDIO 왼쪽). 조회수는 YouTube Studio 에서 보고 적는다.
import { useCallback, useEffect, useId, useState } from 'react'
import { api } from '../api'
import { errText } from '../studio'
import { shortAgo } from '../time'
import type { CompareOut, ShortOut, ViewCheckpoint, ViewSnapshotOut } from '../types'
import { Msg, SPanel } from './StudioParts'

const CHECKPOINTS: [ViewCheckpoint, string][] = [['d1', '1일'], ['d2', '2일'], ['d7', '7일']]
const FORMAT_LABEL = { signal1: '시그널 1', signal3: '시그널 3' } as const
const nf = new Intl.NumberFormat('ko-KR')
const num = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : nf.format(Math.round(v)))

type M = { tone: 'ok' | 'bad'; text: string } | null

/** 편집기: 게시한 쇼츠의 누적 조회수를 적는다. 게시 후 1·2·7일 무렵에 한 번씩 적으면 비교된다. */
export function ViewsPanel({ short, onChanged }: { short: ShortOut; onChanged?: () => void }) {
  const fid = useId()
  const [rows, setRows] = useState<ViewSnapshotOut[] | null>(null)
  const [views, setViews] = useState('')
  const [likes, setLikes] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<M>(null)
  const published = short.status === 'published'

  useEffect(() => {
    if (!published) return
    const ac = new AbortController()
    api.shortViews(short.id, ac.signal).then(setRows, (e: unknown) => {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setMsg({ tone: 'bad', text: errText(e, '조회수 불러오기') })
    })
    return () => ac.abort()
  }, [short.id, published])

  if (!published) return null
  const v = Number(views)
  const l = likes.trim() === '' ? null : Number(likes)
  const valid = views.trim() !== '' && Number.isInteger(v) && v >= 0 && (l === null || (Number.isInteger(l) && l >= 0))
  const save = async () => {
    setBusy(true)
    setMsg(null)
    try {
      setRows(await api.addShortViews(short.id, { views: v, likes: l }))
      setViews('')
      setLikes('')
      setMsg({ tone: 'ok', text: '조회수를 적었다' })
      onChanged?.()
    } catch (e) {
      setMsg({ tone: 'bad', text: errText(e, '조회수 기록') })
    } finally {
      setBusy(false)
    }
  }
  const last = rows && rows.length ? rows[rows.length - 1] : null
  return (
    <SPanel id="st-views" title="VIEWS · 조회수" meta={last ? `${num(last.views)}회` : '—'} className="st-views">
      <p className="hint st-hint">YouTube Studio 의 누적 조회수를 게시 후 1·2·7일 무렵에 적는다. 같은 나이끼리 형식을 비교한다.</p>
      <div className="views-form">
        <div className="field">
          <label htmlFor={`${fid}-v`}>조회수</label>
          <input id={`${fid}-v`} inputMode="numeric" value={views} onChange={(e) => setViews(e.target.value.replace(/[^0-9]/g, ''))} />
        </div>
        <div className="field">
          <label htmlFor={`${fid}-l`}>좋아요(선택)</label>
          <input id={`${fid}-l`} inputMode="numeric" value={likes} onChange={(e) => setLikes(e.target.value.replace(/[^0-9]/g, ''))} />
        </div>
        <button type="button" className="btn pri" disabled={!valid || busy} onClick={() => void save()}>
          {busy ? '적는 중…' : '지금 값 적기'}
        </button>
      </div>
      {rows && rows.length > 0 && (
        <table className="views-table">
          <thead>
            <tr><th scope="col">게시 후</th><th scope="col">조회수</th><th scope="col">좋아요</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.checked_at}>
                <td className="mono">{r.age_days.toFixed(1)}일</td>
                <td className="mono num">{num(r.views)}</td>
                <td className="mono num">{num(r.likes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Msg m={msg} />
    </SPanel>
  )
}

/** STUDIO 왼쪽: 형식별 같은 나이 조회수 중앙값 + 편마다 값 */
export function ComparePanel({ rev, onOpen }: { rev: number; onOpen: (id: number) => void }) {
  const [data, setData] = useState<CompareOut | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback((signal?: AbortSignal) => {
    api.shortCompare(signal).then((d) => { setData(d); setErr(null) }, (e: unknown) => {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setErr(e)
    })
  }, [])
  useEffect(() => {
    const ac = new AbortController()
    load(ac.signal)
    return () => ac.abort()
  }, [load, rev])

  return (
    <SPanel id="st-compare" title="COMPARE · 형식 비교" meta={data ? `${data.rows.length}편 게시` : '—'} className="st-compare">
      {err !== null && <div className="empty" role="alert">{errText(err, '비교 불러오기')}</div>}
      {data && data.rows.length === 0 && <div className="empty">아직 게시한 쇼츠가 없다. 게시하고 조회수를 적으면 여기서 비교된다.</div>}
      {data && data.rows.length > 0 && (
        <>
          <table className="views-table">
            <caption className="faint">게시 후 같은 나이 조회수 중앙값</caption>
            <thead>
              <tr>
                <th scope="col">형식</th>
                <th scope="col">편</th>
                {CHECKPOINTS.map(([k, l]) => <th key={k} scope="col">{l}</th>)}
              </tr>
            </thead>
            <tbody>
              {data.formats.map((f) => (
                <tr key={f.format}>
                  <th scope="row">{FORMAT_LABEL[f.format]}</th>
                  <td className="mono num">{f.count}</td>
                  {CHECKPOINTS.map(([k]) => <td key={k} className="mono num">{num(f.median_at[k])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="compare-rows">
            {data.rows.map((r) => (
              <li key={r.short_id}>
                <button type="button" className="kitem" onClick={() => onOpen(r.short_id)}>
                  <span className="mono faint">#{r.short_id} · {FORMAT_LABEL[r.format]} · {shortAgo(r.published_at)}</span>
                  <span className="kt">{r.title ?? `쇼츠 ${r.short_id}`}</span>
                  <span className="mono faint">
                    {CHECKPOINTS.map(([k, l]) => `${l} ${num(r.views_at[k])}`).join(' · ')} · 최근 {num(r.latest_views)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {data && <p className="faint">{data.note}</p>}
    </SPanel>
  )
}
