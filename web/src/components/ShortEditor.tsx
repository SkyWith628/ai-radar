// STUDIO 편집기: 쇼츠 하나를 선정 → 대본 → 검토(+내 생각) → 녹음 → 렌더 → 체크리스트 → 게시까지 끌고 간다.
// 사람이 하는 단계(검토·내 생각·녹음·체크리스트·업로드)가 이 화면의 핵심이다.
import { useCallback, useEffect, useId, useState } from 'react'
import { ApiError, api, voiceUrl } from '../api'
import {
  BEATS_MAX,
  DESCRIPTION_MAX,
  HOOK_MAX,
  MY_TAKE_MAX,
  ON_SCREEN_MAX,
  SAY_MAX,
  SHORT_STATUSES,
  STATUS_HINT,
  STATUS_LABEL,
  TARGET_MAX_S,
  TARGET_MIN_S,
  TITLE_MAX,
  checksFor,
  draftOf,
  draftProblems,
  errText,
  estSeconds,
  fmtSec,
  measureAudio,
  parseHashtags,
  qualityHints,
  refKey,
  renderCommand,
  sameDraft,
  spokenChars,
  statusIndex,
  tagText,
  toScriptIn,
  type Draft,
} from '../studio'
import { SRC_SHORT, topicOf } from '../topics'
import type { Beat, RenderProps, ShortDetailOut, ShortOut, ShortSource, ShortStatus, VisualOut } from '../types'
import { ShortPreview } from './ShortPreview'
import { CheckList, CopyButton, LengthMeter, Msg, SPanel } from './StudioParts'

type Area = 'status' | 'script' | 'take' | 'voice' | 'render' | 'ready' | 'publish'
type Note = { tone: 'ok' | 'bad' | 'info'; text: string }

interface Props {
  id: number
  /** 목록·후보를 새로 받게 알린다 */
  onChanged: () => void
}

const isDetail = (r: unknown): r is ShortDetailOut => typeof r === 'object' && r !== null && 'short' in r && 'sources' in r

