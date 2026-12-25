/**
 * S-07 팀 화면 일정 탭 — 예정 일정과 지난 일정을 따로 묶어 보여 준다.
 * 전에는 한 목록(예정 → 지난)을 5개씩 넘겨서, 예정이 5개 이상이면 지난 경기를 보려고 "다음 ›" 을 눌러야 했다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { localISODate, type EventView, type Page, type TeamDetail, type UserDetail } from '../api/types'

vi.mock('../api/auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api/auth')>()), authApi: { me: vi.fn(), myTeams: vi.fn() } }))
vi.mock('../api/events', () => ({ eventsApi: { list: vi.fn() } }))
vi.mock('../api/teams', () => ({ teamsApi: { get: vi.fn(), myGuestClaims: vi.fn() } }))
vi.mock('../api/survey', () => ({ surveyApi: { myProfile: vi.fn() } }))

import { authApi } from '../api/auth'
import { eventsApi } from '../api/events'
import { surveyApi } from '../api/survey'
import { teamsApi } from '../api/teams'
import { TeamDetailPage } from './team'

const day = (offset: number) => localISODate(new Date(Date.now() + offset * 86_400_000))
const me = { id: 1, email: 'a@b.c', name: '김주성', nickname: null, onboarding_completed: true, primary_team_id: 1, tutorial_state: 'DONE', tutorial_path: null, tutorial_tips_seen: [] } as unknown as UserDetail
const team = { id: 1, name: '일요 코트메이트', description: null, team_code: 'CTMATE26', status: 'ACTIVE', approval_status: 'APPROVED', min_members: 5, home_court: null, owner: { id: 9, name: '매니저' }, member_count: 12, my_role: 'PLAYER', my_player_id: 11, created_at: '2026-01-01T00:00:00Z' } as unknown as TeamDetail
const event = (id: number, offset: number, title: string): EventView => ({
  id, team_id: 1, title, event_date: day(offset), start_time: '10:00:00', end_time: '12:00:00', venue: '서초 사회체육관',
  rsvp_deadline: null, status: offset < 0 ? 'DONE' : 'OPEN', memo: null, attend_count: 12, my_attendance: 'ATTEND', rsvp_open: offset >= 0, my_role: 'PLAYER',
  adopted_candidate_id: null, run_count: 0, my_squad_name: null, my_assigned_position: null, quarter_count: offset < 0 ? 8 : 0,
  survey_open: false, my_survey_submitted: false, survey_responded: 0, survey_total: 0,
  capacity: null, waitlist_count: 0, my_waitlist_no: null,
})
/** 예정 n개(가까운 순으로 예정 1, 예정 2 …) · 지난 m개(최근 순으로 지난 1, 지난 2 …) — 서버는 최신순으로 준다 */
const events = (upcoming: number, past: number) => [
  ...Array.from({ length: upcoming }, (_, i) => event(100 + i, (upcoming - i) * 7, `예정 ${upcoming - i}`)),
  ...Array.from({ length: past }, (_, i) => event(200 + i, -(i + 1) * 7, `지난 ${i + 1}`)),
]
const page = (items: EventView[]): Page<EventView> => ({ items, meta: { page: 1, size: 50, total: items.length, has_next: false } })

function renderTeam(items: EventView[]) {
  vi.mocked(eventsApi.list).mockResolvedValue(page(items))
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/teams/1']}><Routes><Route path="/teams/:teamId" element={<TeamDetailPage />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  )
}
/** 묶음 안의 일정 제목들 (화면에 보이는 순서) */
const titles = (region: HTMLElement) => within(region).getAllByRole('button', { name: /일정 열기$/ }).map((b) => b.getAttribute('aria-label')!.replace(' 일정 열기', ''))
const upcomingRegion = () => screen.findByRole('region', { name: '예정 일정' })
const pastRegion = () => screen.findByRole('region', { name: '지난 일정' })

