/** 경기 후 투표 안내를 띄울 일정 고르기 — 홈의 LAST GAME 줄과 팀 화면의 띠가 같이 쓴다. */
import { describe, expect, it } from 'vitest'
import type { EventView } from '../api/types'
import { pendingVote, voteCutoff } from './vote-prompt'

const ev = (id: number, date: string, over: Partial<EventView> = {}) =>
  ({ id, team_id: 1, event_date: date, start_time: '10:00:00', status: 'DONE', survey_open: true, my_attendance: 'ATTEND', my_survey_submitted: false, ...over }) as EventView
const CUTOFF = '2026-12-20'

describe('pendingVote', () => {
  it('내가 참석했고 투표가 열린 일정 중 가장 최근 하나를 고른다', () => {
    expect(pendingVote([ev(1, '2026-12-20'), ev(3, '2026-12-27'), ev(2, '2026-12-23')], CUTOFF)?.id).toBe(3)
  })

  it('가장 최근 일정에 이미 투표했으면, 그 전 일정에 안 했어도 다시 묻지 않는다', () => {
    expect(pendingVote([ev(1, '2026-12-20'), ev(2, '2026-12-27', { my_survey_submitted: true })], CUTOFF)).toBeNull()
  })

  it('일주일보다 오래된 일정은 대상이 아니다 — 밀린 투표가 줄줄이 뜨지 않는다', () => {
    expect(pendingVote([ev(1, '2026-12-19'), ev(2, '2026-12-13'), ev(3, '2026-12-06')], CUTOFF)).toBeNull()
    expect(pendingVote([ev(1, '2026-12-19'), ev(2, '2026-12-20')], CUTOFF)?.id).toBe(2)  // 7일 전 당일까지
  })

  it('참석하지 않은 일정 · 투표가 아직 안 열린 일정 · 취소된 일정은 건너뛰고 그다음 최근 일정을 본다', () => {
    const skipped = [
      ev(5, '2026-12-27', { my_attendance: 'ABSENT' }),
      ev(4, '2026-12-26', { survey_open: false }),
      ev(3, '2026-12-25', { status: 'CANCELED' }),
      ev(2, '2026-12-24', { my_attendance: null }),
    ]
    expect(pendingVote([...skipped, ev(1, '2026-12-23')], CUTOFF)?.id).toBe(1)
    expect(pendingVote(skipped, CUTOFF)).toBeNull()
  })

  it('같은 날 두 경기면 늦게 시작한 쪽이 가장 최근이다', () => {
    expect(pendingVote([ev(1, '2026-12-27', { start_time: '10:00:00' }), ev(2, '2026-12-27', { start_time: '19:00:00' })], CUTOFF)?.id).toBe(2)
  })

  it('일정이 없으면 null', () => {
    expect(pendingVote([], CUTOFF)).toBeNull()
  })
})

describe('voteCutoff', () => {
  it('지금으로부터 7일 전 날짜 (기기의 날짜 기준)', () => {
    expect(voteCutoff(new Date(2026, 11, 27, 15, 30).getTime())).toBe('2026-12-20')
    expect(voteCutoff(new Date(2027, 0, 3, 0, 5).getTime())).toBe('2026-12-27')
  })
})
