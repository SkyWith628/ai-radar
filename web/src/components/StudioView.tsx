// STUDIO 탭(쇼츠 0단계): 왼쪽은 후보·쇼츠 목록, 가운데는 고른 쇼츠의 편집기.
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import type { UrlState } from '../hooks/useUrlState'
import { SHORT_STATUSES, STATUS_LABEL, errText, isOffline } from '../studio'
import { SRC_SHORT, topicOf } from '../topics'
import type { CandidateOut, ShortFormat, ShortOut } from '../types'
import { ShortEditor } from './ShortEditor'
import { ComparePanel } from './ShortViews'
import { Msg, SPanel } from './StudioParts'

const MAX_PICK = 3

interface Props {
  url: UrlState
  setUrl: (patch: Partial<UrlState>, push?: boolean) => void
}

type Load<T> = { state: 'loading' } | { state: 'ok'; data: T } | { state: 'error'; err: unknown }

export function StudioView({ url, setUrl }: Props) {
  const [rev, setRev] = useState(0)
  const bump = useCallback(() => setRev((r) => r + 1), [])
  const [cands, setCands] = useState<Load<CandidateOut[]>>({ state: 'loading' })
  const [shorts, setShorts] = useState<Load<ShortOut[]>>({ state: 'loading' })

  useEffect(() => {
    const ac = new AbortController()
    const fail = (set: (l: Load<never>) => void) => (e: unknown) => {
      if (e instanceof DOMException && e.name === 'AbortError') return
      set({ state: 'error', err: e })
    }
    api.shortCandidates(5, ac.signal).then((d) => setCands({ state: 'ok', data: d }), fail(setCands))
    api.shorts(null, ac.signal).then((d) => setShorts({ state: 'ok', data: d }), fail(setShorts))
    return () => ac.abort()
  }, [rev])

  const open = useCallback((id: number) => setUrl({ short: id }, true), [setUrl])
  const offline = cands.state === 'error' && shorts.state === 'error' && isOffline(cands.err) && isOffline(shorts.err)

  if (offline) {
    return (
      <main className="studio">
        <StudioTitle />
        <section className="panel st-offline" role="alert">
          <h2 className="ph">API 연결 필요</h2>
          <p>STUDIO 는 실데이터로만 동작한다(예시 데이터 없음). 백엔드를 켠 뒤 다시 시도한다.</p>
          <code className="mono">uv --directory backend run uvicorn ai_radar.api.main:app --port 8000</code>
          <div><button type="button" className="btn" onClick={bump}>다시 시도</button></div>
        </section>
      </main>
    )
  }

  return (
    <main className="studio">
      <StudioTitle />
      <div className="studio-cols">
        <aside className="studio-left" aria-label="쇼츠 후보와 목록">
          <Candidates load={cands} onCreated={(id) => { bump(); open(id) }} onRetry={bump} />
          <ShortList load={shorts} cur={url.short} onOpen={open} onRetry={bump} />
          <ComparePanel rev={rev} onOpen={open} />
        </aside>
        <div className="studio-main">
          {url.short !== null ? (
            <ShortEditor key={url.short} id={url.short} onChanged={bump} />
          ) : (
            <section className="panel st-editor-empty">
              <h2 className="ph">EDITOR · 편집기</h2>
              <p>왼쪽 후보에서 항목을 1~3개 골라 「쇼츠 만들기」를 누르거나, 쇼츠 목록에서 하나를 연다.</p>
              <ol className="flow">
                <li>후보 고르기</li>
                <li>LLM 대본 + 사실 확인</li>
                <li><b>사람이 검토하고 「내 생각」 한 줄 쓰기</b></li>
                <li><b>직접 녹음해 올리기</b></li>
                <li>렌더 명령 실행</li>
                <li><b>업로드 전 체크리스트</b></li>
                <li><b>YouTube 에 직접 올리고 주소 붙이기</b></li>
              </ol>
            </section>
          )}
        </div>
      </div>
    </main>
  )
}

function StudioTitle() {
  return (
    <div className="title-row">
      <h1>쇼츠 스튜디오</h1>
      <span>시그널 3(묶음 · 약 45초) · 시그널 1(한 건 + 실물 화면 · 약 35초) · 사람이 검토·녹음·업로드한다</span>
    </div>
  )
}

