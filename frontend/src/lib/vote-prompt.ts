/**
 * 경기 후 투표 안내를 띄울 일정 고르기 — 홈 머리의 LAST GAME 줄과 팀 화면의 띠가 같은 규칙을 쓴다 (docs/09 3-9).
 *
 * 내가 참석했고 투표가 열린, 일주일 안의 일정 중 **가장 최근 하나**만 본다. 그 일정에 이미 투표했으면 안내는 없다 —
 * 그 전 일정으로 되돌아가 다시 묻지 않는다(이번 경기에 투표했더니 지난주 경기가 대신 뜨는 일이 없게).
 * 일주일보다 오래된 일정은 대상이 아니라서, 투표를 몇 주 걸러도 안내가 쌓이지 않는다. 투표 화면 자체는 링크로 계속 열 수 있다.
 */
import { localISODate, type EventView } from '../api/types'

/** 이 날짜(포함)부터의 일정만 안내한다 — 지금으로부터 7일 전 */
export function voteCutoff(now: number): string {
  return localISODate(new Date(now - 7 * 86_400_000))
}

export function pendingVote(events: EventView[], cutoff: string): EventView | null {
  const latest = events
    .filter((e) => e.status !== 'CANCELED' && e.survey_open && e.my_attendance === 'ATTEND' && e.event_date >= cutoff)
    .sort((a, b) => b.event_date.localeCompare(a.event_date) || (b.start_time ?? '').localeCompare(a.start_time ?? ''))[0]
  return latest && !latest.my_survey_submitted ? latest : null
}
