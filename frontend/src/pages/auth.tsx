/** S-01 로그인 · S-02 회원가입 (FR-01). 주 경로는 카카오, 이메일은 보조. */
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { authApi } from '../api/auth'
import { ApiError, errorMessage } from '../api/client'
import { useAuthStore } from '../store/auth'
import { takeReturnTo } from '../lib/return-to'
import { Alert, Button, Field } from '../components/ui'
import { Screen } from '../components/layout'
import { CourtLines } from '../components/court-lines'
import { LangPicker } from '../components/lang'
import { L, isEn } from '../lib/i18n'

/** 로그인 · 가입 머리 — 앱 안(홈)과 같은 남색 면 · 코트 선 · 숫자체 워드마크, 로고는 앱 아이콘의 공 (docs/11, U-17) */
function Brand({ title, sub }: { title?: string; sub?: string }) {
  return (
    <header className="relative -mx-6 mb-6 overflow-hidden bg-bar px-6 pb-7 pt-12 text-bar-ink">
      <CourtLines className="-right-14 top-6 w-64" />
      <div className="relative flex items-center gap-3">
        <img src="/favicon.svg" alt="" className="size-12 rounded-2xl" />
        <span className="font-display text-[30px] font-bold leading-none tracking-[0.14em]">HOOPLY</span>
      </div>
      {title ? (
        <div className="relative mt-6">
          <h1 className="text-2xl font-bold">{title}</h1>
          {sub && <p className="mt-1 text-sm text-bar-sub">{sub}</p>}
        </div>
      ) : (
        <div className="relative mt-6">
          <h1 className="text-xl font-bold">{L('농구를 즐기는 새로운 방식', 'A new way to enjoy basketball')}</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-bar-sub">{isEn ? <>Bring people together, build up records,<br />and split squads balanced by skill on the day.</> : <>사람을 모으고, 기록을 쌓고,<br />그날의 실력에 맞는 팀을 만들어요.</>}</p>
        </div>
      )}
    </header>
  )
}

/** 카카오 인가 URL 을 받아 이동. state 와 모드(login/link)는 sessionStorage 에 두었다가 콜백 화면에서 대조한다 */
export async function startKakao(mode: 'login' | 'link', onError: (m: string) => void) {
  try {
    const { url, state } = await authApi.kakaoLoginUrl()
    sessionStorage.setItem('kakao_state', state)
    sessionStorage.setItem('kakao_mode', mode)
    window.location.href = url
  } catch (e) {
    onError(errorMessage(e, L('카카오 로그인을 시작하지 못했어요.', "Couldn't start Kakao login.")))
  }
}

function KakaoButton() {
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <div className="space-y-2">
      <button
        type="button"
        disabled={busy}
        onClick={() => { setBusy(true); startKakao('login', (m) => { setErr(m); setBusy(false) }) }}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#FEE500] font-semibold text-[#191919] active:brightness-95 disabled:opacity-60"
      >
        {/* 카카오 말풍선 심볼 — 글자와 같은 색(#191919, 버튼의 글자색을 따른다). 꾸밈이라 스크린리더에는 숨긴다 */}
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[18px] shrink-0" fill="currentColor">
          <path d="M12 3C6.48 3 2 6.54 2 10.9c0 2.8 1.85 5.26 4.63 6.66l-.94 3.5c-.08.31.27.56.54.38l4.14-2.75c.53.07 1.08.11 1.63.11 5.52 0 10-3.54 10-7.9S17.52 3 12 3z" />
        </svg>
        {L('카카오로 시작하기', 'Continue with Kakao')}
      </button>
      {err && <Alert>{err}</Alert>}
    </div>
  )
}

