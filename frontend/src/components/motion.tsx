/**
 * 화면 반응(움직임) — 눌렀는지, 처리 중인지, 화면이 넘어갔는지를 눈으로 알 수 있게 한다 (docs/11 규칙 11).
 *   누름       버튼 · 누를 수 있는 카드 · 링크가 눌리는 순간 살짝 작아진다 (index.css)
 *   진행 선    서버와 주고받는 동안 화면 맨 위에 주황 선이 흐른다 (ActivityLine)
 *   화면 전환  새 화면의 내용이 앞으로 갈 때는 오른쪽에서, 뒤로 갈 때는 왼쪽에서 들어온다 (layout 의 Content)
 *   열림       시트는 아래에서 올라오고 토스트는 떠오른다 (ui 의 Sheet · toast)
 *   고름       참석 · 불참처럼 고른 쪽이 통 튀고 체크가 그려진다 (PickedCheck), 바뀐 숫자는 한 번 솟는다 (Tick)
 * 움직임의 규칙은 모두 index.css 의 html[data-motion="on"] 아래에 있다. 움직임을 줄이도록 설정한 기기에서는 CSS 가 스스로 끈다.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useIsFetching, useIsMutating } from '@tanstack/react-query'
import { navDirection } from '../lib/nav-direction'

/** 서버에 묻거나 저장하는 동안 흐르는 선. 금방 끝나는 요청에는 번쩍이지 않게 0.12초 뒤에 나타난다 (CSS) */
function ActivityLine() {
  const busy = useIsFetching() + useIsMutating() > 0
  return <div aria-hidden="true" className={`activity-line${busy ? ' is-busy' : ''}`}><span /></div>
}

/** 앱에 하나 — 진행 선을 그리고, CSS 가 볼 표시(움직임 켬 · 들어오는 방향)를 <html> 에 적는다 */
export function MotionRoot() {
  const loc = useLocation()
  const last = useRef<{ idx: number; path: string } | null>(null)

  useLayoutEffect(() => { document.documentElement.dataset.motion = 'on' }, [])

  // 새 화면이 그려지기 전에 정해져야 들어오는 방향이 맞으므로 layout effect 에서 적는다
  useLayoutEffect(() => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    document.documentElement.dataset.nav = navDirection(last.current?.idx ?? null, last.current?.path ?? null, idx, loc.pathname)
    last.current = { idx, path: loc.pathname }
  }, [loc.key, loc.pathname])

  return <ActivityLine />
}

/**
 * 바뀔 때마다 한 번 솟는 숫자 — 참석 인원처럼 눌러서 바뀌는 값에 쓴다.
 * 처음 그릴 때는 가만히 있다. 값이 바뀌면 새로 그려서(key) CSS 움직임이 다시 돈다.
 */
export function Tick({ value, className = '' }: { value: number | string; className?: string }) {
  const [seen, setSeen] = useState({ value, n: 0 })
  if (seen.value !== value) setSeen({ value, n: seen.n + 1 })
  return <span key={seen.n} className={`inline-block ${seen.n > 0 ? 'count-tick ' : ''}${className}`}>{value}</span>
}

/** 고른 쪽 글자 앞의 체크. 색만으로 고른 쪽을 알리지 않게 늘 붙이고, 방금 눌렀을 때(fresh)만 그려지듯 나타난다 */
export function PickedCheck({ fresh }: { fresh: boolean }) {
  return (
    <svg
      aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
      className={`mr-1 inline-block size-4 -translate-y-px align-middle${fresh ? ' check-draw' : ''}`}
    >
      <path d="M3 8.6l3.2 3.2L13 4.8" pathLength={1} />
    </svg>
  )
}
