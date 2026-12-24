/**
 * 팀 화면 머리의 "팀 변경" (U-B) — 하단 메뉴 "팀"은 늘 기본 팀만 열어서, 팀이 둘 이상인 사람이 다른 팀으로 갈 길이
 * 홈의 "내 팀" 카드뿐이었다. 팀원에게는 "팀 변경"만, 매니저에게는 "팀 변경 · 팀 관리"가 나란히 보인다.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { TeamMembershipView } from '../api/types'
import { TeamSwitcher } from './team-switcher'

const team = (team_id: number, team_name: string, role: TeamMembershipView['role'] = 'PLAYER'): TeamMembershipView => ({
  team_id, team_name, team_code: `CODE${team_id}`, team_status: 'ACTIVE', approval_status: 'APPROVED', player_id: team_id * 10, role, member_count: 12,
})
const SUNDAY = team(1, '일요 코트메이트', 'MANAGER'), WEDNESDAY = team(2, '수요 픽업')

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>
}

function renderAt(teams: TeamMembershipView[], currentId = 1, primaryTeamId: number | null = 1) {
  return render(
    <MemoryRouter initialEntries={[`/teams/${currentId}`]}>
      <TeamSwitcher teams={teams} currentId={currentId} primaryTeamId={primaryTeamId} />
      <Routes><Route path="*" element={<Where />} /></Routes>
    </MemoryRouter>,
  )
}

describe('TeamSwitcher', () => {
  it('팀이 하나뿐이면 버튼이 없다 (바꿀 팀이 없다)', () => {
    renderAt([SUNDAY])
    expect(screen.queryByRole('button', { name: '팀 변경' })).toBeNull()
  })

  it('팀이 둘 이상이면 "팀 변경"을 누를 때 내 팀 목록이 뜨고, 지금 보는 팀과 기본 팀을 알려 준다', async () => {
    renderAt([SUNDAY, WEDNESDAY], 2, 1)
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '팀 변경' }))
    const sheet = screen.getByRole('dialog', { name: '팀 변경' })
    expect(sheet).toBeInTheDocument()
    const current = screen.getByRole('button', { name: /수요 픽업/ })
    expect(current).toHaveAttribute('aria-current', 'page')
    expect(current).toHaveTextContent('지금 보는 팀')
    const other = screen.getByRole('button', { name: /일요 코트메이트/ })
    expect(other).not.toHaveAttribute('aria-current')
    expect(other).toHaveTextContent('기본')
  })

  it('목록은 버튼이 놓인 머리 밖(body)에 그린다 — 머리 안에 그리면 하단 메뉴에 가려진다', async () => {
    const { container } = renderAt([SUNDAY, WEDNESDAY])
    await userEvent.click(screen.getByRole('button', { name: '팀 변경' }))
    expect(container.contains(screen.getByRole('dialog', { name: '팀 변경' }))).toBe(false)
  })

  it('다른 팀을 고르면 그 팀 화면으로 가고 목록이 닫힌다', async () => {
    renderAt([SUNDAY, WEDNESDAY], 1, 1)
    await userEvent.click(screen.getByRole('button', { name: '팀 변경' }))
    await userEvent.click(screen.getByRole('button', { name: /수요 픽업/ }))
    expect(screen.getByTestId('where')).toHaveTextContent('/teams/2')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('팀마다 내 역할을 알려 준다 — 매니저 · 기록원 · 팀원', async () => {
    renderAt([SUNDAY, WEDNESDAY, team(3, '금요 야간', 'RECORDER')], 1, 1)
    await userEvent.click(screen.getByRole('button', { name: '팀 변경' }))
    expect(screen.getByRole('button', { name: /일요 코트메이트/ })).toHaveTextContent('매니저 · 팀원 12명')
    expect(screen.getByRole('button', { name: /수요 픽업/ })).toHaveTextContent('팀원 · 팀원 12명')
    expect(screen.getByRole('button', { name: /금요 야간/ })).toHaveTextContent('기록원 · 팀원 12명')
  })

  it('지금 보는 팀을 고르면 옮기지 않고 목록만 닫는다', async () => {
    renderAt([SUNDAY, WEDNESDAY], 1, 1)
    await userEvent.click(screen.getByRole('button', { name: '팀 변경' }))
    await userEvent.click(screen.getByRole('button', { name: /일요 코트메이트/ }))
    expect(screen.getByTestId('where')).toHaveTextContent('/teams/1')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