describe('TeamDetailPage — 일정 탭의 예정 · 지난 묶음', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(authApi.me).mockResolvedValue(me)
    vi.mocked(authApi.myTeams).mockResolvedValue({ items: [] })
    vi.mocked(teamsApi.get).mockResolvedValue(team)
    vi.mocked(teamsApi.myGuestClaims).mockResolvedValue({ items: [] })
    vi.mocked(surveyApi.myProfile).mockResolvedValue({ teams: [] } as never)
  })

  it('예정이 5개여도 지난 일정이 첫 화면에 있다 — 예정은 가까운 3개만, 지난 일정은 최근 5개', async () => {
    renderTeam(events(5, 7))
    expect(titles(await upcomingRegion())).toEqual(['예정 1', '예정 2', '예정 3'])
    expect(titles(await pastRegion())).toEqual(['지난 1', '지난 2', '지난 3', '지난 4', '지난 5'])
    // 묶음 제목에 개수
    expect(within(await upcomingRegion()).getByRole('heading')).toHaveTextContent('예정 일정 5')
    expect(within(await pastRegion()).getByRole('heading')).toHaveTextContent('지난 일정 7')
  })

  it('"예정 일정 N개 더 보기"를 누르면 예정 일정이 모두 보인다', async () => {
    const user = userEvent.setup()
    renderTeam(events(5, 2))
    await user.click(within(await upcomingRegion()).getByRole('button', { name: '예정 일정 2개 더 보기' }))
    expect(titles(await upcomingRegion())).toEqual(['예정 1', '예정 2', '예정 3', '예정 4', '예정 5'])
    expect(screen.queryByRole('button', { name: /^예정 일정 \d+개 더 보기$/ })).not.toBeInTheDocument()
  })

  it('예정이 3개 이하면 더 보기가 없다', async () => {
    renderTeam(events(3, 1))
    expect(titles(await upcomingRegion())).toEqual(['예정 1', '예정 2', '예정 3'])
    expect(screen.queryByRole('button', { name: /^예정 일정 \d+개 더 보기$/ })).not.toBeInTheDocument()
  })

  it('지난 일정은 5개씩 넘긴다 — 쪽 넘김은 지난 일정만 센다', async () => {
    const user = userEvent.setup()
    renderTeam(events(5, 7))
    const past = await pastRegion()
    expect(within(past).getByText('1 / 2')).toBeInTheDocument()
    expect(within(past).getByRole('button', { name: '‹ 이전' })).toBeDisabled()
    await user.click(within(past).getByRole('button', { name: '다음 ›' }))
    expect(titles(past)).toEqual(['지난 6', '지난 7'])
    expect(within(past).getByText('2 / 2')).toBeInTheDocument()
    expect(within(past).getByRole('button', { name: '다음 ›' })).toBeDisabled()
    // 예정 묶음은 그대로
    expect(titles(await upcomingRegion())).toEqual(['예정 1', '예정 2', '예정 3'])
  })

  it('지난 일정이 5개 이하면 쪽 넘김이 없다', async () => {
    renderTeam(events(1, 5))
    const past = await pastRegion()
    expect(titles(past)).toHaveLength(5)
    expect(within(past).queryByRole('button', { name: '다음 ›' })).not.toBeInTheDocument()
  })

  it('한쪽이 없으면 그 묶음은 제목도 없다', async () => {
    const { unmount } = renderTeam(events(0, 2))
    expect(titles(await pastRegion())).toEqual(['지난 1', '지난 2'])
    expect(screen.queryByRole('region', { name: '예정 일정' })).not.toBeInTheDocument()
    unmount()
    renderTeam(events(2, 0))
    expect(titles(await upcomingRegion())).toEqual(['예정 1', '예정 2'])
    expect(screen.queryByRole('region', { name: '지난 일정' })).not.toBeInTheDocument()
  })

  it('일정이 하나도 없으면 안내만 보인다', async () => {
    renderTeam([])
    expect(await screen.findByText('등록된 일정이 없어요')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '예정 일정' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '지난 일정' })).not.toBeInTheDocument()
  })
})
