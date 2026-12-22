/**
 * 지난 기록 추가 — 사람마다 그날 뛴 팀을 고르면 그 팀으로 배정을 만들어 확정한다 (쿼터마다 그 팀이 미리 체크되게).
 * 고르지 않으면 지금처럼 배정 없이 경기 기록으로.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlayerCard } from '../api/types'

vi.mock('../api/events', () => ({ eventsApi: { create: vi.fn(), update: vi.fn(), setAttendance: vi.fn(), registerGuest: vi.fn() } }))
vi.mock('../api/teams', () => ({ teamsApi: { players: vi.fn() } }))
vi.mock('../api/assignments', () => ({ assignmentsApi: { run: vi.fn(), adopt: vi.fn() } }))

import { assignmentsApi } from '../api/assignments'
import { eventsApi } from '../api/events'
import { teamsApi } from '../api/teams'
import { PastRecordPage } from './records'

const card = (id: number): PlayerCard => ({
  id, user_id: id, kind: 'MEMBER', display_name: `선수${id}`, role: 'PLAYER', profile_image_url: null, height_cm: null,
  skill_grade: null, primary_position: 'SF', playable_positions: ['SF'], attendance_rate: null, skill_confidence: null,
})

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/teams/1/records/new']}>
        <Routes>
          <Route path="/teams/:teamId/records/new" element={<PastRecordPage />} />
          <Route path="/events/:eventId/quarters" element={<p>경기 기록 화면</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function toStep2(user: ReturnType<typeof userEvent.setup>) {
  renderPage()
  fireEvent.change(screen.getByLabelText('날짜'), { target: { value: '2026-11-01' } })  // jsdom 은 날짜 칸에 타이핑이 안 된다
  await user.click(screen.getByRole('button', { name: /다음/ }))
  for (let i = 1; i <= 10; i++) await user.click(await screen.findByRole('checkbox', { name: new RegExp(`선수${i}(?!\\d)`) }))
}

// 열 명을 한 명씩 눌러 팀을 고르는 긴 흐름이라 혼자 돌려도 3초쯤 걸린다 — 전체를 한꺼번에 돌릴 때 기본 5초를 넘기지 않게 넉넉히 준다
describe('PastRecordPage — 그날 뛴 팀', { timeout: 20_000 }, () => {
  beforeEach(() => {
    vi.mocked(teamsApi.players).mockResolvedValue({ items: Array.from({ length: 10 }, (_, i) => card(i + 1)) } as never)
    vi.mocked(eventsApi.create).mockResolvedValue({ id: 9 } as never)
    vi.mocked(eventsApi.setAttendance).mockReset().mockResolvedValue({} as never)
    vi.mocked(assignmentsApi.run).mockReset().mockResolvedValue({ id: 3, candidates: [{ id: 30 }] } as never)
    vi.mocked(assignmentsApi.adopt).mockReset().mockResolvedValue({} as never)
  })

  it('모두 팀을 고르면 그 팀으로 배정을 만들고 확정한 뒤 경기 기록으로 간다', async () => {
    const user = userEvent.setup()
    await toStep2(user)
    for (let i = 1; i <= 10; i++) {
      await user.click(screen.getByRole('button', { name: new RegExp(`^선수${i} 팀`) }))  // 블랙
      if (i > 5) await user.click(screen.getByRole('button', { name: new RegExp(`^선수${i} 팀`) }))  // 화이트
    }
    expect(screen.getByText(/블랙 5명 · 화이트 5명 — 쿼터마다 그 팀 사람이 미리 체크돼요/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '경기 기록하러 가기' }))
    expect(await screen.findByText('경기 기록 화면')).toBeInTheDocument()
    const body = vi.mocked(assignmentsApi.run).mock.calls[0][1]
    expect(body.constraints.pins).toHaveLength(10)
    expect(body.constraints.pins).toContainEqual({ player_id: 1, squad_no: 1 })
    expect(body.constraints.pins).toContainEqual({ player_id: 10, squad_no: 2 })
    expect(assignmentsApi.adopt).toHaveBeenCalledWith(30)
  })

  it('팀을 고르지 않으면 배정 없이 경기 기록으로 간다', async () => {
    const user = userEvent.setup()
    await toStep2(user)
    await user.click(screen.getByRole('button', { name: '경기 기록하러 가기' }))
    expect(await screen.findByText('경기 기록 화면')).toBeInTheDocument()
    await waitFor(() => expect(eventsApi.setAttendance).toHaveBeenCalledTimes(10))
    expect(assignmentsApi.run).not.toHaveBeenCalled()
  })
})
