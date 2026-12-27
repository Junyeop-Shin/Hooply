/**
 * 연말 리캡 화면 — 한 장씩 넘겨 보는 카드.
 * 장은 기록에서 고른다(표지와 팀의 두 장은 늘, 내 장은 뛴 쿼터가 있을 때만, 공유 장이 마지막). 화면의 오른쪽 2/3 를 누르면 다음 장,
 * 왼쪽 1/3 을 누르면 이전 장이고 화살표 키 · Esc 로도 된다. 여는 시각 전에는 매니저만 미리 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecapMe, RecapTeam, RecapView, TeamDetail } from '../api/types'

vi.mock('../api/recap', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api/recap')>()), recapApi: { get: vi.fn() } }))
vi.mock('../api/teams', () => ({ teamsApi: { get: vi.fn() } }))
// 캔버스는 jsdom 에 없다 — 이미지 만들기 · 내려받기 · 카카오 보내기는 불렸는지만 본다 (레이아웃은 lib/recap-image.test)
vi.mock('../lib/recap-image', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/recap-image')>()), renderRecapImage: vi.fn(), saveImageFile: vi.fn() }))
vi.mock('../lib/kakao', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/kakao')>()), shareImage: vi.fn() }))

import { recapApi } from '../api/recap'
import { teamsApi } from '../api/teams'
import { shareImage } from '../lib/kakao'
import { renderRecapImage, saveImageFile } from '../lib/recap-image'
import { useFeedback } from '../store/feedback'
import { RecapPage } from './recap'

const team: RecapTeam = {
  team_name: '한강 농구회', first_date: '2026-03-07', last_date: '2026-12-19', events_total: 12, recorded_days: 9, quarters_total: 78,
  squads: [{ squad_no: 1, points: 918, quarter_wins: 38 }, { squad_no: 2, points: 911, quarter_wins: 32 }], quarter_draws: 8,
  players_total: 51, guests_total: 24,
  most_quarters: [{ name: '김하늘', quarters: 55 }, { name: '박도윤', quarters: 48 }, { name: '이서준', quarters: 47 }],
  best_duos: [
    { rank: 1, names: ['박도윤', '이서준'], together: 14, wins: 10, losses: 4 },
    { rank: 2, names: ['김하늘', '최민재'], together: 12, wins: 8, losses: 4 },
    { rank: 3, names: ['강태오', '정우진'], together: 20, wins: 12, losses: 8 },
  ],
}
const me: RecapMe = {
  name: '김하늘', attended: 12, attendance: Array.from({ length: 12 }, () => true), quarters: 55, minutes: 464, points_for: 605,
  quarter_wins: 20, quarter_draws: 5, quarter_losses: 30,
  teammates: [{ name: '박도윤', quarters: 20 }, { name: '이서준', quarters: 15 }, { name: '최민재', quarters: 14 }],
  best_partner: { name: '정우진', together: 11, wins: 6, losses: 5 }, most_faced: { name: '강태오', quarters: 29 },
  best_quarter: { date: '2026-11-15', quarter_no: 4, our_score: 20, their_score: 6, our_names: ['김하늘', '박도윤', '이서준', '정우진', '최민재'], their_names: ['강태오', '오세훈', '윤서진', '임도현', '한지호'] }, best_day: { date: '2026-11-08', quarters: 7, wins: 5 },
}
// 여는 시각은 시간대 표기 없이 — 어느 시간대에서 돌려도 "저녁 7시" 로 읽힌다
const view = (over: Partial<RecapView> = {}): RecapView => ({ year: 2026, opens_at: '2026-12-27T19:00:00', is_open: true, closes_at: '2027-01-03T23:59:59', is_closed: false, show_banner: true, team, me, ...over })
const detail = (role: TeamDetail['my_role']) => ({ id: 3, name: '한강 농구회', my_role: role, my_player_id: role ? 11 : null } as TeamDetail)
const png = new File(['png'], 'recap.png', { type: 'image/png' })

function renderRecap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/teams/3/recap']}>
        <Routes>
          <Route path="/teams/:teamId/recap" element={<RecapPage />} />
          <Route path="/teams/:teamId" element={<p>팀 화면</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
const position = () => screen.getByRole('status')
const title = (name: string) => screen.findByRole('heading', { level: 2, name })
/** 화면 오른쪽을 n 번 눌러 넘긴다 */
async function forward(n: number) {
  for (let i = 0; i < n; i++) await userEvent.click(screen.getByRole('button', { name: '다음 장' }))
}
/** 표지(첫 장)가 뜨면 한 번 넘겨서 팀의 한 해 장에서 시작한다 */
async function open() {
  await title('한강 농구회')
  await forward(1)
  return title('한강 농구회의 2026')
}
const toasts = () => useFeedback.getState().toasts.map((x) => x.text)

