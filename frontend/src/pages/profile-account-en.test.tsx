/**
 * 계정 삭제 확인 — 영어로 쓰는 사람 (docs/12). 카카오로만 쓰는 계정이 입력하는 확인 문구는 영어에서 "delete" 다
 * (한국어의 "삭제"를 영어 화면에서 치게 하지 않는다). 언어는 모듈을 읽을 때 정해지므로 가져오기 전에 골라 둔다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserDetail } from '../api/types'

vi.hoisted(() => { localStorage.setItem('hooply-lang', 'en') })

vi.mock('../api/auth', async (orig) => ({
  ...(await orig<typeof import('../api/auth')>()),
  authApi: { kakaoUnlink: vi.fn(), logoutAll: vi.fn(), changePassword: vi.fn(), deleteMe: vi.fn(), setAvatar: vi.fn(), deleteAvatar: vi.fn(), updateMe: vi.fn() },
}))

import { authApi } from '../api/auth'
import { ConfirmHost } from '../components/confirm-sheet'
import { useAuthStore } from '../store/auth'
import { AccountSection } from './profile'

const kakaoOnly: UserDetail = {
  id: 1, email: null, name: 'Jae', nickname: null, profile_image_url: null, height_cm: 188,
  global_role: 'USER', onboarding_completed: true, primary_team_id: null, identities: [{ provider: 'KAKAO' }],
  tutorial_state: 'DONE', tutorial_path: null, tutorial_tips_seen: [],
} as UserDetail

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({ accessToken: 'a', refreshToken: 'r' })
})
afterAll(() => { localStorage.removeItem('hooply-lang') })

describe('Account deletion in English', () => {
  it('a Kakao-only account types "delete" (any letter case) — the Korean word is not accepted', async () => {
    vi.mocked(authApi.deleteMe).mockResolvedValue(undefined)
    const onLoggedOut = vi.fn()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <AccountSection user={kakaoOnly} onLoggedOut={onLoggedOut} />
          <ConfirmHost />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Delete account' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }))
    const field = await screen.findByLabelText('Confirmation word')

    await userEvent.type(field, '삭제')
    await userEvent.click(screen.getByRole('button', { name: 'Delete permanently' }))
    expect(authApi.deleteMe).not.toHaveBeenCalled()
    expect(screen.getByText('Type "delete" exactly.')).toBeInTheDocument()

    await userEvent.clear(field)
    await userEvent.type(field, 'Delete')
    await userEvent.click(screen.getByRole('button', { name: 'Delete permanently' }))
    await waitFor(() => expect(authApi.deleteMe).toHaveBeenCalledWith(undefined))
    await waitFor(() => expect(onLoggedOut).toHaveBeenCalled())
  })
})
