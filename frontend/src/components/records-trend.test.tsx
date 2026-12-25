/**
 * 기록 탭 "내 추세" 그래프의 날짜 라벨 — 마지막 점의 날짜는 늘 보이고, 그 바로 앞 라벨이 붙어서
 * "12/1312/20" 처럼 한 덩어리로 읽히지 않아야 한다 (390px 화면에서 실제로 겹쳤다).
 */
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { MarginPoint } from '../api/types'
import { TrendChart } from './records'

/** 2026-01-01 부터 하루씩 — 날짜가 모두 달라 라벨로 어느 점인지 가릴 수 있다 */
const points = (n: number): MarginPoint[] =>
  Array.from({ length: n }, (_, i) => ({ event_id: i + 1, event_date: `2026-01-${String(i + 1).padStart(2, '0')}`, title: null, quarters: 4, avg_normalized_margin: '1.0', wins: 2, losses: 2 }))

/** 그려진 날짜 라벨의 가로 범위 (viewBox 단위). 글자 폭은 9px 글씨 다섯 자를 넉넉히 22 로 본다 */
function labelBoxes(container: HTMLElement) {
  const W = 22
  return [...container.querySelectorAll('svg g text')].map((t) => {
    const x = Number(t.getAttribute('x')), anchor = t.getAttribute('text-anchor')
    const [from, to] = anchor === 'start' ? [x, x + W] : anchor === 'end' ? [x - W, x] : [x - W / 2, x + W / 2]
    return { label: t.textContent, from, to }
  }).sort((a, b) => a.from - b.from)
}

describe('TrendChart 날짜 라벨', () => {
  it('점이 12개일 때 마지막 날짜 바로 앞 라벨(1/11)은 빼서 "1/111/12" 로 붙지 않는다', () => {
    const { container } = render(<TrendChart points={points(12)} />)
    const labels = labelBoxes(container).map((b) => b.label)
    expect(labels).toContain('1/12')  // 마지막 점은 늘 표시
    expect(labels).toContain('1/1')
    expect(labels).not.toContain('1/11')
  })

  it('점이 몇 개든 라벨끼리 겹치지 않고, 마지막 날짜는 늘 보이고, 7개를 넘지 않는다', () => {
    for (let n = 1; n <= 31; n++) {
      const { container, unmount } = render(<TrendChart points={points(n)} />)
      const boxes = labelBoxes(container)
      expect(boxes.map((b) => b.label), `점 ${n}개`).toContain(`1/${n}`)
      expect(boxes.length, `점 ${n}개`).toBeLessThanOrEqual(7)
      for (let i = 1; i < boxes.length; i++) expect(boxes[i].from - boxes[i - 1].to, `점 ${n}개: ${boxes[i - 1].label} · ${boxes[i].label}`).toBeGreaterThanOrEqual(4)
      unmount()
    }
  })
})