beforeEach(() => {
  useFeedback.setState({ pending: null, toasts: [] })
  vi.mocked(recapApi.get).mockReset().mockResolvedValue(view())
  vi.mocked(teamsApi.get).mockReset().mockResolvedValue(detail('PLAYER'))
  vi.mocked(renderRecapImage).mockReset().mockResolvedValue({ file: png, width: 1080, height: 1350 })
  vi.mocked(saveImageFile).mockReset().mockReturnValue(true)
  vi.mocked(shareImage).mockReset().mockResolvedValue('kakao')
})

describe('RecapPage — 기록에서 고른 장', () => {
  it('첫 장은 표지다 — 팀 이름 · 연도 · 누구의 한 해인지 · 기록의 크기', async () => {
    renderRecap()
    expect(await title('한강 농구회')).toBeInTheDocument()
    expect(recapApi.get).toHaveBeenCalledWith(3)
    expect(position()).toHaveTextContent('8장 중 1장째')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('2026 리캡 · 한강 농구회')
    expect(screen.getByText('2026')).toBeInTheDocument()
    // 큰 연도는 줄이 넘어가지 않는다 — 글꼴이 오기 전의 넓은 글꼴에서 둘로 갈리면 장이 두 배로 길어진다
    expect(screen.getByText('2026').closest('p')).toHaveClass('whitespace-nowrap')
    expect(screen.getByText('김하늘의 한 해')).toBeInTheDocument()
    expect(screen.getByText('모임 12번, 78쿼터의 기록이에요')).toBeInTheDocument()
    expect(screen.getByText('화면을 누르면 시작해요')).toBeInTheDocument()
    expect(screen.queryByText('화면을 누르면 다음 장')).toBeNull()
  })

  it('팀에 속하지 않은 관리자의 표지에는 내 이름 대신 "우리 팀의 한 해"', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ me: null }))
    renderRecap()
    await title('한강 농구회')
    expect(screen.getByText('우리 팀의 한 해')).toBeInTheDocument()
  })

  it('눈밭 위의 풍경(나무 · 농구 골대)은 꾸밈이라 스크린리더에 숨기고 누르는 것도 막지 않는다', async () => {
    renderRecap()
    await title('한강 농구회')
    const scenery = document.querySelector('.recap-scenery')
    expect(scenery).toHaveAttribute('aria-hidden', 'true')
    expect(scenery).toHaveClass('pointer-events-none')
  })

  it('글꼴이 늦게 도착해 장의 높이가 달라지면 풍경을 보일지 다시 판단한다', async () => {
    // 처음에는 대신 쓰는 글꼴이라 장이 길어 풍경까지 내려오고, 글꼴이 오면 짧아져 풍경 위가 빈다
    const fonts = new EventTarget()
    Object.defineProperty(document, 'fonts', { value: fonts, configurable: true })
    let cardHeight = 600
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('recap-card') ? cardHeight : 0
    })
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const [top, tall] = this.classList.contains('recap-scenery') ? [500, 100] : [0, 0]
      return { top, height: tall, bottom: top + tall, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect
    })
    try {
      renderRecap()
      await title('한강 농구회')
      const scenery = document.querySelector('.recap-scenery')
      expect(scenery).toHaveAttribute('data-hidden')
      cardHeight = 200
      act(() => { fonts.dispatchEvent(new Event('loadingdone')) })
      expect(scenery).not.toHaveAttribute('data-hidden')
    } finally {
      height.mockRestore()
      rect.mockRestore()
      delete (document as { fonts?: unknown }).fonts
    }
  })

  it('기록이 다 있으면 여덟 장이고, 둘째 장은 팀의 한 해다', async () => {
    renderRecap()
    expect(await open()).toBeInTheDocument()
    expect(position()).toHaveTextContent('8장 중 2장째')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('2026 리캡 · 한강 농구회')
    expect(screen.getByText('918')).toBeInTheDocument()
    expect(screen.getByText('911')).toBeInTheDocument()
    expect(screen.getByText('78쿼터를 뛰고 단 7점 차')).toBeInTheDocument()
    for (const chip of ['모임 12번', '함께 뛴 사람 51명', '게스트 24명']) expect(screen.getByText(chip)).toBeInTheDocument()
    expect(screen.getByText('화면을 누르면 다음 장')).toBeInTheDocument()
    expect(screen.queryByText(/미리 보기예요/)).toBeNull()
  })

  it('두 팀이면 승 · 무 · 승 막대에 값을 글자로 적고, 세 값을 설명으로 읽어 준다', async () => {
    renderRecap()
    await open()
    const bar = screen.getByRole('img', { name: '블랙 38승, 무승부 8, 화이트 32승' })
    expect(bar).toHaveTextContent('블랙 38승')
    expect(bar).toHaveTextContent('화이트 32승')
    expect(bar.children).toHaveLength(3)
    expect(bar.children[1]).toHaveTextContent('8무')
    // 칸의 폭은 값에 비례한다 (글자 폭을 먼저 주고 나머지만 나누면 이름이 긴 팀이 더 길어 보인다)
    const cells = Array.from(bar.children) as HTMLElement[]
    expect(cells.map((c) => c.style.flexGrow)).toEqual(['38', '8', '32'])
    for (const c of cells) expect(c).toHaveClass('basis-0')
  })

  it('세 팀이면 큰 점수 대신 팀마다 한 줄씩 보여 준다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ team: { ...team, squads: [...team.squads, { squad_no: 3, points: 402, quarter_wins: 11 }] } }))
    renderRecap()
    await open()
    const rows = screen.getAllByRole('listitem').filter((li) => /승$/.test(li.textContent ?? ''))
    expect(rows.map((li) => li.textContent)).toEqual(['블랙918점38승', '화이트911점32승', '레드402점11승'])
    expect(screen.queryByRole('img', { name: /무승부/ })).toBeNull()
    expect(screen.getByText('올해 78쿼터를 뛰었어요')).toBeInTheDocument()
    expect(screen.getByText('비긴 쿼터 8번')).toBeInTheDocument()
  })

  it('셋째 장은 올해의 주인공 — 올해의 콤비 세 짝(순위 · 승패)과 최다 출전을 보여 준다 (모두 같은 내용, 개근은 없다)', async () => {
    renderRecap()
    await open()
    await forward(1)
    expect(await title('올해의 주인공')).toBeInTheDocument()
    expect(position()).toHaveTextContent('8장 중 3장째')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('2026 리캡 · 한강 농구회')  // 팀의 장이라 머리에 팀 이름
    const [duos, most] = screen.getAllByRole('list')
    expect(duos.previousElementSibling).toHaveTextContent('올해의 콤비')
    expect([...duos.children].map((li) => li.textContent)).toEqual([
      '1박도윤+이서준같이 뛴 14쿼터에서 10승 4패', '2김하늘+최민재같이 뛴 12쿼터에서 8승 4패', '3강태오+정우진같이 뛴 20쿼터에서 12승 8패',
    ])
    expect(most.previousElementSibling).toHaveTextContent('최다 출전')
    expect([...most.children].map((li) => li.textContent)).toEqual(['1김하늘55쿼터', '2박도윤48쿼터', '3이서준47쿼터'])
    expect(screen.queryByText('개근')).toBeNull()
  })

  it('올해의 주인공: 콤비가 없으면 그 자리를 그리지 않는다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ team: { ...team, best_duos: [] } }))
    renderRecap()
    await open()
    await forward(1)
    expect(await title('올해의 주인공')).toBeInTheDocument()
    expect(screen.queryByText('올해의 콤비')).toBeNull()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
  })

  it('콤비 · 최다 출전이 하나도 없으면 올해의 주인공 장을 뺀다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ team: { ...team, best_duos: [], most_quarters: [] } }))
    renderRecap()
    await open()
    expect(position()).toHaveTextContent('7장 중 2장째')
    await forward(1)
    expect(await title('올해 나온 날')).toBeInTheDocument()
  })

  it('내 장: 참석(트리) → 출전과 득점 → 같이 뛴 사람 → 최고의 쿼터', async () => {
    renderRecap()
    await open()

    await forward(2)
    expect(await title('올해 나온 날')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('2026 리캡 · 김하늘')
    expect(screen.getByRole('img', { name: '12번 중 12번 참석' })).toBeInTheDocument()
    expect(screen.getByText('번 / 12번')).toBeInTheDocument()
    expect(screen.getByText('한 번도 안 빠졌어요')).toBeInTheDocument()

    await forward(1)
    expect(await title('코트 위에서')).toBeInTheDocument()
    expect(screen.getByText('코트 위에 있던 시간').nextElementSibling).toHaveTextContent('7시간 44분')
    expect(screen.getByText('같이 만든 득점').nextElementSibling).toHaveTextContent('605점')
    expect(screen.getByText('이긴 쿼터').nextElementSibling).toHaveTextContent('20번')

    await forward(1)
    expect(await title('가장 많이 같이 뛴 사람')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['1박도윤20쿼터', '2이서준15쿼터', '3최민재14쿼터'])
    expect(screen.getByText('가장 많이 맞붙은 사람')).toBeInTheDocument()
    expect(screen.getByText('29쿼터를 상대로 만났어요')).toBeInTheDocument()

    await forward(1)
    expect(await title('올해 최고의 쿼터')).toBeInTheDocument()
    expect(screen.getByText('11월 15일 4쿼터')).toBeInTheDocument()
    // 그 쿼터에 뛴 양쪽 다섯 명 — 내 이름은 금빛
    const played = screen.getByRole('region', { name: '이 쿼터에 뛴 사람' })
    const [ours, theirs] = within(played).getAllByRole('list')
    expect([...ours.children].map((li) => li.textContent)).toEqual(['김하늘', '박도윤', '이서준', '정우진', '최민재'])
    expect([...theirs.children].map((li) => li.textContent)).toEqual(['강태오', '오세훈', '윤서진', '임도현', '한지호'])
    expect(within(ours).getByText('김하늘')).toHaveClass('text-recap-gold')
    expect(screen.getByText('11월 8일 · 7쿼터 중 5승')).toBeInTheDocument()
    // 팀 색별 쿼터 수("올해 입은 색")는 싣지 않는다
    expect(screen.queryByText('올해 입은 색')).not.toBeInTheDocument()
    expect(screen.queryByText(/화이트 \d+쿼터/)).not.toBeInTheDocument()
  })

  it('올해 뛴 쿼터가 적으면(8쿼터 미만) 같이 뛴 사람에 순위 숫자를 붙이지 않고, 제목도 "가장 많이"를 뺀다', async () => {
    const few = [{ name: '박도윤', quarters: 2 }, { name: '이서준', quarters: 2 }, { name: '최민재', quarters: 2 }]
    vi.mocked(recapApi.get).mockResolvedValue(view({ me: { ...me, quarters: 7, teammates: few } }))
    renderRecap()
    await open()
    await forward(4)
    expect(await title('같이 뛴 사람')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['박도윤2쿼터', '이서준2쿼터', '최민재2쿼터'])
  })

  it('같이 뛴 쿼터가 같은 사람은 같은 순위로 적는다', async () => {
    const tied = [{ name: '박도윤', quarters: 15 }, { name: '이서준', quarters: 15 }, { name: '최민재', quarters: 14 }]
    vi.mocked(recapApi.get).mockResolvedValue(view({ me: { ...me, teammates: tied } }))
    renderRecap()
    await open()
    await forward(4)
    expect(await title('가장 많이 같이 뛴 사람')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['1박도윤15쿼터', '1이서준15쿼터', '3최민재14쿼터'])
  })

  it('파트너는 등급이 아니라 같이 뛴 쿼터의 승패로 보여 주고, 없으면 그 칸을 그리지 않는다', async () => {
    renderRecap()
    await open()
    await forward(4)
    expect(screen.getByText('가장 잘 맞았던 파트너')).toBeInTheDocument()
    expect(screen.getByText('정우진')).toBeInTheDocument()
    expect(screen.getByText('같이 뛴 11쿼터에서 6승 5패')).toBeInTheDocument()
  })

  it('파트너가 없으면(null) 파트너 칸이 없다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ me: { ...me, best_partner: null } }))
    renderRecap()
    await open()
    await forward(4)
    expect(await title('가장 많이 같이 뛴 사람')).toBeInTheDocument()
    expect(screen.queryByText('가장 잘 맞았던 파트너')).toBeNull()
    expect(screen.getByText('가장 많이 맞붙은 사람')).toBeInTheDocument()
  })

  it('같이 뛴 사람이 없고 최고의 쿼터도 없으면 그 두 장을 뺀다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ me: { ...me, teammates: [], best_partner: null, most_faced: null, best_quarter: null } }))
    renderRecap()
    await open()
    expect(position()).toHaveTextContent('6장 중 2장째')
    await forward(4)
    expect(await title('한 해 수고했어요')).toBeInTheDocument()
  })

  it('올해 뛴 쿼터가 없는 팀원에게는 내 장 하나에 그 사실과 나온 날을 보여 준다', async () => {
    const attendance = [true, false, true, false, false, true, false, false, false, false]
    vi.mocked(recapApi.get).mockResolvedValue(view({ me: { ...me, quarters: 0, attended: 3, attendance, teammates: [], best_partner: null, most_faced: null, best_quarter: null, best_day: null } }))
    renderRecap()
    await open()
    expect(position()).toHaveTextContent('5장 중 2장째')
    await forward(2)
    expect(await title('올해의 나')).toBeInTheDocument()
    expect(screen.getByText('올해는 기록된 쿼터가 없어요')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: '10번 중 3번 참석' })).toBeInTheDocument()
    expect(screen.getByText('번 / 10번')).toBeInTheDocument()
    await forward(1)
    expect(await title('한 해 수고했어요')).toBeInTheDocument()
  })

  it('뛴 쿼터도 나온 날도 없으면 트리 없이 문장만', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ me: { ...me, quarters: 0, attended: 0, attendance: Array.from({ length: 10 }, () => false), teammates: [], best_quarter: null } }))
    renderRecap()
    await open()
    await forward(2)
    expect(await title('올해의 나')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /참석/ })).toBeNull()
  })

  it('팀에 속하지 않은 관리자(me 없음)는 팀의 두 장과 공유 장만 본다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ me: null }))
    vi.mocked(teamsApi.get).mockResolvedValue(detail('MANAGER'))
    renderRecap()
    await open()
    expect(position()).toHaveTextContent('4장 중 2장째')
    await forward(2)
    expect(await title('한 해 수고했어요')).toBeInTheDocument()
    // 내 카드가 없으니 미리보기와 두 버튼이 팀 카드를 다룬다 — "팀 카드 보내기"를 또 두지 않는다
    await waitFor(() => expect(vi.mocked(renderRecapImage).mock.calls[0][0]).toMatchObject({ kind: 'team', title: '한강 농구회' }))
    expect(vi.mocked(renderRecapImage).mock.calls[0][2]?.tree ?? null).toBeNull()  // 팀 카드에는 트리가 없다
    expect(screen.queryByRole('button', { name: '팀 카드 보내기' })).toBeNull()
  })
})

