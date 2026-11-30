import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError, api } from '../api'
import { srcName } from '../topics'
import type { AskOut, LinkOut } from '../types'

interface Props {
  llmEnabled: boolean | null // null = 모름(예시 데이터 모드)
  /** RADAR 의 질문 칸에서 넘어온 질문. nonce 가 바뀌면 바로 묻는다. */
  incoming: { question: string; nonce: number } | null
}

type AskState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ok'; out: AskOut; question: string }
  | { kind: 'error'; title: string; body: string }

const DAYS = [1, 7, 30, 90]
const EXAMPLES = ['이번 주 에이전트 프레임워크 동향은?', '최근 공개된 오픈 웨이트 모델 중 눈여겨볼 것은?', '추론 서빙 최적화 관련 새 기법은?']

function explain(e: unknown): { title: string; body: string } {
  if (e instanceof ApiError) {
    if (e.status === 503)
      return {
        title: 'LLM 키가 설정되지 않았다',
        body: '질문 기능은 Claude API 를 쓴다. 백엔드 .env 에 ANTHROPIC_API_KEY · MODEL_BULK · MODEL_REPORT 를 넣고 API 서버를 다시 시작하면 켜진다.',
      }
    if (e.status === 0) return { title: 'API 미연결', body: '백엔드(포트 8000)가 떠 있는지 확인하라.' }
    if (e.status === 422) return { title: '질문 형식 오류', body: e.detail ?? '질문은 2~500자여야 한다.' }
    if (e.status === 429) return { title: '요청이 너무 많다', body: '잠시 뒤 다시 시도하라.' }
    return { title: `오류 (HTTP ${e.status})`, body: e.detail ?? '서버에서 답을 만들지 못했다.' }
  }
  return { title: '오류', body: e instanceof Error ? e.message : '알 수 없는 오류' }
}

/** 답변 본문의 [n] 을 출처 링크로 바꾼다. */
function withCitations(text: string, sources: LinkOut[]): ReactNode[] {
  const out: ReactNode[] = []
  const re = /\[(\d{1,3})\]/g
  let p = 0
  for (const m of text.matchAll(re)) {
    const n = Number(m[1])
    const src = sources[n - 1]
    if (m.index > p) out.push(text.slice(p, m.index))
    out.push(
      src ? (
        <a key={`${m.index}-${n}`} className="cite" href={src.url} target="_blank" rel="noopener noreferrer" title={src.title}>[{n}]</a>
      ) : (
        <span key={`${m.index}-${n}`} className="cite missing">[{n}]</span>
      ),
    )
    p = m.index + m[0].length
  }
  if (p < text.length) out.push(text.slice(p))
  return out
}

export function AskView({ llmEnabled, incoming }: Props) {
  const [question, setQuestion] = useState('')
  const [days, setDays] = useState(7)
  const [state, setState] = useState<AskState>({ kind: 'idle' })
  const ctrl = useRef<AbortController | null>(null)

  const run = useCallback(async (q: string, d: number) => {
    const text = q.trim()
    if (text.length < 2) {
      setState({ kind: 'error', title: '질문이 너무 짧다', body: '두 글자 이상 입력하라.' })
      return
    }
    ctrl.current?.abort()
    const c = new AbortController()
    ctrl.current = c
    setState({ kind: 'loading' })
    try {
      const out = await api.ask({ question: text.slice(0, 500), days: d }, c.signal)
      if (!c.signal.aborted) setState({ kind: 'ok', out, question: text })
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      setState({ kind: 'error', ...explain(e) })
    }
  }, [])

  const lastNonce = useRef<number | null>(null)
  useEffect(() => {
    if (!incoming || incoming.nonce === lastNonce.current) return
    lastNonce.current = incoming.nonce
    setQuestion(incoming.question)
    void run(incoming.question, days)
  }, [incoming, run, days])

  useEffect(() => () => ctrl.current?.abort(), [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(question, days)
  }

  return (
    <div className="view ask-view">
      <section className="panel ask">
        <h2>질문하기 <span>RAG · 최근 {days}일 수집 항목 근거</span></h2>
        <form onSubmit={submit} className="askform">
          <textarea
            value={question}
            maxLength={500}
            rows={3}
            placeholder="이번 주 에이전트 프레임워크 동향은?"
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void run(question, days)
            }}
          />
          <div className="askbar">
            <label className="lbl" htmlFor="ask-days">기간</label>
            <select id="ask-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {DAYS.map((d) => <option key={d} value={d}>{d}일</option>)}
            </select>
            <span className="num faint">{question.length}/500</span>
            <button type="submit" className="primary" disabled={state.kind === 'loading'}>
              {state.kind === 'loading' ? '답을 만드는 중…' : '묻기'}
            </button>
          </div>
        </form>
        {llmEnabled === false && (
          <div className="hint warn">서버가 LLM 꺼짐 상태로 보고한다. 질문하면 503 이 돌아올 수 있다.</div>
        )}
        <div className="examples">
          {EXAMPLES.map((q) => (
            <button key={q} type="button" className="mini" onClick={() => { setQuestion(q); void run(q, days) }}>{q}</button>
          ))}
        </div>
      </section>

      {state.kind === 'loading' && <section className="panel"><div className="empty">검색하고 요약하는 중…</div></section>}
      {state.kind === 'error' && (
        <section className="panel err-panel" role="alert">
          <h2>{state.title}</h2>
          <p>{state.body}</p>
        </section>
      )}
      {state.kind === 'ok' && (
        <section className="panel answer">
          <h2>답변 <span>출처 {state.out.sources.length}개</span></h2>
          <div className="q-echo">Q. {state.question}</div>
          <div className="atext">
            {state.out.answer.split(/\n{2,}/).map((para, k) => <p key={k}>{withCitations(para, state.out.sources)}</p>)}
          </div>
          {state.out.sources.length > 0 && (
            <ol className="srclist">
              {state.out.sources.map((s, k) => (
                <li key={`${s.item_id}-${k}`}>
                  <span className="num">[{k + 1}]</span> <span className="chip">{srcName(s.source)}</span>{' '}
                  <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </div>
  )
}
