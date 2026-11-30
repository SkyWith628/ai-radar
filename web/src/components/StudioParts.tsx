// STUDIO 공용 조각: 패널 틀, 복사 버튼, 검사 배지, 길이 막대.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CHECK_KIND, CHECK_LABEL, TARGET_MAX_S, TARGET_MIN_S, copyText, fmtSec } from '../studio'
import type { Check } from '../types'

/** 머리 줄(mono uppercase) + 본문 */
export function SPanel({ id, title, meta, children, className = '' }: { id?: string; title: string; meta?: ReactNode; children: ReactNode; className?: string }) {
  const hid = id ? `${id}-h` : undefined
  return (
    <section id={id} className={`panel st-panel ${className}`} aria-labelledby={hid}>
      <div className="ph-row">
        <h2 className="ph" id={hid}>{title}</h2>
        {meta !== undefined && <span className="ph-meta">{meta}</span>}
      </div>
      <div className="st-body">{children}</div>
    </section>
  )
}

export function CopyButton({ text, label, className = 'btn' }: { text: string; label: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle')
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return (
    <button
      type="button"
      className={className}
      disabled={!text}
      aria-label={`${label} 복사`}
      onClick={() => {
        void copyText(text).then((ok) => {
          setState(ok ? 'ok' : 'fail')
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => setState('idle'), 1800)
        })
      }}
    >
      <span aria-live="polite">{state === 'ok' ? '복사됨' : state === 'fail' ? '복사 실패' : `${label} 복사`}</span>
    </button>
  )
}

export function CheckBadge({ c }: { c: Check }) {
  return (
    <span className={`ck ${c.status}`} title={c.detail}>
      {CHECK_KIND[c.kind]} {CHECK_LABEL[c.status]}
    </span>
  )
}

/** 검사 배지 + warn/fail 설명 */
export function CheckList({ checks, stale }: { checks: Check[]; stale: boolean }) {
  if (checks.length === 0) return null
  const notes = checks.filter((c) => c.status !== 'ok')
  return (
    <div className={`ck-wrap ${stale ? 'stale' : ''}`}>
      <div className="ck-row" aria-label="사실 확인 결과">
        {checks.map((c, k) => <CheckBadge key={k} c={c} />)}
        {stale && <span className="faint">저장 전 결과</span>}
      </div>
      {notes.length > 0 && (
        <ul className="ck-notes">
          {notes.map((c, k) => (
            <li key={k} className={c.status}>
              <b>{CHECK_LABEL[c.status]}</b> {c.detail}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** 예상 길이 막대: 0~60초, 40~50초 목표 구간 */
export function LengthMeter({ chars, seconds, voice }: { chars: number; seconds: number; voice: number | null }) {
  const MAX = 60
  const pct = (s: number) => `${(Math.min(MAX, Math.max(0, s)) / MAX) * 100}%`
  const tone = seconds < TARGET_MIN_S ? 'short' : seconds > TARGET_MAX_S ? 'long' : 'in'
  const toneText = tone === 'in' ? '목표 안' : tone === 'short' ? `${fmtSec(TARGET_MIN_S - seconds)} 짧음` : `${fmtSec(seconds - TARGET_MAX_S)} 김`
  return (
    <div className="lenm">
      <div className="lenm-top">
        <span className="lbl">LENGTH</span>
        <span className="num">{chars.toLocaleString()}자 · 약 {fmtSec(seconds)}</span>
        <span className={`lenm-tone ${tone}`}>{toneText}</span>
        {voice !== null && <span className="faint num">녹음 {fmtSec(voice)}</span>}
      </div>
      <div
        className="lenm-bar"
        role="meter"
        aria-label="예상 길이(초)"
        aria-valuemin={0}
        aria-valuemax={MAX}
        aria-valuenow={Math.round(seconds * 10) / 10}
        aria-valuetext={`약 ${fmtSec(seconds)}, 목표 ${TARGET_MIN_S}~${TARGET_MAX_S}초`}
      >
        <span className="band" style={{ left: pct(TARGET_MIN_S), width: `${((TARGET_MAX_S - TARGET_MIN_S) / MAX) * 100}%` }} />
        <span className={`fill ${tone}`} style={{ width: pct(seconds) }} />
        {voice !== null && <span className="vmark" style={{ left: pct(voice) }} />}
      </div>
      <div className="lenm-scale faint" aria-hidden="true"><span>0</span><span>40</span><span>50</span><span>60초</span></div>
    </div>
  )
}

export function Msg({ m }: { m: { tone: 'ok' | 'bad' | 'info'; text: string } | null | undefined }) {
  return (
    <div className={`st-msg ${m ? m.tone : ''}`} role={m?.tone === 'bad' ? 'alert' : 'status'} aria-live="polite">
      {m?.text ?? ''}
    </div>
  )
}
