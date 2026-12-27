/**
 * 기기에 남겨 둔 값(lib/saved-cache)을 보여 주는 동안 아래쪽에 작게 띄우는 알림 (docs/10 C-9).
 * 새로 받는 중에는 "최신 내용 확인 중" 만 — 남겨 둔 값은 대개 지금과 같아서 "지난번에 본 화면이에요" 라고 하면 맞게 보이는
 * 화면을 두고 헷갈렸다(2026-12-27). 끝내 받지 못했을 때만 지난번 내용이라고 알린다.
 * 서버를 깨우는 안내(전체 덮개, components/loading)가 떠 있는 동안은 띄우지 않는다 — 안내가 둘 겹치지 않게.
 * 토스트와 같은 자리(하단 고정 버튼 · 메뉴 위) — 위쪽은 남색 머리와 겹쳐 묻힌다.
 * 서버가 깨어 있으면 곧바로 새 값이 와서 번쩍이지 않게 1초 뒤에 나타난다. 터치는 막지 않는다.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { savedViewState } from '../lib/saved-cache'
import { useOverlayActive } from '../store/loading'
import { L } from '../lib/i18n'

export function SavedViewNotice() {
  const qc = useQueryClient()
  const state = useSyncExternalStore((cb) => qc.getQueryCache().subscribe(cb), () => savedViewState(qc))
  const overlay = useOverlayActive()
  const active = state !== 'none'
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!active) return
    const t = setTimeout(() => setReady(true), 1000)
    return () => clearTimeout(t)
  }, [active])
  if (!active || !ready || overlay) return null
  return (
    <div
      role="status" aria-live="polite"
      className="pointer-events-none fixed inset-x-0 z-30 mx-auto flex max-w-md justify-center px-4"
      style={{ bottom: 'calc(max(1rem, env(safe-area-inset-bottom)) + 5.5rem)' }}
    >
      <p className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink shadow-lg">
        {state === 'refreshing' && <span aria-hidden className="size-3 animate-spin motion-reduce:animate-none rounded-full border-2 border-brand-line border-t-brand" />}
        {state === 'refreshing'
          ? L('최신 내용 확인 중', 'Checking for updates')
          : L('최신 내용을 불러오지 못했어요 · 지난번 내용이에요', "Couldn't load the latest · showing what you saw last time")}
      </p>
    </div>
  )
}
