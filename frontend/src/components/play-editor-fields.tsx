/**
 * 전술 편집기(S-30, pages/play-editor)의 입력 조각 — 단계 탭 · 고르기 칸(상대 수비 · 스크린 대응 · 상황) · "막히면" 문장 · 자리별 역할 목록.
 * 편집용 코트는 components/play-editor-court.
 */
import { useRef, type ReactNode } from 'react'
import { errorMessage } from '../api/client'
import type { RoleSource, TacticRole } from '../api/types'
import { ROLE_LABEL } from '../lib/tactics'
import { CIRCLED, ROLE_HINT } from './tactics'
import { Alert, SectionTitle } from './ui'
import { L } from '../lib/i18n'

const ROLES = Object.keys(ROLE_LABEL) as TacticRole[]

export function StepTab({ id, active, warn, onClick, children }: { id: string; active: boolean; warn?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button" role="tab" id={id} aria-selected={active} onClick={onClick}
      className={`min-h-11 shrink-0 rounded-full px-3.5 text-sm font-bold ${active ? 'border border-inverse bg-inverse text-on-inverse' : warn ? 'border border-warn-line bg-warn-soft text-warn-ink' : 'border border-line bg-surface text-ink-2'}`}
    >
      {children}
    </button>
  )
}

export function Choice<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium text-ink">{label}</p>
      <div role="radiogroup" aria-label={label} className="grid rounded-xl bg-sunken p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map(([v, text]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)} className={`min-h-11 rounded-lg text-sm font-bold ${value === v ? 'bg-inverse text-on-inverse shadow' : 'text-muted'}`}>{text}</button>
        ))}
      </div>
    </div>
  )
}

/** 막히면 문장 — ①~⑤ 칩을 누르면 {n} 이 들어가고, 그날 배치가 있으면 선수 이름으로 바뀐다 */
export function CounterInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const insert = (n: number) => {
    const el = ref.current
    const at = el ? el.selectionStart : value.length
    const next = `${value.slice(0, at)}{${n}}${value.slice(at)}`.slice(0, 120)
    onChange(next)
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + 3, at + 3) })
  }
  return (
    <div className="space-y-1.5">
      <label className="sr-only" htmlFor="counter">{L('막히면', 'If covered')}</label>
      <textarea
        id="counter" ref={ref} rows={2} value={value} maxLength={120} onChange={(e) => onChange(e.target.value)}
        placeholder={L('예: {5}의 롤이 막히면 코너 {2}에게 빼 줘요', "e.g. If {5}'s roll is covered, kick out to {2} in the corner")}
        className="block w-full resize-none rounded-xl border border-line-field bg-surface px-3.5 py-2.5 text-base outline-none focus:border-brand focus:ring-2 focus:ring-brand/25"
      />
      <div className="flex items-center gap-1.5">
        <span className="text-xs text-muted">{L('자리 넣기', 'Insert a spot')}</span>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" onClick={() => insert(n)} aria-label={L(`${n}번 자리 넣기`, `Insert spot ${n}`)} className="min-h-11 min-w-11 rounded-full border border-line bg-surface text-sm font-bold text-brand-ink">{CIRCLED[n - 1]}</button>
        ))}
      </div>
    </div>
  )
}

/**
 * 자리별 역할 목록 — 역할 고르기 · "AI로 이유 설명 받기". props 는 pages/play-editor 의 Editor 가 쓰던 이름 그대로다
 * (ai = 설명을 받는 useMutation 결과, shape = 지금 움직임, rolesFor = 역할을 직접 고칠 때의 움직임)
 */
export function RoleList({
  ai, reasonKey, playable, explained, roles, roleSource, rolesFor, shape, shownRoles, shownReasons, setRoles, setRoleSource, setRolesFor,
}: {
  ai: { mutate: (key: string) => void; isPending: boolean; isError: boolean; error: unknown }
  reasonKey: string
  playable: boolean
  explained: { key: string; reasons: string[]; fallback: boolean } | null
  roles: TacticRole[] | null
  roleSource: RoleSource
  rolesFor: string | null
  shape: string
  shownRoles: TacticRole[]
  shownReasons: string[] | null
  setRoles: (roles: TacticRole[] | null) => void
  setRoleSource: (source: RoleSource) => void
  setRolesFor: (shape: string | null) => void
}) {
  return (
        <section className="space-y-2">
          <SectionTitle action={
            <button type="button" onClick={() => ai.mutate(reasonKey)} disabled={!playable || ai.isPending || !!explained} className="-my-2 min-h-11 text-sm font-semibold text-brand-ink disabled:opacity-40">
              {ai.isPending ? L('AI가 살펴보는 중…', 'AI is looking…') : L('AI로 이유 설명 받기', 'Explain roles with AI')}
            </button>
          }>
            {L('자리별 역할', 'Roles by spot')}
          </SectionTitle>
          <p className="px-1 text-xs text-muted">
            {roles === null ? L('앱이 움직임을 보고 정한 역할이에요. 추천할 때 이 역할에 맞는 사람을 세워요.', 'The app set these roles from the movements. Recommendations put players who fit each role in these spots.')
              : roleSource === 'MANAGER' ? L('직접 정한 역할이에요.', 'These roles were set by hand.') : roleSource === 'AI' ? L('AI가 정한 역할이에요.', 'These roles were set by AI.') : L('움직임에서 뽑아 저장한 역할이에요.', 'These roles were taken from the movements and saved.')}
            {roles && rolesFor && rolesFor !== shape && L(' 움직임을 바꿨다면 역할도 다시 확인해 주세요.', ' If you changed the movements, check the roles again.')}
            {explained && (explained.fallback ? L(' AI를 쓸 수 없어 움직임을 보고 정리한 이유를 보여 줘요.', " AI isn't available, so the reasons below come from the movements.") : L(' 아래 설명은 AI가 전술을 보고 쓴 거예요.', ' The explanations below were written by AI from the play.'))}
          </p>
          {ai.isError && <Alert>{errorMessage(ai.error, L('설명을 불러오지 못했어요.', "Couldn't load the explanation."))}</Alert>}
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
            {shownRoles.map((r, i) => (
              <li key={i} className="flex items-start gap-3 px-4 py-2.5">
                <span className="w-5 pt-2.5 text-center text-sm font-bold text-brand-ink">{CIRCLED[i]}</span>
                <div className="min-w-0 flex-1">
                  <label className="sr-only" htmlFor={`role-${i}`}>{L(`${i + 1}번 역할`, `Player ${i + 1} role`)}</label>
                  <select
                    id={`role-${i}`} value={r}
                    onChange={(e) => { const next = [...shownRoles]; next[i] = e.target.value as TacticRole; setRoles(next); setRoleSource('MANAGER'); setRolesFor(shape) }}
                    className="min-h-11 w-full rounded-xl border border-line-field bg-surface px-2 text-base text-ink"
                  >
                    {ROLES.map((x) => <option key={x} value={x}>{ROLE_LABEL[x]}</option>)}
                  </select>
                  <p className="mt-1 text-xs text-muted">{shownReasons?.[i] || ROLE_HINT[r]}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
  )
}
