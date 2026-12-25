/**
 * api() — 읽기(GET)를 화면과 같은 주소로 보내기 (vercel.json 이 /api/v1/… 을 서버로 넘겨 준다, docs/10 C-11).
 * 넘겨 주는 길이 막히면 전처럼 서버로 직접 보낸다 — 가장 나쁜 경우가 "예전과 같다"여야 한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '../store/auth'

vi.mock('../lib/env', () => ({ API_ORIGIN: 'https://api.hooply.test', PROXY_READS: true }))
import { PROXY_RETRY_MS, REQUEST_TIMEOUT_MS, api, resetServerReachForTest } from './client'

const DIRECT = 'https://api.hooply.test/api/v1'
type FakeRes = { ok: boolean; status: number; headers: { get: (k: string) => string | null }; json: () => Promise<unknown>; text: () => Promise<string> }
/** 서버(API)의 응답 — 언제나 JSON */
const json = (status: number, body?: unknown): FakeRes => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (k) => (k.toLowerCase() === 'content-type' && status !== 204 ? 'application/json' : null) },
  json: async () => body,
  text: async () => (body === undefined ? '' : JSON.stringify(body)),
})
/** 넘겨 주는 쪽(Vercel · Cloudflare)의 오류 화면이나, 규칙이 없는 배포의 index.html */
const html = (status: number): FakeRes => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
  json: async () => { throw new SyntaxError('not json') },
  text: async () => '<!doctype html><title>error</title>',
})
const urls = (m: { mock: { calls: unknown[][] } }) => m.mock.calls.map(([u]) => String(u))
const authOf = (init?: RequestInit) => (init?.headers as Record<string, string> | undefined)?.Authorization

describe('api() — 읽기는 화면과 같은 주소로', () => {
  beforeEach(() => {
    useAuthStore.setState({ accessToken: 'a1', refreshToken: 'r1', accessExpiresAt: null })
    resetServerReachForTest(true)
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear() })

  it('GET 은 같은 주소의 /api/v1 로 한 번만 보낸다 (토큰 포함)', async () => {
    const fetchMock = vi.fn(async (_u: string, _init?: RequestInit) => json(200, { id: 7 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/teams/4/events?limit=50')).resolves.toEqual({ id: 7 })
    expect(urls(fetchMock)).toEqual(['/api/v1/teams/4/events?limit=50'])
    expect(authOf(fetchMock.mock.calls[0][1])).toBe('Bearer a1')
  })

  it('쓰기와 /auth 경로는 전처럼 서버로 직접 보낸다', async () => {
    const fetchMock = vi.fn(async () => json(200, { ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    await api('/events/1/quarters', { method: 'POST', body: { a: 1 } })
    await api('/teams/4', { method: 'PATCH', body: {} })
    await api('/events/1', { method: 'DELETE' })
    await api('/auth/kakao/login-url', { auth: false })
    expect(urls(fetchMock)).toEqual([`${DIRECT}/events/1/quarters`, `${DIRECT}/teams/4`, `${DIRECT}/events/1`, `${DIRECT}/auth/kakao/login-url`])
  })

  it('서버의 오류 응답(JSON)은 그대로 오류다 — 직접 다시 보내지 않는다', async () => {
    const fetchMock = vi.fn(async () => json(404, { code: 'NOT_FOUND', message: '없어요', details: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/events/999')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND', message: '없어요' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('본문 없는 204 도 서버의 응답이다', async () => {
    const fetchMock = vi.fn(async () => json(204))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/x')).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('넘겨 주는 쪽의 오류 화면(JSON 이 아닌 응답)이 오면 서버로 직접 다시 보내고, 한동안은 직접 보낸다', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const fetchMock = vi.fn(async (u: string) => (u.startsWith('/') ? html(502) : json(200, { ok: true })))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/me')).resolves.toEqual({ ok: true })
    expect(urls(fetchMock)).toEqual(['/api/v1/me', `${DIRECT}/me`])
    await api('/me/teams')  // 바로 뒤 요청은 넘겨 주는 길을 다시 두드리지 않는다
    expect(urls(fetchMock).slice(2)).toEqual([`${DIRECT}/me/teams`])
    vi.setSystemTime(Date.now() + PROXY_RETRY_MS + 1)
    await api('/me')  // 시간이 지나면 다시 써 본다
    expect(urls(fetchMock).slice(3)).toEqual(['/api/v1/me', `${DIRECT}/me`])
  })

  it('넘겨 주는 규칙이 없는 배포(index.html 이 200 으로 온다)에서도 직접 보내서 받는다', async () => {
    const fetchMock = vi.fn(async (u: string) => (u.startsWith('/') ? html(200) : json(200, { ok: true })))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/me')).resolves.toEqual({ ok: true })
    expect(urls(fetchMock)).toEqual(['/api/v1/me', `${DIRECT}/me`])
  })

  it('같은 주소로 보낸 요청이 연결에 실패해도 직접 보내서 받는다', async () => {
    const fetchMock = vi.fn(async (u: string) => { if (u.startsWith('/')) throw new TypeError('Failed to fetch'); return json(200, { ok: true }) })
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/me')).resolves.toEqual({ ok: true })
    expect(urls(fetchMock)).toEqual(['/api/v1/me', `${DIRECT}/me`])
  })

  it('만료(401)면 갱신은 서버로 직접, 다시 보내는 읽기는 같은 주소로', async () => {
    const fetchMock = vi.fn(async (u: string, init?: RequestInit) => {
      if (u.endsWith('/auth/refresh')) return json(200, { access_token: 'a2', refresh_token: 'r2', token_type: 'bearer' })
      return authOf(init) === 'Bearer a2' ? json(200, { ok: true }) : json(401, { code: 'TOKEN_EXPIRED', message: '만료', details: [] })
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/me')).resolves.toEqual({ ok: true })
    expect(urls(fetchMock)).toEqual(['/api/v1/me', `${DIRECT}/auth/refresh`, '/api/v1/me'])
  })

  it('응답이 끝내 없으면(시간 초과) 그대로 실패한다 — 직접 보내서 한 번 더 기다리게 하지 않는다', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn((_u: string, init?: RequestInit) => new Promise<never>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    }))
    vi.stubGlobal('fetch', fetchMock)
    const failed = expect(api('/me')).rejects.toMatchObject({ code: 'TIMEOUT' })
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1)
    await failed
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
