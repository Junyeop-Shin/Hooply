/**
 * S-04 홈 머리의 "지난 경기" 줄(LAST GAME) — 내가 뛴 가장 최근 경기에 아직 투표하지 않았으면, 다음 경기 아래에 한 줄로 알린다.
 * 누르면 그 경기의 투표 화면. 투표를 냈거나 일주일이 지났으면 없다 (고르는 규칙은 lib/vote-prompt).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { localISODate, type EventView, type Page, type TeamMembershipView, type UserDetail } from '../api/types'

vi.mock('../api/auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api/auth')>()), authApi: { me: vi.fn(), myTeams: vi.fn(), updateMe: vi.fn() } }))
vi.mock('../api/events', () => ({ eventsApi: { list: vi.fn(), respond: vi.fn() } }))
vi.mock('../api/teams', () => ({ teamsApi: { myGuestClaims: vi.fn() } }))
vi.mock('../api/recap', () => ({ recapKey: (id: number) => ['team', id, 'recap'], recapApi: { get: vi.fn().mockResolvedValue({ year: 2026, opens_at: '2026-12-27T19:00:00+09:00', is_open: false, show_banner: false, team: null, me: null }) } }))

import { authApi } from '../api/auth'
import { eventsApi } from '../api/events'
import { teamsApi } from '../api/teams'
import { dateParts } from '../lib/format'
import { HomePage } from './home'

const day = (offset: number) => localISODate(new Date(Date.now() + offset * 86_400_000))
const me = { id: 1, email: 'a@b.c', name: '김주성', nickname: null, onboarding_completed: true, primary_team_id: 1, tutorial_state: 'DONE', tutorial_path: null, tutorial_tips_seen: [] } as unknown as UserDetail
const team = { team_id: 1, team_name: '일요 코트메이트', team_code: 'CTMATE26', team_status: 'ACTIVE', approval_status: 'APPROVED', player_id: 11, role: 'PLAYER', member_count: 12 } as TeamMembershipView
const event = (over: Partial<EventView> = {}): EventView => ({
  id: 7, team_id: 1, title: '일요 정기전', event_date: day(2), start_time: '10:00:00', end_time: '12:00:00', venue: '서초 사회체육관',
  rsvp_deadline: null, status: 'OPEN', memo: null, attend_count: 12, my_attendance: 'ATTEND', rsvp_open: true, my_role: 'PLAYER',
  adopted_candidate_id: null, run_count: 0, my_squad_name: null, my_assigned_position: null, quarter_count: 0,
  survey_open: false, my_survey_submitted: false, survey_responded: 0, survey_total: 0,
  capacity: null, waitlist_count: 0, my_waitlist_no: null, ...over,
})
/** 끝난 경기 — 내가 뛰었고 투표가 열려 있다 */
const played = (id: number, offset: number, over: Partial<EventView> = {}) =>
  event({ id, event_date: day(offset), status: 'DONE', rsvp_open: false, quarter_count: 8, survey_open: true, ...over })
const page = (items: EventView[]): Page<EventView> => ({ items, meta: { page: 1, size: 50, total: items.length, has_next: false } })

/** 팀마다 지난 일정을 다르게 준다. `from` 이 붙은 요청(다가오는 일정)에는 다음 경기 하나 */
function serve(recent: Record<number, EventView[]>) {
  vi.mocked(eventsApi.list).mockReset().mockImplementation(async (teamId, params) =>
    params?.from ? page(teamId === 1 ? [event()] : []) : page([...(teamId === 1 ? [event()] : []), ...(recent[teamId] ?? [])]))
}
function renderHome() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}><MemoryRouter><HomePage /></MemoryRouter></QueryClientProvider>)
}
const lastGame = () => screen.findByRole('link', { name: /지난 경기/ })
/** 다음 경기까지 그려진 뒤(= 일정 요청이 끝난 뒤)에 "없다"를 확인한다 */
const settled = async () => {
  await screen.findByRole('group', { name: '참석 응답' })
  await waitFor(() => expect(vi.mocked(eventsApi.list).mock.calls.some(([, p]) => !p?.from)).toBe(true))
}

describe('HomePage — 지난 경기 투표 안내 (LAST GAME)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(authApi.me).mockResolvedValue(me)
    vi.mocked(authApi.myTeams).mockResolvedValue({ items: [team] })
    vi.mocked(teamsApi.myGuestClaims).mockResolvedValue({ items: [] })
  })

  it('내가 뛴 지난 경기에 아직 투표하지 않았으면 머리에 한 줄이 뜨고, 누르면 그 경기의 투표 화면이다', async () => {
    serve({ 1: [played(4, -1)] })
    renderHome()
    const link = await lastGame()
    expect(link).toHaveAttribute('href', '/events/4/vote')
    expect(link).toHaveTextContent('LAST GAME')
    expect(link).toHaveTextContent(dateParts(day(-1)).md)
    expect(link).toHaveTextContent('같이 뛰고 싶은 사람 뽑기')
    expect(link).not.toHaveTextContent('일요 코트메이트')  // 팀이 하나면 팀 이름을 적지 않는다
  })

  it('일반 팀원의 홈도 팀의 최근 일정을 받는다 — 매니저 · 기록원과 같은 요청 하나', async () => {
    serve({ 1: [played(4, -1)] })
    renderHome()
    await lastGame()
    expect(eventsApi.list).toHaveBeenCalledWith(1, { size: 20 })
  })

  it('가장 최근 경기에 투표했으면, 그 전 경기에 안 했어도 줄이 없다', async () => {
    serve({ 1: [played(5, -1, { my_survey_submitted: true }), played(4, -5)] })
    renderHome()
    await settled()
    expect(screen.queryByRole('link', { name: /지난 경기/ })).not.toBeInTheDocument()
  })

  it('참석하지 않은 경기 · 일주일이 넘은 경기는 묻지 않는다', async () => {
    serve({ 1: [played(5, -1, { my_attendance: 'ABSENT' }), played(4, -9)] })
    renderHome()
    await settled()
    expect(screen.queryByRole('link', { name: /지난 경기/ })).not.toBeInTheDocument()
  })

  it('팀이 둘 이상이면 가장 최근 경기 하나만, 어느 팀 경기인지 이름을 붙여 보여 준다', async () => {
    vi.mocked(authApi.myTeams).mockResolvedValue({ items: [team, { ...team, team_id: 2, team_name: '수요 픽업', player_id: 21 }] })
    serve({ 1: [played(4, -4)], 2: [played(9, -1, { team_id: 2, title: '수요 픽업' })] })
    renderHome()
    const link = await lastGame()
    expect(link).toHaveAttribute('href', '/events/9/vote')
    expect(link).toHaveTextContent('수요 픽업')
    expect(screen.getAllByRole('link', { name: /지난 경기/ })).toHaveLength(1)
  })
})
