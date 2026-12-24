/**
 * 언어 — 고르는 버튼(LangPicker)과, 로그인한 계정의 언어를 이 기기와 맞추는 일(LangSync). 규칙은 lib/i18n.
 */
import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { authApi, ME_STALE } from '../api/auth'
import { chooseLang, lang, reconcileLang, type Lang } from '../lib/i18n'
import { useAuthStore } from '../store/auth'

// 언어 이름은 그 언어로 적는다 — 지금 화면의 말을 못 읽는 사람도 자기 말을 찾을 수 있게. 읽어 주는 이름에는 지금 언어의 풀이를 붙인다
const CHOICES: { value: Lang; label: string; name: string }[] = [
  // i18n-off — 언어 이름은 옮기지 않는다
  { value: 'ko', label: '한국어', name: lang === 'en' ? '한국어 (Korean)' : '한국어' },
  { value: 'en', label: 'English', name: lang === 'en' ? 'English' : 'English (영어)' },
  // i18n-on
]

/** 한국어 · English 두 칸. 누르면 이 기기의 언어를 바꾸고 화면을 새로 연다 */
export function LangPicker({ className = '' }: { className?: string }) {
  return (
    <div role="group" aria-label={lang === 'en' ? 'Language' : '언어'} className={`inline-flex rounded-xl border border-line bg-surface p-0.5 ${className}`}>
      {CHOICES.map((c) => (
        <button
          key={c.value} type="button" lang={c.value} aria-label={c.name} aria-pressed={lang === c.value}
          onClick={() => chooseLang(c.value)}
          className={`min-h-11 min-w-20 rounded-[10px] px-3 text-sm font-semibold ${lang === c.value ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink-2'}`}
        >
          {c.label}
        </button>
      ))}
    </div>
  )
}

/** 로그인해 있으면 내 정보의 언어와 이 기기의 언어를 맞춘다. 화면에는 아무것도 그리지 않는다 (main.tsx 에서 한 번) */
export function LangSync() {
  const loggedIn = useAuthStore((s) => s.accessToken !== null)
  const qc = useQueryClient()
  const me = useQuery({ queryKey: ['me'], queryFn: authApi.me, staleTime: ME_STALE, enabled: loggedIn })
  const locale = me.data?.locale
  const fresh = me.isFetchedAfterMount
  useEffect(() => {
    reconcileLang(locale, fresh, (l) => authApi.updateMe({ locale: l }).then((u) => { qc.setQueryData(['me'], u) }))
  }, [locale, fresh, qc])
  return null
}
