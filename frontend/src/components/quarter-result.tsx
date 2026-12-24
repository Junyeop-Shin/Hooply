/** 경기 기록(S-15, pages/quarters)의 결과 표시 — 합계 점수 머리(2팀) · 팀별 결과표(3팀) · 출전 쿼터 수. */
import { Fragment } from 'react'
import type { Side, SquadTally } from '../api/types'
import { shownSquadName, squadStyle } from '../lib/squads'
import { L, count } from '../lib/i18n'
import { CourtLines } from './court-lines'
import { Badge, Card } from './ui'

/** 경기 기록 머리(2팀) — 합계 점수를 숫자체로 크게. 남색 상단 바 바로 아래에 붙는다 (docs/11 규칙 2 · 3) */
export function ScoreBoard({ black, white, sub }: { black: number; white: number; sub?: string }) {
  return (
    <div className="relative overflow-hidden bg-bar px-4 pb-5 text-bar-ink">
      <CourtLines className="-right-16 -top-8 w-56" />
      <div className="relative flex items-end justify-center gap-6">
        <div className="text-center"><p className="text-xs text-bar-sub">{L('블랙', 'Black')}</p><p className="font-display text-[64px] font-bold leading-none">{black}</p></div>
        <span className="pb-2 font-display text-3xl text-bar-sub">:</span>
        <div className="text-center"><p className="text-xs text-bar-sub">{L('화이트', 'White')}</p><p className="font-display text-[64px] font-bold leading-none">{white}</p></div>
      </div>
      {sub && <p className="relative mt-2 text-center text-xs text-bar-sub">{sub}</p>}
    </div>
  )
}

export function PlayTime({ per, squadNos, nameOf }: { per: { player_id: number; display_name: string; side: Side; squad_no: number; quarters: number }[]; squadNos: number[]; nameOf: (sq: number) => string }) {
  if (!per.length) return null
  // 팀(마지막으로 뛴 팀) 기준으로 묶는다. 예전 응답(squad_no 없음)은 칸으로
  const squadOf = (p: { side: Side; squad_no?: number }) => p.squad_no ?? (p.side === 'BLACK' ? 1 : 2)
  return (
    <Card>
      <p className="mb-1 text-sm font-bold text-ink">{L('출전 쿼터 수', 'Quarters played')}</p>
      <div className={`grid gap-x-3 text-xs ${squadNos.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {squadNos.map((sq) => (
          <div key={sq} className="min-w-0">
            <p className="mb-0.5 font-semibold text-muted">{nameOf(sq)}</p>
            {per.filter((p) => squadOf(p) === sq).map((p) => <p key={p.player_id} className="flex justify-between gap-1 text-ink-2"><span className="truncate">{p.display_name}</span><Badge>{p.quarters}</Badge></p>)}
          </div>
        ))}
      </div>
    </Card>
  )
}

/** 3팀 결과표 — 팀별 쿼터 · 득실 · 승패 */
export function SquadTable({ squads, quarters }: { squads: SquadTally[]; quarters: number }) {
  return (
    <div className="relative overflow-hidden bg-bar px-4 pb-5 text-bar-ink">
      <CourtLines className="-right-16 -top-8 w-56" />
      <p className="relative mb-2 text-xs text-bar-sub">{L(`${quarters}쿼터 · 쿼터마다 두 팀`, `${count(quarters, 'quarter')} · two squads each quarter`)}</p>
      <div className="relative grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-4 gap-y-1.5 text-sm">
        <span className="text-[11px] text-bar-sub">{L('팀', 'Squad')}</span><span className="text-[11px] text-bar-sub">{L('쿼터', 'Quarters')}</span><span className="text-[11px] text-bar-sub">{L('득 : 실', 'For : Against')}</span><span className="text-[11px] text-bar-sub">{L('승 · 패', 'W · L')}</span>
        {squads.map((t) => (
          <Fragment key={t.squad_no}>
            <span className="flex items-center gap-1.5 font-bold"><span className={`size-2.5 rounded-full ${squadStyle(t.squad_no).dot}`} aria-hidden="true" />{shownSquadName(t.squad_name)}</span>
            <span className="text-center font-display text-xl font-semibold tabular-nums">{t.quarters}</span>
            <span className="text-center font-display text-xl font-semibold tabular-nums">{t.points_for} : {t.points_against}</span>
            <span className="text-center font-display text-xl font-semibold tabular-nums">{t.wins} · {t.losses}</span>
          </Fragment>
        ))}
      </div>
    </div>
  )
}
