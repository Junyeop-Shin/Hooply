/**
 * 경기 기록(S-15, pages/quarters)의 쿼터 입력 카드 (매니저) — 쿼터 길이 · 대진(3팀) · 득점 스테퍼 · 팀별 출전 체크 칸 · 명단에 추가.
 * 카드의 규칙(체크 칸 순서 · 다른 팀 사람 · 접기)은 pages/quarters 머리의 설명을 따른다.
 * 상태(쿼터 초안 · 편/접은 쿼터 · 열린 패널)는 모두 그 화면에 있고, 여기서는 받은 값으로 그리기만 한다.
 */
import type { Dispatch, SetStateAction } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from '../store/feedback'
import type { PlayerCard } from '../api/types'
import { squadStyle } from '../lib/squads'
import { L } from '../lib/i18n'
import { DURATIONS, MAX_SCORE, scoreTone, stub, uniq, type Draft, type SideKey } from '../lib/quarter-draft'
import { RosterEditor } from './quarter-roster'
import { Card } from './ui'

/** 쿼터 카드 하나. props 는 pages/quarters 의 QuartersPage 가 쓰던 이름 그대로다 (i = quarters 안에서의 자리, id = 일정 번호) */
export function QuarterCard({
  q, i, quarters, openQ, setOpenQ, three, squadNos, nameOfSquad, update, toggle, setMatchup, removeQuarter,
  people, pool, openOther, setOpenOther, addFor, setAddFor, id, teamId, attendIds, addToSquad, removable, dropFromSquad,
}: {
  q: Draft
  i: number
  quarters: Draft[]
  openQ: Record<number, boolean>
  setOpenQ: Dispatch<SetStateAction<Record<number, boolean>>>
  three: boolean
  squadNos: number[]
  nameOfSquad: (no: number) => string
  update: (i: number, patch: Partial<Draft>) => void
  toggle: (i: number, side: SideKey, pid: number) => void
  setMatchup: (i: number, side: SideKey, sq: number) => void
  removeQuarter: (i: number) => void
  people: Map<number, PlayerCard>
  pool: Record<number, PlayerCard[]>
  openOther: Record<string, boolean>
  setOpenOther: Dispatch<SetStateAction<Record<string, boolean>>>
  addFor: number | null
  setAddFor: Dispatch<SetStateAction<number | null>>
  id: number
  teamId: number | undefined
  attendIds: number[]
  addToSquad: (sq: number, pid: number) => void
  removable: (sq: number, pid: number) => boolean
  dropFromSquad: (sq: number, pid: number) => void
}) {
  const qc = useQueryClient()
          const complete = q.black.length === 5 && q.white.length === 5
          if (!(openQ[q.quarter_no] ?? (!complete || i === quarters.length - 1))) return (
            <Card>
              {/* 다 채운 쿼터는 한 줄로 — 8쿼터를 다 펴 두면 화면이 너무 길다 */}
              <button type="button" aria-expanded={false} aria-label={L(`${q.quarter_no}쿼터 펼치기`, `Show quarter ${q.quarter_no}`)} onClick={() => setOpenQ((o) => ({ ...o, [q.quarter_no]: true }))} className="-my-2 flex min-h-11 w-full items-center gap-2 text-left">
                <span className="font-bold text-ink">{L(`${q.quarter_no}쿼터`, `Quarter ${q.quarter_no}`)}</span>
                <span className="text-xs text-muted">{L(`${q.duration_min}분`, `${q.duration_min} min`)}</span>
                <span className="ml-auto text-sm font-bold"><span className={scoreTone(q.black_score, q.white_score)}>{nameOfSquad(q.home)} <span className="font-display text-lg">{q.black_score}</span></span> <span className="text-faint">:</span> <span className={scoreTone(q.white_score, q.black_score)}><span className="font-display text-lg">{q.white_score}</span> {nameOfSquad(q.away)}</span></span>
                <span className="text-faint" aria-hidden>▾</span>
              </button>
            </Card>
          )
          return (
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="font-bold text-ink">{L(`${q.quarter_no}쿼터`, `Quarter ${q.quarter_no}`)}
                <label className="ml-2 text-xs font-normal text-muted">
                  {/* 숫자 칸은 휴대폰에서 지우면 바로 8로 돌아가 고치기 어렵다 — 1~10분 중에서 고른다 */}
                  <select
                    value={q.duration_min} onChange={(ev2) => update(i, { duration_min: Number(ev2.target.value) })}
                    aria-label={L(`${q.quarter_no}쿼터 길이(분)`, `Quarter ${q.quarter_no} length (minutes)`)}
                    className="min-h-11 rounded-lg border border-line-field bg-surface px-1 text-center text-base text-ink"
                  >
                    {DURATIONS.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>{L('분', ' min')}
                </label>
              </p>
              <span className="-my-2 -mr-2 flex">
                {complete && <button type="button" aria-expanded aria-label={L(`${q.quarter_no}쿼터 접기`, `Hide quarter ${q.quarter_no}`)} className="min-h-11 px-3 text-xs font-semibold text-muted" onClick={() => setOpenQ((o) => ({ ...o, [q.quarter_no]: false }))}>{L('접기 ▴', 'Hide ▴')}</button>}
                <button type="button" aria-label={L(`${q.quarter_no}쿼터 삭제`, `Delete quarter ${q.quarter_no}`)} className="min-h-11 px-3 text-xs font-semibold text-danger-ink" onClick={() => removeQuarter(i)}>{L('삭제', 'Delete')}</button>
              </span>
            </div>
            {three && (
              <div className="flex items-center gap-2 text-xs" aria-label={L(`${q.quarter_no}쿼터 대진`, `Quarter ${q.quarter_no} matchup`)}>
                <span className="font-semibold text-muted">{L('대진', 'Matchup')}</span>
                <select value={q.home} onChange={(e) => setMatchup(i, 'black', Number(e.target.value))} aria-label={L(`${q.quarter_no}쿼터 첫째 팀`, `Quarter ${q.quarter_no} first squad`)} className="min-h-11 flex-1 rounded-lg border border-line-field bg-surface px-2 text-base font-semibold text-ink">
                  {squadNos.map((sq) => <option key={sq} value={sq}>{nameOfSquad(sq)}</option>)}
                </select>
                <span className="text-faint">vs</span>
                <select value={q.away} onChange={(e) => setMatchup(i, 'white', Number(e.target.value))} aria-label={L(`${q.quarter_no}쿼터 둘째 팀`, `Quarter ${q.quarter_no} second squad`)} className="min-h-11 flex-1 rounded-lg border border-line-field bg-surface px-2 text-base font-semibold text-ink">
                  {squadNos.map((sq) => <option key={sq} value={sq}>{nameOfSquad(sq)}</option>)}
                </select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Stepper label={nameOfSquad(q.home)} squadNo={q.home} value={q.black_score} onChange={(v) => update(i, { black_score: v })} />
              <Stepper label={nameOfSquad(q.away)} squadNo={q.away} value={q.white_score} onChange={(v) => update(i, { white_score: v })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(['black', 'white'] as const).map((side) => {
                const list = q[side]
                const ok = list.length === 5  // 모자라면 팀 색 위에서 읽히는 고정 빨강 — 화이트 칸은 어두운 화면에서도 밝아 danger-ink 가 안 맞는다
                const otherSide: SideKey = side === 'black' ? 'white' : 'black'
                const sq = side === 'black' ? q.home : q.away
                const st = squadStyle(sq)
                const ownIds = new Set((pool[sq] ?? []).map((p) => p.id))
                // 다른 팀 사람들 — 팀을 옮긴 경우를 대비해 아래에 둔다
                const others = uniq(squadNos.filter((x) => x !== sq).flatMap((x) => (pool[x] ?? []).map((p) => p.id))).filter((pid) => !ownIds.has(pid)).map((pid) => people.get(pid) ?? stub(pid, `#${pid}`))
                const k = `${i}${side}`
                const open = openOther[k] ?? others.some((p) => list.includes(p.id))  // 다른 팀 사람이 이미 체크돼 있으면 편 채로
                const row = (p: PlayerCard, dim: boolean) => {
                  const on = list.includes(p.id)
                  const blocked = q[otherSide].includes(p.id)
                  return (
                    <label key={p.id} className={`flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-1 py-1.5 text-sm ${on ? (sq === 1 ? 'bg-white/20' : st.picked) : dim ? st.sub : ''} ${blocked ? 'opacity-30' : ''}`}>
                      {/* 다른 팀 사람을 건드리면 편 상태를 굳힌다 — 마지막 체크를 풀어도 명단이 갑자기 접히지 않게 */}
                      <input type="checkbox" checked={on} disabled={blocked} onChange={() => { if (dim) setOpenOther((o) => ({ ...o, [k]: true })); toggle(i, side, p.id) }} className="size-5 shrink-0 accent-brand" />
                      <span className="truncate">{p.display_name}</span>
                      {p.kind === 'GUEST' && <span className={`text-[11px] ${on ? '' : st.sub}`}>G</span>}
                    </label>
                  )
                }
                return (
                  <div key={side} className={`rounded-xl border p-2 ${st.card}`}>
                    <p className={`mb-1 text-[11px] font-bold ${ok ? '' : sq === 2 ? 'text-rose-800' : 'text-rose-100'}`}>{L(`${nameOfSquad(sq)} 출전 ${list.length}/5`, `${nameOfSquad(sq)} lineup ${list.length}/5`)}{list.length > 5 && L(` · 쉰 ${list.length - 5}명 풀기`, ` · uncheck ${list.length - 5} who sat out`)}</p>
                    <div className="space-y-0.5" data-roster={`${side}-own`}>{(pool[sq] ?? []).map((p) => row(p, false))}</div>
                    {others.length > 0 && (
                      <>
                        <button type="button" aria-expanded={open} onClick={() => setOpenOther((o) => ({ ...o, [k]: !open }))} className={`mt-2 flex min-h-11 w-full items-center border-t border-current/20 text-left text-xs font-semibold ${st.sub}`}>{L('다른 팀 사람 넣기', 'Add from another squad')} {open ? '▴' : '▾'}</button>
                        {open && <div className="space-y-0.5" data-roster={`${side}-other`}>{others.map((p) => row(p, true))}</div>}
                      </>
                    )}
                  </div>
                )
              })}
            </div>
            <button
              type="button" onClick={() => setAddFor((v) => (v === i ? null : i))}
              className="flex min-h-11 w-full items-center justify-center rounded-xl border border-dashed border-line-strong text-sm font-semibold text-ink-2"
            >
              {addFor === i ? L('닫기', 'Close') : L('+ 명단에 추가', '+ Add to roster')}
            </button>
            {addFor === i && (
              <RosterEditor
                eventId={id} people={people} pool={pool} attendIds={attendIds} squadNos={squadNos} nameOf={nameOfSquad}
                onAdd={addToSquad} removable={removable} onRemove={dropFromSquad}
                onError={(m) => toast(m, 'error')}
                onGuestAdded={() => { qc.invalidateQueries({ queryKey: ['events', id, 'attendances'] }); qc.invalidateQueries({ queryKey: ['team', teamId, 'guests'] }) }}
              />
            )}
          </Card>
          )
}

/** 화면 순서상 다음 득점 칸으로 (한 자리 점수는 Enter · 키보드의 "다음") */
function nextScore(from: HTMLInputElement) {
  const all = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-score]'))
  all[all.indexOf(from) + 1]?.focus()
}

function Stepper({ label, squadNo, value, onChange }: { label: string; squadNo: number; value: number; onChange: (v: number) => void }) {
  const dark = squadNo !== 2
  return (
    <div className={`rounded-xl border p-1.5 ${squadStyle(squadNo).card}`}>
      <p className={`px-0.5 text-[11px] font-semibold ${squadStyle(squadNo).sub}`}>{label}</p>
      <div className="flex items-center justify-between">
        <button type="button" aria-label={L(`${label} 1점 빼기`, `Take 1 point off ${label}`)} onClick={() => onChange(Math.max(0, value - 1))} className={`size-11 shrink-0 rounded-lg text-lg font-bold ${dark ? 'bg-white/10' : 'bg-stone-200'}`}>−</button>
        <input
          type="text" inputMode="numeric" pattern="[0-9]*" enterKeyHint="next" value={value} aria-label={L(`${label} 득점`, `${label} points`)} data-score
          onChange={(e) => {
            const d = e.target.value.replace(/\D/g, '').slice(-2)  // 두 자리가 찬 뒤 더 치면 앞자리가 밀린다 (13 → 4 입력 → 34)
            onChange(d === '' ? 0 : Math.min(MAX_SCORE, Number(d)))
            if (d.length === 2) nextScore(e.target)  // 두 자리를 치면 다음 득점 칸으로
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); nextScore(e.currentTarget) } }}
          onFocus={(e) => e.target.select()}
          className="w-10 min-w-0 flex-1 bg-transparent text-center font-display text-[30px] font-bold tabular-nums outline-none focus-visible:rounded-lg focus-visible:outline-2 focus-visible:outline-brand"
        />
        <button type="button" aria-label={L(`${label} 1점 더하기`, `Add 1 point to ${label}`)} onClick={() => onChange(Math.min(MAX_SCORE, value + 1))} className={`size-11 shrink-0 rounded-lg text-lg font-bold ${dark ? 'bg-white/10' : 'bg-stone-200'}`}>+</button>
      </div>
    </div>
  )
}
