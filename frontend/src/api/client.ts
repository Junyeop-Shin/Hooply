/**
 * fetch 래퍼. Bearer 토큰 자동 첨부, 7.4절 오류 본문을 ApiError 로 변환, 401 시 refresh 1회 시도
 * (access 토큰이 만료된 것을 이미 알면 401 을 받기 전에 미리 갱신한다).
 */
import { useAuthStore } from '../store/auth'
import { setWaking } from '../store/loading'
import type { ErrorResponse, TokenPair } from './types'

import { API_ORIGIN, PROXY_READS } from '../lib/env'
import { L, acceptLanguage } from '../lib/i18n'

export { API_ORIGIN }
const BASE = `${API_ORIGIN}/api/v1`
/** 화면과 같은 주소의 API 경로 — 배포 설정(vercel.json)이 서버로 넘겨 준다. 읽기(GET)만 이 길로 보낸다 (lib/env PROXY_READS) */
const SITE_BASE = '/api/v1'
/** 같은 주소로 보낸 읽기가 서버에 닿지 못했으면 이만큼은 서버로 직접 보낸다 — 막힌 길을 요청마다 두드리지 않게 */
export const PROXY_RETRY_MS = 5 * 60_000
let proxyOffUntil = 0
/** 서버(API)가 보낸 응답인가. API 는 언제나 JSON 으로 답한다 — 다른 것이면 넘겨 주는 쪽(Vercel · Cloudflare)의 오류 화면이다 */
const fromApi = (r: Response) => r.status === 204 || (r.headers.get('content-type') ?? '').includes('application/json')

export class ApiError extends Error {
  status: number
  code: string
  details: ErrorResponse['details']
  constructor(status: number, body: ErrorResponse) {
    super(body.message)
    this.status = status
    this.code = body.code
    this.details = body.details ?? []
  }
}

/** 화면에 보여 줄 오류 문구 — 서버 문구(ApiError.message), 아니면 fallback */
export function errorMessage(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback
}

/** 배정 제약처럼 어떤 사람·그룹이 문제인지(details[].reason)까지 이어 붙여 보여 줄 때 */
export function errorMessageWithDetails(e: unknown, fallback: string): string {
  return e instanceof ApiError ? `${e.message}${e.details.length ? ' ' + e.details.map((d) => d.reason).join(' ') : ''}` : fallback
}

async function parseError(res: Response): Promise<ApiError> {
  let body: ErrorResponse = { code: 'UNKNOWN', message: res.status >= 500 ? L('문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.', 'Something went wrong. Try again in a moment.') : L('처리하지 못했어요. 화면을 새로고침한 뒤 다시 시도해 주세요.', "Couldn't complete that. Refresh the page and try again."), details: [] }
  try {
    const parsed = (await res.json()) as ErrorResponse | null
    if (parsed && typeof parsed === 'object') body = parsed
  } catch {
    /* 본문이 JSON 이 아니면 기본 메시지 유지 */
  }
  return new ApiError(res.status, body)
}

/** 응답을 이만큼 넘게 기다리면 끊는다. 무료 서버가 잠에서 깨는 데 30~60초 걸리므로 그보다 넉넉히 */
export const REQUEST_TIMEOUT_MS = 70_000
export const TIMEOUT_MESSAGE = L('응답이 늦어지고 있어요. 잠시 뒤 다시 눌러 주세요.', 'The server is taking a while to respond. Try again in a moment.')

