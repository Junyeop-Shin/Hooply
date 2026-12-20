/** 쿼터 기록 화면(S-15)의 초안 판단 — 화면 밖에서 시험할 수 있게 뺐다 */
import type { PlayerCard, QuarterView } from '../api/types'

/** 득점 상한 — 백엔드 app/schemas/game.py 와 같은 값 (한 쿼터 한 팀) */
export const MAX_SCORE = 99

type Lineup = { black: number[]; white: number[]; home: number; away: number }

/** 두 칸의 팀과 출전 명단을 한 줄로 (순서 무관) */
export const lineupSig = (q: Lineup) =>
  `${q.home}:${[...q.black].sort((a, b) => a - b).join(',')}|${q.away}:${[...q.white].sort((a, b) => a - b).join(',')}`

/**
 * 점수가 0:0 이고 만든 뒤 명단을 건드리지 않은 쿼터 — 지워도 잃는 것이 없어 묻지 않는다.
 * seed(만들 때의 명단)가 없는 쿼터는 서버에서 받은 기록이라 늘 묻는다.
 */
export const isPristineQuarter = (q: Lineup & { black_score: number; white_score: number; seed?: string }) =>
  q.black_score === 0 && q.white_score === 0 && q.seed !== undefined && q.seed === lineupSig(q)

/** 출전을 팀마다 5명씩 채운 쿼터 */
export const isFullQuarter = (q: Lineup) => q.black.length === 5 && q.white.length === 5

/**
 * 저장할 쿼터 나누기. 저장은 전체 교체(PUT)라 목록에서 빠진 서버 쿼터는 지워진다.
 * - full: 5명씩 채운 쿼터 — 보낸다
 * - later: 덜 채운 **새** 쿼터 — 보내지 않고 이 기기에 남긴다
 * - blocked: 덜 채운 쿼터인데 그 번호가 이미 저장돼 있다 — 빼고 보내면 서버 기록이 지워지므로 저장을 막는다
 */
export function splitForSave<T extends Lineup & { quarter_no: number }>(draft: T[], savedNos: number[]) {
  const saved = new Set(savedNos)
  const partial = draft.filter((q) => !isFullQuarter(q))
  return {
    full: draft.filter(isFullQuarter),
    later: partial.filter((q) => !saved.has(q.quarter_no)),
    blocked: partial.filter((q) => saved.has(q.quarter_no)),
  }
}

type QuarterDraft = Lineup & { quarter_no: number; black_score: number; white_score: number; duration_min: number; seed?: string }

/** 쿼터 하나를 비교용 한 줄로 — 명단 순서와 seed(화면에서 만든 표시)는 무시한다 */
const quarterSig = (q: QuarterDraft) => `${q.quarter_no}|${q.black_score}:${q.white_score}|${q.duration_min}|${lineupSig(q)}`

/**
 * 화면의 초안이 서버 기록(fromServer)을 그대로 옮겨 온 것과 같은가 — 매니저가 아직 아무것도 고치지 않았다는 뜻.
 * 서버 기록이 없을 때는 빈 쿼터 1개를 미리 만들어 주므로, 그 쿼터가 만든 그대로(0:0 · 명단 그대로)면 역시 "안 고쳤다".
 * 다른 기기에서 기록이 바뀌어 서버 기록이 달라졌을 때, 이 값이 참이면 조용히 새 기록으로 바꿔 끼우고 거짓이면 매니저에게 알린다.
 */
export function draftMatchesServer(draft: QuarterDraft[], fromServer: QuarterDraft[]): boolean {
  if (fromServer.length === 0) return draft.every(isPristineQuarter)
  return draft.length === fromServer.length && draft.every((q, i) => quarterSig(q) === quarterSig(fromServer[i]))
}

/** 점수 색 — 진 쪽만 흐리게, 비기면 둘 다 진하게 (블랙이 늘 진해 보이지 않게) */
export const scoreTone = (mine: number, other: number) => (mine < other ? 'text-muted' : 'text-ink')

/** 쿼터 입력. black/white 는 두 칸(첫째 · 둘째)의 득점·출전이고, 그 칸에 선 팀이 home/away (2팀이면 늘 1 · 2) */
export type Draft = {
  quarter_no: number; black_score: number; white_score: number; duration_min: number; black: number[]; white: number[]; home: number; away: number
  /** 이 화면에서 새로 만든 쿼터의 처음 명단 — 점수도 명단도 그대로면 지울 때 묻지 않는다. 서버에서 받은 쿼터는 없음 */
  seed?: string
}
export type SideKey = 'black' | 'white'
/** 확정 배정 밖에서 매니저가 팀 명단에 넣은 사람 (그날 늦게 온 회원·게스트·팀을 옮긴 사람). 팀 번호 → player_id */
export type Extra = Record<number, number[]>

/** 쿼터 길이 — 백엔드 app/schemas/game.py 와 같은 값 */
export const DEFAULT_DURATION = 8
const MIN_DURATION = 1
const MAX_DURATION = 10
export const DURATIONS = Array.from({ length: MAX_DURATION - MIN_DURATION + 1 }, (_, k) => MIN_DURATION + k)

/** 서버 기록 → 비교용 한 줄 · 초안. 저장 직후 다시 받은 기록으로 초안의 바탕을 맞출 때도 쓴다 */
export const serverKey = (items: QuarterView[]) => JSON.stringify(items.map((q) => [
  q.quarter_no, q.black_score, q.white_score, q.duration_min, q.home_squad_no, q.away_squad_no, q.lineups.map((l) => `${l.player_id}${l.side}`).sort(),
]))
export const toDrafts = (items: QuarterView[]): Draft[] => items.map((q) => ({ quarter_no: q.quarter_no, black_score: q.black_score, white_score: q.white_score, duration_min: q.duration_min, home: q.home_squad_no ?? 1, away: q.away_squad_no ?? 2, black: q.lineups.filter((l) => l.side === 'BLACK').map((l) => l.player_id), white: q.lineups.filter((l) => l.side === 'WHITE').map((l) => l.player_id) }))
/** 두 칸 전원 체크 — 두 팀에 다 든 사람(팀을 옮긴 사람)은 첫째 칸에만 */
export const everyone = (home: number[], away: number[]) => { const black = [...new Set(home)]; return { black, white: [...new Set(away)].filter((pid) => !black.includes(pid)) } }

export const uniq = (ids: number[]) => [...new Set(ids)]
export const stub = (id: number, name: string): PlayerCard => ({
  id, user_id: null, kind: 'MEMBER', display_name: name, role: 'PLAYER', profile_image_url: null,
  skill_grade: null, primary_position: null, playable_positions: [], attendance_rate: null, skill_confidence: null, height_cm: null,
})
