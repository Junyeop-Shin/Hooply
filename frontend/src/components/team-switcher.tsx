/**
 * 팀 화면 머리의 "팀 변경" (U-B).
 *
 * 하단 메뉴 "팀"은 늘 기본 팀만 열어서, 팀이 둘 이상인 사람이 다른 팀으로 가려면 홈의 "내 팀" 카드까지 돌아가야 했다.
 * 머리 오른쪽에 "팀 변경" 버튼을 두고(매니저는 그 옆에 "팀 관리"), 누르면 내 팀 목록이 아래에서 올라온다.
 * 팀이 하나뿐이면 바꿀 팀이 없으므로 버튼을 그리지 않는다.
 */
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import type { TeamMembershipView } from '../api/types'
import { Badge, Sheet } from './ui'
import { L, count } from '../lib/i18n'

export function TeamSwitcher({ teams, currentId, primaryTeamId }: { teams: TeamMembershipView[]; currentId: number; primaryTeamId: number | null }) {
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  if (teams.length < 2) return null
  const choose = (teamId: number) => {
    setOpen(false)
    // 뒤로 가기에 팀이 쌓이지 않게 바꿔치기한다. 지금 보는 팀이면 목록만 닫는다
    if (teamId !== currentId) nav(`/teams/${teamId}`, { replace: true })
  }
  return (
    <>
      {/* 남색 머리 위의 글자 버튼 — "팀 관리"와 같은 모양 (docs/11 규칙 9) */}
      <button type="button" onClick={() => setOpen(true)} className="flex min-h-11 items-center px-2 text-sm font-semibold text-court-300">{L('팀 변경', 'Switch team')}</button>
      {/* 머리(TopBar) 안에 그리면 머리의 쌓임 순서에 갇혀 하단 메뉴 아래로 깔린다 — body 에 바로 그린다 */}
      {open && createPortal(
        <Sheet label={L('팀 변경', 'Switch team')} title={L('팀 변경', 'Switch team')} onClose={() => setOpen(false)} tall={false}>
          <ul className="mt-3 divide-y divide-line">
            {teams.map((t) => {
              const current = t.team_id === currentId
              return (
                <li key={t.team_id}>
                  <button
                    type="button" onClick={() => choose(t.team_id)} aria-current={current ? 'page' : undefined}
                    className="flex min-h-14 w-full items-center gap-2 py-2 text-left active:bg-sunken"
                  >
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-[15px] font-semibold ${current ? 'text-brand-ink' : 'text-ink'}`}>{t.team_name}</span>
                      <span className="block text-xs text-muted">{L(`${t.role === 'MANAGER' ? '매니저' : '팀원'} · 팀원 ${t.member_count}명`, `${t.role === 'MANAGER' ? 'Manager' : 'Member'} · ${count(t.member_count, 'member')}`)}</span>
                    </span>
                    {primaryTeamId === t.team_id && <Badge tone="court">{L('기본', 'Default')}</Badge>}
                    {current && <span className="shrink-0 text-xs font-semibold text-brand-ink">{L('지금 보는 팀', 'Viewing now')}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        </Sheet>,
        document.body,
      )}
    </>
  )
}
