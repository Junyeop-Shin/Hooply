import { api } from './client'
import type {
  AdoptedAssignment,
  AiExplanation,
  AiMessage,
  AssignmentRunRequest,
  AssignmentRunView,
  CandidateView,
  ConstraintSet,
  RankingView,
  ValidateResult,
} from './types'

export const rankingsApi = {
  latest: (teamId: number) => api<RankingView>(`/teams/${teamId}/rankings/latest`),
  create: (teamId: number, player_ids: number[], tiers: number[]) =>
    api<RankingView>(`/teams/${teamId}/rankings`, { method: 'POST', body: { player_ids, tiers } }),
  /** 저장한 순서 버전들(최신순) — "지난 순서 불러오기" */
  history: (teamId: number) => api<{ items: RankingView[] }>(`/teams/${teamId}/rankings`),
}

export const assignmentsApi = {
  validate: (eventId: number, body: AssignmentRunRequest) =>
    api<ValidateResult>(`/events/${eventId}/assignments:validate`, { method: 'POST', body }),
  run: (eventId: number, body: AssignmentRunRequest) =>
    api<AssignmentRunView>(`/events/${eventId}/assignments`, { method: 'POST', body }),
  lastConstraints: (eventId: number) => api<ConstraintSet>(`/events/${eventId}/assignments/last-constraints`),
  /** 이 일정의 배정 실행 이력 (최신순, 매니저) — 돌아왔을 때 마지막 조건을 되살리는 데 쓴다 */
  runs: (eventId: number) => api<{ items: AssignmentRunView[] }>(`/events/${eventId}/assignments`),
  getRun: (runId: number) => api<AssignmentRunView>(`/assignments/runs/${runId}`),
  /** 그룹 교환: a 는 b 의 팀으로, b 는 a 의 팀으로. 한쪽만 보내면 일방 이동 — 3팀이면 toSquadNo 로 옮길 팀을 준다. 묶음은 서버가 통째로 움직인다 */
  exchange: (candidateId: number, aIds: number[], bIds: number[], toSquadNo?: number) =>
    api<CandidateView>(`/assignments/candidates/${candidateId}`, { method: 'PATCH', body: { exchanges: [{ a_player_ids: aIds, b_player_ids: bIds, to_squad_no: toSquadNo ?? null }] } }),
  reset: (candidateId: number) => api<CandidateView>(`/assignments/candidates/${candidateId}:reset`, { method: 'POST' }),
  adopt: (candidateId: number) => api<CandidateView>(`/assignments/candidates/${candidateId}:adopt`, { method: 'POST' }),
  adopted: (eventId: number) => api<AdoptedAssignment>(`/events/${eventId}/assignment/adopted`),
  /** 확정한 팀에 사람 넣기 (매니저, 쿼터 기록 전까지) */
  addToAdopted: (eventId: number, playerId: number, squadNo: number) =>
    api<AdoptedAssignment>(`/events/${eventId}/assignment/adopted:add`, { method: 'POST', body: { player_id: playerId, squad_no: squadNo } }),
  /** AI 배정 설명 (매니저용, LangChain 체인 A). 같은 배정이면 서버가 저장해 둔 결과를 준다 */
  aiExplanation: (candidateId: number) => api<AiExplanation>(`/assignments/candidates/${candidateId}/ai-explanation`, { method: 'POST' }),
  /** AI 한마디 (팀원용, 체인 B) — 내 것만 */
  aiMessage: (eventId: number) => api<AiMessage>(`/events/${eventId}/assignment/adopted/ai-message`),
}
