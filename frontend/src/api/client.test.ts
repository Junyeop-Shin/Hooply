/** api() — 탭 사이 토큰 회전 · 응답 시간 초과 · 빈 본문 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AUTH_STORAGE_KEY, useAuthStore } from '../store/auth'
import { getLoadingSnapshot, resetLoadingForTest } from '../store/loading'

// 운영처럼 API 가 다른 주소에 있는 배포 (잠든 서버 기다리기는 이때만 켜진다)
vi.mock('../lib/env', () => ({ API_ORIGIN: 'https://api.hooply.test', PROXY_READS: false }))
import { ApiError, REQUEST_TIMEOUT_MS, TIMEOUT_MESSAGE, WAKE_POLL_MS, WAKE_TIMEOUT_MESSAGE, WAKE_TIMEOUT_MS, api, resetServerReachForTest } from './client'

type FakeRes = { ok: boolean; status: number; json: () => Promise<unknown>; text: () => Promise<string> }
const res = (status: number, body?: unknown): FakeRes => ({
  ok: status >= 200 && status < 300, status,
  json: async () => body,
  text: async () => (body === undefined ? '' : JSON.stringify(body)),
})
const authOf = (init?: RequestInit) => (init?.headers as Record<string, string> | undefined)?.Authorization

describe('api()', () => {
  beforeEach(() => {
    useAuthStore.setState({ accessToken: 'a1', refreshToken: 'r1', accessExpiresAt: null })
    resetServerReachForTest(true)  // 방금 서버 응답을 받은 상태 — 쓰기 전에 따로 확인하지 않는다
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear() })

  it('다른 탭이 이미 토큰을 바꿨으면 refresh 하지 않고 그 토큰으로 다시 시도한다 (로그아웃 안 함)', async () => {
    // 다른 탭이 회전해 둔 토큰
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ state: { accessToken: 'a2', refreshToken: 'r2' }, version: 0 }))
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/auth/refresh')) return res(401)
      return authOf(init) === 'Bearer a2' ? res(200, { ok: true }) : res(401, { code: 'TOKEN_EXPIRED', message: '만료', details: [] })
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(api<{ ok: boolean }>('/me')).resolves.toEqual({ ok: true })
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/auth/refresh'))).toBe(false)
    expect(useAuthStore.getState().refreshToken).toBe('r2')
  })

  it('저장소에도 새 토큰이 없으면 refresh 해서 새 토큰을 쓴다', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/auth/refresh')) return res(200, { access_token: 'a3', refresh_token: 'r3', token_type: 'bearer' })
      return authOf(init) === 'Bearer a3' ? res(200, { ok: 1 }) : res(401)
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/me')).resolves.toEqual({ ok: 1 })
    expect(useAuthStore.getState().accessToken).toBe('a3')
  })

  it('비밀번호가 틀린 401 은 토큰 문제가 아니다 — refresh 하지도 다시 보내지도 않는다 (서버가 틀린 횟수를 두 번 세지 않게)', async () => {
    const fetchMock = vi.fn(async (url: string) => (url.endsWith('/auth/refresh')
      ? res(200, { access_token: 'a3', refresh_token: 'r3', token_type: 'bearer' })
      : res(401, { code: 'INVALID_CREDENTIALS', message: '현재 비밀번호가 맞지 않아요.', details: [] })))
    vi.stubGlobal('fetch', fetchMock)
    const err = await api('/me', { method: 'DELETE', body: { password: 'wrong' } }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).code).toBe('INVALID_CREDENTIALS')
    expect((err as ApiError).message).toBe('현재 비밀번호가 맞지 않아요.')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().refreshToken).toBe('r1')
  })

  it('응답이 너무 늦으면 끊고 한국어 오류를 낸다', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    })))
    const p = api('/teams/1')
    const caught = p.catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 10)
    const err = await caught
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).code).toBe('TIMEOUT')
    expect((err as ApiError).message).toBe(TIMEOUT_MESSAGE)
  })

  it('본문이 빈 성공 응답은 undefined 로 끝난다 (204 · 빈 200 모두)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => res(200)))
    await expect(api('/me/password', { method: 'POST' })).resolves.toBeUndefined()
  })
})

/**
 * access 토큰(30분)이 만료된 것을 이미 알 때 — 401 을 받으러 한 번 다녀오지 않고 먼저 갱신한다.
 * refresh 토큰은 한 번 쓰면 버려지므로(회전) 닿았는지 모를 요청으로는 보내지 않는다: 서버가 방금 응답했을 때만 먼저 갱신한다.
 */
