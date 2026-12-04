import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { BOOT_AT, SAVED_CACHE_KEY, restoreSavedCache, savedViewState, startSavingCache } from './saved-cache'

const DAY = 24 * 60 * 60_000

describe('기기에 남긴 화면 (docs/10 C-9)', () => {
  afterEach(() => { localStorage.clear(); vi.useRealTimers() })

  it('홈 · 일정 값은 남기고 게스트 자동완성 · 다른 값은 남기지 않으며, 다시 넣으면 받은 시각이 그대로다', () => {
    vi.useFakeTimers()
    const a = new QueryClient()
    const stop = startSavingCache(a, () => true)
    a.setQueryData(['events', 3], { id: 3, title: '일요 정기전' }, { updatedAt: BOOT_AT - 1000 })
    a.setQueryData(['events', 3, 'guest-suggest', '김'], { items: [] })
    a.setQueryData(['survey', 'template'], { id: 1 })
    vi.advanceTimersByTime(1100)
    stop()

    const b = new QueryClient()
    restoreSavedCache(b)
    expect(b.getQueryData(['events', 3])).toEqual({ id: 3, title: '일요 정기전' })
    expect(b.getQueryState(['events', 3])?.dataUpdatedAt).toBe(BOOT_AT - 1000)
    expect(b.getQueryData(['events', 3, 'guest-suggest', '김'])).toBeUndefined()
    expect(b.getQueryData(['survey', 'template'])).toBeUndefined()
  })

  it('일주일보다 오래된 값은 다시 보여 주지 않고, 깨진 값은 지운다', () => {
    const now = Date.now()
    const q = (key: unknown[], at: number) => ({ queryKey: key, queryHash: JSON.stringify(key), state: { data: { ok: 1 }, dataUpdatedAt: at, dataUpdateCount: 1, error: null, errorUpdateCount: 0, errorUpdatedAt: 0, fetchFailureCount: 0, fetchFailureReason: null, fetchMeta: null, isInvalidated: false, status: 'success', fetchStatus: 'idle' } })
    localStorage.setItem(SAVED_CACHE_KEY, JSON.stringify({ state: { mutations: [], queries: [q(['me'], now - DAY), q(['events', 1], now - 8 * DAY)] } }))
    const c = new QueryClient()
    restoreSavedCache(c, now)
    expect(c.getQueryData(['me'])).toEqual({ ok: 1 })
    expect(c.getQueryData(['events', 1])).toBeUndefined()

    localStorage.setItem(SAVED_CACHE_KEY, '{깨짐')
    restoreSavedCache(new QueryClient())
    expect(localStorage.getItem(SAVED_CACHE_KEY)).toBeNull()
  })

  it('로그아웃 상태면 남기지 않고 지운다', () => {
    vi.useFakeTimers()
    localStorage.setItem(SAVED_CACHE_KEY, '{}')
    const a = new QueryClient()
    startSavingCache(a, () => false)
    a.setQueryData(['me'], { id: 1 })
    vi.advanceTimersByTime(1100)
    expect(localStorage.getItem(SAVED_CACHE_KEY)).toBeNull()
  })

  it('보고 있는 값이 기기에서 꺼낸 것이면 알린다 — 새로 받으면 사라진다', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } })
    qc.setQueryData(['events', 9], { id: 9 }, { updatedAt: BOOT_AT - 5 * 60_000 })
    expect(savedViewState(qc)).toBe('none')  // 아무도 보고 있지 않다
    // 화면이 열리면 오래된 값이라 곧바로 다시 받는다 — 서버가 자는 동안은 끝나지 않는 요청
    const obs = new QueryObserver(qc, { queryKey: ['events', 9], queryFn: () => new Promise(() => {}) })
    const off = obs.subscribe(() => {})
    expect(savedViewState(qc)).toBe('refreshing')
    qc.setQueryData(['events', 9], { id: 9, fresh: true })
    expect(savedViewState(qc)).toBe('none')
    off()
  })
})
