import { api } from './client'
import type { TeamMembershipView, TokenPair, UserDetail } from './types'

// 내 정보 · 내 팀은 바꾸는 쪽이 늘 invalidate 하므로 화면을 옮길 때마다 다시 받지 않는다 (5분)
export const ME_STALE = 5 * 60_000

export const KAKAO_CALLBACK = () => `${window.location.origin}/auth/kakao/callback`

export interface SignupInput {
  email: string
  password: string
  name: string
  nickname?: string
  height_cm?: number
}

export const authApi = {
  signup: (input: SignupInput) =>
    api<TokenPair>('/auth/signup', { method: 'POST', body: input, auth: false }),
  login: (email: string, password: string) =>
    api<TokenPair>('/auth/login', { method: 'POST', body: { email, password }, auth: false }),
  forgotPassword: (email: string) => api<{ accepted: boolean }>('/auth/password/forgot', { method: 'POST', body: { email }, auth: false }),
  /** 재설정. `kakao_unlinked` 가 true 면 서버가 이 계정의 카카오 로그인을 끊었다 (계정 선점 방지 — 내 정보에서 다시 연결한다) */
  resetPassword: (token: string, new_password: string) => api<{ ok: boolean; kakao_unlinked?: boolean }>('/auth/password/reset', { method: 'POST', body: { token, new_password }, auth: false }),
  /** 비밀번호 변경. 서버가 다른 기기 로그인을 끊고 이 기기용 새 토큰(TokenPair)을 준다 — 바뀌는 동안은 204(본문 없음)도 받는다 */
  changePassword: (current_password: string, new_password: string) =>
    api<TokenPair | undefined>('/me/password', { method: 'POST', body: { current_password, new_password } }),
  /** 계정 삭제. 이메일 비밀번호가 있는 계정은 현재 비밀번호를 같이 보낸다 (카카오로만 쓰는 계정은 없이) */
  deleteMe: (password?: string) => api<void>('/me', { method: 'DELETE', body: password === undefined ? undefined : { password } }),
  me: () => api<UserDetail>('/me'),
  setAvatar: (data_url: string) => api<UserDetail>('/me/avatar', { method: 'POST', body: { data_url } }),
  deleteAvatar: () => api<UserDetail>('/me/avatar', { method: 'DELETE' }),
  updateMe: (patch: Partial<Pick<UserDetail, 'name' | 'nickname' | 'height_cm' | 'primary_team_id' | 'locale'>>) =>
    api<UserDetail>('/me', { method: 'PATCH', body: patch }),
  myTeams: () => api<{ items: TeamMembershipView[] }>('/me/teams'),
  // 카카오 로그인 (11.5절): 인가 URL → 카카오 → /auth/kakao/callback?code&state → 백엔드 교환
  kakaoLoginUrl: () => api<{ url: string; state: string }>(`/auth/kakao/login-url?redirect_uri=${encodeURIComponent(KAKAO_CALLBACK())}`, { auth: false }),
  kakaoCallback: (code: string, state: string) =>
    api<TokenPair & { is_new: boolean }>(`/auth/kakao/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}&redirect_uri=${encodeURIComponent(KAKAO_CALLBACK())}`, { auth: false }),
  kakaoLink: (code: string, state: string) =>
    api<UserDetail>('/auth/kakao/link', { method: 'POST', body: { code, state, redirect_uri: KAKAO_CALLBACK() } }),
  /** 카카오 연결 해제. 서버가 다른 기기 로그인을 끊고 이 기기용 새 토큰을 준다 (비밀번호가 없는 계정은 400) */
  kakaoUnlink: () => api<TokenPair>('/auth/kakao/link', { method: 'DELETE' }),
  /** 다른 기기 로그아웃. 지금까지의 로그인을 모두 끊고 이 기기용 새 토큰을 준다 */
  logoutAll: () => api<TokenPair>('/auth/logout-all', { method: 'POST' }),
}
