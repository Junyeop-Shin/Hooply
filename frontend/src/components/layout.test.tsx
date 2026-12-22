/**
 * useFinish — 흐름이 끝나 상위 화면으로 돌아갈 때 거쳐 온 화면을 히스토리에서 되감는다.
 * 되감을 히스토리가 모자라도(공유 링크로 일정에 바로 들어와 수정 → 삭제) 거쳐 온 화면이 뒤로가기에 남지 않아야 한다.
 */
import { act, render, screen, waitFor } from '@testing-library/react'
import { BrowserRouter, useLocation, useNavigate } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useFinish } from './layout'

let go: ReturnType<typeof useNavigate>
let finish: ReturnType<typeof useFinish>
function Probe() {
  go = useNavigate()
  finish = useFinish()
  return <p>{useLocation().pathname}</p>
}
const idx = () => (window.history.state as { idx?: number } | null)?.idx
const visit = async (path: string) => { await act(async () => { go(path) }); await screen.findByText(path) }

/** 앱에 path 로 바로 들어온 것처럼 — 히스토리 번호가 0 부터 다시 시작한다 */
async function enterAt(path: string) {
  window.history.replaceState(null, '', path)
  render(<BrowserRouter><Probe /></BrowserRouter>)
  await screen.findByText(path)
}

describe('useFinish', () => {
  beforeEach(() => { window.history.replaceState(null, '', '/') })

  it('거쳐 온 만큼 히스토리가 있으면 그만큼 되감는다 (새 화면을 쌓지 않는다)', async () => {
    await enterAt('/teams/1')
    await visit('/events/7')
    await visit('/events/7/edit')
    act(() => finish('/teams/1', 2))
    await screen.findByText('/teams/1')
    expect(idx()).toBe(0)
  })

  it('히스토리가 없으면(이 화면에 바로 들어옴) 지금 자리를 상위 화면으로 바꾼다', async () => {
    await enterAt('/events/7/edit')
    act(() => finish('/teams/1', 2))
    await screen.findByText('/teams/1')
    expect(idx()).toBe(0)
  })

  it('히스토리가 모자라면 있는 데까지 되감고 그 자리를 상위 화면으로 바꾼다 — 뒤로 가도 거쳐 온 화면이 나오지 않는다', async () => {
    await enterAt('/events/7')  // 공유 링크로 일정에 바로 들어와
    await visit('/events/7/edit')  // 수정 화면에서 일정을 지웠다
    act(() => finish('/teams/1', 2))
    await screen.findByText('/teams/1')
    await waitFor(() => expect(idx()).toBe(0))  // 지운 일정 화면(0번)이 뒤에 남아 있지 않다
    expect(window.location.pathname).toBe('/teams/1')
  })
})