export function ShortEditor({ id, onChanged }: Props) {
  const [detail, setDetail] = useState<ShortDetailOut | null>(null)
  const [loadErr, setLoadErr] = useState<unknown>(null)
  const [busy, setBusy] = useState<Area | 'generate' | 'check' | null>(null)
  const [notes, setNotes] = useState<Partial<Record<Area, Note | null>>>({})
  const note = useCallback((a: Area, n: Note | null) => setNotes((m) => ({ ...m, [a]: n })), [])

  const load = useCallback(
    async () => {
      try {
        const d = await api.short(id)
        setDetail(d)
        setLoadErr(null)
      } catch (e) {
        setLoadErr(e)
      }
    },
    [id],
  )
  useEffect(() => {
    const ac = new AbortController()
    api.short(id, ac.signal).then(
      (d) => {
        setDetail(d)
        setLoadErr(null)
      },
      (e: unknown) => {
        if (e instanceof DOMException && e.name === 'AbortError') return
        setLoadErr(e)
      },
    )
    return () => ac.abort()
  }, [id])

  /** 바꾸는 요청 하나: 결과가 상세면 그대로 쓰고, 아니면 다시 받는다 */
  const run = useCallback(
    async (area: Area, b: Area | 'generate' | 'check', what: string, fn: () => Promise<ShortDetailOut | ShortOut>, ok?: string): Promise<boolean> => {
      setBusy(b)
      note(area, null)
      try {
        const r = await fn()
        if (isDetail(r)) setDetail(r)
        else await load()
        onChanged()
        if (ok) note(area, { tone: 'ok', text: ok })
        return true
      } catch (e) {
        note(area, { tone: 'bad', text: errText(e, what) })
        return false
      } finally {
        setBusy(null)
      }
    },
    [load, note, onChanged],
  )

  // 대본 초안: 서버 버전이 바뀌면 새로 채운다
  const [draft, setDraft] = useState<Draft | null>(null)
  const [draftVer, setDraftVer] = useState<number | null>(null)
  const serverVer = detail?.script?.version ?? null
  if (detail && serverVer !== draftVer) {
    setDraftVer(serverVer)
    setDraft(detail.script ? draftOf(detail.script) : null)
  }
  const [sel, setSel] = useState<number | null>(null)
  // 실물 화면 목록이 바뀌면 미리보기를 다시 받는다(화면만 바뀌면 updated_at 이 그대로일 수 있다)
  const [visKey, setVisKey] = useState('')
  // 올리거나 지우면 서버가 렌더를 무효로 하고 상태를 내릴 수 있다: 상세와 목록을 다시 받는다
  const visChanged = useCallback(
    (key: string, mutated: boolean) => {
      setVisKey(key)
      if (!mutated) return
      void load()
      onChanged()
    },
    [load, onChanged],
  )

  if (!detail) {
    return (
      <section className="panel st-editor-empty" aria-busy={!loadErr}>
        {loadErr ? (
          <>
            <p role="alert">{errText(loadErr, '쇼츠 불러오기')}</p>
            <button type="button" className="btn" onClick={() => void load()}>다시 시도</button>
          </>
        ) : (
          <p>쇼츠 #{id} 불러오는 중…</p>
        )}
      </section>
    )
  }

  const { short, script, sources, blocking } = detail
  const dirty = !!(draft && script && !sameDraft(draft, draftOf(script)))
  const takeText = short.my_take ?? ''
  const chars = draft ? spokenChars(draft.hook, draft.beats, takeText) : 0
  const curIdx = statusIndex(short.status)
  const status = short.status

  const move = (to: ShortStatus) => void run('status', 'status', '상태 변경', () => api.patchShort(id, { status: to }), `${STATUS_LABEL[to]} 단계로 옮겼다`)

  return (
    <div className="st-editor">
      <div className="st-head">
        <h1>
          <span className="st-id mono">#{short.id}</span> {short.title ?? script?.title ?? '제목 없음'}
        </h1>
        <span className="faint">{short.format} · 항목 {short.item_ids.length}개 · 갱신 {new Date(short.updated_at).toLocaleString('ko-KR')}</span>
      </div>

      <Stepper status={status} blocking={blocking} busy={busy === 'status'} onMove={move} />
      <Msg m={notes.status} />

      <div className="st-grid">
        <div className="st-main">
          <ScriptPanel
            id={id}
            detail={detail}
            draft={draft}
            setDraft={setDraft}
            dirty={dirty}
            chars={chars}
            sel={sel}
            setSel={setSel}
            busy={busy}
            note={notes.script}
            onGenerate={() => {
              if (script && !window.confirm(dirty ? '저장하지 않은 편집이 사라집니다. 대본을 새로 생성할까요?' : '새 대본 버전을 생성할까요? (지금 버전은 기록에 남습니다)')) return
              void run('script', 'generate', '대본 생성', () => api.generateScript(id), '대본을 생성하고 사실 확인을 마쳤다')
            }}
            onSave={() => draft && void run('script', 'script', '대본 저장', () => api.saveScript(id, toScriptIn(draft)), '저장했다 · 숫자 대조를 다시 했다')}
            onCheck={() => void run('script', 'check', '다시 확인', () => api.checkScript(id), '숫자·근거 대조를 다시 했다')}
            onReset={() => script && setDraft(draftOf(script))}
          />
          <TakePanel short={short} busy={busy === 'take'} note={notes.take} onSave={(t) => run('take', 'take', '내 생각 저장', () => api.patchShort(id, { my_take: t }), '내 생각을 저장했다')} />
          {short.format === 'signal1' && <VisualsPanel key={id} id={id} onChanged={visChanged} />}
          <VoicePanel short={short} chars={chars} busy={busy === 'voice'} note={notes.voice} onUpload={(f, d) => run('voice', 'voice', '음성 업로드', () => api.uploadVoice(id, f, d), '음성을 올렸다')} />
        </div>
        <div className="st-side">
          <SourcesPanel sources={sources} beat={sel !== null && draft ? (draft.beats[sel] ?? null) : null} beatNo={sel} onToggleRef={(ref) => {
            if (sel === null || !draft) return
            setDraft({ ...draft, beats: draft.beats.map((b, i) => (i !== sel ? b : { ...b, source_refs: b.source_refs.includes(ref) ? b.source_refs.filter((r) => r !== ref) : [...b.source_refs, ref] })) })
          }} />
          <PreviewPanel short={short} scriptVer={script?.version ?? null} visKey={visKey} />
        </div>
      </div>

      <div className="st-grid3">
        <RenderPanel short={short} onRefresh={() => void run('render', 'render', '새로 고침', () => api.short(id), '상태를 새로 받았다')} busy={busy === 'render'} note={notes.render} />
        <ChecklistPanel
          key={`${short.id}:${status}`}
          short={short}
          busy={busy === 'ready'}
          note={notes.ready}
          onReady={(ai) => void run('ready', 'ready', '준비 완료', () => api.patchShort(id, { status: 'ready', ai_disclosed: ai }), '업로드 준비 완료')}
        />
        <UploadPanel short={short} title={script?.title ?? ''} description={script?.description ?? ''} hashtags={script?.hashtags ?? []} busy={busy === 'publish'} note={notes.publish}
          onPublish={(u) => void run('publish', 'publish', '게시 기록', () => api.patchShort(id, { published_url: u, status: 'published' }), '게시 완료로 기록했다')} />
      </div>
      {curIdx === SHORT_STATUSES.length - 1 && <p className="faint st-done">게시까지 끝났다. 뒤 단계로 되돌려 고칠 수도 있다.</p>}
    </div>
  )
}

// ── 상태 단계 ──

