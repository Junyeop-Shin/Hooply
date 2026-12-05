/**
 * S-15 경기 기록 — 확정한 팀을 못 받았을 때. 404(확정 안 함)만 "팀 배정이 없어요"이고,
 * 통신 오류면 다시 시도를 띄운다 (참석자 전원이 양쪽에 깔린 쿼터를 만들지 않게).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import type { EventView } from '../api/types'

vi.mock('../api/events', () => ({ eventsApi: { get: vi.fn(), attendances: vi.fn() } }))
vi.mock('../api/assignments', () => ({ assignmentsApi: { adopted: vi.fn() } }))
vi.mock('../api/quarters', () => ({ quartersApi: { list: vi.fn() } }))
vi.mock('../api/teams', () => ({ teamsApi: { players: vi.fn(), guests: vi.fn() } }))

import { assignmentsApi } from '../api/assignments'
import { eventsApi } from '../api/events'
import { quartersApi } from '../api/quarters'
import { teamsApi } from '../api/teams'
import { QuartersPage } from './quarters'

const event = { id: 5, team_id: 1, title: '일요 정기전', event_date: '2026-11-29', start_time: '10:00:00', end_time: '12:00:00', status: 'DONE', rsvp_open: false, my_role: 'MANAGER', adopted_candidate_id: 3, quarter_count: 0 } as EventView

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/events/5/quarters']}><Routes><Route path="/events/:eventId/quarters" element={<QuartersPage />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('QuartersPage — 확정한 팀을 못 받았을 때', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(eventsApi.get).mockResolvedValue(event)
    vi.mocked(eventsApi.attendances).mockResolvedValue({ items: [], my_player_id: 1 } as never)
    vi.mocked(quartersApi.list).mockResolvedValue({ items: [], summary: { quarter_count: 0 } } as never)
    vi.mocked(teamsApi.players).mockResolvedValue({ items: [] } as never)
    vi.mocked(teamsApi.guests).mockResolvedValue({ items: [] } as never)
  })

  it('통신 오류면 "배정이 없다" 대신 다시 시도를 띄운다', async () => {
    vi.mocked(assignmentsApi.adopted).mockRejectedValue(new TypeError('Failed to fetch'))
    renderPage()
    expect(await screen.findByText(/확정된 팀 배정을 불러오지 못했어요/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /다시/ })).toBeInTheDocument()
    expect(screen.queryByText(/확정된 팀 배정이 없어/)).not.toBeInTheDocument()
  })

  it('확정하지 않았으면(404) 전원이 양쪽에 보인다고 알린다', async () => {
    vi.mocked(assignmentsApi.adopted).mockRejectedValue(new ApiError(404, { code: 'NOT_ADOPTED_YET', message: '확정 안 됨' } as never))
    renderPage()
    expect(await screen.findByText(/확정된 팀 배정이 없어/)).toBeInTheDocument()
  })
})
