/**
 * 지난 화면 먼저 (docs/10 C-9). 무료 서버가 자고 있으면 앱을 열 때 1분쯤 빈 화면에서 기다린다 —
 * 마지막으로 받은 홈 · 일정 · 팀 데이터를 기기(localStorage)에 남겨 두고, 다음에 열면 그걸 먼저 보여 준 뒤 새 값으로 바꾼다.
 * 남겨 둔 값은 받은 시각을 그대로 가져가므로 늘 "오래된 값" 이라 화면이 열리자마자 다시 받는다.
 * 로그인 · 로그아웃 때 지운다(store/auth) — 다른 계정의 데이터가 남지 않게.
 */
import { dehydrate, hydrate, type DehydratedState, type Query, type QueryClient } from '@tanstack/react-query'

export const SAVED_CACHE_KEY = 'hooply-cache-v1'
/** 이보다 오래된 값은 다시 보여 주지 않는다 — 일주일 전 참석 인원은 도움보다 헷갈림이 크다 */
const MAX_AGE_MS = 7 * 24 * 60 * 60_000
/** localStorage 는 5MB 남짓 — 넘을 듯하면 저장하지 않는다 */
const MAX_BYTES = 1_500_000
/** 앱을 연 시각. 이보다 앞서 받은 값은 기기에서 꺼낸 값이다 */
export const BOOT_AT = Date.now()

/** 남길 것: 홈 · 일정 · 팀 · 전술 · AI 문장. 입력 도중의 검색(게스트 자동완성)은 남기지 않는다 */
const ROOTS = new Set(['me', 'events', 'team', 'tactics', 'ai'])
export const shouldSave = (q: Query) =>
  q.state.status === 'success' && ROOTS.has(String(q.queryKey[0])) && !q.queryKey.includes('guest-suggest')

export function clearSavedCache() {
  try { localStorage.removeItem(SAVED_CACHE_KEY) } catch { /* 저장소 없음 */ }
}

let dropped = false
/** 화면이 오류로 멈췄을 때(ErrorBoundary) — 남긴 값을 지우고 이 탭에서는 다시 남기지 않는다.
 *  응답 모양이 바뀐 배포 뒤 옛 값으로 그리다 멈추면, 새로고침해도 같은 옛 값이 먼저 나와 최대 일주일 갇혔다.
 *  떠날 때 남기기(pagehide)가 지운 값을 되살리지 않게 저장도 멈춘다. */
export function dropSavedCache() {
  dropped = true
  clearSavedCache()
}

/** 기기에 남은 값을 캐시에 넣는다. 로그인 상태일 때만, 앱이 그리기 전에 부른다 */
export function restoreSavedCache(qc: QueryClient, now = Date.now()) {
  try {
    const raw = localStorage.getItem(SAVED_CACHE_KEY)
    if (!raw) return
    const saved = JSON.parse(raw) as { state: DehydratedState }
    // 값마다 받은 시각으로 거른다 — 저장한 시각으로 거르면 열 때마다 다시 저장돼 끝없이 남는다
    const queries = saved.state.queries.filter((q) => now - q.state.dataUpdatedAt <= MAX_AGE_MS)
    hydrate(qc, { ...saved.state, queries })
  } catch { clearSavedCache() }  // 형식이 바뀌었거나 깨졌다 — 버리고 서버에서 받는다
}

/** 캐시가 바뀔 때마다(1초 모아서) 기기에 남긴다. 로그아웃 상태면 지운다 */
export function startSavingCache(qc: QueryClient, loggedIn: () => boolean) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    timer = undefined
    if (dropped) return
    if (!loggedIn()) { clearSavedCache(); return }
    try {
      const raw = JSON.stringify({ state: dehydrate(qc, { shouldDehydrateQuery: shouldSave }) })
      if (raw.length > MAX_BYTES) clearSavedCache()
      else localStorage.setItem(SAVED_CACHE_KEY, raw)
    } catch { /* 저장소가 꽉 찼거나 없음 — 남기지 않아도 앱은 그대로 돈다 */ }
  }
  // 모으는 1초 안에 새로고침하거나 앱을 닫으면 마지막 변경(시작 안내 닫기 등)을 잃고, 다음에 열 때 그 전 값이 되살아난다 — 떠날 때 바로 남긴다
  const flush = () => { if (timer) { clearTimeout(timer); save() } }
  const onHidden = () => { if (document.visibilityState === 'hidden') flush() }
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', onHidden)
  const unsubscribe = qc.getQueryCache().subscribe((e) => {
    if (e.type !== 'updated' && e.type !== 'removed') return
    if (!timer) timer = setTimeout(save, 1000)
  })
  return () => { unsubscribe(); window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', onHidden) }
}

/** 지금 화면에 보이는 값 중 기기에서 꺼낸(아직 새로 받지 못한) 것이 있나, 그걸 다시 받는 중인가 */
export function savedViewState(qc: QueryClient): 'none' | 'refreshing' | 'stale' {
  let shown = false, fetching = false
  for (const q of qc.getQueryCache().getAll()) {
    // 다시 받지 않는 값(전술 목록 · AI 문장처럼 staleTime 이 무한)은 옛 값이어도 그대로 맞다
    if (q.getObserversCount() === 0 || q.state.data === undefined || q.state.dataUpdatedAt >= BOOT_AT || !q.isStale()) continue
    shown = true
    if (q.state.fetchStatus === 'fetching') fetching = true
  }
  return !shown ? 'none' : fetching ? 'refreshing' : 'stale'
}
