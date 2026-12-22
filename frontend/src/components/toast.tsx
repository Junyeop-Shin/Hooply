/**
 * 토스트 — 저장·복사·공유처럼 "됐어요" 를 짧게 알려 줄 때 (store/feedback 의 toast()).
 * 하단 고정 버튼(BottomAction · TabBar) 위에 뜨고, iOS 홈 인디케이터 영역을 피한다.
 * 스크린리더는 role="status"(aria-live polite)로, 오류는 role="alert" 로 바로 읽는다. 눌러서 바로 닫을 수 있다.
 */
import { dismissToast, useFeedback } from '../store/feedback'

export function ToastHost() {
  const toasts = useFeedback((s) => s.toasts)
  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-50 mx-auto flex max-w-md flex-col items-center gap-2 px-4"
      style={{ bottom: 'calc(max(1rem, env(safe-area-inset-bottom)) + 5.5rem)' }}
      role="status" aria-live="polite"
    >
      {toasts.map((t) => t.action ? (
        <div key={t.id} className="toast-in pointer-events-auto flex max-w-full items-center gap-3 rounded-2xl bg-inverse py-1.5 pl-4 pr-1.5 text-sm font-semibold text-on-inverse shadow-lg">
          <span className="min-w-0">{t.text}</span>
          <button type="button" onClick={() => { dismissToast(t.id); t.action!.run() }} className="min-h-11 shrink-0 rounded-xl px-3 font-bold text-brand underline underline-offset-2">{t.action.label}</button>
        </div>
      ) : (
        <button
          key={t.id} type="button" role={t.kind === 'error' ? 'alert' : undefined} onClick={() => dismissToast(t.id)}
          className={`toast-in pointer-events-auto max-w-full rounded-2xl px-4 py-3 text-left text-sm font-semibold shadow-lg ${t.kind === 'error' ? 'bg-danger-ink text-white dark:text-navy-900' : 'bg-inverse text-on-inverse'}`}
        >
          {t.text}
        </button>
      ))}
    </div>
  )
}
