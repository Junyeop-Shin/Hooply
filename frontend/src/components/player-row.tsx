/** 팀원 한 줄 — 팀 상세 팀원 탭 · 팀원 관리가 같이 쓴다. 매니저 응답(PlayerCardDetailed)이면 등급 · 수치 · 접속을 더 보인다 */
import type { ReactNode } from 'react'
import { fmtLastSeen } from '../lib/format'
import { L, count } from '../lib/i18n'
import type { PlayerCard, PlayerCardDetailed } from '../api/types'
import { Avatar, Badge, Card, GradeDot, RoleBadge } from './ui'

export function PlayerRow({ p, isMe, right, ownerRow }: { p: PlayerCard | PlayerCardDetailed; isMe?: boolean; right?: ReactNode; ownerRow?: boolean }) {
  const detailed = 'skill_overall' in p ? p : null  // 매니저 응답(PlayerCardDetailed)에만 등급·수치가 있다
  return (
    <Card className="flex items-center gap-3 py-3">
      <Avatar name={p.display_name} src={p.profile_image_url} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate font-semibold text-ink">
          {p.display_name}
          {isMe && <span className="text-[11px] font-medium text-brand-ink">{L('(나)', '(you)')}</span>}
          {p.kind === 'GUEST' && <Badge>{L('게스트', 'Guest')}</Badge>}
          {right && p.role === 'MANAGER' && <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-semibold text-brand-ink">{ownerRow ? L('팀장', 'Owner') : L('매니저', 'Manager')}</span>}
          {right && p.role === 'RECORDER' && <span className="rounded bg-info-soft px-1.5 py-0.5 text-[11px] font-semibold text-info-ink">{L('기록원', 'Scorekeeper')}</span>}
        </p>
        {/* 조각마다 줄바꿈 없이 — 좁은 화면에서 "PG ·" 만 한 줄에 남지 않게 */}
        <p className="flex flex-wrap gap-x-2 text-xs text-muted">
          <span className="whitespace-nowrap">{p.playable_positions.length ? p.playable_positions.join(' · ') : L('포지션 미입력', 'No position set')}</span>
          {detailed && detailed.skill_overall != null && <span className="whitespace-nowrap">{L(`실력 점수 ${detailed.skill_overall}`, `Skill score ${detailed.skill_overall}`)}</span>}
          {detailed && <span className="whitespace-nowrap">{L(`참석 ${detailed.attended_events}회`, `Attended ${count(detailed.attended_events, 'time')}`)}</span>}
        </p>
        {detailed?.last_seen_at && p.kind === 'MEMBER' && <p className="text-xs text-muted">{L(`최근 접속 ${fmtLastSeen(detailed.last_seen_at)}`, `Last seen ${fmtLastSeen(detailed.last_seen_at)}`)}</p>}
      </div>
      {detailed && <GradeDot grade={p.skill_grade} />}
      <div className="flex shrink-0 justify-end">{right ?? (p.role !== 'PLAYER' && <RoleBadge role={p.role} />)}</div>
    </Card>
  )
}
