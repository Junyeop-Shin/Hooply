/** 화면 여러 곳이 같은 형식으로 날짜를 보여 주도록 모아 둔 표시용 헬퍼. */
import type { EventView } from '../api/types'
import { L, count } from './i18n'

const WEEK_KO = ['일', '월', '화', '수', '목', '금', '토']  // i18n-ok — 한국어 쪽 날짜 문구에만 쓰는 요일 글자. 영어는 아래 WEEK_SHORT · WEEK_LONG
const WEEK_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
// 영어 화면의 날짜 (docs/12 §3) — "Sun, Dec 27" · "Dec 27". 스크린리더에 읽어 줄 말만 줄이지 않고 적는다 ("Sunday, December 27")
const WEEK_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const WEEK_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/**
 * 시각을 "10:00~12:00" 으로 (자정을 넘으면 "22:00~00:30(다음 날)", 종료가 없으면 시작만, 시작이 없으면 빈 문자열).
 * 영어는 "10:00–12:00" · "22:00–00:30 (next day)" — 시각은 그대로 24시간
 */
export function fmtTime(e: Pick<EventView, 'start_time' | 'end_time'>) {
  const start = e.start_time?.slice(0, 5), end = e.end_time?.slice(0, 5)
  if (!start) return ''
  const nextDay = end && end < start ? L('(다음 날)', ' (next day)') : ''  // 22:00~00:30 — 서버도 다음 날로 본다
  return `${start}${end ? `${L('~', '–')}${end}${nextDay}` : ''}`
}

/** 일정을 "9/20 (일) 10:00~12:00" 형태로 (자정을 넘으면 "22:00~00:30(다음 날)"). 영어는 "Sun, Sep 20, 10:00–12:00" */
export function fmtEvent(e: EventView) {
  const d = new Date(e.event_date + 'T00:00:00')
  const time = fmtTime(e)
  return L(
    `${d.getMonth() + 1}/${d.getDate()} (${WEEK_KO[d.getDay()]})${time ? ` ${time}` : ''}`,
    `${WEEK_SHORT[d.getDay()]}, ${MONTH_SHORT[d.getMonth()]} ${d.getDate()}${time ? `, ${time}` : ''}`,
  )
}

/**
 * 큰 날짜 표기의 조각 (docs/11 규칙 2 · 7) — 화면에는 숫자체로 `md`("11.29") 와 `dow`("SUN") 를 보여 주고,
 * 스크린리더에는 `ko`("11월 29일 일요일") 를 읽어 준다. 영어 화면에서는 `ko` 에 영어로 읽을 말("Sunday, November 29")이 온다
 */
export function dateParts(isoDate: string) {
  const d = new Date(isoDate + 'T00:00:00')
  return {
    md: `${d.getMonth() + 1}.${String(d.getDate()).padStart(2, '0')}`,
    dow: WEEK_EN[d.getDay()],
    ko: L(`${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEK_KO[d.getDay()]}요일`, `${WEEK_LONG[d.getDay()]}, ${MONTH_LONG[d.getMonth()]} ${d.getDate()}`),
  }
}

/**
 * 응답 마감 시각을 "9/20 오후 10:00" 으로 (기기 시각 기준). 영어는 "Sep 20, 22:00".
 * 형식이 고정이라 직접 만든다 — 브라우저의 지역 표기(Intl)는 처음 부를 때 느리고 기기마다 표기가 조금씩 다르다
 */
export function fmtDeadline(iso: string) {
  const d = new Date(iso)
  const h = d.getHours()
  return L(
    `${d.getMonth() + 1}/${d.getDate()} ${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`,
    `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}, ${String(h).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
  )
}

/** 마지막 접속을 "방금 · 3시간 전 · 5일 전 · 9/20" 처럼 (서버가 10분 단위로만 남긴다). 팀원 관리 화면. 영어는 "just now · 3 hours ago · 5 days ago · Sep 20" */
export function fmtLastSeen(iso: string, now = new Date()) {
  const min = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000)
  if (min < 15) return L('방금', 'just now')
  if (min < 60) return L(`${min}분 전`, `${min} min ago`)
  if (min < 24 * 60) return L(`${Math.floor(min / 60)}시간 전`, `${count(Math.floor(min / 60), 'hour')} ago`)
  if (min < 30 * 24 * 60) return L(`${Math.floor(min / (24 * 60))}일 전`, `${count(Math.floor(min / (24 * 60)), 'day')} ago`)
  const d = new Date(iso)
  return L(`${d.getMonth() + 1}/${d.getDate()}`, `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`)
}

/** 날짜만 "9/20" 으로 (ISO 날짜 "2026-09-20" 에서 — 시간대와 무관하게 적힌 그대로). 영어는 "Sep 20". 기록 목록의 좁은 날짜 칸 (components/stats) */
export function fmtDay(isoDate: string) {
  const [, m, d] = isoDate.split('-').map(Number)
  return L(`${m}/${d}`, `${MONTH_SHORT[m - 1]} ${d}`)
}

/** 달 "2026-09" → "2026년 9월". 영어는 "Sep 2026". 리더보드의 기간 고르기 */
export function fmtMonth(isoMonth: string) {
  const [y, m] = isoMonth.split('-').map(Number)
  return L(`${y}년 ${m}월`, `${MONTH_SHORT[m - 1]} ${y}`)
}
