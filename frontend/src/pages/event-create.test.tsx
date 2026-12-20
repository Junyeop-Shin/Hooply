/**
 * S-09 일정 등록 — "최근 일정과 같게 채우기"는 입력만 채우고 저장하지 않는다(폼 제출 금지),
 * 날짜·마감은 +7일, 시작 시각을 바꾸면 종료가 +2시간 따라오되 직접 고친 뒤에는 유지된다.
 * 고치기에서 비운 칸은 null 로 보내 지운다 (docs/09 2-8).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventView } from '../api/types'

vi.mock('../api/events', () => ({ eventsApi: { list: vi.fn(), create: vi.fn(), get: vi.fn(), update: vi.fn(), remove: vi.fn() } }))

import { eventsApi } from '../api/events'
import { answerConfirm, useFeedback } from '../store/feedback'
import { EventCreatePage } from './event-form'

const lastEvent = {
  id: 5, team_id: 1, title: '일요 정기전', event_date: '2026-09-06', start_time: '10:00:00', end_time: '12:00:00',
  venue: '서초 사회체육관', rsvp_deadline: '2026-09-05T13:00:00.000Z', status: 'DONE', memo: '회비 5,000원',
  attend_count: 12, my_attendance: 'ATTEND', rsvp_open: false, my_role: 'MANAGER', adopted_candidate_id: 1, run_count: 1,
  my_squad_name: null, my_assigned_position: null, quarter_count: 6, survey_open: true, my_survey_submitted: true,
  survey_responded: 8, survey_total: 12,
} as EventView

function renderPage(path = '/teams/1/events/new') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/teams/:teamId/events/new" element={<EventCreatePage />} />
          <Route path="/events/:eventId/edit" element={<EventCreatePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement

describe('EventCreatePage', () => {
  beforeEach(() => {
    vi.mocked(eventsApi.list).mockResolvedValue({ items: [lastEvent], meta: { page: 1, size: 50, total: 1, has_next: false } })
    vi.mocked(eventsApi.create).mockResolvedValue({ ...lastEvent, id: 9 })
    vi.mocked(eventsApi.get).mockResolvedValue({ ...lastEvent, status: 'OPEN' })
    vi.mocked(eventsApi.update).mockResolvedValue({ ...lastEvent, memo: null })
  })

  it('수정에서 메모 · 응답 마감을 비우고 저장하면 null 로 보내 지운다', async () => {
    const user = userEvent.setup()
    renderPage('/events/5/edit')
    await vi.waitFor(() => expect(input('메모 (선택)')).toHaveValue('회비 5,000원'))
    await user.clear(input('메모 (선택)'))
    await user.clear(input('응답 마감 (선택)'))
    await user.click(screen.getByRole('button', { name: '수정 내용 저장' }))
    expect(eventsApi.update).toHaveBeenCalledWith(5, expect.objectContaining({ memo: null, rsvp_deadline: null, title: '일요 정기전' }))
  })

  it('채우기는 값만 넣고 일정을 만들지 않는다 (날짜·마감은 일주일 뒤)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })  // 오늘 이후가 될 때까지 일주일씩 미루므로 '오늘'을 9/10 으로 고정한다
    vi.setSystemTime(new Date('2026-09-10T12:00:00'))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '이 내용으로 채우기' }))
    expect(eventsApi.create).not.toHaveBeenCalled()  // 폼이 제출되면 안 된다
    expect(screen.queryByRole('button', { name: '이 내용으로 채우기' })).not.toBeInTheDocument()  // 한 번 채우면 섹션이 사라진다
    expect(screen.getByText(/일정으로 채웠어요/)).toBeInTheDocument()
    expect(input('제목 (선택)')).toHaveValue('일요 정기전')
    expect(input('날짜')).toHaveValue('2026-09-13')      // 9/6 + 7일
    expect(input('시작')).toHaveValue('10:00')
    expect(input('종료')).toHaveValue('12:00')
    expect(input('장소')).toHaveValue('서초 사회체육관')
    expect(input('응답 마감 (선택)')).toHaveValue('2026-09-12')  // 마감도 +7일
    expect(input('메모 (선택)')).toHaveValue('회비 5,000원')
    // 채운 뒤 사용자가 고칠 수 있고, 제출 버튼을 눌러야 등록된다
    await user.clear(input('제목 (선택)'))
    await user.type(input('제목 (선택)'), '번개 모임')
    await user.click(screen.getByRole('button', { name: '등록하고 응답 받기' }))
    expect(eventsApi.create).toHaveBeenCalledWith(1, expect.objectContaining({ title: '번개 모임', event_date: '2026-09-13' }))
    vi.useRealTimers()
  })

  it('시작 시각을 바꾸면 종료가 2시간 뒤로 따라온다', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('button', { name: '이 내용으로 채우기' })
    await user.clear(input('시작'))
    await user.type(input('시작'), '19:30')
    expect(input('종료')).toHaveValue('21:30')
  })

  it('종료를 직접 고치면 그 진행 시간이 이후 시작 변경에도 유지된다', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('button', { name: '이 내용으로 채우기' })
    await user.clear(input('종료'))
    await user.type(input('종료'), '23:00')   // 20:00 시작 → 3시간짜리
    await user.clear(input('시작'))
    await user.type(input('시작'), '19:00')
    expect(input('종료')).toHaveValue('22:00')  // 2시간이 아니라 3시간 유지
  })

  it('지난 일정을 채운 뒤에도 시작을 바꾸면 그 일정의 길이만큼 종료가 따라온다', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '이 내용으로 채우기' }))
    expect(input('시작')).toHaveValue('10:00')
    expect(input('종료')).toHaveValue('12:00')
    await user.clear(input('시작'))
    await user.type(input('시작'), '19:00')
    expect(input('종료')).toHaveValue('21:00')  // 채우기 후에도 따라온다
  })

  it('시작이 늦어 종료가 자정을 넘으면 다음 날로 감고 그렇게 알려 준다 (docs/09 2-13)', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('button', { name: '이 내용으로 채우기' })
    await user.clear(input('시작'))
    await user.type(input('시작'), '23:00')
    expect(input('종료')).toHaveValue('01:00')
    expect(screen.getByText('다음 날 끝나요')).toBeInTheDocument()
  })

  it('마감 날짜를 고르면 마감 시각이 밤 10시로 채워진다', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('button', { name: '이 내용으로 채우기' })
    expect(input('마감 시각')).toBeDisabled()
    await user.type(input('응답 마감 (선택)'), '2026-09-19')
    expect(input('마감 시각')).toHaveValue('22:00')
    expect(input('마감 시각')).toBeEnabled()
  })

  it('반복을 고르면 같은 일정을 매주 하나씩 만든다 (날짜 · 응답 마감 +7일씩, docs/10 F-5)', async () => {
    const user = userEvent.setup()
    vi.mocked(eventsApi.create).mockClear()
    renderPage()
    await user.type(input('날짜'), '2026-12-06')
    await user.type(input('응답 마감 (선택)'), '2026-12-05')
    await user.selectOptions(screen.getByLabelText('반복'), '3')
    await user.click(screen.getByRole('button', { name: '등록하고 응답 받기' }))
    await vi.waitFor(() => expect(eventsApi.create).toHaveBeenCalledTimes(3))
    const calls = vi.mocked(eventsApi.create).mock.calls.map(([, body]) => body)
    expect(calls.map((b) => b.event_date)).toEqual(['2026-12-06', '2026-12-13', '2026-12-20'])
    expect(calls.map((b) => b.rsvp_deadline)).toEqual(['2026-12-05', '2026-12-12', '2026-12-19'].map((d) => new Date(`${d}T22:00`).toISOString()))
  })

  // U-C — 주 버튼이 꺼져 있으면 왜인지 버튼 위에 한 줄로 알려 준다
  // U-C — 버튼은 늘 켜 두고, 꼭 넣어야 하는 날짜가 비었으면 눌렀을 때 그 칸을 빨갛게 표시하고 흔든다
  it('날짜를 고르지 않고 누르면 일정을 만들지 않고 날짜 칸에 오류를 표시한다', async () => {
    vi.mocked(eventsApi.create).mockClear()
    const user = userEvent.setup()
    renderPage()
    const submit = screen.getByRole('button', { name: '등록하고 응답 받기' })
    expect(submit).toBeEnabled()  // 꺼져 있으면 왜 안 되는지 알 길이 없었다
    expect(input('날짜')).not.toHaveAttribute('aria-invalid')
    await user.click(submit)
    expect(eventsApi.create).not.toHaveBeenCalled()
    expect(input('날짜')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('날짜를 골라 주세요.')).toBeInTheDocument()
    expect(input('날짜')).toHaveFocus()
    expect(input('날짜').closest('[data-shake]')).toHaveAttribute('data-shake', 'true')
  })

  it('날짜를 고르면 오류 표시가 사라지고 일정을 만든다', async () => {
    vi.mocked(eventsApi.create).mockClear()
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: '등록하고 응답 받기' }))
    expect(screen.getByText('날짜를 골라 주세요.')).toBeInTheDocument()
    await user.type(input('날짜'), '2026-12-06')
    expect(screen.queryByText('날짜를 골라 주세요.')).toBeNull()
    expect(input('날짜')).not.toHaveAttribute('aria-invalid')
    await user.click(screen.getByRole('button', { name: '등록하고 응답 받기' }))
    await vi.waitFor(() => expect(eventsApi.create).toHaveBeenCalledTimes(1))
  })

  it('수정 화면이 일정을 불러오는 동안에는 저장 버튼이 꺼져 있고 날짜 오류도 띄우지 않는다', async () => {
    renderPage('/events/5/edit')
    expect(screen.getByRole('button', { name: '수정 내용 저장' })).toBeDisabled()  // 아직 값을 채우기 전 — 날짜가 없는 게 아니라 불러오는 중
    expect(screen.queryByText('날짜를 골라 주세요.')).toBeNull()
    await vi.waitFor(() => expect(input('날짜')).toHaveValue('2026-09-06'))
    expect(screen.getByRole('button', { name: '수정 내용 저장' })).toBeEnabled()
  })

  // U-G — 일정 삭제는 일정 화면 머리에서 수정 화면 맨 아래로 옮겼다
  it('수정 화면 맨 아래의 "일정 삭제"는 확인을 받은 뒤에 일정을 지운다', async () => {
    vi.mocked(eventsApi.remove).mockReset().mockResolvedValue(undefined)
    vi.mocked(eventsApi.update).mockClear()
    const user = userEvent.setup()
    renderPage('/events/5/edit')
    await user.click(await screen.findByRole('button', { name: '일정 삭제' }))
    expect(useFeedback.getState().pending?.title).toBe('일정을 삭제할까요?')
    expect(eventsApi.remove).not.toHaveBeenCalled()  // 확인 전에는 지우지 않는다
    expect(eventsApi.update).not.toHaveBeenCalled()  // 폼 안의 버튼이지만 폼을 제출하지 않는다
    answerConfirm(true)
    await vi.waitFor(() => expect(eventsApi.remove).toHaveBeenCalledWith(5))
  })

  it('등록 화면과 경기 기록이 있는 일정의 수정 화면에는 "일정 삭제"가 없다', async () => {
    const created = renderPage()
    await screen.findByRole('button', { name: '이 내용으로 채우기' })
    expect(screen.queryByRole('button', { name: '일정 삭제' })).toBeNull()
    created.unmount()

    vi.mocked(eventsApi.get).mockResolvedValue(lastEvent)  // status DONE — 서버가 지우지 않는다
    renderPage('/events/5/edit')
    await vi.waitFor(() => expect(input('메모 (선택)')).toHaveValue('회비 5,000원'))
    expect(screen.queryByRole('button', { name: '일정 삭제' })).toBeNull()
  })
})