describe('RecapPage — 넘기기', () => {
  it('오른쪽을 누르면 다음 장, 왼쪽을 누르면 이전 장 — 첫 장에는 이전이, 마지막 장에는 다음이 없다', async () => {
    renderRecap()
    await title('한강 농구회')
    expect(screen.queryByRole('button', { name: '이전 장' })).toBeNull()
    await forward(1)

    await forward(2)
    expect(position()).toHaveTextContent('8장 중 4장째')
    await userEvent.click(screen.getByRole('button', { name: '이전 장' }))
    expect(position()).toHaveTextContent('8장 중 3장째')
    expect(await title('올해의 주인공')).toBeInTheDocument()

    await forward(5)
    expect(position()).toHaveTextContent('8장 중 8장째')
    expect(screen.queryByRole('button', { name: '다음 장' })).toBeNull()
    expect(screen.queryByText('화면을 누르면 다음 장')).toBeNull()  // 더 넘길 장이 없으면 안내도 없다
    expect(screen.getByRole('button', { name: '이전 장' })).toBeInTheDocument()
  })

  it('화살표 키로 넘기고, 처음과 끝에서는 멈춘다', async () => {
    renderRecap()
    await open()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    expect(position()).toHaveTextContent('8장 중 4장째')
    await userEvent.keyboard('{ArrowLeft}')
    expect(position()).toHaveTextContent('8장 중 3장째')
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}')
    expect(position()).toHaveTextContent('8장 중 1장째')
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}')
    expect(position()).toHaveTextContent('8장 중 8장째')
  })

  it('장이 어느 쪽에서 들어올지 알 수 있게, 넘긴 방향을 장에 적어 둔다 (앞으로 next · 뒤로 prev)', async () => {
    renderRecap()
    await open()
    const card = () => document.querySelector('.recap-card')
    expect(card()).toHaveAttribute('data-dir', 'next')
    await forward(2)
    expect(card()).toHaveAttribute('data-dir', 'next')
    await userEvent.click(screen.getByRole('button', { name: '이전 장' }))
    expect(card()).toHaveAttribute('data-dir', 'prev')
    await userEvent.keyboard('{ArrowRight}')
    expect(card()).toHaveAttribute('data-dir', 'next')
    await userEvent.keyboard('{ArrowLeft}')
    expect(card()).toHaveAttribute('data-dir', 'prev')
  })

  it('Esc 를 누르면 닫고 들어온 곳으로 — 들어온 곳이 없으면 팀 화면으로', async () => {
    renderRecap()
    await open()
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByText('팀 화면')).toBeInTheDocument()
  })

  it('닫기 버튼도 같은 곳으로 돌아간다', async () => {
    renderRecap()
    await open()
    await userEvent.click(screen.getByRole('button', { name: '리캡 그만 보기' }))
    expect(await screen.findByText('팀 화면')).toBeInTheDocument()
  })
})

