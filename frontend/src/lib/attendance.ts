import type { AttendanceList, AttendanceStatus } from '../api/types'

const COUNT_KEY = { ATTEND: 'attend', ABSENT: 'absent', PENDING: 'pending', WAITLIST: 'waitlist' } as const satisfies Record<AttendanceStatus, string>

/**
 * 매니저가 한 사람의 참석 상태를 바꿨을 때, 서버 답을 기다리지 않고 목록에 먼저 반영한 모습.
 * 그 사람의 상태와 묶음별 인원 수만 옮긴다 — 포지션 수 · 주의 문구는 서버가 다시 계산해 주는 값을 기다린다.
 * 받은 목록은 건드리지 않는다 (저장이 실패하면 그대로 되돌린다).
 */
export function moveAttendance(list: AttendanceList, playerId: number, status: 'ATTEND' | 'ABSENT'): AttendanceList {
  const row = list.items.find((i) => i.player.id === playerId)
  if (!row || row.status === status) return list
  return {
    ...list,
    items: list.items.map((i) => (i === row ? { ...i, status } : i)),
    summary: {
      ...list.summary,
      [COUNT_KEY[row.status]]: Math.max(0, list.summary[COUNT_KEY[row.status]] - 1),
      [COUNT_KEY[status]]: list.summary[COUNT_KEY[status]] + 1,
    },
  }
}
