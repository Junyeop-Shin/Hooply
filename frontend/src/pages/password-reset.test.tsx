/**
 * 비밀번호 재설정 화면 — 재설정하면서 서버가 카카오 연결을 끊었으면(계정 선점 방지) 그 사실과 다시 연결하는 길을 알려 준다.
 * API 는 vi.mock 으로 대체한다.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api/auth', async (orig) => ({
  ...(await orig<typeof import('../api/auth')>()),
  authApi: { resetPassword: vi.fn() },
}))

import { authApi } from '../api/auth'
import { ResetPasswordPage } from './password'

async function resetWith(result: { ok: boolean; kakao_unlinked: boolean }) {
  vi.mocked(authApi.resetPassword).mockResolvedValue(result)
  window.history.replaceState(null, '', '/password/reset?token=tok-123')
  render(<MemoryRouter><ResetPasswordPage /></MemoryRouter>)
  await userEvent.type(screen.getByLabelText('새 비밀번호'), 'newpassword1')
  await userEvent.type(screen.getByLabelText('새 비밀번호 확인'), 'newpassword1')
  await userEvent.click(screen.getByRole('button', { name: '비밀번호 바꾸기' }))
  await screen.findByText(/비밀번호를 바꿨어요/)
}

describe('비밀번호 재설정', () => {
  beforeEach(() => vi.clearAllMocks())

  it('카카오 연결이 끊겼으면 그 사실과 다시 연결하는 방법을 알려 준다', async () => {
    await resetWith({ ok: true, kakao_unlinked: true })
    expect(authApi.resetPassword).toHaveBeenCalledWith('tok-123', 'newpassword1')
    expect(screen.getByText(/연결돼 있던 카카오 로그인을 해제했어요/)).toBeInTheDocument()
    expect(screen.getByText(/카카오 연결하기/)).toBeInTheDocument()
  })

  it('끊긴 것이 없으면 카카오 안내를 띄우지 않는다', async () => {
    await resetWith({ ok: true, kakao_unlinked: false })
    expect(screen.queryByText(/카카오 로그인을 해제했어요/)).toBeNull()
  })
})