describe('RecapPage — 공유 장', () => {
  it('내 카드를 카카오톡으로 보내거나 저장한다 — 버튼을 눌러도 장이 넘어가지 않는다', async () => {
    renderRecap()
    await open()
    await forward(6)
    expect(await title('한 해 수고했어요')).toBeInTheDocument()
    expect(screen.getByText('내 2026을 한 장으로')).toBeInTheDocument()
    await waitFor(() => expect(vi.mocked(renderRecapImage).mock.calls[0][0]).toMatchObject({ kind: 'personal', title: '김하늘', subtitle: '한강 농구회' }))
    // 내 카드에는 화면의 참석 트리와 같은 그림이 들어간다 — 그 SVG 를 넘긴다 (전구 12개가 모두 켜진 트리)
    const tree = vi.mocked(renderRecapImage).mock.calls[0][2]?.tree
    expect(tree).toBeInstanceOf(SVGSVGElement)
    expect(tree!.querySelectorAll('[data-bulb="on"]')).toHaveLength(12)
    expect(screen.queryByRole('img', { name: /참석/ })).toBeNull()  // 그림을 뜨려고 둔 트리는 화면에 보이지 않는다

    await userEvent.click(screen.getByRole('button', { name: '카카오톡으로 보내기' }))
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1))
    const [file, opts] = vi.mocked(shareImage).mock.calls[0]
    expect(file).toBe(png)
    expect(opts).toMatchObject({ title: '김하늘의 2026 리캡', width: 1080, height: 1350 })
    expect(opts.url).toMatch(/\/teams\/3\/recap$/)
    await waitFor(() => expect(toasts()).toContain('카카오톡으로 보냈어요.'))

    await waitFor(() => expect(screen.getByRole('button', { name: '이미지 저장' })).toBeEnabled())  // 보내는 동안에는 버튼이 꺼져 있다
    await userEvent.click(screen.getByRole('button', { name: '이미지 저장' }))
    await waitFor(() => expect(saveImageFile).toHaveBeenCalledWith(png))
    await waitFor(() => expect(toasts()).toContain('이미지를 저장했어요.'))
    expect(position()).toHaveTextContent('8장 중 8장째')
  })

  it('팀원에게는 팀 카드 버튼이 없다', async () => {
    renderRecap()
    await open()
    await forward(6)
    await waitFor(() => expect(teamsApi.get).toHaveBeenCalledWith(3))
    expect(await screen.findByRole('button', { name: '이미지 저장' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '팀 카드 보내기' })).toBeNull()
  })

  it('매니저는 팀 카드도 보낸다', async () => {
    vi.mocked(teamsApi.get).mockResolvedValue(detail('MANAGER'))
    renderRecap()
    await open()
    await forward(6)
    await userEvent.click(await screen.findByRole('button', { name: '팀 카드 보내기' }))
    await waitFor(() => expect(shareImage).toHaveBeenCalledTimes(1))
    expect(vi.mocked(renderRecapImage).mock.calls.at(-1)![0]).toMatchObject({ kind: 'team', title: '한강 농구회' })
    expect(vi.mocked(shareImage).mock.calls[0][1]).toMatchObject({ title: '한강 농구회 2026 리캡' })
  })

  it('이미지를 내려받지 못하면 미리보기를 길게 눌러 저장하라고 알린다', async () => {
    vi.mocked(saveImageFile).mockReturnValue(false)
    renderRecap()
    await open()
    await forward(6)
    await userEvent.click(await screen.findByRole('button', { name: '이미지 저장' }))
    await waitFor(() => expect(useFeedback.getState().toasts.some((x) => x.kind === 'error' && /길게 눌러/.test(x.text))).toBe(true))
  })
})