/** fetch + 시간 초과. 끊기면 ApiError(code=TIMEOUT) — 화면이 영원히 돌기만 하지 않게 */
async function fetchWithTimeout(url: string, init: RequestInit, ms = REQUEST_TIMEOUT_MS): Promise<Response> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  try {
    return await fetch(url, { ...init, signal: ctrl.signal })
  } catch (e) {
    if (ctrl.signal.aborted) throw new ApiError(0, { code: 'TIMEOUT', message: TIMEOUT_MESSAGE, details: [] })
    throw e
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 서버에 닿을 때까지 기다리기. Render 무료 서버는 15분 동안 요청이 없으면 잠들고, 첫 요청을 붙잡고 있다가(30~60초) 응답한다.
 * 그런데 2026-12 부터 앞단(Cloudflare)이 가끔 몇 분 동안 요청을 429 차단 화면으로 바로 돌려보낸다 — 출처가 다른 브라우저에는
 * CORS 실패(TypeError)로만 보여서 로그인 · "카카오로 시작하기"가 누르자마자 실패했다. 겪은 것은 모두 서버가 잠들어 있을
 * 때였지만 매번은 아니다 (2026-12-23 에 두 번 재 보니 한 번은 약 2분 30초 막힌 뒤 40초쯤 걸려 깼고, 한 번은 막힘 없이
 * 40초 만에 깼다). 까닭은 Render 쪽에 있어 알 수 없다. 그래서 /health 가 응답할 때까지 기다린다:
 *  - 읽기(GET)는 보냈다가 닿지 못하면 기다린 뒤 다시 보낸다.
 *  - 쓰기는 한 번만 보낸다 — 닿았는지 모르는 채로 다시 보내면 두 번 저장될 수 있다. 대신 한동안 서버 응답을 받은 적이 없으면
 *    (서버가 잠들었을 수 있으면) 보내기 **전에** 먼저 확인하고 기다린다.
 * 화면과 API 의 주소가 다른 배포(VITE_API_URL 을 준 운영: Vercel + Render)에서만 한다 — 같은 주소로 받는 로컬 개발 · 프록시
 * 배포에서는 서버가 꺼져 있으면 전처럼 바로 실패한다.
 */
export const WAKE_TIMEOUT_MS = 4 * 60_000
export const WAKE_POLL_MS = 5_000
export const WAKE_TIMEOUT_MESSAGE = L('서버가 아직 깨어나지 않았어요. 잠시 뒤 다시 시도해 주세요.', "The server hasn't woken up yet. Try again in a moment.")
const HEALTH_TIMEOUT_MS = 20_000
/** 이보다 오래 서버 응답을 받은 적이 없으면 쓰기 전에 서버부터 확인한다. 서버가 잠드는 15분보다 짧게 */
const REACHED_FRESH_MS = 10 * 60_000

/** 서버에게서 마지막으로 응답을 받은 시각 (어떤 응답이든 — 서버에 닿았다는 뜻). 0 = 이 화면을 연 뒤로 아직 없다 */
let lastReachedAt = 0

const healthOk = async (): Promise<boolean> => {
  try {
    const ok = (await fetchWithTimeout(`${API_ORIGIN}/health`, {}, HEALTH_TIMEOUT_MS)).ok
    if (ok) lastReachedAt = Date.now()
    return ok
  } catch { return false }
}

/** awake = 바로 응답했다(서버는 깨어 있었다) · woke = 기다린 끝에 깼다 · timeout = 끝내 응답이 없다 */
type ServerState = 'awake' | 'woke' | 'timeout'
let waking: Promise<ServerState> | null = null  // 여러 요청이 한꺼번에 막혀도 확인은 한 줄로

/** 테스트용 — reached 가 true 면 방금 응답을 받은 상태로, 아니면 받은 적 없는 상태로. 앞 테스트가 남긴 기다림도 버린다 */
export function resetServerReachForTest(reached = false) {
  lastReachedAt = reached ? Date.now() : 0
  waking = null
  proxyOffUntil = 0
}

function waitForServer(): Promise<ServerState> {
  waking ??= (async (): Promise<ServerState> => {
    if (await healthOk()) return 'awake'
    setWaking(true)  // 화면에 "서버를 깨우는 중" 안내 (components/loading)
    try {
      const until = Date.now() + WAKE_TIMEOUT_MS
      while (Date.now() < until) {
        await new Promise((r) => setTimeout(r, WAKE_POLL_MS))
        if (await healthOk()) return 'woke'
      }
      return 'timeout'
    } finally {
      setWaking(false)
    }
  })().finally(() => { waking = null })
  return waking
}

/** 저장소(localStorage)에 다른 탭이 남긴 토큰이 있으면 그것으로 바꾼다. 바뀌었으면 true */
async function adoptStoredTokens(current: string | null): Promise<boolean> {
  try { await useAuthStore.persist.rehydrate() } catch { return false }
  const next = useAuthStore.getState().refreshToken
  return next !== null && next !== current
}

/**
 * access 만료 시 refresh. refresh 토큰은 한 번 쓰면 버려지므로(회전), 탭이 여러 개면 다른 탭이 먼저 바꿔 둔
 * 토큰이 저장소에 있을 수 있다 — 그때는 그 토큰을 받아 다시 시도하고, 로그아웃하지 않는다.
 */
/** ok = 새 토큰을 받았다 · failed = 받지 못했다 · unreachable = 서버에 닿지 못했다(앞단의 차단 · 연결 실패 — 시간 초과는 아니다) */
type RefreshResult = 'ok' | 'failed' | 'unreachable'
let refreshing: Promise<RefreshResult> | null = null  // 동시에 여러 요청이 401 을 받아도 refresh 는 한 번만

async function tryRefresh(): Promise<RefreshResult> {
  if (refreshing) return refreshing
  refreshing = (async (): Promise<RefreshResult> => {
    const before = useAuthStore.getState().refreshToken
    if (await adoptStoredTokens(before)) return 'ok'  // 다른 탭이 이미 회전했다
    const { refreshToken, setTokens, logout } = useAuthStore.getState()
    if (!refreshToken) { if (before) logout(); return 'failed' }  // 다른 탭에서 로그아웃했다
    let res: Response
    try {
      res = await fetchWithTimeout(`${BASE}/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept-Language': acceptLanguage }, body: JSON.stringify({ refresh_token: refreshToken }) })
    } catch (e) {
      // 네트워크 오류·시간 초과: 로그아웃하지 않고 이번 요청만 실패시킨다
      return e instanceof ApiError ? 'failed' : 'unreachable'
    }
    if (res.status === 401 || res.status === 403) {
      // 이 요청이 오가는 사이 다른 탭이 회전했을 수 있다 — 그 토큰이 있으면 그것으로
      if (await adoptStoredTokens(refreshToken)) return 'ok'
      logout(); return 'failed'  // 토큰이 정말 만료·무효일 때만 로그아웃
    }
    if (!res.ok) return 'failed'  // 서버 일시 오류
    setTokens((await res.json()) as TokenPair)
    return 'ok'
  })().finally(() => { refreshing = null })
  return refreshing
}

/** 만료 직전의 토큰도 만료된 것으로 본다 — 보내는 사이에 만료돼 401 을 받지 않게 */
const EXPIRY_MARGIN_MS = 5_000
/** access 토큰이 (이 기기의 시계로) 만료됐는가. 만료 시각을 모르면 false — 전처럼 401 을 받은 뒤 갱신한다 */
function accessExpired(): boolean {
  const at = useAuthStore.getState().accessExpiresAt
  return typeof at === 'number' && Date.now() >= at - EXPIRY_MARGIN_MS
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const { method = 'GET', body, auth = true } = init
  const doFetch = async () => {
    // 서버 문구(오류 · 안내)를 이 화면의 언어로 받는다 — 서버는 이 값이 정확히 en 일 때만 영어로 답한다 (core/i18n)
    const headers: Record<string, string> = { 'Accept-Language': acceptLanguage }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const token = useAuthStore.getState().accessToken
    if (auth && token) headers.Authorization = `Bearer ${token}`
    const send = (base: string) => fetchWithTimeout(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    // 읽기는 화면과 같은 주소로 먼저 보낸다 (더 빠르고 사전 확인이 없다). 쓰기와 /auth 는 서버로 직접 — 다시 보낼 수 없는 요청이고,
    // 서버가 /auth 의 요청 횟수를 접속 IP 로 세기 때문이다. 같은 주소로 보낸 것이 서버에 닿지 못했으면(오류 화면 · 연결 실패)
    // 전처럼 직접 보낸다. 시간 초과는 그대로 실패 — 이미 오래 기다렸다
    if (PROXY_READS && method === 'GET' && !path.startsWith('/auth/') && Date.now() >= proxyOffUntil) {
      try {
        const r = await send(SITE_BASE)
        if (fromApi(r)) { lastReachedAt = Date.now(); return r }
      } catch (e) {
        if (e instanceof ApiError) throw e
      }
      proxyOffUntil = Date.now() + PROXY_RETRY_MS
    }
    const r = await send(BASE)
    lastReachedAt = Date.now()
    return r
  }
  // 서버를 기다려 볼 만한가 — API 가 다른 주소에 있고 기기가 오프라인이 아닐 때만 (위 waitForServer 설명)
  const canWait = !!API_ORIGIN && !(typeof navigator !== 'undefined' && navigator.onLine === false)
  const wakeTimeout = () => new ApiError(0, { code: 'WAKE_TIMEOUT', message: WAKE_TIMEOUT_MESSAGE, details: [] })
  const isWrite = method !== 'GET'
  // 쓰기는 한 번만 보내므로, 서버가 잠들었을 수 있으면 보내기 전에 먼저 깨운다
  if (isWrite && canWait && Date.now() - lastReachedAt > REACHED_FRESH_MS && (await waitForServer()) === 'timeout') throw wakeTimeout()
  // access 토큰(30분)이 만료된 것을 이미 알면 401 을 받으러 한 번 다녀오지 않고 먼저 갱신한다 — 경기를 기록하는 동안처럼
  // 오래 쓰는 중에 30분마다 한 번씩 요청이 두 번 나가던 것(쓰기라면 같은 저장 요청이 두 번)을 없앤다.
  // refresh 토큰은 한 번 쓰면 버려지므로(회전) 닿았는지 모를 요청으로는 보내지 않는다: 서버가 방금 응답했을 때만 먼저 갱신하고,
  // 잠들었을 수 있으면(오랜만에 연 화면의 읽기) 전처럼 요청을 먼저 보내 401 을 받은 뒤 갱신한다. 실패해도 요청은 그대로 보낸다
  if (auth && accessExpired() && (!canWait || Date.now() - lastReachedAt <= REACHED_FRESH_MS)) await tryRefresh()

  let res: Response
  try {
    res = await doFetch()
  } catch (e) {
    // 시간 초과(ApiError)와 쓰기 요청은 그대로 실패시킨다 (쓰기는 닿았을 수도 있어 다시 보내지 않는다).
    // 읽기가 서버에 닿지 못한 것은 잠든 서버 · 앞단의 차단일 수 있다 — 서버가 응답할 때까지 기다렸다가 다시 보낸다
    if (e instanceof ApiError || isWrite || !canWait) throw e
    if ((await waitForServer()) === 'timeout') throw wakeTimeout()
    res = await doFetch()
  }
  // access 만료(401) 이면 refresh 후 한 번만 재시도
  if (res.status === 401 && auth) {
    // 비밀번호가 틀린 401(INVALID_CREDENTIALS)은 토큰 문제가 아니다 — 다시 보내면 서버가 틀린 횟수를 두 번 세어
    // 세 번째 시도에 벌써 잠겼다 (비밀번호 변경 · 계정 삭제의 현재 비밀번호 확인)
    const err = await parseError(res)
    if (err.code === 'INVALID_CREDENTIALS') throw err
    let refreshed = await tryRefresh()
    // 요청은 서버에 닿았는데(401) 갱신만 닿지 못했다 — 갱신은 서버로 직접 가서(읽기와 달리 화면 주소를 거치지 않는다) 앞단에
    // 막힐 수 있다. 서버가 응답할 때까지 기다렸다가 한 번 더 갱신한다. 401 은 요청이 처리되지 않았다는 뜻이라 쓰기도 다시 보내도 된다
    if (refreshed === 'unreachable' && canWait && (await waitForServer()) !== 'timeout') refreshed = await tryRefresh()
    if (refreshed !== 'ok') throw err
    res = await doFetch()
  }

  if (!res.ok) throw await parseError(res)
  if (res.status === 204) return undefined as T
  // 본문이 비어 있으면(204 를 200 으로 바꾸는 중인 API 등) undefined
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}
