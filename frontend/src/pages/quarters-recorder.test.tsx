/**
 * S-15 경기 기록 — 기록원(RECORDER). 팀 배정이 확정된 일정에서는 매니저처럼 입력하고, 확정된 팀이 없으면 볼 수만 있다.
 * 기록을 통째로 지우는 것은 매니저만 — 기록원에게는 "모두 삭제" 버튼이 나오지 않는다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, configure, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import type { EventView, PlayerCard, QuarterListView, TeamRole } from '../api/types'

vi.mock('../api/events', () => ({ eventsApi: { get: vi.fn(), attendances: vi.fn(), setAttendance: vi.fn() } }))
vi.mock('../api/assignments', () => ({ assignmentsApi: { adopted: vi.fn() } }))
vi.mock('../api/quarters', () => ({ quartersApi: { list: vi.fn(), bulkSave: vi.fn() } }))
vi.mock('../api/teams', () => ({ teamsApi: { players: vi.fn(), guests: vi.fn() } }))

import { assignmentsApi } from '../api/assignments'
import { eventsApi } from '../api/events'
import { quartersApi } from '../api/quarters'
import { teamsApi } from '../api/teams'
import { useFeedback } from '../store/feedback'
import { QuartersPage } from './quarters'

// 화면이 처음 뜨는 데 1초(기본 대기)를 넘길 때가 있다 — 느린 PC · CI 에서 첫 테스트가 기다리다 끊기지 않게
configure({ asyncUtilTimeout: 4000 })

const event = (my_role: TeamRole, over: Partial<EventView> = {}) =>
  ({ id: 5, team_id: 1, title: '일요 정기전', event_date: '2026-11-29', start_time: '10:00:00', end_time: '12:00:00', status: 'CLOSED', rsvp_open: false, my_role, adopted_candidate_id: 3, quarter_count: 0, ...over }) as EventView
const card = (id: number): PlayerCard => ({
  id, user_id: id, kind: 'MEMBER', display_name: `선수${id}`, role: 'PLAYER', profile_image_url: null, height_cm: null,
  skill_grade: null, primary_position: 'SF', playable_positions: ['SF'], attendance_rate: null, skill_confidence: null,
} as PlayerCard)
const BLACK = [1, 2, 3, 4, 5], WHITE = [6, 7, 8, 9, 10]
const squads = { squads: [{ squad_no: 1, squad_name: '블랙', members: BLACK.map(card) }, { squad_no: 2, squad_name: '화이트', members: WHITE.map(card) }], my_player_id: 1 }
const noRecord = { items: [], summary: { quarter_count: 0, per_player: [] } } as unknown as QuarterListView
const oneQuarter = {
  items: [{
    id: 90, quarter_no: 1, black_score: 12, white_score: 9, home_squad_no: 1, away_squad_no: 2, duration_min: 8,
    lineups: [...BLACK.map((id) => ({ player_id: id, side: 'BLACK', display_name: `선수${id}` })), ...WHITE.map((id) => ({ player_id: id, side: 'WHITE', display_name: `선수${id}` }))],
  }],
  summary: { quarter_count: 1, black_total: 12, white_total: 9, black_wins: 1, white_wins: 0, per_player: [], team_count: 2, squads: [] },
} as unknown as QuarterListView

/** 확인 시트는 앱 머리(ConfirmHost)가 그린다 — 화면만 띄운 테스트에서는 스토어에 뜬 확인에 바로 답한다 */
async function answerConfirm(title: string) {
  await waitFor(() => expect(useFeedback.getState().pending?.title).toBe(title))
  await act(async () => { useFeedback.getState().pending!.resolve(true) })
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/events/5/quarters']}><Routes><Route path="/events/:eventId/quarters" element={<QuartersPage />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('QuartersPage — 기록원', () => {
  beforeEach(() => {
    localStorage.clear()
    useFeedback.setState({ pending: null, toasts: [] })
    vi.mocked(eventsApi.get).mockReset().mockResolvedValue(event('RECORDER'))
    vi.mocked(eventsApi.attendances).mockReset().mockResolvedValue({ items: [], my_player_id: 1 } as never)
    vi.mocked(assignmentsApi.adopted).mockReset().mockResolvedValue(squads as never)
    vi.mocked(quartersApi.list).mockReset().mockResolvedValue(noRecord)
    vi.mocked(quartersApi.bulkSave).mockReset()
    vi.mocked(teamsApi.players).mockReset().mockResolvedValue({ items: [] } as never)
    vi.mocked(teamsApi.guests).mockReset().mockResolvedValue({ items: [] } as never)
  })

  it('팀 배정이 확정된 일정이면 매니저처럼 입력 화면이 열리고, 명단에 넣을 팀원 · 게스트도 불러온다', async () => {
    renderPage()
    expect(await screen.findByRole('button', { name: '+ 쿼터 추가' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '1쿼터 저장' })).toBeEnabled()
    expect(teamsApi.players).toHaveBeenCalledWith(1)
    expect(teamsApi.guests).toHaveBeenCalledWith(1)
  })

  it('확정된 팀 배정이 없으면 볼 수만 있고, 왜 못 적는지 알려 준다', async () => {
    vi.mocked(eventsApi.get).mockResolvedValue(event('RECORDER', { adopted_candidate_id: null }))
    vi.mocked(assignmentsApi.adopted).mockRejectedValue(new ApiError(404, { code: 'NOT_ADOPTED_YET', message: '확정 안 됨' } as never))
    renderPage()
    expect(await screen.findByText(/기록원은 팀 배정이 확정된 일정만 기록할 수 있어요/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '+ 쿼터 추가' })).not.toBeInTheDocument()
    expect(screen.queryByText(/참석자 전원이 양쪽에 보여요/)).not.toBeInTheDocument()
  })

  it('쿼터를 다 지워도 "모두 삭제"는 나오지 않는다 — 기록 전체 삭제는 매니저만', async () => {
    vi.mocked(quartersApi.list).mockResolvedValue(oneQuarter)
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: '1쿼터 삭제' }))  // 마지막 쿼터는 펴진 채로 열린다
    await answerConfirm('1쿼터를 삭제할까요?')
    expect(await screen.findByText(/경기 기록을 모두 지우는 것은 매니저만 할 수 있어요/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '경기 기록 모두 삭제' })).not.toBeInTheDocument()
    expect(quartersApi.bulkSave).not.toHaveBeenCalled()
  })

  it('매니저는 그대로 — 쿼터를 다 지우면 "경기 기록 모두 삭제"가 나온다', async () => {
    vi.mocked(eventsApi.get).mockResolvedValue(event('MANAGER'))
    vi.mocked(quartersApi.list).mockResolvedValue(oneQuarter)
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: '1쿼터 삭제' }))
    await answerConfirm('1쿼터를 삭제할까요?')
    expect(await screen.findByRole('button', { name: '경기 기록 모두 삭제' })).toBeEnabled()
  })

  it('일반 팀원은 확정된 팀이 있어도 볼 수만 있다', async () => {
    vi.mocked(eventsApi.get).mockResolvedValue(event('PLAYER'))
    renderPage()
    expect(await screen.findByText(/매니저가 경기 뒤에 기록하면 여기에 보여요/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '+ 쿼터 추가' })).not.toBeInTheDocument()
    expect(teamsApi.players).not.toHaveBeenCalled()
  })
})
