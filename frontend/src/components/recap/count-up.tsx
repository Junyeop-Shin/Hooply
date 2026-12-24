/**
 * 올라가는 숫자 — 장이 열릴 때 0 에서 값까지 올라간다 (리캡의 큰 숫자).
 * - 움직임을 줄이도록 설정한 기기, 그 설정을 알 수 없는 환경에서는 처음부터 값을 보여 준다.
 * - 올라가는 동안에도 자리는 끝 값의 폭으로 잡아 둔다(보이지 않는 끝 값) — 자릿수가 늘어도 옆의 단위 · 글자가 밀리지 않는다.
 *   스크린리더에는 끝 값만 읽힌다.
 * - delay · duration(초)과 linear 를 주면 그 박자로 오른다 — 참석 장에서 전구가 하나 켜질 때마다 1씩 오르게 (lib/recap-text 의 lightingPace)
 */
import { useEffect, useState } from 'react'
import { count } from '../../lib/recap-text'

const MOTION_OK = '(prefers-reduced-motion: no-preference)'
const canAnimate = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(MOTION_OK).matches

interface Props { value: number; className?: string; delay?: number; duration?: number; linear?: boolean }

export function CountUp(props: Props) {
  // 값이 바뀌면(기록을 다시 받으면) 처음부터 다시 센다
  return <Counting key={props.value} {...props} />
}

function Counting({ value, className = '', delay = 0, duration, linear = false }: Props) {
  const [shown, setShown] = useState(() => (value > 0 && canAnimate() ? 0 : value))
  useEffect(() => {
    if (value <= 0 || !canAnimate()) return
    // 작은 수는 금방, 큰 수도 1초 안에
    const ms = (duration ?? Math.min(0.95, 0.5 + value / 900)) * 1000
    const wait = delay * 1000
    let frame = 0
    let start: number | null = null
    const tick = (now: number) => {
      start ??= now
      const p = Math.min(1, Math.max(0, (now - start - wait) / ms))
      setShown(Math.round(value * (linear ? p : 1 - (1 - p) ** 3)))
      if (p < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value, delay, duration, linear])

  const final = count(value)
  if (shown === value) return <span className={className}>{final}</span>
  return (
    <span className="relative inline-block">
      <span aria-hidden="true" className="invisible">{final}</span>
      <span aria-hidden="true" data-count-up="moving" className={`absolute inset-y-0 right-0 ${className}`}>{count(shown)}</span>
      <span className="sr-only">{final}</span>
    </span>
  )
}
