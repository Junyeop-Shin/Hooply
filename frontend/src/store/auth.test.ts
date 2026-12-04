import { beforeEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '../queryClient'
import { useAuthStore } from './auth'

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
