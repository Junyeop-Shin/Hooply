/**
 * 참석 트리 — 숫자를 나타내는 것은 전구뿐이다. 모임 한 번에 전구 하나, 나온 날만 켠다.
 * 전구의 크기 · 간격이 값처럼 읽히지 않게 모두 같은 크기로 그리고, 모임이 많아도 서로 겹치지 않는다.
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AttendanceTree } from './tree'

interface Bulb { x: number; y: number; r: number; outer: number; lit: boolean }

/** 그려진 전구 (알의 가운데 · 반지름, 테두리까지 친 바깥 반지름) */
function bulbs(): Bulb[] {
  return Array.from(document.querySelectorAll('[data-bulb]')).map((el) => {
    const num = (name: string) => Number(el.getAttribute(name) ?? 0)
    return { x: num('cx'), y: num('cy'), r: num('r'), outer: num('r') + num('stroke-width') / 2, lit: el.getAttribute('data-bulb') === 'on' }
  })
}

describe('AttendanceTree — 참석 트리', () => {
  it('모임 한 번에 전구 하나 — 나온 날은 켜고 빠진 날은 끈다. 그 수를 설명으로 읽어 준다', () => {
    const attendance = [true, false, true, true, false, true, true, true, false, true]
    render(<AttendanceTree attendance={attendance} label="10번 중 7번 참석" />)
    expect(screen.getByRole('img', { name: '10번 중 7번 참석' })).toBeInTheDocument()
    expect(bulbs().filter((b) => b.lit)).toHaveLength(7)
    expect(bulbs().filter((b) => !b.lit)).toHaveLength(3)
  })

  it('모임이 없으면 전구도 없다', () => {
    render(<AttendanceTree attendance={[]} label="0번 중 0번 참석" />)
    expect(bulbs()).toHaveLength(0)
    expect(document.querySelector('[data-star]')).toBeNull()
  })

  it('전구는 모두 같은 크기다 (줄마다 크기가 다르면 값이 다른 것처럼 읽힌다)', () => {
    render(<AttendanceTree attendance={Array.from({ length: 34 }, (_, i) => i % 5 !== 0)} label="34번 중 27번 참석" />)
    expect(new Set(bulbs().filter((b) => b.lit).map((b) => b.r)).size).toBe(1)
    expect(new Set(bulbs().filter((b) => !b.lit).map((b) => b.outer.toFixed(3))).size).toBe(1)
  })

  it('모임이 100번이어도 전구가 서로 겹치지 않는다', () => {
    render(<AttendanceTree attendance={Array.from({ length: 100 }, (_, i) => i % 2 === 0)} label="100번 중 50번 참석" />)
    const all = bulbs()
    expect(all).toHaveLength(100)
    let tightest = Infinity
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        tightest = Math.min(tightest, Math.hypot(all[i].x - all[j].x, all[i].y - all[j].y) - all[i].outer - all[j].outer)
      }
    }
    expect(tightest).toBeGreaterThan(0)
  })

  it('켜진 전구는 날짜순으로 하나씩 켜진다 — 켜지는 때가 뒤로 갈수록 늦고, 꺼진 전구는 처음부터 보인다', () => {
    const attendance = [true, false, true, true, false, true, true, true, false, true]
    render(<AttendanceTree attendance={attendance} label="10번 중 7번 참석" />)
    const delays = Array.from(document.querySelectorAll('.recap-bulb-on')).map((el) => parseFloat((el as SVGElement).style.animationDelay))
    expect(delays).toHaveLength(7)
    expect(delays[0]).toBeCloseTo(0.45, 2)
    for (let i = 1; i < delays.length; i++) expect(delays[i]).toBeGreaterThan(delays[i - 1])
    expect(delays[6]).toBeCloseTo(0.45 + 0.11 * 6, 2)
    for (const off of document.querySelectorAll('[data-bulb="off"]')) expect(off.closest('.recap-bulb-on')).toBeNull()
  })

  it('한 번도 안 빠졌을 때만 꼭대기에 별을 단다', () => {
    const { unmount } = render(<AttendanceTree attendance={[true, true, true]} label="3번 중 3번 참석" />)
    expect(document.querySelector('[data-star]')).not.toBeNull()
    unmount()
    render(<AttendanceTree attendance={[true, false, true]} label="3번 중 2번 참석" />)
    expect(document.querySelector('[data-star]')).toBeNull()
  })
})