/** /auth/kakao/callback — 카카오가 돌려보낸 code·state 를 백엔드에 넘겨 로그인(또는 계정 연결)을 끝낸다 */
export function KakaoCallbackPage() {
  const nav = useNavigate()
  const login = useAuthStore((s) => s.login)
  const [err, setErr] = useState<string | null>(null)
  const [welcome, setWelcome] = useState<string | null>(null)  // 카카오로 처음 온 사람 — 카톡 닉네임(팀에 보일 이름 기본값)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const code = q.get('code'), state = q.get('state')
    const saved = sessionStorage.getItem('kakao_state'), mode = sessionStorage.getItem('kakao_mode') ?? 'login'
    sessionStorage.removeItem('kakao_state'); sessionStorage.removeItem('kakao_mode')
    if (q.get('error')) { setErr(L("카카오 로그인을 취소했어요. 다시 로그인하려면 '카카오로 시작하기'를 눌러 주세요.", "Kakao login was canceled. To log in again, tap 'Continue with Kakao'.")); return }
    if (!code || !state || state !== saved) { setErr(L("로그인 유효 시간이 지났어요. '카카오로 시작하기'를 다시 눌러 주세요.", "The login timed out. Tap 'Continue with Kakao' again.")); return }
    ;(async () => {
      try {
        if (mode === 'link') { await authApi.kakaoLink(code, state); nav('/me', { replace: true }); return }
        const pair = await authApi.kakaoCallback(code, state)
        login(pair)
        if (pair.is_new) {
          // 처음 온 사람: 팀에 보일 이름을 정하고, 이메일로 가입한 계정이 있으면 빈 계정이 하나 더 생긴 것이라 바로잡게 한다 (docs/09 3-2 · 3-3)
          const me = await authApi.me().catch(() => null)
          setWelcome(me?.nickname ?? me?.name ?? '')
          return
        }
        nav(takeReturnTo() ?? '/', { replace: true })  // 초대 · 투표 링크로 왔으면 그 화면으로
      } catch (e) { setErr(errorMessage(e, L('카카오 로그인에 실패했어요.', 'Kakao login failed.'))) }
    })()
  }, [nav, login])
  if (welcome !== null) return <KakaoWelcome initialName={welcome} />
  return (
    <Screen>
      <main className="flex flex-1 flex-col px-6">
      <Brand />
      {err ? (
        <div className="space-y-3">
          <Alert>{err}</Alert>
          <Button full variant="secondary" onClick={() => nav('/login', { replace: true })}>{L('로그인 화면으로', 'Go to login')}</Button>
        </div>
      ) : (
        <p className="text-center text-sm text-muted">{L('카카오 계정을 확인하고 있어요…', 'Checking your Kakao account…')}</p>
      )}
      </main>
    </Screen>
  )
}

/** 카카오로 처음 온 사람 — ① 팀원 목록 · 배정표에 보일 이름(기본은 카톡 닉네임) ② 이메일로 가입한 계정이 이미 있으면
 * 방금 생긴 빈 계정을 지우고 이메일 로그인 → 카카오 연결로 안내한다. 탈퇴하면 카카오 연결도 풀려서 다시 연결할 수 있다. */
