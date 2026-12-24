/**
 * S-08 팀원 관리 — 기록원 지정 · 해제. 매니저 지정과 같이 팀장만 한다.
 * 기록원은 팀 배정이 확정된 일정의 경기 기록만 넣는 팀원이라, 매니저 자리와 따로 준다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { configure, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlayerCardDetailed, TeamDetail, TeamRole, UserDetail } from '../api/types'

vi.mock('../api/auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api/auth')>()), authApi: { me: vi.fn() } }))
vi.mock('../api/teams', () => ({ teamsApi: { get: vi.fn(), players: vi.fn(), removedPlayers: vi.fn(), setRole: vi.fn() } }))
vi.mock('../components/guest-records', () => ({ GuestRecordsSection: () => null }))

import { authApi } from '../api/auth'
import { teamsApi } from '../api/teams'
import { useFeedback } from '../store/feedback'
import { MembersPage } from './team-members'

// 화면이 처음 뜨는 데 1초(기본 대기)를 넘길 때가 있다 — 느린 PC · CI 에서 첫 테스트가 기다리다 끊기지 않게
configure({ asyncUtilTimeout: 4000 })

const team = (ownerId = 1): TeamDetail => ({
  id: 1, name: '일요 코트메이트', description: null, team_code: 'CTMATE26', status: 'ACTIVE', approval_status: 'APPROVED', min_members: 10,
  home_court: null, owner: { id: ownerId, name: '허재' } as TeamDetail['owner'], member_count: 4, my_role: 'MANAGER', my_player_id: 11, created_at: '2026-09-01T00:00:00Z',
})
const member = (id: number, name: string, role: TeamRole): PlayerCardDetailed => ({
  id: id + 10, user_id: id, kind: 'MEMBER', display_name: name, role, profile_image_url: null, height_cm: null, skill_grade: 'C',
  primary_position: 'SF', playable_positions: ['SF'], attendance_rate: null, skill_confidence: '0.40',
  skill_overall: '50.0', prior_overall: '50.0', attended_events: 3, last_seen_at: null,
} as unknown as PlayerCardDetailed)
const MEMBERS = [member(1, '허재', 'MANAGER'), member(2, '강동희', 'MANAGER'), member(3, '이규섭', 'PLAYER'), member(4, '문경은', 'RECORDER')]

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/teams/1/members']}><Routes><Route path="/teams/:teamId/members" element={<MembersPage />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  )
}
const openMenu = async (name: string) => userEvent.click(await screen.findByRole('button', { name: `${name} 관리` }))
const toasts = () => useFeedback.getState().toasts.map((t) => t.text)

describe('MembersPage — 기록원 지정 · 해제', () => {
  beforeEach(() => {
    useFeedback.setState({ pending: null, toasts: [] })
    vi.mocked(authApi.me).mockResolvedValue({ id: 1, name: '허재', onboarding_completed: true } as UserDetail)
    vi.mocked(teamsApi.get).mockReset().mockResolvedValue(team())
    vi.mocked(teamsApi.players).mockReset().mockResolvedValue({ items: MEMBERS } as never)
    vi.mocked(teamsApi.removedPlayers).mockReset().mockResolvedValue({ items: [] } as never)
    vi.mocked(teamsApi.setRole).mockReset().mockImplementation(async (_t, pid, role) => ({ ...MEMBERS.find((m) => m.id === pid)!, role }))
  })

  it('팀장은 팀원을 기록원으로 지정하고, 무엇을 할 수 있는 역할인지 알려 준다', async () => {
    renderPage()
    await openMenu('이규섭')
    await userEvent.click(screen.getByRole('button', { name: '기록원 지정' }))
    expect(teamsApi.setRole).toHaveBeenCalledWith(1, 13, 'RECORDER')
    await waitFor(() => expect(toasts().some((m) => /기록원으로 지정했어요/.test(m) && /팀 배정이 확정된 일정/.test(m))).toBe(true))
  })

  it('기록원인 사람은 줄에 "기록원"이 붙고, 팀장이 해제하면 일반 팀원으로 돌아간다', async () => {
    renderPage()
    const row = (await screen.findByText('문경은')).closest('div')!
    expect(within(row).getByText('기록원')).toBeInTheDocument()
    await openMenu('문경은')
    await userEvent.click(screen.getByRole('button', { name: '기록원 해제' }))
    expect(teamsApi.setRole).toHaveBeenCalledWith(1, 14, 'PLAYER')
    await waitFor(() => expect(toasts()).toContain('기록원을 해제했어요.'))
  })

  it('기록원을 매니저로 지정할 수도 있다 (역할은 하나)', async () => {
    renderPage()
    await openMenu('문경은')
    await userEvent.click(screen.getByRole('button', { name: '매니저 지정' }))
    expect(teamsApi.setRole).toHaveBeenCalledWith(1, 14, 'MANAGER')
  })

  it('매니저 줄에는 기록원 버튼이 없다 — 매니저는 이미 기록할 수 있다', async () => {
    renderPage()
    await openMenu('강동희')
    expect(screen.getByRole('button', { name: '매니저 해제' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '기록원 지정' })).not.toBeInTheDocument()
  })

  it('팀장이 아닌 매니저에게는 기록원 버튼이 없다', async () => {
    vi.mocked(authApi.me).mockResolvedValue({ id: 2, name: '강동희', onboarding_completed: true } as UserDetail)
    vi.mocked(teamsApi.get).mockResolvedValue({ ...team(), my_player_id: 12 })
    renderPage()
    await openMenu('이규섭')
    expect(screen.getByRole('button', { name: '팀장만 바꿀 수 있어요' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '기록원 지정' })).not.toBeInTheDocument()
  })
})
