/**
 * 올라가는 숫자 — 장이 열릴 때 0 에서 값까지 올라간다. 움직임을 줄이도록 설정한 기기(와 그 설정을 알 수 없는 환경)에서는
 * 처음부터 값을 보여 준다. 올라가는 동안에도 스크린리더에는 끝 값만 읽힌다.
 */
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CountUp } from './count-up'

function motion(allowed: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('no-preference') ? allowed : !allowed, media: query, addEventListener() {}, removeEventListener() {} }))
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('CountUp — 올라가는 숫자', () => {
  it('움직임 설정을 알 수 없으면(matchMedia 없음) 처음부터 값을 보여 준다', () => {
    render(<CountUp value={1024} />)
    expect(screen.getByText('1,024')).toBeInTheDocument()
  })

  it('움직임을 줄이도록 설정한 기기에서는 처음부터 값을 보여 준다', () => {
    motion(false)
    render(<CountUp value={918} />)
    expect(screen.getByText('918')).toBeInTheDocument()
  })

  it('0 에서 시작해 값까지 올라가고, 그동안에도 읽히는 값은 끝 값 하나다', () => {
    vi.useFakeTimers()
    motion(true)
    const { container } = render(<CountUp value={918} className="recap-gilt" />)
    const moving = () => container.querySelector('[data-count-up="moving"]')
    expect(moving()).toHaveTextContent('0')
    expect(moving()).toHaveAttribute('aria-hidden', 'true')
    expect(moving()).toHaveClass('recap-gilt')
    // 보이지 않는 끝 값이 자리를 잡아 둔다 — 자릿수가 늘어도 옆의 글자가 밀리지 않는다
    expect(container.querySelector('.invisible')).toHaveTextContent('918')
    expect(container.querySelector('.sr-only')).toHaveTextContent('918')

    act(() => { vi.advanceTimersByTime(300) })
    const middle = Number(moving()?.textContent)
    expect(middle).toBeGreaterThan(0)
    expect(middle).toBeLessThan(918)

    act(() => { vi.advanceTimersByTime(3000) })
    expect(moving()).toBeNull()
    expect(screen.getByText('918')).toHaveClass('recap-gilt')
  })

  it('기다렸다가(delay) 고른 박자(linear)로 올라간다 — 참석 장의 전구와 같이 간다', () => {
    vi.useFakeTimers()
    motion(true)
    const { container } = render(<CountUp value={10} delay={0.5} duration={1} linear />)
    const moving = () => container.querySelector('[data-count-up="moving"]')
    act(() => { vi.advanceTimersByTime(400) })
    expect(moving()).toHaveTextContent('0')
    act(() => { vi.advanceTimersByTime(600) })  // 1.0초: 올라가기 시작한 지 0.5초
    expect(Number(moving()?.textContent)).toBeGreaterThanOrEqual(4)
    expect(Number(moving()?.textContent)).toBeLessThanOrEqual(6)
    act(() => { vi.advanceTimersByTime(700) })
    expect(screen.getByText('10')).toBeInTheDocument()
  })

  it('값이 0 이면 올라갈 것이 없다', () => {
    motion(true)
    render(<CountUp value={0} />)
    expect(screen.getByText('0')).toBeInTheDocument()
  })
})