function KakaoWelcome({ initialName }: { initialName: string }) {
  const nav = useNavigate()
  const logout = useAuthStore((s) => s.logout)
  const [name, setName] = useState(initialName)
  const [busy, setBusy] = useState<'go' | 'undo' | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const go = async (e: FormEvent) => {
    e.preventDefault()
    setBusy('go'); setErr(null)
    try {
      // 팀에 보이는 이름은 '닉네임 → 이름' 순이라 닉네임을 비워 이 이름이 보이게 한다 (닉네임은 내 정보에서 다시 넣을 수 있다)
      await authApi.updateMe({ name: name.trim(), nickname: null })
      nav(takeReturnTo() ?? '/', { replace: true })  // 초대 링크로 왔으면 설문보다 먼저 그 링크로(가입 · 응답이 먼저 — docs/10 F-3), 아니면 홈의 시작 안내
    } catch (ex) { setErr(errorMessage(ex, L('이름을 저장하지 못했어요.', "Couldn't save your name."))); setBusy(null) }
  }
  const undo = async () => {
    setBusy('undo'); setErr(null)
    try {
      await authApi.deleteMe()
      logout()
      nav('/login', { replace: true, state: { notice: L("방금 만든 카카오 계정은 삭제했어요. 이메일로 로그인한 뒤 내 정보에서 '카카오 연결하기'를 눌러 주세요. 그다음부터는 카카오로 로그인할 수 있어요.", "Deleted the Kakao account you just created. Log in with your email, then tap 'Connect Kakao' in My profile. After that you can log in with Kakao.") } })
    } catch (ex) { setErr(errorMessage(ex, L('계정을 정리하지 못했어요.', "Couldn't delete the new account."))); setBusy(null) }
  }
  return (
    <Screen>
      <main className="flex flex-1 flex-col px-6">
        <Brand />
        <form onSubmit={go} className="space-y-4">
          <div>
            <p className="text-lg font-bold text-ink">{L('반가워요! 카카오로 가입했어요', "Welcome. You've signed up with Kakao")}</p>
            <p className="text-sm text-muted">{L('팀원 목록 · 배정표 · 기록에 보일 이름을 확인해 주세요. 팀원이 알아볼 수 있게 실명을 권해요.', 'Check the name shown in member lists, squad lists and records. We suggest your real name so teammates can recognize you.')}</p>
          </div>
          <Field label={L('팀에 보일 이름', 'Name shown to your team')} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} required />
          {err && <Alert>{err}</Alert>}
          <Button type="submit" full loading={busy === 'go'} disabled={!name.trim() || busy !== null}>{L('이 이름으로 시작하기', 'Start with this name')}</Button>
        </form>
        <div className="mt-6 rounded-2xl bg-surface-2 p-4">
          <p className="text-sm font-semibold text-ink">{L('이메일로 가입한 HOOPLY 계정이 있나요?', 'Already have a HOOPLY account with your email?')}</p>
          <p className="mt-1 text-xs text-muted">{L('그렇다면 계정이 하나 더 생긴 거예요. 방금 만든 계정을 삭제하고, 이메일로 로그인해 카카오를 연결하면 기존 기록 그대로 카카오로 들어올 수 있어요.', 'If so, you now have a second account. Delete the one you just created, log in with your email and connect Kakao. Then you can log in with Kakao and keep your existing records.')}</p>
          <Button variant="secondary" full className="mt-3 text-sm" loading={busy === 'undo'} disabled={busy !== null} onClick={undo}>{L('이메일 계정이 있어요', 'I have an email account')}</Button>
        </div>
      </main>
    </Screen>
  )
}

export function LoginPage() {
  const notice = (useLocation().state as { notice?: string } | null)?.notice
  const setTokens = useAuthStore((s) => s.login)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      // 이동은 이 화면을 감싼 가드(App 의 GuestOnly)가 한다 — 맡겨 둔 주소(초대 · 투표 링크)가 있으면 그리로, 없으면 홈.
      // 여기서 직접 이동하면 가드의 이동에 덮어써진다
      setTokens(await authApi.login(email, password))
    } catch (err) {
      setError(errorMessage(err, L('로그인에 실패했어요.', "Couldn't log in.")))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Screen>
      <main className="flex flex-1 flex-col px-6">
      <Brand />
      {notice && <div className="mb-4"><Alert kind="info">{notice}</Alert></div>}
      <KakaoButton />
      <div className="my-5 flex items-center gap-3 text-xs text-muted">
        <span className="h-px flex-1 bg-line" />{L('또는', 'or')}<span className="h-px flex-1 bg-line" />
      </div>
      <form onSubmit={submit} className="space-y-3">
        <Field label={L('이메일', 'Email')} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required />
        <Field label={L('비밀번호', 'Password')} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {error && <Alert>{error}</Alert>}
        <Button type="submit" full loading={loading}>{L('로그인', 'Log in')}</Button>
      </form>
      {/* 글자 링크도 누르는 칸은 44px */}
      <div className="mt-4 flex items-center justify-center gap-2 text-sm text-muted">
        <Link to="/password/forgot" className="flex min-h-11 items-center px-2 hover:text-ink-2">{L('비밀번호 찾기', 'Forgot password')}</Link>
        <span className="text-faint" aria-hidden="true">|</span>
        <Link to="/signup" className="flex min-h-11 items-center px-2 font-semibold text-brand-ink">{L('회원가입', 'Sign up')}</Link>
      </div>
      <p className="text-center text-xs text-muted"><Link to="/help" className="inline-flex min-h-11 items-center px-2 underline underline-offset-2 hover:text-ink-2">{L('도움말 · 문의', 'Help & contact')}</Link></p>
      {/* 로그인 전에도 언어를 고를 수 있게 — 고른 언어는 로그인하면 계정에도 남는다 */}
      <div className="mt-2 flex justify-center pb-6"><LangPicker /></div>
      </main>
    </Screen>
  )
}

