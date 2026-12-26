import { api } from './client'
import type { RecapView } from './types'

/** 연말 리캡 — 팀의 한 해와 내 기록. 여는 시각 전에는 매니저만 내용을 받는다 (팀원에게는 team · me 가 null) */
export const recapApi = {
  get: (teamId: number) => api<RecapView>(`/teams/${teamId}/recap`),
}

/**
 * 홈 배너와 리캡 화면이 같이 쓰는 캐시 키. ['team', teamId] 아래에 둬서 쿼터 기록을 저장 · 삭제하면(pages/quarters 가 ['team'] 을 무효화)
 * 리캡도 다시 받는다 — 마지막 경기 기록을 넣은 직후에 바로 새 숫자가 보인다.
 * 끝의 숫자는 응답 모양 판 — 기기에 남겨 둔 캐시(lib/saved-cache)는 일주일까지 되살아나므로, 응답 모양을 바꾸면 올려서
 * 예전 모양으로 남은 값을 새 화면이 그리지 않게 한다 (2: 개근 · 한 짝 콤비 → 세 짝 콤비 · 최고의 쿼터 명단)
 */
export const recapKey = (teamId: number) => ['team', teamId, 'recap', 2] as const
