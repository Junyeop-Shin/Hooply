/**
 * S-10 일정 화면 — 끝난 일정의 "경기 전 안내".
 * 배정 설명(AI) · 단체방에 팀 구성 보내기 · 추천 전술은 경기 전에 보는 것이다. 종료 시각이 지난 일정에서는 접어 두고,
 * 펼칠 때만 불러온다 — 전에는 끝난 일정을 열 때마다 AI 호출 세 번이 나가고 화면이 휴대폰 세 장 반 길이였다.
 * 아직 끝나지 않은 일정은(경기 중에 쿼터를 기록하는 동안에도) 전처럼 펼쳐져 있다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { configure, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdoptedAssignment, AttendanceList, EventView, PlayerCard, TacticRecommendation, TeamDetail, UserDetail } from '../api/types'

vi.mock('../api/auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api/auth')>()), authApi: { me: vi.fn() } }))
vi.mock('../api/events', () => ({ eventsApi: { get: vi.fn(), attendances: vi.fn() } }))
vi.mock('../api/assignments', () => ({ assignmentsApi: { adopted: vi.fn(), aiExplanation: vi.fn(), aiMessage: vi.fn() } }))
vi.mock('../api/tactics', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api/tactics')>()), tacticsApi: { recommend: vi.fn(), aiRecommend: vi.fn() } }))
vi.mock('../api/teams', () => ({ teamsApi: { get: vi.fn() } }))
// 경기 결과 카드는 쿼터 기록을 따로 부른다 — 이 테스트는 그 아래만 본다
vi.mock('../components/event-cards', async (importOriginal) => ({ ...(await importOriginal<typeof import('../components/event-cards')>()), ResultCard: () => null, SurveyProgressCard: () => null }))

import { assignmentsApi } from '../api/assignments'
import { authApi } from '../api/auth'
import { eventsApi } from '../api/events'
import { tacticsApi } from '../api/tactics'
import { teamsApi } from '../api/teams'
import { EventDetailPage } from './events'

configure({ asyncUtilTimeout: 4000 })

/** 2026-12-20 10:00~12:00 경기 — 팀 배정이 확정됐고 쿼터를 기록했다 */
const event = (over: Partial<EventView> = {}): EventView => ({
  id: 7, team_id: 1, title: '일요 정기전', event_date: '2026-12-20', start_time: '10:00:00', end_time: '12:00:00',
  venue: '서초 사회체육관', rsvp_deadline: null, status: 'DONE', memo: null, attend_count: 10, my_attendance: 'ATTEND', rsvp_open: false,
  my_role: 'MANAGER', adopted_candidate_id: 3, run_count: 1, my_squad_name: '블랙', my_assigned_position: 'PG', quarter_count: 8,
  survey_open: true, my_survey_submitted: false, survey_responded: 0, survey_total: 10,
  capacity: null, waitlist_count: 0, my_waitlist_no: null, ...over,
})
const player = (id: number, name: string) => ({ id, user_id: id, kind: 'MEMBER', display_name: name, role: 'PLAYER', primary_position: 'PG', skill_grade: null }) as unknown as PlayerCard
const adopted: AdoptedAssignment = {
  run_id: 1, candidate_id: 3, strategy: 'BALANCED' as AdoptedAssignment['strategy'], explanation: '규칙으로 쓴 배정 설명', my_squad_no: 1, my_player_id: 1,
  my_assigned_position: 'PG', adopted_at: null, skill_spread: null, total_score: null, editable: false, unassigned: [],
  squads: [
    { squad_no: 1, squad_name: '블랙', avg_skill: null, members: [player(1, '허재')], assigned_positions: { 1: 'PG' }, manual_override_ids: [], avg_height_cm: null },
    { squad_no: 2, squad_name: '화이트', avg_skill: null, members: [player(2, '양동근')], assigned_positions: { 2: 'PG' }, manual_override_ids: [], avg_height_cm: null },
  ],
}
const attendances: AttendanceList = {
  items: [], my_player_id: 1,
  summary: { attend: 10, absent: 0, pending: 0, waitlist: 0, guest_count: 0, position_counts: { PG: 2, SG: 2, SF: 2, PF: 2, C: 2 }, handler_count: 0, bigman_count: 0, warnings: [] },
}
const recommendation: TacticRecommendation = { event_id: 7, zone: false, fit_min: 60, presets_version: 1, can_edit: true, my_squad_no: 1, squads: [] }

