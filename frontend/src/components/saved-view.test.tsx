/** "지난번에 본 화면" 알림 (components/saved-view) — 기기에 남겨 둔 값을 새로 받는 동안 · 받지 못했을 때 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { BOOT_AT } from '../lib/saved-cache'
import { resetLoadingForTest, setWaking } from '../store/loading'
import { SavedViewNotice } from './saved-view'

const KEY = ['events', 3]
function Screen({ fn }: { fn: () => Promise<unknown> }) {
  useQuery({ queryKey: KEY, queryFn: fn, retry: false })
  return null
}
/** 앱을 열기 2분 전에 받아 기기에 남겨 둔 값을 되살린 상태로 그린다 */
function setup(fn: () => Promise<unknown>) {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } })
  qc.setQueryData(KEY, { id: 3 }, { updatedAt: BOOT_AT - 120_000 })
  render(<QueryClientProvider client={qc}><Screen fn={fn} /><SavedViewNotice /></QueryClientProvider>)
  return qc
}

describe('SavedViewNotice', () => {
  afterEach(() => { resetLoadingForTest() })

  it('새로 받는 동안은 "최신 내용 확인 중" — "지난번에 본 화면" 이라고 하지 않는다 (보이는 화면이 맞는데 헷갈렸다)', async () => {
    setup(() => new Promise(() => {}))
    expect(await screen.findByText('최신 내용 확인 중', {}, { timeout: 2500 })).toBeInTheDocument()
    expect(screen.queryByText(/지난번에 본 화면/)).toBeNull()
  })

  it('서버를 깨우는 안내(전체 덮개)가 떠 있는 동안은 겹쳐 띄우지 않는다', async () => {
    act(() => { setWaking(true) })
    setup(() => new Promise(() => {}))
    await act(() => new Promise((r) => setTimeout(r, 1300)))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('끝내 받지 못하면 지난번 내용이라고 알린다', async () => {
    setup(() => Promise.reject(new TypeError('Failed to fetch')))
    expect(await screen.findByText(/최신 내용을 불러오지 못했어요/, {}, { timeout: 2500 })).toBeInTheDocument()
    expect(screen.getByText(/지난번 내용이에요/)).toBeInTheDocument()
  })
})