describe('api() — 만료된 토큰 미리 갱신', () => {
  const tails = (mock: { mock: { calls: unknown[][] } }) => mock.mock.calls.map(([u]) => String(u).replace('https://api.hooply.test', '').replace('/api/v1', ''))
  /** refresh 는 새 토큰(a3)을 주고, 나머지는 새 토큰으로만 통과한다 */
  const server = () => vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/health')) return res(200, { status: 'ok' })
    if (url.endsWith('/auth/refresh')) return res(200, { access_token: 'a3', refresh_token: 'r3', token_type: 'bearer' })
    if ((init?.headers as Record<string, string> | undefined)?.Authorization === undefined) return res(200, { open: true })
    return authOf(init) === 'Bearer a3' ? res(200, { ok: 1 }) : res(401, { code: 'TOKEN_EXPIRED', message: '만료', details: [] })
  })
  const expired = () => useAuthStore.setState({ accessToken: 'a1', refreshToken: 'r1', accessExpiresAt: Date.now() - 1000 })
  beforeEach(() => { resetServerReachForTest(true); expired() })
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear() })

  it('읽기 — 먼저 갱신하고, 요청은 새 토큰으로 한 번만 보낸다', async () => {
    const fetchMock = server()
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/me')).resolves.toEqual({ ok: 1 })
    expect(tails(fetchMock)).toEqual(['/auth/refresh', '/me'])
    expect(useAuthStore.getState().refreshToken).toBe('r3')
  })

  it('쓰기 — 같은 요청을 두 번 보내지 않는다', async () => {
    const fetchMock = server()
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/events/1/quarters', { method: 'POST', body: { score: 1 } })).resolves.toEqual({ ok: 1 })
    expect(tails(fetchMock)).toEqual(['/auth/refresh', '/events/1/quarters'])
  })

  it('한꺼번에 여러 요청이 나가도 갱신은 한 번', async () => {
    const fetchMock = server()
    vi.stubGlobal('fetch', fetchMock)
    await Promise.all([api('/me'), api('/me/teams'), api('/me/guest-claims')])
    expect(tails(fetchMock).filter((t) => t === '/auth/refresh')).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('만료 전이면 갱신하지 않는다', async () => {
    useAuthStore.setState({ accessToken: 'a3', accessExpiresAt: Date.now() + 60_000 })
    const fetchMock = server()
    vi.stubGlobal('fetch', fetchMock)
    await api('/me')
    expect(tails(fetchMock)).toEqual(['/me'])
  })

  it('토큰을 싣지 않는 요청(로그인 등)은 만료돼 있어도 갱신하지 않는다', async () => {
    const fetchMock = server()
    vi.stubGlobal('fetch', fetchMock)
    await api('/auth/kakao/login-url', { auth: false })
    expect(tails(fetchMock)).toEqual(['/auth/kakao/login-url'])
  })

  it('한동안 서버 응답을 받은 적이 없으면(잠들었을 수 있으면) 읽기는 전처럼 요청을 먼저 보내고 401 뒤에 갱신한다', async () => {
    resetServerReachForTest(false)
    const fetchMock = server()
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/me')).resolves.toEqual({ ok: 1 })
    expect(tails(fetchMock)).toEqual(['/me', '/auth/refresh', '/me'])
  })

  it('한동안 응답이 없던 쓰기는 서버 확인 → 갱신 → 요청 한 번 순서로 간다', async () => {
    resetServerReachForTest(false)
    const fetchMock = server()
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/events/1/quarters', { method: 'POST', body: { score: 1 } })).resolves.toEqual({ ok: 1 })
    expect(tails(fetchMock)).toEqual(['/health', '/auth/refresh', '/events/1/quarters'])
  })

  it('미리 한 갱신이 통신 문제로 실패해도 로그아웃하지 않고 요청은 그대로 보낸다', async () => {
    let refreshDown = true
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/auth/refresh')) { if (refreshDown) { refreshDown = false; throw new TypeError('Failed to fetch') } return res(200, { access_token: 'a3', refresh_token: 'r3', token_type: 'bearer' }) }
      return authOf(init) === 'Bearer a3' ? res(200, { ok: 1 }) : res(401, { code: 'TOKEN_EXPIRED', message: '만료', details: [] })
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/me')).resolves.toEqual({ ok: 1 })
    expect(tails(fetchMock)).toEqual(['/auth/refresh', '/me', '/auth/refresh', '/me'])
  })
})

/**
 * 서버에 닿지 못할 때 — Render 앞단이 가끔 몇 분 동안 요청을 429 차단 화면으로 돌려보낸다(겪은 것은 서버가 잠들어 있을 때).
 * 다른 출처에서 부른 브라우저에는 그 응답이 CORS 실패(TypeError)로만 보인다.
 */
