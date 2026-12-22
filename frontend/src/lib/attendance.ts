import type { AttendanceList, AttendanceStatus, AttendanceView } from '../api/types'

/**
 * 누른 순 — 참석을 먼저 누른 사람부터 (매니저만 본다: 누른 시각은 서버가 매니저에게만 준다).
 * 누른 시각이 없는 줄은 받은 순서대로 맨 뒤에 둔다. 받은 배열은 건드리지 않는다.
 */
export function byPressed(rows: AttendanceView[]): AttendanceView[] {
  const at = (r: AttendanceView) => (r.responded_at ? Date.parse(r.responded_at) : Infinity)
  return [...rows].sort((a, b) => {
    const x = at(a), y = at(b)
    return x === y ? 0 : x < y ? -1 : 1  // 둘 다 없으면(Infinity) 받은 순서 그대로
  })
}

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