describe('RecapPage — 여는 시각 전 · 불러오기', () => {
  it('매니저는 열리기 전에도 장을 보고, 미리 보기라는 것과 팀원에게 열리는 시각을 안내받는다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ is_open: false, show_banner: false }))
    vi.mocked(teamsApi.get).mockResolvedValue(detail('MANAGER'))
    renderRecap()
    expect(await title('한강 농구회')).toBeInTheDocument()
    expect(screen.getByText('미리 보기예요. 팀원에게는 12월 27일 저녁 7시에 열려요.')).toBeInTheDocument()
    await forward(1)
    expect(screen.getByText('미리 보기예요. 팀원에게는 12월 27일 저녁 7시에 열려요.')).toBeInTheDocument()  // 어느 장에서나 보인다
  })

  it('팀원이 열리기 전에 주소로 들어오면 아직 열리지 않았다는 화면과 여는 시각, 돌아갈 길을 보여 준다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ is_open: false, show_banner: false, team: null, me: null }))
    renderRecap()
    expect(await screen.findByRole('heading', { name: '아직 열리지 않았어요' })).toBeInTheDocument()
    expect(screen.getByText('12월 27일 저녁 7시에 열려요. 그때 다시 와 주세요.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '다음 장' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '팀 화면으로' }))
    expect(await screen.findByText('팀 화면')).toBeInTheDocument()
  })

  it('닫은 뒤(이듬해 1월 3일이 지나면) 주소로 들어오면 끝났다는 화면과 돌아갈 길만 — 매니저도 같다', async () => {
    vi.mocked(recapApi.get).mockResolvedValue(view({ is_closed: true, show_banner: false, team: null, me: null }))
    vi.mocked(teamsApi.get).mockResolvedValue(detail('MANAGER'))
    renderRecap()
    expect(await screen.findByRole('heading', { name: '2026 리캡은 끝났어요' })).toBeInTheDocument()
    expect(screen.getByText('1월 3일까지 볼 수 있었어요. 올해 연말에 다시 만나요.')).toBeInTheDocument()
    expect(screen.queryByText(/열려요|기록이 없어요/)).toBeNull()
    expect(screen.queryByRole('button', { name: '다음 장' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '팀 화면으로' }))
    expect(await screen.findByText('팀 화면')).toBeInTheDocument()
  })

  it('기록한 쿼터가 없는 팀은 장 대신 아직 보여 줄 기록이 없다는 화면을 보여 준다 — 열리기 전의 매니저에게도', async () => {
    const empty = { ...team, events_total: 0, recorded_days: 0, quarters_total: 0, squads: [] }
    vi.mocked(recapApi.get).mockResolvedValue(view({ team: empty, me: { ...me, quarters: 0 } }))
    const first = renderRecap()
    expect(await screen.findByRole('heading', { name: '아직 보여 줄 기록이 없어요' })).toBeInTheDocument()
    expect(screen.getByText('경기 기록이 쌓이면 리캡이 만들어져요.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '다음 장' })).toBeNull()
    first.unmount()

    vi.mocked(recapApi.get).mockResolvedValue(view({ is_open: false, show_banner: false, team: empty, me: { ...me, quarters: 0 } }))
    renderRecap()
    expect(await screen.findByRole('heading', { name: '아직 보여 줄 기록이 없어요' })).toBeInTheDocument()
    expect(screen.queryByText(/열리지 않았어요/)).toBeNull()
  })

  it('못 불러오면 오류와 다시 시도 버튼을 보여 주고, 다시 받으면 장이 나온다', async () => {
    vi.mocked(recapApi.get).mockRejectedValueOnce(new Error('offline'))
    renderRecap()
    expect(await screen.findByText('리캡을 불러오지 못했어요.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await title('한강 농구회')).toBeInTheDocument()
  })
})
