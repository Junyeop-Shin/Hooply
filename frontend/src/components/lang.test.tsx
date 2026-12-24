/**
 * 언어 버튼 · 계정 맞추기 (components/lang).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

const wrap = (ui: ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

describe('언어', () => {
  let reload: ReturnType<typeof vi.fn>
  beforeEach(() => {
    vi.resetModules()
    localStorage.clear()
    reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear() })

  it('지금 언어가 눌린 상태로 보이고, 다른 언어를 누르면 저장하고 화면을 새로 연다', async () => {
    const { LangPicker } = await import('./lang')
    wrap(<LangPicker />)
    expect(screen.getByRole('button', { name: '한국어' })).toHaveAttribute('aria-pressed', 'true')
    const en = screen.getByRole('button', { name: 'English (영어)' })
    expect(en).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(en)
    expect(localStorage.getItem('hooply-lang')).toBe('en')
    expect(localStorage.getItem('hooply-lang-chosen')).toBe('1')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('이미 고른 언어를 다시 눌러도 아무 일이 없다', async () => {
    const { LangPicker } = await import('./lang')
    wrap(<LangPicker />)
    await userEvent.click(screen.getByRole('button', { name: '한국어' }))
    expect(reload).not.toHaveBeenCalled()
  })

  it('이 기기에서 고른 언어를 로그인한 계정에 저장한다', async () => {
    localStorage.setItem('hooply-lang', 'en')
    localStorage.setItem('hooply-lang-chosen', '1')
    const me = { id: 1, name: '준', locale: 'ko' }
    const updateMe = vi.fn(() => Promise.resolve({ ...me, locale: 'en' }))
    vi.doMock('../api/auth', () => ({ ME_STALE: 60_000, authApi: { me: () => Promise.resolve(me), updateMe } }))
    const { useAuthStore } = await import('../store/auth')
    useAuthStore.setState({ accessToken: 'a' })
    const { LangSync } = await import('./lang')
    wrap(<LangSync />)
    await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ locale: 'en' }))
    await waitFor(() => expect(localStorage.getItem('hooply-lang-chosen')).toBeNull())
    expect(reload).not.toHaveBeenCalled()
    useAuthStore.setState({ accessToken: null })
    vi.doUnmock('../api/auth')
  })

  it('다른 기기에서 바꾼 계정의 언어로 이 기기를 맞춘다', async () => {
    const me = { id: 1, name: '준', locale: 'en' }
    const updateMe = vi.fn()
    vi.doMock('../api/auth', () => ({ ME_STALE: 60_000, authApi: { me: () => Promise.resolve(me), updateMe } }))
    const { useAuthStore } = await import('../store/auth')
    useAuthStore.setState({ accessToken: 'a' })
    const { LangSync } = await import('./lang')
    wrap(<LangSync />)
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(localStorage.getItem('hooply-lang')).toBe('en')
    expect(updateMe).not.toHaveBeenCalled()
    useAuthStore.setState({ accessToken: null })
    vi.doUnmock('../api/auth')
  })

  it('로그인하지 않았으면 내 정보를 받지 않는다', async () => {
    const meFn = vi.fn(() => Promise.resolve({ id: 1, locale: 'en' }))
    vi.doMock('../api/auth', () => ({ ME_STALE: 60_000, authApi: { me: meFn, updateMe: vi.fn() } }))
    const { useAuthStore } = await import('../store/auth')
    useAuthStore.setState({ accessToken: null })
    const { LangSync } = await import('./lang')
    wrap(<LangSync />)
    await new Promise((r) => setTimeout(r, 20))
    expect(meFn).not.toHaveBeenCalled()
    vi.doUnmock('../api/auth')
  })
})
