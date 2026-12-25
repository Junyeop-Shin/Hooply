/**
 * 로그인 상태 (zustand). 토큰은 localStorage 에 유지해 새로고침해도 로그인이 풀리지 않게 한다.
 * 사용자 정보(UserDetail)는 서버 상태이므로 여기 두지 않고 TanStack Query 로 조회한다.
 */
import { create } from 'zustand'
import { API_ORIGIN } from '../lib/env'
import { clearDrafts } from '../lib/drafts'
import { clearSavedCache } from '../lib/saved-cache'
import { persist } from 'zustand/middleware'
import type { TokenPair } from '../api/types'
import { queryClient } from '../queryClient'

/** localStorage 키 (zustand persist) */
export const AUTH_STORAGE_KEY = 'hooply-auth'

interface AuthState {
  accessToken: string | null
  refreshToken: string | null
  /**
   * access 토큰이 만료되는 시각 (이 기기의 시계, ms). 토큰을 받은 순간 + 토큰에 적힌 수명(exp − iat)이라 기기 시계가 서버와
   * 달라도 맞는다. api/client 가 만료된 것을 알면 401 을 받기 전에 미리 갱신한다. null = 모른다 (이 값이 생기기 전의 로그인 ·
   * 수명을 읽을 수 없는 토큰) — 그때는 전처럼 401 을 받은 뒤 갱신한다
   */
  accessExpiresAt: number | null
  setTokens: (pair: TokenPair) => void
  /** 로그인 — 캐시 · 기기에 남긴 화면(lib/saved-cache) · 화면 초안(lib/drafts)을 비우고 토큰을 넣는다 (다른 계정의 데이터 · 입력이 남지 않게) */
  login: (pair: TokenPair) => void
  logout: () => void
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      accessToken: null,
      refreshToken: null,
      accessExpiresAt: null,
      setTokens: (pair) => set(held(pair)),
      login: (pair) => { queryClient.clear(); clearDrafts(); clearSavedCache(); set(held(pair)) },
      logout: () => {
        const refresh = useAuthStore.getState().refreshToken
        if (refresh) {
          // api() 를 쓰면 client ↔ store 순환 import 라 fetch 를 직접 쓴다. keepalive: 화면을 닫아도 요청은 끝까지 간다
          fetch(`${API_ORIGIN}/api/v1/auth/logout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: refresh }), keepalive: true }).catch(() => {})
        }
        queryClient.clear(); clearDrafts(); clearSavedCache(); set({ accessToken: null, refreshToken: null, accessExpiresAt: null })
      },
    }),
    { name: AUTH_STORAGE_KEY },
  ),
)

/** JWT 의 내용(payload). 서명 검증은 서버가 한다 — 여기서는 적힌 값을 읽기만 한다. 읽지 못하면 null */
function tokenPayload(token: string | null): Record<string, unknown> | null {
  if (!token) return null
  try {
    const p: unknown = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return p && typeof p === 'object' ? (p as Record<string, unknown>) : null
  } catch { return null }
}

/** access 토큰의 사용자(JWT sub) — "다른 계정으로 바뀌었나"만 본다 */
export function tokenUser(token: string | null): string | null {
  return String(tokenPayload(token)?.sub ?? '') || null
}

/** 토큰의 수명(ms) — 발급(iat)에서 만료(exp)까지. 둘 다 서버 시계라 차이만 쓴다. 읽지 못하면 null */
export function tokenLifetimeMs(token: string | null): number | null {
  const p = tokenPayload(token)
  const iat = Number(p?.iat), exp = Number(p?.exp)
  return p && Number.isFinite(iat) && Number.isFinite(exp) && exp > iat ? (exp - iat) * 1000 : null
}

/** 방금 받은 토큰 쌍을 저장할 모양으로 — 만료 시각은 지금(받은 순간)부터 센다 */
function held(pair: TokenPair) {
  const life = tokenLifetimeMs(pair.access_token)
  return { accessToken: pair.access_token, refreshToken: pair.refresh_token, accessExpiresAt: life === null ? null : Date.now() + life }
}

/**
 * 탭끼리 토큰 맞추기. 다른 탭이 refresh 로 토큰을 바꾸거나(회전) 로그아웃하면 localStorage 가 바뀌고
 * 이 탭에는 'storage' 이벤트가 온다 — 그 값을 읽어 와서, 이미 버려진 refresh 토큰으로 요청하다 로그아웃되지 않게 한다.
 */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== null && e.key !== AUTH_STORAGE_KEY) return  // key=null 은 저장소 전체 비우기
    const before = useAuthStore.getState().accessToken
    Promise.resolve(useAuthStore.persist.rehydrate()).then(() => {
      if (e.newValue === null) useAuthStore.setState({ accessToken: null, refreshToken: null, accessExpiresAt: null })  // 키가 지워졌다
      const after = useAuthStore.getState().accessToken
      // 다른 탭에서 로그아웃했거나 다른 계정으로 로그인했다 → 이 탭의 서버 캐시 · 초안도 비운다 (앞 계정의 화면이 남지 않게).
      // 토큰 회전(같은 사람)은 그대로 둔다
      if ((before !== null && after === null) || (before !== null && after !== null && tokenUser(before) !== tokenUser(after))) { queryClient.clear(); clearDrafts(); clearSavedCache() }
    }).catch(() => { /* 저장소를 못 읽으면 그대로 */ })
  })
}

export const useIsLoggedIn = () => useAuthStore((s) => s.accessToken !== null)
