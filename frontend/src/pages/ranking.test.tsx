/**
 * S-19 실력 정렬 — 다섯 칸(A ~ E, 사람이 많으면 접혀서 시작). 지난 정렬 뒤에 들어온 사람은 "아직 칸 없음" 에 따로, 넣은 사람만 저장 (docs/09 3-6).
 * 지난 정렬을 불러와 다시 저장할 수 있다. API 는 vi.mock 으로 대체한다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlayerCard, RankingView } from '../api/types'

vi.mock('../api/teams', () => ({ teamsApi: { players: vi.fn(), regularGuests: vi.fn() } }))
vi.mock('../api/assignments', () => ({ rankingsApi: { latest: vi.fn(), create: vi.fn(), history: vi.fn() } }))

import { rankingsApi } from '../api/assignments'
import { teamsApi } from '../api/teams'
import { RankingPage } from './ranking'

const player = (id: number, name: string, grade: PlayerCard['skill_grade'] = 'C'): PlayerCard => ({
  id, user_id: id, kind: 'MEMBER', display_name: name, role: 'PLAYER', profile_image_url: null, height_cm: null,
  skill_grade: grade, primary_position: 'SF', playable_positions: ['SF'], attendance_rate: null, skill_confidence: null,
})
const [a, b, c, newbie] = [player(1, '가', 'A'), player(2, '나'), player(3, '다', 'E'), player(4, '새사람', 'B')]
const version = (id: number, placed: [PlayerCard, number][], active: boolean, at: string): RankingView => ({
  id, ranked_at: at, ranked_by: 1, is_active: active, entries: placed.map(([p, tier]) => ({ rank_no: tier, tier, player: p })),
})
const tierOf = (name: string) => screen.getAllByRole('region').find((r) => within(r).queryByRole('button', { name: `${name} 위 칸으로` }))?.getAttribute('aria-label')

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/teams/1/ranking']}>
        <Routes>
          <Route path="/teams/:teamId/ranking" element={<RankingPage />} />
          <Route path="*" element={<p>나감</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('RankingPage — 칸 옮기기 · 새로 온 사람 · 지난 정렬', () => {
  beforeEach(() => {
    vi.mocked(teamsApi.players).mockResolvedValue({ items: [a, b, c, newbie] } as never)
    vi.mocked(teamsApi.regularGuests).mockResolvedValue({ items: [] })
    const active = version(2, [[b, 1], [a, 3], [c, 3]], true, '2026-11-10T10:00:00Z')
    vi.mocked(rankingsApi.latest).mockResolvedValue(active)
    vi.mocked(rankingsApi.history).mockResolvedValue({ items: [active, version(1, [[a, 1], [b, 2], [c, 5]], false, '2026-10-01T10:00:00Z')] })
    vi.mocked(rankingsApi.create).mockReset().mockResolvedValue(active)
  })

  it('지금 칸대로 놓이고, 새로 온 사람은 넣지 않으면 저장에서 뺀다', async () => {
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByText('아직 칸 없음 1')).toBeInTheDocument()
    expect(tierOf('나')).toBe('A 칸')
    await user.click(screen.getByRole('button', { name: '이 칸으로 저장' }))
    await waitFor(() => expect(rankingsApi.create).toHaveBeenCalledWith(1, [2, 1, 3], [1, 3, 3]))
  })

  it('↑↓ 로 한 칸씩 옮기고, 넣은 새 사람은 등급의 칸으로 들어간다', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '다 아래 칸으로' }))
    expect(tierOf('다')).toBe('D 칸')
    await user.click(screen.getByRole('button', { name: '칸에 넣기' }))
    expect(tierOf('새사람')).toBe('B 칸')  // 등급 B
    await user.click(screen.getByRole('button', { name: '이 칸으로 저장' }))
    await waitFor(() => expect(rankingsApi.create).toHaveBeenCalledWith(1, [2, 4, 1, 3], [1, 2, 3, 4]))
  })

  it('모두 한 칸이면 저장할 수 없다', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '나 아래 칸으로' }))
    await user.click(screen.getByRole('button', { name: '나 아래 칸으로' }))
    expect(screen.getByRole('button', { name: '이 칸으로 저장' })).toBeDisabled()
    expect(screen.getByText(/두 칸 이상에 나눠 주세요/)).toBeInTheDocument()
  })

  it('지난 정렬을 불러와 저장할 수 있다', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '10/1 정렬' }))
    expect(tierOf('다')).toBe('E 칸')
    await user.click(screen.getByRole('button', { name: '이 칸으로 저장' }))
    await waitFor(() => expect(rankingsApi.create).toHaveBeenCalledWith(1, [1, 2, 3], [1, 2, 5]))
  })
})

describe('RankingPage — 처음 정렬 · 단골 게스트', () => {
  const guest = { ...player(9, '단골', 'D'), user_id: null, kind: 'GUEST' as const }
  beforeEach(() => {
    vi.mocked(teamsApi.players).mockResolvedValue({ items: [a, b, c] } as never)
    vi.mocked(teamsApi.regularGuests).mockResolvedValue({ items: [guest] })
    vi.mocked(rankingsApi.latest).mockRejectedValue(new Error('NO_RANKING'))
    vi.mocked(rankingsApi.history).mockResolvedValue({ items: [] })
    vi.mocked(rankingsApi.create).mockReset().mockResolvedValue(version(3, [[a, 1], [b, 3], [c, 5]], true, '2026-12-01T10:00:00Z'))
  })

  it('처음엔 회원을 등급대로 놓고, 게스트는 넣으면 함께 저장 · 빼면 다시 단골 목록으로', async () => {
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByText('단골 게스트 1')).toBeInTheDocument()
    expect(tierOf('가')).toBe('A 칸')
    await user.click(screen.getByRole('button', { name: '칸에 넣기' }))
    expect(tierOf('단골')).toBe('D 칸')
    await user.click(screen.getByRole('button', { name: '단골 칸에서 빼기' }))
    expect(await screen.findByText('단골 게스트 1')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '칸에 넣기' }))
    await user.click(screen.getByRole('button', { name: '이 칸으로 저장' }))
    await waitFor(() => expect(rankingsApi.create).toHaveBeenCalledWith(1, [1, 2, 9, 3], [1, 3, 4, 5]))
  })
})

describe('RankingPage — 사람이 많으면 접혀서 시작', () => {
  it('13명 이상이면 칸이 접혀 이름만 한 줄로 보이고, 누르면 펼쳐진다', async () => {
    const many = Array.from({ length: 13 }, (_, i) => player(100 + i, `선수${i}`))
    vi.mocked(teamsApi.players).mockResolvedValue({ items: many } as never)
    vi.mocked(teamsApi.regularGuests).mockResolvedValue({ items: [] })
    vi.mocked(rankingsApi.latest).mockRejectedValue(new Error('NO_RANKING'))
    vi.mocked(rankingsApi.history).mockResolvedValue({ items: [] })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'C 칸 펼치기' }))
    expect(screen.getByRole('button', { name: '선수0 위 칸으로' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'C 칸 접기' }))
    expect(screen.queryByRole('button', { name: '선수0 위 칸으로' })).not.toBeInTheDocument()
  })
})
