/**
 * S-10 · S-11 참석 · 불참의 화면 반응 (docs/11 규칙 11).
 * 내가 고른 쪽에는 체크가 붙고, 매니저가 남의 참석을 바꾸면 서버 답을 기다리지 않고 바로 옮겨 보인 뒤 무엇을 했는지 알리고 되돌릴 길을 준다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttendanceList, AttendanceStatus, AttendanceView, EventView, PlayerCard, UserDetail } from '../api/types'

vi.mock('../api/auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api/auth')>()), authApi: { me: vi.fn() } }))
vi.mock('../api/events', () => ({ eventsApi: { get: vi.fn(), attendances: vi.fn(), respond: vi.fn(), setAttendance: vi.fn() } }))

import { authApi } from '../api/auth'
import { ApiError } from '../api/client'
import { eventsApi } from '../api/events'
import { fmtDeadline } from '../lib/format'
import { useFeedback } from '../store/feedback'
import { EventDetailPage } from './events'

const event = (over: Partial<EventView> = {}): EventView => ({
  id: 7, team_id: 1, title: '일요 정기전', event_date: '2026-11-29', start_time: '10:00:00', end_time: '12:00:00',
  venue: '서초 사회체육관', rsvp_deadline: null, status: 'OPEN', memo: null, attend_count: 3, my_attendance: 'ATTEND', rsvp_open: true,
  my_role: 'MANAGER', adopted_candidate_id: null, run_count: 0, my_squad_name: null, my_assigned_position: null, quarter_count: 0,
  survey_open: false, my_survey_submitted: false, survey_responded: 0, survey_total: 0,
  capacity: null, waitlist_count: 0, my_waitlist_no: null, ...over,
})
const row = (id: number, status: AttendanceStatus, responded_at: string | null = null): AttendanceView => ({
  player: {
    id, user_id: id, kind: 'MEMBER', display_name: `선수${id}`, role: 'PLAYER', profile_image_url: null,
    height_cm: null, skill_grade: null, primary_position: 'SF', playable_positions: ['SF'], attendance_rate: null, skill_confidence: null,
  } as PlayerCard,
  status, note: null, responded_at, registered_by: null, registered_by_name: null,
  team_lock_request_player_id: null, team_lock_request_player_name: null, can_edit: false,
})
const list = (second: AttendanceStatus = 'ATTEND'): AttendanceList => {
  const items = [row(1, 'ATTEND'), row(2, second), row(3, 'ATTEND'), row(4, 'PENDING')]
  const count = (s: AttendanceStatus) => items.filter((i) => i.status === s).length
  return {
    items, my_player_id: 1,
    summary: { attend: count('ATTEND'), absent: count('ABSENT'), pending: count('PENDING'), waitlist: 0, guest_count: 0, position_counts: { PG: 0, SG: 0, SF: 4, PF: 0, C: 0 }, handler_count: 0, bigman_count: 0, warnings: [] },
  }
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/events/7']}>
        <Routes><Route path="/events/:eventId" element={<EventDetailPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
const toasts = () => useFeedback.getState().toasts
const rowOf = (name: string) => screen.getByText(name).closest('li')!
const myButton = (name: '참석' | '불참') => screen.getByRole('button', { name })

describe('EventDetailPage — 참석 · 불참의 화면 반응', () => {
  beforeEach(() => {
    useFeedback.setState({ pending: null, toasts: [] })
    vi.mocked(authApi.me).mockResolvedValue({ id: 1, name: '허재', onboarding_completed: true } as UserDetail)
    vi.mocked(eventsApi.get).mockReset().mockResolvedValue(event())
    vi.mocked(eventsApi.attendances).mockReset().mockResolvedValue(list())
    vi.mocked(eventsApi.respond).mockReset()
    vi.mocked(eventsApi.setAttendance).mockReset()
  })

  it('이미 고른 쪽에는 체크가 붙어 있고, 열자마자 움직이지는 않는다', async () => {
    renderPage()
    await screen.findByText('참석 3')
    expect(myButton('참석')).toHaveAttribute('aria-pressed', 'true')
    expect(myButton('참석').querySelector('svg')).not.toBeNull()
    expect(myButton('참석').querySelector('svg.check-draw')).toBeNull()
    expect(myButton('참석')).not.toHaveClass('rsvp-pop')
    expect(myButton('불참').querySelector('svg')).toBeNull()
  })

  it('불참을 누르면 누른 쪽이 튀고 체크가 그려진다', async () => {
    vi.mocked(eventsApi.respond).mockReturnValue(new Promise(() => {}))
    renderPage()
    await screen.findByText('참석 3')
    await userEvent.click(myButton('불참'))
    expect(eventsApi.respond).toHaveBeenCalledWith(7, 'ABSENT')
    expect(myButton('불참')).toHaveAttribute('aria-pressed', 'true')
    expect(myButton('불참')).toHaveClass('rsvp-pop')
    expect(myButton('불참').querySelector('svg.check-draw')).not.toBeNull()
    expect(myButton('참석').querySelector('svg')).toBeNull()
  })

  it('정원이 차서 대기가 되면 체크를 붙이지 않는다 (참석이 된 것처럼 보이지 않게)', async () => {
    vi.mocked(eventsApi.get).mockResolvedValue(event({ my_attendance: 'WAITLIST', my_waitlist_no: 2, capacity: 3, waitlist_count: 2 }))
    renderPage()
    const waiting = await screen.findByRole('button', { name: '대기 2번' })
    expect(waiting).toHaveAttribute('aria-pressed', 'true')
    expect(waiting.querySelector('svg')).toBeNull()
  })

  it('매니저가 불참 처리를 누르면 서버 답을 기다리지 않고 바로 옮기고, 끝나면 알리면서 되돌릴 길을 준다', async () => {
    let answer!: (v: AttendanceView) => void
    vi.mocked(eventsApi.setAttendance).mockReturnValueOnce(new Promise((r) => { answer = r }))
    renderPage()
    await screen.findByText('참석 3')

    await userEvent.click(within(rowOf('선수2')).getByRole('button', { name: '불참 처리' }))
    expect(eventsApi.setAttendance).toHaveBeenCalledWith(7, 2, 'ABSENT')
    expect(await screen.findByText('참석 2')).toBeInTheDocument()
    expect(screen.getByText('불참 1')).toBeInTheDocument()
    expect(rowOf('선수2')).toHaveClass('row-flash')
    expect(toasts()).toHaveLength(0)  // 아직 저장 전 — 됐다고 먼저 말하지 않는다

    vi.mocked(eventsApi.attendances).mockResolvedValue(list('ABSENT'))
    await act(async () => { answer(row(2, 'ABSENT')) })
    await waitFor(() => expect(toasts().map((t) => t.text)).toContain('선수2님을 불참으로 바꿨어요.'))
    const done = toasts().find((t) => t.text === '선수2님을 불참으로 바꿨어요.')!
    expect(done.action?.label).toBe('되돌리기')

    vi.mocked(eventsApi.setAttendance).mockResolvedValueOnce(row(2, 'ATTEND'))
    vi.mocked(eventsApi.attendances).mockResolvedValue(list())
    await act(async () => { done.action!.run() })
    expect(eventsApi.setAttendance).toHaveBeenLastCalledWith(7, 2, 'ATTEND')
    await waitFor(() => expect(toasts().map((t) => t.text)).toContain('선수2님을 참석으로 되돌렸어요.'))
    expect(toasts().find((t) => t.text === '선수2님을 참석으로 되돌렸어요.')!.action).toBeUndefined()
  })

  it('미응답이던 사람을 참석 처리하면 알리기만 한다 (미응답으로는 되돌릴 수 없다)', async () => {
    vi.mocked(eventsApi.setAttendance).mockResolvedValueOnce(row(4, 'ATTEND'))
    renderPage()
    await screen.findByText('참석 3')
    await userEvent.click(within(rowOf('선수4')).getByRole('button', { name: '참석 처리' }))
    expect(eventsApi.setAttendance).toHaveBeenCalledWith(7, 4, 'ATTEND')
    await waitFor(() => expect(toasts().map((t) => t.text)).toContain('선수4님을 참석으로 바꿨어요.'))
    expect(toasts()[0].action).toBeUndefined()
  })

  it('저장하지 못하면 원래 묶음으로 돌려놓고 까닭을 알린다', async () => {
    vi.mocked(eventsApi.setAttendance).mockRejectedValueOnce(new ApiError(422, { code: 'ASSIGNMENT_LOCKED', message: '경기 기록이 있어 참석을 바꿀 수 없어요.', details: [] }))
    renderPage()
    await screen.findByText('참석 3')
    await userEvent.click(within(rowOf('선수2')).getByRole('button', { name: '불참 처리' }))
    await waitFor(() => expect(toasts().map((t) => t.text)).toContain('경기 기록이 있어 참석을 바꿀 수 없어요.'))
    expect(screen.getByText('참석 3')).toBeInTheDocument()
    expect(screen.queryByText('불참 1')).toBeNull()
    expect(rowOf('선수2')).not.toHaveClass('row-flash')
  })
})

describe('EventDetailPage — 매니저의 "누른 순" 정렬', () => {
  // 서버가 주는 순서는 이름순 — 누른 순서는 선수2(10:01) → 선수3(10:03) → 선수1(10:05)
  const at = { 1: '2026-12-22T10:05:00Z', 2: '2026-12-22T10:01:00Z', 3: '2026-12-22T10:03:00Z' }
  const pressedList = (): AttendanceList => ({
    ...list(),
    items: [row(1, 'ATTEND', at[1]), row(2, 'ATTEND', at[2]), row(3, 'ATTEND', at[3]), row(4, 'PENDING')],
  })
  const names = () => screen.getAllByText(/^선수\d$/).map((n) => n.firstChild!.textContent)

  beforeEach(() => {
    useFeedback.setState({ pending: null, toasts: [] })
    vi.mocked(authApi.me).mockResolvedValue({ id: 1, name: '허재', onboarding_completed: true } as UserDetail)
    vi.mocked(eventsApi.get).mockReset().mockResolvedValue(event())
    vi.mocked(eventsApi.attendances).mockReset().mockResolvedValue(pressedList())
  })

  it('처음에는 이름순이고, 누른 순을 고르면 참석 묶음이 먼저 누른 사람부터 순번 · 시각과 함께 보인다', async () => {
    renderPage()
    await screen.findByText('참석 3')
    expect(screen.getByRole('button', { name: '이름순' })).toHaveAttribute('aria-pressed', 'true')
    expect(names()).toEqual(['선수1', '선수2', '선수3', '선수4'])
    expect(screen.queryByText(fmtDeadline(at[2]))).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: '누른 순' }))
    expect(screen.getByRole('button', { name: '누른 순' })).toHaveAttribute('aria-pressed', 'true')
    expect(names()).toEqual(['선수2', '선수3', '선수1', '선수4'])
    expect(within(rowOf('선수2')).getByText('1번째로 누름')).toBeInTheDocument()
    expect(within(rowOf('선수2')).getByText(fmtDeadline(at[2]))).toBeInTheDocument()
    expect(within(rowOf('선수1')).getByText('3번째로 누름')).toBeInTheDocument()
    expect(within(rowOf('선수4')).queryByText(/번째로 누름/)).toBeNull()  // 미응답은 누른 적이 없다

    await userEvent.click(screen.getByRole('button', { name: '이름순' }))
    expect(names()).toEqual(['선수1', '선수2', '선수3', '선수4'])
    expect(screen.queryByText('1번째로 누름')).toBeNull()
  })

  it('팀원에게는 정렬 고르기가 없다', async () => {
    vi.mocked(eventsApi.get).mockResolvedValue(event({ my_role: 'PLAYER' }))
    renderPage()
    await screen.findByText('참석 3')
    expect(screen.queryByRole('button', { name: '누른 순' })).toBeNull()
    expect(screen.queryByRole('button', { name: '이름순' })).toBeNull()
  })
})
