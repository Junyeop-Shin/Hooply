/**
 * 화면 반응(움직임) — 눌렀는지 · 처리 중인지 · 화면이 넘어갔는지를 눈으로 알 수 있게 한다 (docs/11 규칙 11).
 * 움직임 자체는 CSS 가 맡으므로, 여기서는 CSS 가 기대는 표시(data-nav · is-busy · 다시 그려지는 숫자)가 맞게 붙는지 본다.
 */
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { navDirection } from '../lib/nav-direction'
import { MotionRoot, PickedCheck, Tick } from './motion'

describe('navDirection — 새 화면이 들어오는 방향', () => {
  it('처음 열었을 때와 같은 자리에서 바뀔 때는 방향이 없다', () => {
    expect(navDirection(null, null, 0, '/')).toBe('same')
    expect(navDirection(3, '/events/7', 3, '/events/7')).toBe('same')
  })

  it('안쪽 화면으로 들어가면 앞으로, 돌아오면 뒤로', () => {
    expect(navDirection(0, '/', 1, '/events/7')).toBe('forward')
    expect(navDirection(1, '/events/7', 0, '/')).toBe('back')
    expect(navDirection(1, '/teams/4', 2, '/teams/4/members')).toBe('forward')
  })

  it('아래 메뉴(홈 · 팀 · 프로필)끼리 오갈 때는 옆으로 밀지 않는다', () => {
    expect(navDirection(0, '/', 1, '/teams/4')).toBe('same')
    expect(navDirection(1, '/teams/4', 2, '/me')).toBe('same')
    expect(navDirection(2, '/me', 3, '/')).toBe('same')
    expect(navDirection(0, '/', 1, '/teams/join')).toBe('same')
  })
})

describe('MotionRoot — 진행 선', () => {
  function Slow({ gate }: { gate: Promise<string> }) {
    const q = useQuery({ queryKey: ['slow'], queryFn: () => gate })
    return <p>{q.data ?? '받는 중'}</p>
  }

  it('서버와 주고받는 동안에만 켜지고, 화면에는 움직임을 켰다는 표시를 남긴다', async () => {
    let done!: (v: string) => void
    const gate = new Promise<string>((r) => { done = r })
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={qc}><MemoryRouter><MotionRoot /><Slow gate={gate} /></MemoryRouter></QueryClientProvider>,
    )
    const line = container.querySelector('.activity-line')!
    expect(document.documentElement.dataset.motion).toBe('on')
    expect(document.documentElement.dataset.nav).toBe('same')
    await waitFor(() => expect(line).toHaveClass('is-busy'))  // 요청이 시작된 것을 알아차린 다음 그림
    expect(line).toHaveAttribute('aria-hidden', 'true')

    await act(async () => { done('다 받음') })
    expect(await screen.findByText('다 받음')).toBeInTheDocument()
    expect(line).not.toHaveClass('is-busy')
  })
})

describe('Tick — 바뀐 숫자', () => {
  it('처음 그릴 때는 가만히 있고, 값이 바뀔 때마다 한 번씩 솟는다', () => {
    const { rerender } = render(<Tick value={5} />)
    expect(screen.getByText('5')).not.toHaveClass('count-tick')
    rerender(<Tick value={6} />)
    const six = screen.getByText('6')
    expect(six).toHaveClass('count-tick')
    rerender(<Tick value={6} />)
    expect(screen.getByText('6')).toBe(six)  // 같은 값이면 다시 그리지 않는다 (움직임도 다시 돌지 않는다)
    rerender(<Tick value={5} />)
    expect(screen.getByText('5')).not.toBe(six)
    expect(screen.getByText('5')).toHaveClass('count-tick')
  })
})

describe('PickedCheck — 고른 쪽의 체크', () => {
  it('스크린리더에는 읽히지 않고, 방금 눌렀을 때만 그려지는 움직임이 붙는다', () => {
    const { container, rerender } = render(<PickedCheck fresh={false} />)
    const svg = () => container.querySelector('svg')!
    expect(svg()).toHaveAttribute('aria-hidden', 'true')
    expect(svg()).not.toHaveClass('check-draw')
    rerender(<PickedCheck fresh />)
    expect(svg()).toHaveClass('check-draw')
  })
})