function Candidates({ load, onCreated, onRetry }: { load: Load<CandidateOut[]>; onCreated: (id: number) => void; onRetry: () => void }) {
  const [pick, setPick] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: 'bad'; text: string } | null>(null)
  const toggle = (id: number) => setPick((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX_PICK ? p : [...p, id]))
  const create = async (format: ShortFormat) => {
    setBusy(true)
    setMsg(null)
    try {
      const d = await api.createShort({ format, item_ids: pick })
      setPick([])
      onCreated(d.short.id)
    } catch (e) {
      setMsg({ tone: 'bad', text: errText(e, '쇼츠 만들기') })
    } finally {
      setBusy(false)
    }
  }
  return (
    <SPanel id="st-cands" title="CANDIDATES · 후보" meta={`${pick.length}/${MAX_PICK} 선택`} className="st-cands">
      {load.state === 'loading' && <div className="empty" aria-busy="true">후보 불러오는 중…</div>}
      {load.state === 'error' && (
        <div className="empty" role="alert">
          {errText(load.err, '후보 불러오기')} <button type="button" className="linkbtn" onClick={onRetry}>다시 시도</button>
        </div>
      )}
      {load.state === 'ok' && load.data.length === 0 && <div className="empty">지금은 후보가 없다(이미 쓴 항목·주제 밖은 빠진다)</div>}
      {load.state === 'ok' && load.data.length > 0 && (
        <ul className="cands">
          {load.data.map((c) => {
            const on = pick.includes(c.item.id)
            const full = !on && pick.length >= MAX_PICK
            const t = c.item.labels[0] ? topicOf(c.item.labels[0]) : null
            return (
              <li key={c.item.id} className={`cand ${on ? 'on' : ''}`}>
                <label>
                  <input type="checkbox" checked={on} disabled={full} onChange={() => toggle(c.item.id)} aria-describedby={`cand-r-${c.item.id}`} />
                  <span className="cand-body">
                    <span className="cand-meta">
                      {t && <span className="tk" style={{ color: t.color, borderColor: t.color }}>{t.id}</span>}
                      <span className="chip">{SRC_SHORT[c.item.source]}</span>
                      <span className="cand-score mono num" title="후보 점수(0~1)">{c.candidate_score.toFixed(2)}</span>
                    </span>
                    <span className="cand-title">{c.item.title}</span>
                    <span className="cand-reasons" id={`cand-r-${c.item.id}`}>
                      {c.reasons.map((r) => <span key={r} className="chip">{r}</span>)}
                    </span>
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      )}
      <div className="st-actions">
        <button type="button" className="btn pri" disabled={pick.length !== 1 || busy} onClick={() => void create('signal1')} title="항목 하나를 실물 화면과 함께 다룬다(인트로·마무리 없음)">
          {busy ? '만드는 중…' : '시그널 1 만들기'}
        </button>
        <button type="button" className="btn" disabled={pick.length === 0 || busy} onClick={() => void create('signal3')} title="고른 항목을 한 편에 묶는다">
          {`시그널 3 묶음${pick.length ? ` (${pick.length})` : ''}`}
        </button>
        {pick.length > 0 && <button type="button" className="btn" onClick={() => setPick([])}>선택 해제</button>}
      </div>
      <Msg m={msg} />
    </SPanel>
  )
}

function ShortList({ load, cur, onOpen, onRetry }: { load: Load<ShortOut[]>; cur: number | null; onOpen: (id: number) => void; onRetry: () => void }) {
  const list = load.state === 'ok' ? load.data : []
  return (
    <SPanel id="st-list" title="SHORTS · 쇼츠 목록" meta={load.state === 'ok' ? `${list.length}개` : '—'} className="st-list">
      {load.state === 'loading' && <div className="empty" aria-busy="true">불러오는 중…</div>}
      {load.state === 'error' && (
        <div className="empty" role="alert">
          {errText(load.err, '목록 불러오기')} <button type="button" className="linkbtn" onClick={onRetry}>다시 시도</button>
        </div>
      )}
      {load.state === 'ok' && list.length === 0 && <div className="empty">아직 만든 쇼츠가 없다</div>}
      {load.state === 'ok' && list.length > 0 && (
        <div className="kanban">
          {SHORT_STATUSES.map((s) => {
            const rows = list.filter((x) => x.status === s)
            return (
              <section key={s} className={`kcol ${rows.length ? '' : 'empty-col'}`} aria-label={`${STATUS_LABEL[s]} ${rows.length}개`}>
                <h3 className="kh">
                  <span>{STATUS_LABEL[s]}</span>
                  <span className="mono faint">{s.toUpperCase()} · {rows.length}</span>
                </h3>
                {rows.length > 0 && (
                  <ul>
                    {rows.map((x) => (
                      <li key={x.id}>
                        <button type="button" className={`kitem ${cur === x.id ? 'on' : ''}`} aria-current={cur === x.id ? 'true' : undefined} onClick={() => onOpen(x.id)}>
                          <span className="mono faint">#{x.id}</span>
                          <span className="kt">{x.title ?? `항목 ${x.item_ids.join(', ')}`}</span>
                          {!x.my_take && beforeReview(s) && <span className="chip wait">내 생각 없음</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )
          })}
        </div>
      )}
    </SPanel>
  )
}

/** 검토 전 단계: 여기서 내 생각을 써야 다음으로 간다 */
const beforeReview = (s: ShortOut['status']): boolean => s === 'approved' || s === 'scripted'
