/**
 * 내 프로필의 계정 관리 (인증 점검 2026-12) — 카카오 연결 해제 · 다른 기기 로그아웃.
 * 둘 다 서버가 토큰 세대를 올리고 이 기기용 새 토큰을 주므로, 받은 토큰으로 바꿔 끼워야 이 기기가 로그아웃되지 않는다.
 * API 는 vi.mock 으로 대체한다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserDetail } from '../api/types'

vi.mock('../api/auth', async (orig) => ({
  ...(await orig<typeof import('../api/auth')>()),
  authApi: { kakaoUnlink: vi.fn(), logoutAll: vi.fn(), changePassword: vi.fn(), deleteMe: vi.fn(), setAvatar: vi.fn(), deleteAvatar: vi.fn(), updateMe: vi.fn() },
}))

import { authApi } from '../api/auth'
import { ApiError } from '../api/client'
import { ConfirmHost } from '../components/confirm-sheet'
import { useAuthStore } from '../store/auth'
import { AccountCard, AccountSection } from './profile'

const user = (providers: ('LOCAL' | 'KAKAO')[]): UserDetail => ({
  id: 1, email: providers.includes('LOCAL') ? 'me@example.com' : null, name: '허재', nickname: null, profile_image_url: null, height_cm: 188,
  global_role: 'USER', onboarding_completed: true, primary_team_id: null, identities: providers.map((provider) => ({ provider })),
  tutorial_state: 'DONE', tutorial_path: null, tutorial_tips_seen: [],
})
const NEW_PAIR = { access_token: 'new-access', refresh_token: 'new-refresh', token_type: 'bearer' }

function renderAccount(u: UserDetail, onLoggedOut: () => void = () => {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(qc, 'invalidateQueries')
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AccountCard user={u} />
        <AccountSection user={u} onLoggedOut={onLoggedOut} />
        <ConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { invalidate }
}

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({ accessToken: 'old-access', refreshToken: 'old-refresh' })
})

describe('카카오 연결 해제', () => {
  it('비밀번호와 카카오가 둘 다 있으면 해제할 수 있고, 받은 새 토큰으로 바꿔 끼운다', async () => {
    vi.mocked(authApi.kakaoUnlink).mockResolvedValue(NEW_PAIR)
    const { invalidate } = renderAccount(user(['LOCAL', 'KAKAO']))
    await userEvent.click(screen.getByRole('button', { name: '카카오 연결 해제' }))
    // 되돌리기 번거로운 동작이라 한 번 묻는다
    expect(authApi.kakaoUnlink).not.toHaveBeenCalled()
    await userEvent.click(await screen.findByRole('button', { name: '연결 해제' }))
    await waitFor(() => expect(authApi.kakaoUnlink).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(useAuthStore.getState().accessToken).toBe('new-access'))
    expect(useAuthStore.getState().refreshToken).toBe('new-refresh')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['me'] })
  })

  it('카카오로만 로그인하는 계정에는 해제 버튼이 없다 (유일한 로그인 수단)', () => {
    renderAccount(user(['KAKAO']))
    expect(screen.queryByRole('button', { name: '카카오 연결 해제' })).toBeNull()
  })

  it('카카오를 연결하지 않은 계정에는 해제 버튼이 없고 연결하기가 보인다', () => {
    renderAccount(user(['LOCAL']))
    expect(screen.queryByRole('button', { name: '카카오 연결 해제' })).toBeNull()
    expect(screen.getByRole('button', { name: '카카오 연결하기' })).toBeInTheDocument()
  })
})

describe('다른 기기 로그아웃', () => {
  it('확인한 뒤 서버에 요청하고, 이 기기는 새 토큰으로 계속 로그인돼 있다', async () => {
    vi.mocked(authApi.logoutAll).mockResolvedValue(NEW_PAIR)
    renderAccount(user(['LOCAL']))
    await userEvent.click(screen.getByRole('button', { name: '다른 기기 끊기' }))
    expect(authApi.logoutAll).not.toHaveBeenCalled()
    await userEvent.click(await screen.findByRole('button', { name: '모두 끊기' }))
    await waitFor(() => expect(authApi.logoutAll).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(useAuthStore.getState().accessToken).toBe('new-access'))
    expect(await screen.findByText('다른 기기의 로그인을 모두 끊었어요.')).toBeInTheDocument()
  })

  it('취소하면 아무것도 하지 않는다', async () => {
    renderAccount(user(['KAKAO']))
    await userEvent.click(screen.getByRole('button', { name: '다른 기기 끊기' }))
    await userEvent.click(await screen.findByRole('button', { name: '취소' }))
    expect(authApi.logoutAll).not.toHaveBeenCalled()
    expect(useAuthStore.getState().accessToken).toBe('old-access')
  })
})

describe('계정 삭제 — 되돌릴 수 없어서 본인인지 한 번 더 확인한다', () => {
  /** "계정 삭제" → 안내를 읽고 "다음" 까지 */
  const openDelete = async () => {
    await userEvent.click(screen.getByRole('button', { name: '계정 삭제' }))
    await userEvent.click(await screen.findByRole('button', { name: '다음' }))
  }

  it('비밀번호가 있는 계정은 현재 비밀번호를 넣어야 지워진다 — 비워 두고 누르면 그 칸을 표시한다', async () => {
    vi.mocked(authApi.deleteMe).mockResolvedValue(undefined)
    renderAccount(user(['LOCAL']))
    await openDelete()
    const field = await screen.findByLabelText('비밀번호 다시 입력')
    expect(authApi.deleteMe).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: '영구 삭제' }))
    expect(authApi.deleteMe).not.toHaveBeenCalled()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('비밀번호를 입력해 주세요.')).toBeInTheDocument()

    await userEvent.type(field, 'password123')
    await userEvent.click(screen.getByRole('button', { name: '영구 삭제' }))
    await waitFor(() => expect(authApi.deleteMe).toHaveBeenCalledWith('password123'))
  })

  it('비밀번호가 틀렸다고 서버가 답하면 그 칸에 까닭을 보여 주고 계정은 그대로다', async () => {
    vi.mocked(authApi.deleteMe).mockRejectedValue(new ApiError(401, { code: 'INVALID_CREDENTIALS', message: '현재 비밀번호가 맞지 않아요.', details: [] }))
    const onLoggedOut = vi.fn()
    renderAccount(user(['LOCAL']), onLoggedOut)
    await openDelete()
    const field = await screen.findByLabelText('비밀번호 다시 입력')
    await userEvent.type(field, 'wrong-pass-1')
    await userEvent.click(screen.getByRole('button', { name: '영구 삭제' }))
    expect(await screen.findByText('현재 비밀번호가 맞지 않아요.')).toBeInTheDocument()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(onLoggedOut).not.toHaveBeenCalled()
  })

  it('카카오로만 쓰는 계정은 "삭제"라고 직접 입력해야 지워진다', async () => {
    vi.mocked(authApi.deleteMe).mockResolvedValue(undefined)
    const onLoggedOut = vi.fn()
    renderAccount(user(['KAKAO']), onLoggedOut)
    await openDelete()
    const field = await screen.findByLabelText('확인 문구')

    await userEvent.type(field, '지워')
    await userEvent.click(screen.getByRole('button', { name: '영구 삭제' }))
    expect(authApi.deleteMe).not.toHaveBeenCalled()
    expect(field).toHaveAttribute('aria-invalid', 'true')

    await userEvent.clear(field)
    await userEvent.type(field, '삭제')
    await userEvent.click(screen.getByRole('button', { name: '영구 삭제' }))
    await waitFor(() => expect(authApi.deleteMe).toHaveBeenCalledWith(undefined))
    await waitFor(() => expect(onLoggedOut).toHaveBeenCalled())
  })

  it('지우지 않기를 누르면 확인 칸이 닫히고 아무것도 지우지 않는다', async () => {
    renderAccount(user(['LOCAL']))
    await openDelete()
    await userEvent.type(await screen.findByLabelText('비밀번호 다시 입력'), 'password123')
    await userEvent.click(screen.getByRole('button', { name: '지우지 않기' }))
    expect(screen.queryByLabelText('비밀번호 다시 입력')).toBeNull()
    expect(authApi.deleteMe).not.toHaveBeenCalled()
  })
})