export function SignupPage() {
  const setTokens = useAuthStore((s) => s.login)
  const [form, setForm] = useState({ email: '', password: '', name: '', nickname: '', height_cm: '' })
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value })

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setFieldErrors({})
    setLoading(true)
    try {
      const pair = await authApi.signup({
        email: form.email,
        password: form.password,
        name: form.name,
        nickname: form.nickname || undefined,
        height_cm: form.height_cm ? Number(form.height_cm) : undefined,
      })
      // 이동은 가드(App 의 GuestOnly)가 한다. 초대 링크로 왔으면 설문보다 먼저 그 링크로 — 가입 · 응답을 먼저 하고 설문은
      // 홈 · 일정 화면의 안내로 나중에 권한다 (docs/10 F-3). 아니면 홈 — 시작 안내 팝업에서 설문·팀 가입으로 안내
      setTokens(pair)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') {
        const fe: Record<string, string> = {}
        err.details.forEach((d) => {
          if (d.field) fe[d.field.replace(/^body\./, '')] = d.reason
        })
        setFieldErrors(fe)
      }
      setError(errorMessage(err, L('회원가입에 실패했어요.', "Couldn't sign up.")))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Screen>
      <main className="flex flex-1 flex-col px-6 pb-8">
      {/* 가입하면 홈으로 간다 — 홈의 시작 안내(팝업 → 할 일 목록)가 팀 가입 · 2분짜리 실력 설문을 차례로 안내한다 */}
      <Brand title={L('회원가입', 'Sign up')} sub={L('가입하면 홈에서 시작 안내가 떠요. 팀 가입과 2분짜리 실력 설문을 차례로 도와드려요.', 'After you sign up, Getting started opens on Home. It walks you through joining a team and the 2-minute skill survey.')} />
      {/* 주 경로는 카카오 — 로그인 화면과 같은 버튼 */}
      <KakaoButton />
      <div className="my-5 flex items-center gap-3 text-xs text-muted">
        <span className="h-px flex-1 bg-line" />{L('또는 이메일로 가입', 'or sign up with email')}<span className="h-px flex-1 bg-line" />
      </div>
      <form onSubmit={submit} className="space-y-3">
        <Field label={L('이메일', 'Email')} type="email" autoComplete="email" value={form.email} onChange={set('email')} error={fieldErrors.email} required />
        <Field label={L('비밀번호', 'Password')} type="password" autoComplete="new-password" minLength={8} value={form.password} onChange={set('password')} hint={L('8자 이상', 'At least 8 characters')} error={fieldErrors.password} required />
        <Field label={L('이름', 'Name')} autoComplete="name" value={form.name} onChange={set('name')} error={fieldErrors.name} required />
        <Field label={L('닉네임 (선택)', 'Nickname (optional)')} autoComplete="nickname" value={form.nickname} onChange={set('nickname')} hint={L('팀원에게 보이는 이름이에요. 비우면 이름을 써요.', 'The name your teammates see. If empty, your name is used.')} />
        <Field label={L('키 (cm)', 'Height (cm)')} type="text" inputMode="numeric" value={form.height_cm} onChange={(e) => setForm({ ...form, height_cm: e.target.value.replace(/\D/g, '').slice(0, 3) })} placeholder="178" hint={L('골밑 능력 계산에만 쓰이고 다른 팀원에게 보이지 않아요.', "Only used to estimate how well you play inside. Other members can't see it.")} error={fieldErrors.height_cm} />
        {error && <Alert>{error}</Alert>}
        <Button type="submit" full loading={loading} className="mt-2">{L('가입하기', 'Sign up')}</Button>
      </form>
      <p className="mt-4 text-center text-sm text-muted">
        {L('이미 계정이 있나요?', 'Already have an account?')} <Link to="/login" className="inline-flex min-h-11 items-center px-1 font-semibold text-brand-ink">{L('로그인', 'Log in')}</Link>
      </p>
      </main>
    </Screen>
  )
}
