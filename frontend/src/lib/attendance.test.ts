import { describe, expect, it } from 'vitest'
import type { AttendanceList, AttendanceStatus, AttendanceView, PlayerCard } from '../api/types'
import { byPressed, moveAttendance } from './attendance'

const row = (id: number, status: AttendanceStatus, responded_at: string | null = null): AttendanceView => ({
  player: { id, kind: 'MEMBER', display_name: `선수${id}` } as PlayerCard,
  status, note: null, responded_at, registered_by: null, registered_by_name: null,
  team_lock_request_player_id: null, team_lock_request_player_name: null, can_edit: false,
})
const list = (): AttendanceList => ({
  items: [row(1, 'ATTEND'), row(2, 'ATTEND'), row(3, 'WAITLIST'), row(4, 'PENDING'), row(5, 'ABSENT')],
  summary: { attend: 2, absent: 1, pending: 1, waitlist: 1, guest_count: 0, position_counts: { PG: 0, SG: 0, SF: 0, PF: 0, C: 0 }, handler_count: 0, bigman_count: 0, warnings: [] },
  my_player_id: 1,
})
const statusOf = (l: AttendanceList, id: number) => l.items.find((i) => i.player.id === id)?.status

describe('moveAttendance — 매니저가 바꾼 참석 상태를 서버 답 전에 목록에 먼저 반영', () => {
  it('참석을 불참으로 바꾸면 그 사람의 상태와 인원 수가 같이 바뀐다', () => {
    const next = moveAttendance(list(), 2, 'ABSENT')
    expect(statusOf(next, 2)).toBe('ABSENT')
    expect(next.summary).toMatchObject({ attend: 1, absent: 2, pending: 1, waitlist: 1 })
  })

  it('미응답 · 대기 · 불참을 참석으로 바꾸면 나온 묶음에서 한 명이 줄고 참석이 는다', () => {
    expect(moveAttendance(list(), 4, 'ATTEND').summary).toMatchObject({ attend: 3, pending: 0 })
    expect(moveAttendance(list(), 3, 'ATTEND').summary).toMatchObject({ attend: 3, waitlist: 0 })
    expect(moveAttendance(list(), 5, 'ATTEND').summary).toMatchObject({ attend: 3, absent: 0 })
  })

  it('받은 목록은 건드리지 않는다 (실패하면 그대로 되돌려야 한다)', () => {
    const before = list()
    moveAttendance(before, 2, 'ABSENT')
    expect(statusOf(before, 2)).toBe('ATTEND')
    expect(before.summary.attend).toBe(2)
  })

  it('없는 사람이거나 이미 그 상태면 받은 목록을 그대로 돌려준다', () => {
    const before = list()
    expect(moveAttendance(before, 99, 'ABSENT')).toBe(before)
    expect(moveAttendance(before, 1, 'ATTEND')).toBe(before)
  })
})

describe('byPressed — 참석을 먼저 누른 사람부터 (매니저의 "누른 순")', () => {
  const ids = (rows: AttendanceView[]) => rows.map((r) => r.player.id)

  it('받은 순서와 상관없이 누른 시각이 이른 사람이 앞에 온다', () => {
    const rows = [row(1, 'ATTEND', '2026-12-22T10:05:00Z'), row(2, 'ATTEND', '2026-12-22T10:01:00.250000Z'), row(3, 'ATTEND', '2026-12-22T10:01:00Z')]
    expect(ids(byPressed(rows))).toEqual([3, 2, 1])
  })

  it('누른 시각이 없는 사람은 받은 순서대로 맨 뒤에 둔다', () => {
    const rows = [row(4, 'ATTEND'), row(1, 'ATTEND', '2026-12-22T10:05:00Z'), row(5, 'ATTEND'), row(2, 'ATTEND', '2026-12-22T10:01:00Z')]
    expect(ids(byPressed(rows))).toEqual([2, 1, 4, 5])
  })

  it('받은 배열은 건드리지 않는다', () => {
    const rows = [row(1, 'ATTEND', '2026-12-22T10:05:00Z'), row(2, 'ATTEND', '2026-12-22T10:01:00Z')]
    byPressed(rows)
    expect(ids(rows)).toEqual([1, 2])
  })
})
