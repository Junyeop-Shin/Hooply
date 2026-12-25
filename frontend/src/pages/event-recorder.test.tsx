/**
 * S-10 일정 화면 — 기록원(RECORDER)의 아래 고정 버튼. 팀 배정이 확정된 일정에서만 경기 기록으로 가는 버튼이 나오고,
 * 팀 배정 · 참석 관리 같은 매니저 도구는 나오지 않는다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { configure, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttendanceList, EventView, UserDetail } from '../api/types'

vi.mock('../api/auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api/auth')>()), authApi: { me: vi.fn() } }))
vi.mock('../api/events', () => ({ eventsApi: { get: vi.fn(), attendances: vi.fn(), respond: vi.fn(), setAttendance: vi.fn() } }))
// 확정된 팀 · 전술 · 결과 카드는 저마다 서버를 부른다 — 이 테스트는 아래 버튼만 본다
vi.mock('../components/adopted', () => ({ AdoptedNotes: () => null, AdoptedSection: () => null, MyTeamCard: () => null }))
vi.mock('../components/tactics', () => ({ EventTactics: () => null }))
vi.mock('../components/event-cards', async (importOriginal) => ({ ...(await importOriginal<typeof import('../components/event-cards')>()), ResultCard: () => null }))

import { authApi } from '../api/auth'
import { eventsApi } from '../api/events'
import { useFeedback } from '../store/feedback'
import { EventDetailPage } from './events'

// 화면이 처음 뜨는 데 1초(기본 대기)를 넘길 때가 있다 — 느린 PC · CI 에서 첫 테스트가 기다리다 끊기지 않게
configure({ asyncUtilTimeout: 4000 })

const event = (over: Partial<EventView> = {}): EventView => ({
  id: 7, team_id: 1, title: '일요 정기전', event_date: '2026-11-29', start_time: '10:00:00', end_time: '12:00:00',
  venue: '서초 사회체육관', rsvp_deadline: null, status: 'CLOSED', memo: null, attend_count: 12, my_attendance: 'ATTEND', rsvp_open: false,
  my_role: 'RECORDER', adopted_candidate_id: 3, run_count: 1, my_squad_name: '블랙', my_assigned_position: null, quarter_count: 0,
  survey_open: false, my_survey_submitted: false, survey_responded: 0, survey_total: 0,
  capacity: null, waitlist_count: 0, my_waitlist_no: null, ...over,
})
const attendances: AttendanceList = {
  items: [], my_player_id: 1,
  summary: { attend: 12, absent: 0, pending: 0, waitlist: 0, guest_count: 0, position_counts: { PG: 0, SG: 0, SF: 12, PF: 0, C: 0 }, handler_count: 0, bigman_count: 0, warnings: [] },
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

describe('EventDetailPage — 기록원의 아래 버튼', () => {
  beforeEach(() => {
    useFeedback.setState({ pending: null, toasts: [] })
    vi.mocked(authApi.me).mockResolvedValue({ id: 1, name: '이규섭', onboarding_completed: true } as UserDetail)
    vi.mocked(eventsApi.get).mockReset().mockResolvedValue(event())
    vi.mocked(eventsApi.attendances).mockReset().mockResolvedValue(attendances)
  })

  it('팀 배정이 확정되고 경기가 시작됐으면 "경기 기록하기"가 나온다', async () => {
    renderPage()
    expect(await screen.findByRole('button', { name: '경기 기록하기' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: '팀 배정하기' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /참석 현황/ })).not.toBeInTheDocument()  // 참석 관리는 매니저만
  })

  it('기록이 이미 있으면 "경기 기록 보기 · 수정"이 나온다', async () => {
    vi.mocked(eventsApi.get).mockResolvedValue(event({ status: 'DONE', quarter_count: 6 }))
    renderPage()
    expect(await screen.findByRole('button', { name: '경기 기록 보기 · 수정' })).toBeEnabled()
  })

  it('확정된 팀 배정이 없으면 아래 버튼이 없다 — 팀 배정도 기록도 매니저 몫', async () => {
    vi.mocked(eventsApi.get).mockResolvedValue(event({ adopted_candidate_id: null, run_count: 0, my_squad_name: null }))
    renderPage()
    await screen.findByText('일요 정기전')
    expect(screen.queryByRole('button', { name: '경기 기록하기' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '팀 배정하기' })).not.toBeInTheDocument()
  })

  it('일반 팀원에게는 확정된 팀이 있어도 기록 버튼이 없다', async () => {
    vi.mocked(eventsApi.get).mockResolvedValue(event({ my_role: 'PLAYER' }))
    renderPage()
    await screen.findByText('일요 정기전')
    expect(screen.queryByRole('button', { name: '경기 기록하기' })).not.toBeInTheDocument()
  })
})
