/**
 * S-10 · S-11 여러 명 한 번에 — 응답이 닫힌 뒤 남은 미응답을 한 번에 불참으로, 최근 게스트를 여러 명 골라 한 번에 추가.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttendanceList, AttendanceStatus, AttendanceView, EventView, PlayerCard, UserDetail } from '../api/types'

vi.mock('../api/auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api/auth')>()), authApi: { me: vi.fn() } }))
vi.mock('../api/events', () => ({ eventsApi: { get: vi.fn(), attendances: vi.fn(), setAttendance: vi.fn(), registerGuest: vi.fn(), suggestGuests: vi.fn() } }))

import { authApi } from '../api/auth'
import { eventsApi } from '../api/events'
import { EventDetailPage } from './events'

const event = (over: Partial<EventView> = {}): EventView => ({
  id: 7, team_id: 1, title: '일요 정기전', event_date: '2099-11-29', start_time: '10:00:00', end_time: '12:00:00',
  venue: '서초 사회체육관', rsvp_deadline: null, status: 'OPEN', memo: null, attend_count: 1, my_attendance: 'ATTEND', rsvp_open: true,
  my_role: 'MANAGER', adopted_candidate_id: null, run_count: 0, my_squad_name: null, my_assigned_position: null, quarter_count: 0,
  survey_open: false, my_survey_submitted: false, survey_responded: 0, survey_total: 0,
  capacity: null, waitlist_count: 0, my_waitlist_no: null, ...over,
})
const card = (id: number, name: string, kind: 'MEMBER' | 'GUEST' = 'MEMBER') => ({
  id, user_id: kind === 'MEMBER' ? id : null, kind, display_name: name, role: 'PLAYER', profile_image_url: null,
  height_cm: null, skill_grade: null, primary_position: 'SF', playable_positions: ['SF'], attendance_rate: null, skill_confidence: null,
}) as PlayerCard
const row = (p: PlayerCard, status: AttendanceStatus): AttendanceView => ({
  player: p, status, note: null, responded_at: null, registered_by: null, registered_by_name: null,
  team_lock_request_player_id: null, team_lock_request_player_name: null, can_edit: false,
})
const list = (items: AttendanceView[]): AttendanceList => ({
  items, my_player_id: 1,
  summary: { attend: 1, absent: 0, pending: 2, waitlist: 0, guest_count: 0, position_counts: { PG: 0, SG: 0, SF: 3, PF: 0, C: 0 }, handler_count: 0, bigman_count: 0, warnings: [] },
})

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/events/7']}><Routes><Route path="/events/:eventId" element={<EventDetailPage />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('EventDetailPage — 여러 명 한 번에', () => {
  beforeEach(() => {
    vi.mocked(authApi.me).mockResolvedValue({ id: 1, name: '허재', onboarding_completed: true } as UserDetail)
    vi.mocked(eventsApi.get).mockResolvedValue(event())
    vi.mocked(eventsApi.attendances).mockResolvedValue(list([row(card(1, '허재'), 'ATTEND'), row(card(2, '홍길동'), 'PENDING'), row(card(3, '김철수'), 'PENDING')]))
    vi.mocked(eventsApi.setAttendance).mockReset().mockResolvedValue({} as never)
    vi.mocked(eventsApi.registerGuest).mockReset().mockResolvedValue({ kind: 'registered', view: {} } as never)
  })

  it('응답이 마감되면 남은 미응답을 한 번에 불참으로', async () => {
    vi.mocked(eventsApi.get).mockResolvedValue(event({ rsvp_open: false, status: 'CLOSED' }))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '모두 불참으로' }))
    await waitFor(() => expect(eventsApi.setAttendance).toHaveBeenCalledTimes(2))
    expect(eventsApi.setAttendance).toHaveBeenCalledWith(7, 3, 'ABSENT')
  })

  it('게스트 시트에서 최근에 온 게스트를 여러 명 골라 한 번에 넣는다', async () => {
    const sg = (id: number, name: string) => ({ player: card(id, name, 'GUEST'), last_attended: '2026-11-22', attended_count: 3, guest_grade: null, can_edit: true })
    vi.mocked(eventsApi.suggestGuests).mockResolvedValue({ items: [sg(30, '단골A'), sg(31, '단골B'), sg(32, '단골C')] })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: /게스트 추가/ }))
    const sheet = await screen.findByRole('dialog', { name: '게스트 추가' })
    await user.click(await within(sheet).findByRole('checkbox', { name: /단골A/ }))
    await user.click(within(sheet).getByRole('checkbox', { name: /단골C/ }))
    expect(within(sheet).queryByLabelText(/키/)).toBeNull()  // 새 게스트 칸은 감춘다
    await user.click(within(sheet).getByRole('button', { name: '게스트 2명 추가' }))
    await waitFor(() => expect(eventsApi.registerGuest).toHaveBeenCalledTimes(2))
    expect(eventsApi.registerGuest).toHaveBeenNthCalledWith(1, 7, { display_name: '단골A', existing_player_id: 30, team_lock_request: false })
    expect(eventsApi.registerGuest).toHaveBeenNthCalledWith(2, 7, { display_name: '단골C', existing_player_id: 32, team_lock_request: false })
  })
})