describe('api() — 잠든 서버가 깰 때까지 기다리기', () => {
  const blocked = () => Promise.reject(new TypeError('Failed to fetch'))
  const isHealth = (url: string) => url.endsWith('/health')
  const callsTo = (mock: { mock: { calls: unknown[][] } }, tail: string) => mock.mock.calls.filter(([u]) => String(u).endsWith(tail)).length
  beforeEach(() => {
    vi.useFakeTimers(); resetLoadingForTest(); resetServerReachForTest()
    useAuthStore.setState({ accessToken: 'a1', refreshToken: 'r1', accessExpiresAt: null })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear() })

  it('읽기 요청이 막히면 서버가 응답할 때까지 기다렸다가 다시 보낸다 — 그동안 "깨우는 중" 표시', async () => {
    let awake = false
    const fetchMock = vi.fn(async (url: string) => {
      if (!awake) return blocked()
      return isHealth(url) ? res(200, { status: 'ok' }) : res(200, { url: 'https://kauth.example/authorize' })
    })
    vi.stubGlobal('fetch', fetchMock)
    const p = api<{ url: string }>('/auth/kakao/login-url', { auth: false })
    await vi.advanceTimersByTimeAsync(WAKE_POLL_MS * 2)
    expect(getLoadingSnapshot().waking).toBe(true)  // 아직 못 깼다 — 화면에 안내가 떠 있다
    awake = true
    await vi.advanceTimersByTimeAsync(WAKE_POLL_MS)
    await expect(p).resolves.toEqual({ url: 'https://kauth.example/authorize' })
    expect(getLoadingSnapshot().waking).toBe(false)
    expect(callsTo(fetchMock, '/auth/kakao/login-url')).toBe(2)  // 처음 한 번(막힘) + 깬 뒤 한 번
  })

  it('쓰기 요청은 한동안 서버 응답을 받은 적이 없으면 보내기 전에 서버부터 확인하고, 깰 때까지 기다렸다가 한 번만 보낸다', async () => {
    let awake = false
    const fetchMock = vi.fn(async (url: string) => {
      if (!awake) return blocked()
      return isHealth(url) ? res(200, { status: 'ok' }) : res(200, { access_token: 'a9' })
    })
    vi.stubGlobal('fetch', fetchMock)
    const p = api<{ access_token: string }>('/auth/login', { method: 'POST', body: { email: 'a@b.c', password: 'x' }, auth: false })
    await vi.advanceTimersByTimeAsync(WAKE_POLL_MS * 2)
    expect(getLoadingSnapshot().waking).toBe(true)
    expect(callsTo(fetchMock, '/auth/login')).toBe(0)  // 서버가 응답하기 전에는 보내지 않는다
    awake = true
    await vi.advanceTimersByTimeAsync(WAKE_POLL_MS)
    await expect(p).resolves.toEqual({ access_token: 'a9' })
    expect(getLoadingSnapshot().waking).toBe(false)
    expect(callsTo(fetchMock, '/auth/login')).toBe(1)
  })

  it('쓰기 요청은 실패해도 다시 보내지 않는다 — 서버에 닿았는지 알 수 없어 두 번 저장될 수 있다', async () => {
    let failWrites = true
    const fetchMock = vi.fn(async (url: string) => {
      if (isHealth(url)) return res(200, { status: 'ok' })
      if (failWrites && url.endsWith('/events')) return blocked()
      return res(200, { ok: 1 })
    })
    vi.stubGlobal('fetch', fetchMock)
    // 서버 응답을 받은 적이 없다 → 먼저 확인(응답함) → 보냈는데 실패 → 그대로 실패
    const err = await api('/teams/1/events', { method: 'POST', body: { title: 't' } }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TypeError)
    expect(callsTo(fetchMock, '/health')).toBe(1)
    expect(callsTo(fetchMock, '/teams/1/events')).toBe(1)
    expect(getLoadingSnapshot().waking).toBe(false)
  })

  it('방금 서버 응답을 받았으면 쓰기 전에 따로 확인하지 않는다 (요청이 하나 더 늘지 않게)', async () => {
    const fetchMock = vi.fn(async () => res(200, { ok: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    await api('/teams/1')
    await api('/teams/1/events', { method: 'POST', body: { title: 't' } })
    expect(callsTo(fetchMock, '/health')).toBe(0)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('서버는 깨어 있는데 읽기 요청만 실패했으면 한 번 다시 보낸다', async () => {
    let failNext = true
    const fetchMock = vi.fn(async (url: string) => {
      if (isHealth(url)) return res(200, { status: 'ok' })
      if (failNext) { failNext = false; return blocked() }
      return res(200, { ok: 1 })
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/teams/1')).resolves.toEqual({ ok: 1 })
    expect(callsTo(fetchMock, '/teams/1')).toBe(2)
    expect(getLoadingSnapshot().waking).toBe(false)
  })

  // 운영에서 본 것 (2026-12-27): 30분 넘게 닫아 둔 앱을 열면 읽기는 서버에 닿아 401(토큰 만료)을 받는데, 토큰 갱신(서버로
  // 직접)만 앞단에 막혀 실패했다 — 읽기가 그대로 실패해 기기에 남겨 둔 지난 화면과 "불러오지 못했어요" 알림이 계속 남았다
  it('401 뒤의 토큰 갱신이 서버에 닿지 못하면 서버가 응답할 때까지 기다렸다가 다시 갱신하고 요청을 보낸다', async () => {
    let awake = false
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (isHealth(url) || url.endsWith('/auth/refresh')) {
        if (!awake) return blocked()
        return isHealth(url) ? res(200, { status: 'ok' }) : res(200, { access_token: 'a3', refresh_token: 'r3', token_type: 'bearer' })
      }
      return authOf(init) === 'Bearer a3' ? res(200, { ok: 1 }) : res(401, { code: 'TOKEN_EXPIRED', message: '만료', details: [] })
    })
    vi.stubGlobal('fetch', fetchMock)
    const p = api('/me')
    await vi.advanceTimersByTimeAsync(WAKE_POLL_MS * 2)
    expect(getLoadingSnapshot().waking).toBe(true)
    awake = true
    await vi.advanceTimersByTimeAsync(WAKE_POLL_MS)
    await expect(p).resolves.toEqual({ ok: 1 })
    expect(callsTo(fetchMock, '/auth/refresh')).toBe(2)  // 막힌 한 번 + 깬 뒤 한 번
    expect(useAuthStore.getState().refreshToken).toBe('r3')  // 로그아웃하지 않았다
  })

  it('끝내 응답이 없으면 기다리기를 멈추고 안내 문구로 실패한다', async () => {
    vi.stubGlobal('fetch', vi.fn(blocked))
    const caught = api('/me').catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(WAKE_TIMEOUT_MS + WAKE_POLL_MS * 2)
    const err = await caught
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).code).toBe('WAKE_TIMEOUT')
    expect((err as ApiError).message).toBe(WAKE_TIMEOUT_MESSAGE)
    expect(getLoadingSnapshot().waking).toBe(false)
  })

  it('쓰기 요청도 끝내 응답이 없으면 같은 안내로 실패한다 — 요청은 한 번도 보내지 않은 채', async () => {
    const fetchMock = vi.fn(blocked)
    vi.stubGlobal('fetch', fetchMock)
    const caught = api('/events/3/rsvp', { method: 'PUT', body: { status: 'ATTENDING' } }).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(WAKE_TIMEOUT_MS + WAKE_POLL_MS * 2)
    const err = await caught
    expect((err as ApiError).code).toBe('WAKE_TIMEOUT')
    expect(callsTo(fetchMock, '/rsvp')).toBe(0)
  })

  it('여러 요청이 한꺼번에 막혀도 서버 확인은 한 줄로만 한다', async () => {
    let awake = false
    const fetchMock = vi.fn(async (url: string) => (awake ? res(200, isHealth(url) ? { status: 'ok' } : { ok: 1 }) : blocked()))
    vi.stubGlobal('fetch', fetchMock)
    const all = Promise.all([api('/me'), api('/me/teams'), api('/me/profile')])
    await vi.advanceTimersByTimeAsync(WAKE_POLL_MS)
    const healthCallsWhileAsleep = fetchMock.mock.calls.filter(([u]) => isHealth(String(u))).length
    expect(healthCallsWhileAsleep).toBe(2)  // 처음 확인 한 번 + 5초 뒤 한 번 — 요청 수(3)만큼 늘지 않는다
    awake = true
    await vi.advanceTimersByTimeAsync(WAKE_POLL_MS)
    await expect(all).resolves.toEqual([{ ok: 1 }, { ok: 1 }, { ok: 1 }])
  })

  it('API 가 화면과 같은 주소면(로컬 개발 · 프록시 배포) 기다리지 않고 전처럼 바로 실패한다', async () => {
    vi.resetModules()
    vi.doMock('../lib/env', () => ({ API_ORIGIN: '', PROXY_READS: false }))
    const { api: sameOriginApi } = await import('./client')
    const fetchMock = vi.fn(blocked)
    vi.stubGlobal('fetch', fetchMock)
    await expect(sameOriginApi('/me', { auth: false })).rejects.toBeInstanceOf(TypeError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.doUnmock('../lib/env')
  })

  it('기기가 오프라인이면 기다리지 않고 바로 실패한다 (읽기 · 쓰기 모두)', async () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false })
    const fetchMock = vi.fn(blocked)
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/me')).rejects.toBeInstanceOf(TypeError)
    await expect(api('/me', { method: 'PATCH', body: { name: 'a' } })).rejects.toBeInstanceOf(TypeError)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(callsTo(fetchMock, '/health')).toBe(0)
  })
})
