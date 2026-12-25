import { beforeEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '../queryClient'
import { AUTH_STORAGE_KEY, tokenLifetimeMs, tokenUser, useAuthStore } from './auth'

describe('auth store', () => {
  beforeEach(() => { useAuthStore.getState().logout(); vi.restoreAllMocks() })

  it('로그인하면 이전 계정의 서버 캐시를 비운다 (다른 사람 팀 목록이 남지 않게)', () => {
    const clear = vi.spyOn(queryClient, 'clear')
    useAuthStore.getState().login({ access_token: 'a', refresh_token: 'r', token_type: 'bearer' })
    expect(clear).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().accessToken).toBe('a')
  })

  it('로그아웃도 캐시를 비우고 토큰을 지운다', () => {
    useAuthStore.getState().setTokens({ access_token: 'a', refresh_token: 'r', token_type: 'bearer' })
    const clear = vi.spyOn(queryClient, 'clear')
    useAuthStore.getState().logout()
    expect(clear).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().accessToken).toBeNull()
  })

  it('토큰 갱신(setTokens)은 캐시를 유지한다', () => {
    const clear = vi.spyOn(queryClient, 'clear')
    useAuthStore.getState().setTokens({ access_token: 'b', refresh_token: 'r2', token_type: 'bearer' })
    expect(clear).not.toHaveBeenCalled()
  })
})

describe('auth store — access 토큰 만료 시각 (api/client 가 401 을 받기 전에 미리 갱신하는 데 쓴다)', () => {
  // 서버 시계로 발급(iat) · 만료(exp)가 적힌 토큰. 기기 시계와 한 시간 어긋나 있어도 수명(30분)만 본다
  const jwt = (iat: number, exp: number) => `h.${btoa(JSON.stringify({ sub: '1', iat, exp })).replace(/=+$/, '')}.s`
  const SERVER_NOW = 1_800_000_000

  it('토큰을 받은 순간 + 토큰에 적힌 수명 — 기기 시계가 서버와 달라도 맞는다', () => {
    const before = Date.now()
    useAuthStore.getState().setTokens({ access_token: jwt(SERVER_NOW, SERVER_NOW + 1800), refresh_token: 'r', token_type: 'bearer' })
    const at = useAuthStore.getState().accessExpiresAt
    expect(at).toBeGreaterThanOrEqual(before + 1_800_000)
    expect(at).toBeLessThanOrEqual(Date.now() + 1_800_000)
    useAuthStore.getState().login({ access_token: jwt(SERVER_NOW, SERVER_NOW + 600), refresh_token: 'r', token_type: 'bearer' })
    expect(useAuthStore.getState().accessExpiresAt).toBeLessThanOrEqual(Date.now() + 600_000)
  })

  it('수명을 읽을 수 없는 토큰이면 모르는 채로 둔다 (null — 미리 갱신하지 않는다)', () => {
    useAuthStore.getState().setTokens({ access_token: 'garbage', refresh_token: 'r', token_type: 'bearer' })
    expect(useAuthStore.getState().accessExpiresAt).toBeNull()
  })

  it('로그아웃하면 지운다', () => {
    useAuthStore.getState().setTokens({ access_token: jwt(SERVER_NOW, SERVER_NOW + 1800), refresh_token: 'r', token_type: 'bearer' })
    useAuthStore.getState().logout()
    expect(useAuthStore.getState().accessExpiresAt).toBeNull()
  })

  it('tokenLifetimeMs 는 exp − iat, 읽지 못하면 null', () => {
    expect(tokenLifetimeMs(jwt(SERVER_NOW, SERVER_NOW + 1800))).toBe(1_800_000)
    expect(tokenLifetimeMs('garbage')).toBeNull()
    expect(tokenLifetimeMs(null)).toBeNull()
  })
})

describe('auth store — 화면 초안', () => {
  it('로그인 · 로그아웃은 초안을 지우고, 토큰 갱신은 남긴다 (경기 기록 입력 중 토큰이 바뀌어도)', () => {
    localStorage.setItem('quarters-draft-1', '{}')
    useAuthStore.getState().setTokens({ access_token: 'b', refresh_token: 'r2', token_type: 'bearer' })
    expect(localStorage.getItem('quarters-draft-1')).toBe('{}')
    useAuthStore.getState().logout()
    expect(localStorage.getItem('quarters-draft-1')).toBeNull()
    sessionStorage.setItem('assign-draft-1', '{}')
    useAuthStore.getState().login({ access_token: 'a', refresh_token: 'r', token_type: 'bearer' })
    expect(sessionStorage.getItem('assign-draft-1')).toBeNull()
  })
})

describe('auth store — 기기에 남긴 화면 (docs/10 C-9)', () => {
  it('로그인 · 로그아웃은 남겨 둔 화면 데이터를 지운다 (다른 계정에 보이지 않게)', () => {
    localStorage.setItem('hooply-cache-v1', '{}')
    useAuthStore.getState().logout()
    expect(localStorage.getItem('hooply-cache-v1')).toBeNull()
    localStorage.setItem('hooply-cache-v1', '{}')
    useAuthStore.getState().login({ access_token: 'a', refresh_token: 'r', token_type: 'bearer' })
    expect(localStorage.getItem('hooply-cache-v1')).toBeNull()
  })
})

describe('auth store — 다른 탭에서 계정이 바뀜', () => {
  const jwt = (sub: number) => `h.${btoa(JSON.stringify({ sub: String(sub) })).replace(/=+$/, '')}.s`
  // 다른 탭이 localStorage 를 바꾼 것처럼 — 값을 쓰고 storage 이벤트를 보낸다
  const otherTabWrites = (access: string) => {
    const v = JSON.stringify({ state: { accessToken: access, refreshToken: 'r' }, version: 0 })
    localStorage.setItem(AUTH_STORAGE_KEY, v)
    window.dispatchEvent(new StorageEvent('storage', { key: AUTH_STORAGE_KEY, newValue: v }))
  }

  it('같은 사람의 토큰 회전은 캐시를 두고, 다른 계정이면 비운다', async () => {
    useAuthStore.getState().setTokens({ access_token: jwt(1), refresh_token: 'r', token_type: 'bearer' })
    const clear = vi.spyOn(queryClient, 'clear')
    otherTabWrites(jwt(1) + 'x')
    await vi.waitFor(() => expect(useAuthStore.getState().accessToken).toBe(jwt(1) + 'x'))
    expect(clear).not.toHaveBeenCalled()
    otherTabWrites(jwt(2))
    await vi.waitFor(() => expect(clear).toHaveBeenCalled())  // jsdom 은 setItem 에도 storage 를 쏴서 두 번일 수 있다
  })

  it('tokenUser 는 sub 를 읽고, 깨진 토큰은 null', () => {
    expect(tokenUser(jwt(7))).toBe('7')
    expect(tokenUser('garbage')).toBeNull()
    expect(tokenUser(null)).toBeNull()
  })
})
