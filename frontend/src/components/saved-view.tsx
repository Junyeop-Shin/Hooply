/**
 * "지난번에 본 화면이에요" 알림 (docs/10 C-9) — 기기에 남겨 둔 값(lib/saved-cache)을 보여 주는 동안 아래쪽에 작게.
 * 토스트와 같은 자리(하단 고정 버튼 · 메뉴 위) — 위쪽은 남색 머리와 겹쳐 묻힌다.
 * 서버가 깨어 있으면 곧바로 새 값이 와서 번쩍이지 않게 1초 뒤에 나타난다. 터치는 막지 않는다.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { savedViewState } from '../lib/saved-cache'
import { L } from '../lib/i18n'

export function SavedViewNotice() {
  const qc = useQueryClient()
  const state = useSyncExternalStore((cb) => qc.getQueryCache().subscribe(cb), () => savedViewState(qc))
  const active = state !== 'none'
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!active) return
    const t = setTimeout(() => setReady(true), 1000)
    return () => clearTimeout(t)
  }, [active])
  if (!active || !ready) return null
  return (
    <div
      role="status" aria-live="polite"
      className="pointer-events-none fixed inset-x-0 z-30 mx-auto flex max-w-md justify-center px-4"
      style={{ bottom: 'calc(max(1rem, env(safe-area-inset-bottom)) + 5.5rem)' }}
    >
      <p className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink shadow-lg">
        {state === 'refreshing' && <span aria-hidden className="size-3 animate-spin motion-reduce:animate-none rounded-full border-2 border-brand-line border-t-brand" />}
        {state === 'refreshing'
          ? L('지난번에 본 화면이에요 · 새로 불러오는 중', 'Showing what you saw last time · refreshing')
          : L('지난번에 본 화면이에요 · 최신 내용을 아직 불러오지 못했어요', "Showing what you saw last time · couldn't load the latest yet")}
      </p>
    </div>
  )
}
