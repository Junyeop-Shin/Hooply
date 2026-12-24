/**
 * 비밀번호 찾기(/password/forgot) · 재설정(/password/reset?token=) — FR-02.
 * 찾기는 계정 유무와 무관하게 항상 "메일을 보냈어요"를 보여준다 (서버가 항상 202를 주는 것과 같은 이유).
 */
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ApiError, errorMessage } from '../api/client'
import { authApi } from '../api/auth'
import { Alert, Button, Field } from '../components/ui'
import { Screen, TopBar } from '../components/layout'
import { L } from '../lib/i18n'

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null); setLoading(true)
    try { await authApi.forgotPassword(email.trim()); setSent(true) } catch (err) { setError(errorMessage(err, L('메일을 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.', "Couldn't send the email. Try again in a moment."))) } finally { setLoading(false) }
  }
  return (
    <Screen>
      <TopBar title={L('비밀번호 찾기', 'Forgot password')} back="/login" />
      <main className="px-6">
      {sent ? (
        <div className="space-y-4 pt-6">
          <Alert kind="info">{L('가입된 이메일이면 재설정 링크를 보냈어요. 30분 안에 메일의 링크를 열어 주세요. 메일이 없으면 스팸함을 확인해 주세요.', "If that email is registered, we've sent a reset link. Open the link in the email within 30 minutes. If you can't find the email, check your spam folder.")}</Alert>
          <Link to="/login"><Button full variant="secondary">{L('로그인 화면으로', 'Go to login')}</Button></Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3 pt-6">
          <p className="text-sm text-muted">{L('가입한 이메일을 입력하면 비밀번호를 새로 정할 수 있는 링크를 보내 드려요. 카카오로 가입했다면 카카오 로그인을 이용해 주세요.', "Enter the email you signed up with and we'll send a link to set a new password. If you signed up with Kakao, use Kakao login.")}</p>
          <Field label={L('이메일', 'Email')} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required autoFocus />
          {error && <Alert>{error}</Alert>}
          <Button type="submit" full loading={loading} disabled={!email.trim()}>{L('재설정 링크 보내기', 'Send reset link')}</Button>
        </form>
      )}
      </main>
    </Screen>
  )
}

export function ResetPasswordPage() {
  const nav = useNavigate()
  const token = new URLSearchParams(window.location.search).get('token') ?? ''
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [expired, setExpired] = useState(false)  // 링크가 만료·재사용된 경우에만 '링크 다시 받기'를 붙인다
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [kakaoUnlinked, setKakaoUnlinked] = useState(false)  // 서버가 이 계정의 카카오 로그인을 끊었다 (계정 선점 방지)
  const mismatch = pw2.length > 0 && pw !== pw2
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (pw !== pw2) return
    setError(null); setLoading(true)
    try {
      const r = await authApi.resetPassword(token, pw)
      setKakaoUnlinked(r?.kakao_unlinked === true)
      setDone(true)
    } catch (err) {
      // 문구가 아니라 코드로 판단한다 — 안내 문구를 고쳐도 분기가 조용히 깨지지 않게
      setExpired(err instanceof ApiError && err.code === 'TOKEN_INVALID_OR_EXPIRED')
      setError(errorMessage(err, L('비밀번호를 바꾸지 못했어요.', "Couldn't change your password.")))
    } finally { setLoading(false) }
  }
  if (!token) {
    return (
      <Screen>
        <TopBar title={L('비밀번호 재설정', 'Reset password')} back="/login" />
        <main className="space-y-4 px-6 pt-6"><Alert>{L('재설정 링크가 올바르지 않아요. 메일의 링크를 다시 열어 주세요.', "This reset link isn't valid. Open the link in the email again.")}</Alert><Link to="/password/forgot"><Button full variant="secondary">{L('링크 다시 받기', 'Get a new link')}</Button></Link></main>
      </Screen>
    )
  }
  return (
    <Screen>
      <TopBar title={L('비밀번호 재설정', 'Reset password')} back="/login" />
      <main className="px-6">
      {done ? (
        <div className="space-y-4 pt-6">
          <Alert kind="info">{L('비밀번호를 바꿨어요. 새 비밀번호로 로그인해 주세요.', 'Changed your password. Log in with your new password.')}</Alert>
          {kakaoUnlinked && <Alert kind="info">{L("계정을 지키려고 이 계정에 연결돼 있던 카카오 로그인을 해제했어요. 직접 연결한 것이었다면 로그인한 뒤 내 프로필의 '카카오 연결하기'로 다시 연결해 주세요.", "To protect your account, we unlinked the Kakao login that was connected to it. If you connected it yourself, log in and connect it again with 'Connect Kakao' in My profile.")}</Alert>}
          <Button full onClick={() => nav('/login', { replace: true })}>{L('로그인하러 가기', 'Go to login')}</Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3 pt-6">
          <Field label={L('새 비밀번호', 'New password')} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} hint={L('8자 이상', 'At least 8 characters')} minLength={8} required autoFocus />
          <Field label={L('새 비밀번호 확인', 'Confirm new password')} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} error={mismatch ? L('비밀번호가 서로 달라요.', "The passwords don't match.") : undefined} required />
          {error && <Alert>{error}{expired ? <> <Link to="/password/forgot" className="font-semibold underline">{L('링크 다시 받기', 'Get a new link')}</Link></> : null}</Alert>}
          <Button type="submit" full loading={loading} disabled={pw.length < 8 || mismatch}>{L('비밀번호 바꾸기', 'Change password')}</Button>
        </form>
      )}
      </main>
    </Screen>
  )
}
