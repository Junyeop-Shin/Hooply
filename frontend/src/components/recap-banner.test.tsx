/**
 * 홈의 리캡 배너 — 리캡이 열려 있는 동안(show_banner) 홈 맨 위에 카드 하나. 열리기 전의 매니저에게는 조용한 한 줄.
 * 받는 중 · 못 받았을 때 · 보여 줄 때가 아닐 때는 아무것도 그리지 않는다 (홈의 다른 내용을 밀지 않게).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecapTeam, RecapView } from '../api/types'

vi.mock('../api/recap', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api/recap')>()), recapApi: { get: vi.fn() } }))

import { recapApi, recapKey } from '../api/recap'
import { RecapBanner, RecapAgainLink } from './recap-banner'

const team = { team_name: '한강 농구회', events_total: 12, recorded_days: 9, quarters_total: 78, squads: [] } as unknown as RecapTeam
const view = (over: Partial<RecapView> = {}): RecapView => ({ year: 2026, opens_at: '2026-12-27T19:00:00', is_open: true, closes_at: '2027-01-03T23:59:59', is_closed: false, show_banner: true, team, me: null, ...over })

function renderBanner() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const utils = render(<QueryClientProvider client={qc}><MemoryRouter><RecapBanner teamId={3} /></MemoryRouter></QueryClientProvider>)
  return { ...utils, qc }
}
function renderAgain() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const utils = render(<QueryClientProvider client={qc}><MemoryRouter><RecapAgainLink teamId={3} /></MemoryRouter></QueryClientProvider>)
  return { ...utils, qc }
}
/** 요청이 끝나고 그 결과가 화면에 반영될 때까지 (캐시는 결과를 한 박자 뒤에 화면에 알린다) */
async function settled(qc: QueryClient) {
  await waitFor(() => expect(qc.getQueryState(recapKey(3))?.fetchStatus).toBe('idle'))
  await act(() => new Promise<void>((resolve) => { setTimeout(resolve, 0) }))
}

describe('RecapBanner', () => {
  beforeEach(() => { vi.mocked(recapApi.get).mockReset() })

  it('리캡이 열려 있으면 배너를 보여 주고, 누르면 리캡 화면으로 간다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view())
    const { qc } = renderBanner()
    const link = await screen.findByRole('link', { name: /2026 리캡이 왔어요/ })
    expect(link).toHaveAttribute('href', '/teams/3/recap')
    expect(link).toHaveTextContent('한강 농구회의 한 해와 내 기록')
    expect(link).toHaveTextContent('리캡 열기')
    expect(recapApi.get).toHaveBeenCalledWith(3)
    expect(qc.getQueryData(recapKey(3))).toEqual(view())  // 리캡 화면과 같은 캐시 — 배너를 누르면 다시 받지 않는다
  })

  it('받는 동안에는 아무것도 그리지 않는다', () => {
    vi.mocked(recapApi.get).mockReturnValue(new Promise(() => {}))
    const { container } = renderBanner()
    expect(container).toBeEmptyDOMElement()
  })

  it('못 받으면 아무것도 그리지 않는다', async () => {
    vi.mocked(recapApi.get).mockRejectedValue(new Error('offline'))
    const { container, qc } = renderBanner()
    await settled(qc)
    expect(container).toBeEmptyDOMElement()
  })

  it('보여 줄 때가 지났으면(show_banner 가 false) 아무것도 그리지 않는다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ show_banner: false }))
    const { container, qc } = renderBanner()
    await settled(qc)
    expect(container).toBeEmptyDOMElement()
  })

  it('열리기 전의 팀원에게는 아무것도 그리지 않는다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ is_open: false, show_banner: false, team: null }))
    const { container, qc } = renderBanner()
    await settled(qc)
    expect(container).toBeEmptyDOMElement()
  })

  it('열리기 전의 매니저에게는 미리 보기 한 줄을 보여 준다 (팀원에게 열리는 시각과 함께)', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ is_open: false, show_banner: false }))
    renderBanner()
    const link = await screen.findByRole('link', { name: '리캡 미리 보기 (12월 27일 저녁 7시에 팀원에게 열려요)' })
    expect(link).toHaveAttribute('href', '/teams/3/recap')
    expect(screen.queryByText(/리캡이 왔어요/)).toBeNull()
  })

  it('기록한 쿼터가 없는 팀이면 매니저에게도 미리 보기 줄을 그리지 않는다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ is_open: false, show_banner: false, team: { ...team, quarters_total: 0 } }))
    const { container, qc } = renderBanner()
    await settled(qc)
    expect(container).toBeEmptyDOMElement()
  })
})

// 팀 화면(기록 탭)의 "다시 보기" 줄 — 홈 띠가 내려간 뒤에도 리캡을 다시 열 수 있게. 열려 있고 기록한 쿼터가 있으면 늘 보인다
describe('RecapAgainLink', () => {
  beforeEach(() => { vi.mocked(recapApi.get).mockReset() })

  it('열려 있으면 홈 띠가 내려간 뒤에도(show_banner 가 false) 리캡 화면으로 가는 줄을 보여 준다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ show_banner: false }))
    renderAgain()
    const link = await screen.findByRole('link', { name: '2026 리캡 다시 보기' })
    expect(link).toHaveAttribute('href', '/teams/3/recap')
  })

  it('열리기 전이거나 기록한 쿼터가 없거나 못 받으면 아무것도 그리지 않는다', async () => {
    for (const v of [view({ is_open: false, show_banner: false }), view({ team: { ...team, quarters_total: 0 } })]) {
      vi.mocked(recapApi.get).mockReset().mockResolvedValue(v)
      const { container, qc, unmount } = renderAgain()
      await settled(qc)
      expect(container).toBeEmptyDOMElement()
      unmount()
    }
    vi.mocked(recapApi.get).mockReset().mockRejectedValue(new Error('offline'))
    const { container, qc } = renderAgain()
    await settled(qc)
    expect(container).toBeEmptyDOMElement()
  })
})

// 기기에 남겨 둔 캐시(lib/saved-cache)는 일주일까지 되살아난다. 응답 모양이 바뀐 배포(개근 · 한 짝 콤비 → 세 짝 콤비) 뒤에
// 옛 모양을 새 화면이 그리다 멈추지 않게, 키에 모양 판을 붙여 예전 키로 남은 값은 쓰지 않는다
it('리캡 캐시 키에는 응답 모양 판이 붙어 있다 (예전 모양으로 남은 값을 되살리지 않게)', () => {
  expect(recapKey(3)).toEqual(['team', 3, 'recap', 2])
})