function Stepper({ status, blocking, busy, onMove }: { status: ShortStatus; blocking: string[]; busy: boolean; onMove: (s: ShortStatus) => void }) {
  const idx = statusIndex(status)
  const prev = idx > 0 ? SHORT_STATUSES[idx - 1] : null
  const next = idx < SHORT_STATUSES.length - 1 ? SHORT_STATUSES[idx + 1] : null
  // ready·published 는 아래 체크리스트·업로드 칸에서만 넘어간다(사람 확인을 건너뛰지 않게)
  const viaSection = next === 'ready' ? '업로드 전 체크리스트' : next === 'published' ? '업로드 도우미' : null
  return (
    <section className="panel st-stepper" aria-label="진행 단계">
      <ol className="steps">
        {SHORT_STATUSES.map((s, i) => (
          <li key={s} className={i < idx ? 'done' : i === idx ? 'cur' : 'todo'} aria-current={i === idx ? 'step' : undefined}>
            <span className="sn mono">{String(i + 1).padStart(2, '0')}</span>
            <span className="sl">{STATUS_LABEL[s]}</span>
            <span className="sc mono">{s.toUpperCase()}</span>
          </li>
        ))}
      </ol>
      <div className="step-foot">
        <div className="step-why">
          {next ? (
            <>
              <span className="lbl">NEXT</span> {STATUS_HINT[status]}
              {blocking.length > 0 ? (
                <ul className="blocking" aria-label="다음 단계로 못 가는 이유">
                  {blocking.map((b) => <li key={b}>{b}</li>)}
                </ul>
              ) : viaSection ? (
                <span className="faint"> · 아래 「{viaSection}」에서 진행</span>
              ) : (
                <span className="ok-t"> · 다음 단계로 갈 수 있다</span>
              )}
            </>
          ) : (
            <span><span className="lbl">DONE</span> 게시 완료</span>
          )}
        </div>
        <div className="step-btns">
          {prev && (
            <button type="button" className="btn" disabled={busy} onClick={() => onMove(prev)}>← {STATUS_LABEL[prev]}(으)로 되돌리기</button>
          )}
          {next && !viaSection && (
            <button type="button" className="btn pri" disabled={busy || blocking.length > 0} onClick={() => onMove(next)}>
              {busy ? '옮기는 중…' : `${STATUS_LABEL[next]} 단계로 →`}
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

// ── 원문 문장 ──

function SourcesPanel({ sources, beat, beatNo, onToggleRef }: { sources: ShortSource[]; beat: Beat | null; beatNo: number | null; onToggleRef: (ref: string) => void }) {
  const cited = new Set(beat?.source_refs ?? [])
  return (
    <SPanel id="st-sources" title="SOURCES · 원문" meta={beat && beatNo !== null ? `장면 ${beatNo + 1} 근거 ${cited.size}` : `${sources.length}개 항목`} className="st-sources">
      {beat ? (
        <p className="hint st-hint">장면 {beatNo !== null ? beatNo + 1 : ''}의 근거 문장이 밝게 보인다. 문장을 누르면 근거에 넣거나 뺀다(저장해야 반영).</p>
      ) : (
        <p className="hint st-hint">대본의 장면을 고르면 그 장면이 인용한 문장이 밝게 표시된다.</p>
      )}
      {sources.length === 0 && <div className="empty">원문이 없다</div>}
      {sources.map((s) => {
        const t = s.topic ? topicOf(s.topic) : null
        return (
          <article key={s.item_id} className="src-item">
            <div className="src-meta">
              {t && <span className="tk" style={{ color: t.color, borderColor: t.color }}>{t.id}</span>}
              <span className="chip">{SRC_SHORT[s.source]}</span>
              <span className="mono faint">#{s.item_id}</span>
              {s.score !== null && <span className="mono faint num">{s.score.toFixed(2)}</span>}
            </div>
            <a className="src-title" href={s.url} target="_blank" rel="noreferrer">{s.title}</a>
            <ol className="sents">
              {s.sentences.map((x) => {
                const ref = refKey(s.item_id, x.id)
                const on = cited.has(ref)
                return (
                  <li key={x.id} className={on ? 'on' : beat ? 'dim' : ''}>
                    {beat ? (
                      <button type="button" className="sent" aria-pressed={on} onClick={() => onToggleRef(ref)} title={on ? '근거에서 빼기' : '근거로 넣기'}>
                        <span className="sid mono">{x.id}</span>
                        <span>{x.text}</span>
                      </button>
                    ) : (
                      <span className="sent">
                        <span className="sid mono">{x.id}</span>
                        <span>{x.text}</span>
                      </span>
                    )}
                  </li>
                )
              })}
            </ol>
          </article>
        )
      })}
    </SPanel>
  )
}

// ── 대본 ──

interface ScriptProps {
  id: number
  detail: ShortDetailOut
  draft: Draft | null
  setDraft: (d: Draft) => void
  dirty: boolean
  chars: number
  sel: number | null
  setSel: (n: number | null) => void
  busy: Area | 'generate' | 'check' | null
  note: Note | null | undefined
  onGenerate: () => void
  onSave: () => void
  onCheck: () => void
  onReset: () => void
}

function ScriptPanel(p: ScriptProps) {
  const { detail, draft, dirty } = p
  const { script, sources } = detail
  const fid = useId()
  const generating = p.busy === 'generate'
  const problems = draft ? draftProblems(draft) : []
  const checks = script?.checks ?? []
  const failN = checks.filter((c) => c.status === 'fail').length
  const warnN = checks.filter((c) => c.status === 'warn').length
  const secs = estSeconds(p.chars)

  const setBeat = (i: number, patch: Partial<Beat>) => draft && p.setDraft({ ...draft, beats: draft.beats.map((b, k) => (k === i ? { ...b, ...patch } : b)) })
  const removeBeat = (i: number) => {
    if (!draft) return
    p.setDraft({ ...draft, beats: draft.beats.filter((_, k) => k !== i) })
    p.setSel(null)
  }
  const moveBeat = (i: number, d: -1 | 1) => {
    if (!draft) return
    const j = i + d
    if (j < 0 || j >= draft.beats.length) return
    const beats = [...draft.beats]
    ;[beats[i], beats[j]] = [beats[j], beats[i]]
    p.setDraft({ ...draft, beats })
    p.setSel(j)
  }
  const addBeat = () => {
    if (!draft || draft.beats.length >= BEATS_MAX) return
    p.setDraft({ ...draft, beats: [...draft.beats, { item_id: null, say: '', on_screen: '', source_refs: [] }] })
    p.setSel(draft.beats.length)
  }
  const sentenceText = (ref: string): string => {
    const [iid, sid] = ref.split(':')
    return sources.find((s) => String(s.item_id) === iid)?.sentences.find((x) => x.id === sid)?.text ?? '원문에 없는 문장'
  }

  const meta = script ? (
    <>
      v{script.version} · {script.edited ? <b className="warn-t">편집됨</b> : 'LLM 초안'}
      {script.model ? ` · ${script.model}` : ''}
      {dirty ? ' · 저장 안 됨' : ''}
    </>
  ) : '대본 없음'

  return (
    <SPanel id="st-script" title="SCRIPT · 대본" meta={meta} className="st-script">
      <div className="st-actions">
        <button type="button" className={`btn ${script ? '' : 'pri'}`} disabled={p.busy !== null} onClick={p.onGenerate} aria-describedby={`${fid}-gen`}>
          {generating ? '생성 중…' : script ? '대본 다시 생성' : '대본 생성'}
        </button>
        <span id={`${fid}-gen`} className="faint">LLM 이 원문 문장만 근거로 초안을 쓰고 숫자·근거를 대조한다</span>
      </div>
      {generating && (
        <div className="st-progress" role="status" aria-live="polite">
          <span className="bar"><i /></span>
          대본 생성 + 사실 확인 중… 수십 초 걸릴 수 있다
        </div>
      )}
      <Msg m={p.note} />

      {!script || !draft ? (
        <div className="empty pad">아직 대본이 없다. 「대본 생성」을 누르면 LLM 초안이 만들어지고, 그다음은 사람이 고친다.</div>
      ) : (
        <>
          <LengthMeter chars={p.chars} seconds={secs} voice={detail.short.voice_duration_s} />
          <p className="faint st-note">낭독 {`5.5자/초`} 기준(공백 제외, 훅 + 장면 + 내 생각). 목표 {TARGET_MIN_S}~{TARGET_MAX_S}초.</p>

          <div className="ck-sum" aria-label="사실 확인 요약">
            <span className="lbl">FACT CHECK</span>
            <span className={`ck ok`}>OK {checks.length - failN - warnN}</span>
            <span className={`ck warn`}>경고 {warnN}</span>
            <span className={`ck fail`}>실패 {failN}</span>
            {failN > 0 && <span className="bad-t">실패가 있으면 검토 단계로 못 간다 — 문장을 고치고 저장·다시 확인</span>}
          </div>

          <div className="field">
            <label htmlFor={`${fid}-hook`}>훅 <span className="faint">(첫 2초, 읽는 문장)</span></label>
            <div className="field-row">
              <input
                id={`${fid}-hook`}
                value={draft.hook}
                maxLength={HOOK_MAX}
                onFocus={() => p.setSel(null)}
                onChange={(e) => p.setDraft({ ...draft, hook: e.target.value })}
              />
              <span className="cnt num">{draft.hook.length}/{HOOK_MAX}</span>
            </div>
            <CheckList checks={checksFor(checks, -1)} stale={dirty} />
          </div>

          <ol className="beats" aria-label="장면">
            {draft.beats.map((b, i) => {
              const bid = `${fid}-b${i}`
              const isSel = p.sel === i
              return (
                <li key={i} className={`beat ${isSel ? 'sel' : ''}`} onFocusCapture={() => p.setSel(i)}>
                  <div className="beat-head">
                    <button type="button" className="beat-pick mono" aria-pressed={isSel} onClick={() => p.setSel(isSel ? null : i)} title="이 장면의 근거 문장 보기">
                      장면 {String(i + 1).padStart(2, '0')}
                    </button>
                    <label className="sr-only" htmlFor={`${bid}-item`}>장면 {i + 1} 항목</label>
                    <select id={`${bid}-item`} value={b.item_id ?? ''} onChange={(e) => setBeat(i, { item_id: e.target.value === '' ? null : Number(e.target.value) })}>
                      <option value="">항목 없음(훅·마무리)</option>
                      {sources.map((s) => (
                        <option key={s.item_id} value={s.item_id}>#{s.item_id} {s.title.slice(0, 40)}</option>
                      ))}
                    </select>
                    <span className="beat-tools">
                      <button type="button" className="ic-btn" aria-label={`장면 ${i + 1} 위로`} disabled={i === 0} onClick={() => moveBeat(i, -1)}>↑</button>
                      <button type="button" className="ic-btn" aria-label={`장면 ${i + 1} 아래로`} disabled={i === draft.beats.length - 1} onClick={() => moveBeat(i, 1)}>↓</button>
                      <button type="button" className="ic-btn" aria-label={`장면 ${i + 1} 지우기`} disabled={draft.beats.length <= 1} onClick={() => removeBeat(i)}>×</button>
                    </span>
                  </div>
                  <div className="field">
                    <label htmlFor={`${bid}-say`}>읽는 문장</label>
                    <textarea id={`${bid}-say`} rows={3} value={b.say} maxLength={SAY_MAX} onChange={(e) => setBeat(i, { say: e.target.value })} />
                    <span className="cnt num">{b.say.length}/{SAY_MAX} · 약 {fmtSec(estSeconds(b.say.replace(/\s+/g, '').length))}</span>
                  </div>
                  <div className="field">
                    <label htmlFor={`${bid}-os`}>화면 문구</label>
                    <div className="field-row">
                      <input id={`${bid}-os`} value={b.on_screen} maxLength={ON_SCREEN_MAX} onChange={(e) => setBeat(i, { on_screen: e.target.value })} />
                      <span className="cnt num">{b.on_screen.length}/{ON_SCREEN_MAX}</span>
                    </div>
                  </div>
                  <div className="refs" aria-label={`장면 ${i + 1} 근거`}>
                    <span className="lbl">근거</span>
                    {b.source_refs.length === 0 && <span className="warn-t">근거 문장 없음 — 오른쪽 원문에서 고른다</span>}
                    {b.source_refs.map((r) => (
                      <span key={r} className="ref-chip" title={sentenceText(r)}>
                        <span className="mono">{r}</span>
                        <button type="button" aria-label={`근거 ${r} 빼기`} onClick={() => setBeat(i, { source_refs: b.source_refs.filter((x) => x !== r) })}>×</button>
                      </span>
                    ))}
                  </div>
                  <CheckList checks={checksFor(checks, i)} stale={dirty} />
                </li>
              )
            })}
          </ol>
          <button type="button" className="btn" disabled={draft.beats.length >= BEATS_MAX} onClick={addBeat}>+ 장면 추가 <span className="faint">({draft.beats.length}/{BEATS_MAX})</span></button>

          <div className="field">
            <label htmlFor={`${fid}-title`}>YouTube 제목</label>
            <div className="field-row">
              <input id={`${fid}-title`} value={draft.title} maxLength={TITLE_MAX} onChange={(e) => p.setDraft({ ...draft, title: e.target.value })} />
              <span className="cnt num">{draft.title.length}/{TITLE_MAX}</span>
            </div>
          </div>
          <div className="field">
            <label htmlFor={`${fid}-desc`}>설명 <span className="faint">(출처 링크를 넣는다)</span></label>
            <textarea id={`${fid}-desc`} rows={5} value={draft.description} maxLength={DESCRIPTION_MAX} onChange={(e) => p.setDraft({ ...draft, description: e.target.value })} />
            <span className="cnt num">{draft.description.length}/{DESCRIPTION_MAX}</span>
          </div>
          <div className="field">
            <label htmlFor={`${fid}-tags`}>해시태그 <span className="faint">(공백·쉼표로 구분)</span></label>
            <input id={`${fid}-tags`} value={draft.hashtags} onChange={(e) => p.setDraft({ ...draft, hashtags: e.target.value })} />
            <div className="tags">{parseHashtags(draft.hashtags).map((t, k) => <span key={k} className="chip">{tagText(t)}</span>)}</div>
          </div>

          {problems.length > 0 && (
            <ul className="problems" aria-label="저장 전에 고칠 것">
              {problems.map((x) => <li key={x}>{x}</li>)}
            </ul>
          )}
          <div className="st-actions sticky">
            <button type="button" className="btn pri" disabled={!dirty || problems.length > 0 || p.busy !== null} onClick={p.onSave}>
              {p.busy === 'script' ? '저장 중…' : '저장'}
            </button>
            <button type="button" className="btn" disabled={!dirty || p.busy !== null} onClick={p.onReset}>편집 되돌리기</button>
            <button type="button" className="btn" disabled={dirty || p.busy !== null} onClick={p.onCheck} title={dirty ? '먼저 저장한다' : undefined}>
              {p.busy === 'check' ? '확인 중…' : '다시 확인'}
            </button>
            <span className="faint">{dirty ? '저장하면 새 버전이 되고 숫자 대조를 다시 한다' : '저장된 상태'}</span>
          </div>
        </>
      )}
    </SPanel>
  )
}

// ── 내 생각 ──

function TakePanel({ short, busy, note, onSave }: { short: ShortOut; busy: boolean; note: Note | null | undefined; onSave: (t: string) => Promise<boolean> }) {
  const fid = useId()
  const saved = short.my_take ?? ''
  const [text, setText] = useState(saved)
  const [base, setBase] = useState(saved)
  if (base !== saved) {
    setBase(saved)
    setText(saved)
  }
  const t = text.trim()
  const changed = t !== saved
  return (
    <SPanel id="st-take" title="MY TAKE · 내 생각" meta={saved ? '저장됨' : <span className="warn-t">필수</span>} className="st-take">
      <p className="st-explain" id={`${fid}-help`}>
        이 쇼츠에서 <b>AI 가 쓰지 않는 한 줄</b>이다. 세 소식을 보고 내가 실제로 느낀 점·판단을 직접 적는다.
        반복 생산된 AI 콘텐츠가 아니라 사람의 관점이 담긴 영상이 되게 하는 부분이라, 없으면 검토 단계로 넘어가지 않는다.
      </p>
      <label htmlFor={`${fid}-in`} className="sr-only">내 생각 (최대 {MY_TAKE_MAX}자)</label>
      <textarea
        id={`${fid}-in`}
        rows={2}
        value={text}
        maxLength={MY_TAKE_MAX}
        required
        aria-required="true"
        aria-describedby={`${fid}-help`}
        placeholder="예: 셋 다 '작게, 로컬에서'라는 같은 방향이라 흥미롭다"
        onChange={(e) => setText(e.target.value)}
      />
      <div className="st-actions">
        <span className="cnt num">{text.length}/{MY_TAKE_MAX}</span>
        <button type="button" className="btn pri" disabled={!t || !changed || busy} onClick={() => void onSave(t)}>{busy ? '저장 중…' : '내 생각 저장'}</button>
      </div>
      <Msg m={note} />
    </SPanel>
  )
}

// ── 녹음 ──

function VoicePanel({ short, chars, busy, note, onUpload }: { short: ShortOut; chars: number; busy: boolean; note: Note | null | undefined; onUpload: (f: File, d: number | null) => Promise<boolean> }) {
  const fid = useId()
  const [file, setFile] = useState<File | null>(null)
  const [dur, setDur] = useState<number | null>(null)
  const [measureErr, setMeasureErr] = useState<string | null>(null)
  const [inputKey, setInputKey] = useState(0)
  // 올릴 때마다 바뀌어 <audio> 가 새 파일을 받게 한다(updated_at 은 다른 수정에도 바뀌어 쓰지 않는다)
  const [uploads, setUploads] = useState(0)
  const pick = (f: File | null) => {
    setFile(f)
    setDur(null)
    setMeasureErr(null)
    if (!f) return
    measureAudio(f).then(setDur, (e: unknown) => setMeasureErr(e instanceof Error ? e.message : '길이를 잴 수 없다'))
  }
  const est = estSeconds(chars)
  const shownDur = dur ?? short.voice_duration_s
  const off = shownDur !== null && (shownDur < TARGET_MIN_S || shownDur > TARGET_MAX_S)
  return (
    <SPanel id="st-voice" title="VOICE · 녹음" meta={short.has_voice && short.voice_duration_s !== null ? fmtSec(short.voice_duration_s) : '없음'} className="st-voice">
      <p className="hint st-hint">대본을 직접 읽어 녹음한 파일을 올린다(m4a·mp3·wav 등). 길이는 브라우저에서 재서 같이 보낸다.</p>
      <div className="field">
        <label htmlFor={`${fid}-file`}>음성 파일</label>
        <input key={inputKey} id={`${fid}-file`} type="file" accept="audio/*" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
      </div>
      {file && (
        <p className="num" aria-live="polite">
          {file.name} · {(file.size / 1024 / 1024).toFixed(1)}MB · {dur !== null ? `길이 ${fmtSec(dur)}` : measureErr ? <span className="bad-t">{measureErr}</span> : '길이 재는 중…'}
          {dur !== null && chars > 0 && <span className="faint"> (대본 예상 {fmtSec(est)})</span>}
        </p>
      )}
      {off && <p className="warn-t">녹음 길이가 목표 {TARGET_MIN_S}~{TARGET_MAX_S}초 밖이다</p>}
      <div className="st-actions">
        <button
          type="button"
          className="btn pri"
          disabled={!file || busy || (dur === null && !measureErr)}
          onClick={() => {
            if (!file) return
            void onUpload(file, dur).then((ok) => {
              if (ok) {
                setFile(null)
                setDur(null)
                setInputKey((k) => k + 1)
                setUploads((n) => n + 1)
              }
            })
          }}
        >
          {busy ? '올리는 중…' : short.has_voice ? '음성 바꾸기' : '음성 올리기'}
        </button>
      </div>
      <Msg m={note} />
      {short.has_voice && (
        <div className="voice-play">
          <span className="lbl">저장된 음성 {short.voice_duration_s !== null ? `· ${fmtSec(short.voice_duration_s)}` : ''}</span>
          <audio controls preload="metadata" src={voiceUrl(short.id, `${short.voice_duration_s ?? 0}-${uploads}`)} aria-label="저장된 음성 듣기" />
        </div>
      )}
    </SPanel>
  )
}

// ── 실물 화면(signal1) ──

const MAX_VISUALS = 4

function VisualsPanel({ id, onChanged }: { id: number; onChanged: (key: string, mutated: boolean) => void }) {
  const fid = useId()
  const [list, setList] = useState<VisualOut[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<Note | null>(null)
  const [inputKey, setInputKey] = useState(0)
  const apply = useCallback(
    (v: VisualOut[], mutated = false) => {
      setList(v)
      onChanged(v.map((x) => x.name).join(','), mutated)
    },
    [onChanged],
  )
  useEffect(() => {
    const ac = new AbortController()
    api.visuals(id, ac.signal).then((v) => apply(v), (e: unknown) => {
      if (e instanceof DOMException && e.name === 'AbortError') return
      setMsg({ tone: 'bad', text: errText(e, '실물 화면 불러오기') })
    })
    return () => ac.abort()
  }, [id, apply])
  const act = async (what: string, fn: () => Promise<VisualOut[]>, ok: string) => {
    setBusy(true)
    setMsg(null)
    try {
      apply(await fn(), true)
      setMsg({ tone: 'ok', text: ok })
    } catch (e) {
      setMsg({ tone: 'bad', text: errText(e, what) })
    } finally {
      setBusy(false)
      setInputKey((k) => k + 1)
    }
  }
  const n = list?.length ?? 0
  return (
    <SPanel id="st-visuals" title="VISUALS · 실물 화면" meta={list ? `${n}/${MAX_VISUALS}` : '불러오는 중'} className="st-visuals">
      <p className="hint st-hint">
        레포 화면·데모·벤치마크 표처럼 대본이 말하는 것을 직접 보여 주는 캡처를 올린다(png·jpg·webp, 8MB 이하). 올린 순서대로 장면에 돌려 쓰고, 첫 장은 훅(0.8초 뒤)에도 나온다. 직접 찍은 화면이나 쓸 권리가 있는 이미지만 올린다.
      </p>
      <div className="field">
        <label htmlFor={`${fid}-file`}>이미지 파일</label>
        <input
          key={inputKey}
          id={`${fid}-file`}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={busy || n >= MAX_VISUALS}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void act('이미지 올리기', () => api.uploadVisual(id, f), '이미지를 올렸다')
          }}
        />
      </div>
      {list && n === 0 && <p className="warn-t">아직 없다. 없으면 글자와 숫자만으로 장면을 채운다.</p>}
      {list && n > 0 && (
        <ul className="visuals">
          {list.map((v, i) => (
            <li key={v.name}>
              <img src={v.url} alt={`실물 화면 ${i + 1}`} loading="lazy" />
              <span className="num">장면 {i + 1}</span>
              <button type="button" className="linkbtn" disabled={busy} onClick={() => void act('이미지 지우기', () => api.deleteVisual(id, v.name), '이미지를 지웠다')}>
                지우기
              </button>
            </li>
          ))}
        </ul>
      )}
      <Msg m={msg} />
    </SPanel>
  )
}

// ── 미리보기 ──

function PreviewPanel({ short, scriptVer, visKey }: { short: ShortOut; scriptVer: number | null; visKey: string }) {
  const [res, setRes] = useState<{ key: string; props: RenderProps | null; err: string | null } | null>(null)
  const [safe, setSafe] = useState(false)
  const ready = scriptVer !== null && !!short.my_take
  // 대본 버전·내 생각·음성(updated_at)이 바뀔 때만 다시 받는다
  const key = `${short.id}:${scriptVer}:${short.my_take}:${short.updated_at}:${visKey}`
  useEffect(() => {
    if (!ready) return
    const ac = new AbortController()
    api.shortProps(short.id, ac.signal).then(
      (p) => setRes({ key, props: p, err: null }),
      (e: unknown) => {
        if (e instanceof DOMException && e.name === 'AbortError') return
        const err = e instanceof ApiError && e.status === 409 ? `미리보기에 필요한 것이 빠졌다: ${e.detail ?? '대본·내 생각을 확인'}` : errText(e, '미리보기')
        setRes({ key, props: null, err })
      },
    )
    return () => ac.abort()
  }, [key, ready, short.id])
  const loading = ready && res?.key !== key
  const props = res?.props ?? null
  const err = !loading ? (res?.err ?? null) : null
  return (
    <SPanel id="st-preview" title="PREVIEW · 미리보기" meta={loading ? '불러오는 중' : props ? `${props.beats.length}장면 · ${fmtSec(props.duration_s)}` : '—'} className="st-preview">
      {!ready ? (
        <div className="empty pad">{scriptVer === null ? '대본을 먼저 생성한다.' : '「내 생각」을 저장하면 미리보기가 나온다.'}</div>
      ) : err ? (
        <p className="bad-t" role="alert">{err}</p>
      ) : (
        <>
          <div className="preview-box" aria-busy={loading}>
            <ShortPreview props={props} showSafeArea={safe} />
          </div>
          <label className="faint">
            <input type="checkbox" checked={safe} onChange={(e) => setSafe(e.target.checked)} /> 쇼츠 UI 안전 영역 보기
          </label>
          {props && <QualityHints hints={qualityHints(props)} />}
        </>
      )}
      {ready && !short.has_voice && <p className="faint">음성이 없으면 장면 시각을 글자 수로 어림한다.</p>}
    </SPanel>
  )
}

/** 품질 점검: 막지 않고 고칠 거리만 보여 준다. */
function QualityHints({ hints }: { hints: string[] }) {
  if (hints.length === 0) return <p className="ok-t">품질 점검: 걸리는 것 없음</p>
  return (
    <ul className="problems" aria-label="품질 점검">
      {hints.map((h) => (
        <li key={h}>{h}</li>
      ))}
    </ul>
  )
}

// ── 렌더 ──

function RenderPanel({ short, busy, note, onRefresh }: { short: ShortOut; busy: boolean; note: Note | null | undefined; onRefresh: () => void }) {
  const cmd = renderCommand(short.id)
  return (
    <SPanel id="st-render" title="RENDER · 렌더" meta={short.render_path ? '완료' : '—'} className="st-render">
      <p className="hint st-hint">레포 루트 터미널에서 실행한다. 음성이 있어야 한다(녹음 단계 이후).</p>
      <div className="cmd">
        <code className="mono">{cmd}</code>
        <CopyButton text={cmd} label="명령" />
      </div>
      <p className="faint">결과는 <code className="mono">~/ai-radar-shorts/renders/…</code> 에 저장되고, 끝나면 쇼츠가 자동으로 렌더 단계로 표시된다.</p>
      {short.render_path ? (
        <p className="ok-t">렌더 파일 <code className="mono path">{short.render_path}</code></p>
      ) : (
        <p className="faint">아직 렌더 파일이 없다.</p>
      )}
      <div className="st-actions">
        <button type="button" className="btn" disabled={busy} onClick={onRefresh}>{busy ? '받는 중…' : '렌더 후 상태 새로 고침'}</button>
      </div>
      <Msg m={note} />
    </SPanel>
  )
}

// ── 업로드 전 체크리스트 ──

const CHECKS: [string, string][] = [
  ['links', '출처 링크가 설명란에 있다'],
  ['license', '이미지·그림 라이선스를 확인했다'],
  ['advice', '투자 조언으로 읽힐 말이 없다'],
  ['facts', '사실 확인 경고(warn)를 모두 검토했다'],
]

function ChecklistPanel({ short, busy, note, onReady }: { short: ShortOut; busy: boolean; note: Note | null | undefined; onReady: (aiDisclosed: boolean) => void }) {
  const fid = useId()
  const done = short.status === 'ready' || short.status === 'published'
  const [voice, setVoice] = useState<'tts' | 'own' | null>(done ? (short.ai_disclosed ? 'tts' : 'own') : null)
  const [ticks, setTicks] = useState<Record<string, boolean>>(() => Object.fromEntries(CHECKS.map(([k]) => [k, done])))
  const all = voice !== null && CHECKS.every(([k]) => ticks[k])
  const canGo = short.status === 'rendered'
  return (
    <SPanel id="st-ready" title="CHECKLIST · 업로드 전" meta={done ? '완료' : `${CHECKS.filter(([k]) => ticks[k]).length + (voice ? 1 : 0)}/${CHECKS.length + 1}`} className="st-ready">
      <fieldset className="radio-set" disabled={done}>
        <legend>AI 사용 표시 결정</legend>
        <label>
          <input type="radio" name={`${fid}-ai`} checked={voice === 'tts'} onChange={() => setVoice('tts')} />
          TTS·합성 음성을 썼다 → <b>표시함</b>
        </label>
        <label>
          <input type="radio" name={`${fid}-ai`} checked={voice === 'own'} onChange={() => setVoice('own')} />
          본인 목소리로 녹음했다 → <b>해당 없음</b>
        </label>
        <p className="faint">YouTube 업로드 화면의 「변경되거나 합성된 콘텐츠」 항목을 이 결정대로 고른다.</p>
      </fieldset>
      <ul className="checks">
        {CHECKS.map(([k, label]) => (
          <li key={k}>
            <label>
              <input type="checkbox" disabled={done} checked={!!ticks[k]} onChange={(e) => setTicks((t) => ({ ...t, [k]: e.target.checked }))} />
              {label}
            </label>
          </li>
        ))}
      </ul>
      <div className="st-actions">
        <button type="button" className="btn pri" disabled={done || !all || !canGo || busy} onClick={() => voice && onReady(voice === 'tts')}>
          {busy ? '기록 중…' : done ? '준비 완료됨' : '준비 완료'}
        </button>
        {!done && !canGo && <span className="faint">렌더 단계에서 누를 수 있다 (지금: {STATUS_LABEL[short.status]})</span>}
        {done && <span className="faint">AI 표시: {short.ai_disclosed ? '표시함' : '해당 없음'}</span>}
      </div>
      <Msg m={note} />
    </SPanel>
  )
}

// ── 업로드 도우미 ──

function UploadPanel(p: { short: ShortOut; title: string; description: string; hashtags: string[]; busy: boolean; note: Note | null | undefined; onPublish: (url: string) => void }) {
  const fid = useId()
  const { short } = p
  const [url, setUrl] = useState(short.published_url ?? '')
  const tags = p.hashtags.map(tagText).join(' ')
  const valid = /^https?:\/\/\S+$/.test(url.trim())
  const canGo = short.status === 'ready'
  return (
    <SPanel id="st-publish" title="UPLOAD · 업로드 도우미" meta={short.published_url ? '게시됨' : '—'} className="st-publish">
      <p className="hint st-hint">YouTube Studio 에서 직접 올린다. 아래 값을 복사해 붙인다.</p>
      <div className="copy-row">
        <CopyButton text={p.title} label="제목" />
        <CopyButton text={p.description} label="설명" />
        <CopyButton text={tags} label="해시태그" />
      </div>
      <div className="field">
        <label htmlFor={`${fid}-url`}>게시한 영상 주소</label>
        <input id={`${fid}-url`} type="url" inputMode="url" placeholder="https://youtube.com/shorts/…" value={url} onChange={(e) => setUrl(e.target.value)} aria-invalid={url !== '' && !valid} />
      </div>
      <div className="st-actions">
        <button type="button" className="btn pri" disabled={!valid || !canGo || p.busy} onClick={() => p.onPublish(url.trim())}>
          {p.busy ? '기록 중…' : '게시 완료로 기록'}
        </button>
        {!canGo && short.status !== 'published' && <span className="faint">체크리스트를 끝낸 뒤(준비 단계) 기록할 수 있다</span>}
      </div>
      {short.published_url && (
        <p>
          <a className="linkbtn" href={short.published_url} target="_blank" rel="noreferrer">{short.published_url}</a>
        </p>
      )}
      <Msg m={p.note} />
    </SPanel>
  )
}