function renderAt(now: string, e = event()) {
  vi.setSystemTime(new Date(now))
  vi.mocked(eventsApi.get).mockResolvedValue(e)
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/events/7']}><Routes><Route path="/events/:eventId" element={<EventDetailPage />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  )
}
const fold = () => screen.queryByRole('button', { name: /^경기 전 안내/ })
/** 배정 결과(두 팀 명단)까지 그려진 뒤 */
const settled = async () => { await screen.findByRole('heading', { name: '배정 결과' }); await screen.findByText('양동근') }

describe('EventDetailPage — 끝난 일정의 경기 전 안내', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })  // 시계만 고정 — 화면이 기다리는 타이머는 그대로
    localStorage.clear()
    vi.mocked(authApi.me).mockResolvedValue({ id: 1, name: '허재', onboarding_completed: true, tutorial_state: 'OFF', tutorial_tips_seen: [] } as unknown as UserDetail)
    vi.mocked(eventsApi.attendances).mockResolvedValue(attendances)
    vi.mocked(assignmentsApi.adopted).mockReset().mockResolvedValue(adopted)
    vi.mocked(assignmentsApi.aiExplanation).mockReset().mockResolvedValue({ fallback: true, text: '규칙으로 쓴 배정 설명' } as never)
    vi.mocked(assignmentsApi.aiMessage).mockReset().mockResolvedValue({ fallback: true, in_assignment: true, text: '규칙으로 쓴 배정 설명' } as never)
    vi.mocked(tacticsApi.recommend).mockReset().mockResolvedValue(recommendation)
    vi.mocked(tacticsApi.aiRecommend).mockReset()
    vi.mocked(teamsApi.get).mockResolvedValue({ id: 1, name: '일요 코트메이트' } as TeamDetail)
  })
  afterEach(() => { vi.useRealTimers() })

  it('끝난 일정(매니저) — 배정 결과는 그대로 보이고, 배정 설명 · 팀 구성 보내기 · 추천 전술은 접혀 있어 부르지 않는다', async () => {
    renderAt('2026-12-20T12:30:00')
    await settled()
    expect(fold()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: '카카오톡 공유' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '이 팀에 맞는 전술' })).not.toBeInTheDocument()
    expect(assignmentsApi.aiExplanation).not.toHaveBeenCalled()
    expect(tacticsApi.recommend).not.toHaveBeenCalled()
  })

  it('펼치면 그때 불러와 보여 준다', async () => {
    const user = userEvent.setup()
    renderAt('2026-12-20T12:30:00')
    await settled()
    await user.click(fold()!)
    expect(fold()).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByRole('heading', { name: '이 팀에 맞는 전술' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: '카카오톡 공유' })).toBeInTheDocument()
    expect(await screen.findByText('이렇게 배정한 이유')).toBeInTheDocument()
    expect(assignmentsApi.aiExplanation).toHaveBeenCalledTimes(1)
    expect(tacticsApi.recommend).toHaveBeenCalledTimes(1)
  })

  it('아직 끝나지 않은 일정은 쿼터를 기록하는 중이어도 전처럼 펼쳐져 있다 (접는 줄이 없다)', async () => {
    renderAt('2026-12-20T11:00:00', event({ quarter_count: 2 }))
    await settled()
    expect(await screen.findByRole('heading', { name: '이 팀에 맞는 전술' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: '카카오톡 공유' })).toBeInTheDocument()
    expect(fold()).not.toBeInTheDocument()
    expect(assignmentsApi.aiExplanation).toHaveBeenCalledTimes(1)
  })

  it('끝난 일정(팀원) — AI 한마디와 내 팀 전술도 접혀 있다가 펼칠 때 부른다', async () => {
    const user = userEvent.setup()
    renderAt('2026-12-21T09:00:00', event({ my_role: 'PLAYER' }))
    await settled()
    expect(assignmentsApi.aiMessage).not.toHaveBeenCalled()
    expect(tacticsApi.recommend).not.toHaveBeenCalled()
    await user.click(fold()!)
    expect(await screen.findByText('오늘 배정')).toBeInTheDocument()
    expect(assignmentsApi.aiMessage).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: '카카오톡 공유' })).not.toBeInTheDocument()  // 공유는 매니저만
  })
})
