import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../api/teams', () => ({ teamsApi: { get: vi.fn() } }))
vi.mock('../api/events', () => ({ eventsApi: { get: vi.fn() } }))

import { eventsApi } from '../api/events'
import { teamsApi } from '../api/teams'
import { ManagerOnly } from './manager-only'

function renderAt(path: string, route: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path={route} element={<ManagerOnly title="실력 정렬"><p>매니저 폼</p></ManagerOnly>} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('ManagerOnly — 매니저 화면 주소를 직접 열었을 때', () => {
  it('팀원이면 폼 대신 안내', async () => {
    vi.mocked(teamsApi.get).mockResolvedValue({ id: 1, my_role: 'PLAYER' } as never)
    renderAt('/teams/1/ranking', '/teams/:teamId/ranking')
    expect(await screen.findByText('매니저만 볼 수 있는 화면이에요.')).toBeInTheDocument()
    expect(screen.queryByText('매니저 폼')).not.toBeInTheDocument()
  })

  it('매니저면 화면 그대로 — 일정 주소는 일정의 역할로', async () => {
    vi.mocked(eventsApi.get).mockResolvedValue({ id: 3, my_role: 'MANAGER' } as never)
    renderAt('/events/3/assign', '/events/:eventId/assign')
    expect(await screen.findByText('매니저 폼')).toBeInTheDocument()
    expect(eventsApi.get).toHaveBeenCalledWith(3)
  })
})
