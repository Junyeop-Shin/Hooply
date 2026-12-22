/**
 * S-17 내 프로필 · 기록 (/me). 홈 번들이 가벼워지도록 따로 둔다 — 첫 화면(홈)에서는 불러오지 않는다.
 */
/** S-04 홈 (역할별) · S-17 내 프로필 · 내 팀 목록. */
import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { authApi } from '../api/auth'
import { ApiError, errorMessage } from '../api/client'
import { confirm, toast } from '../store/feedback'
import { toAvatarDataUrl } from '../lib/image'
import { peerApi } from '../api/peer'
import { MarginTrend, QuarterList } from '../components/stats'
import { surveyApi } from '../api/survey'
import { SELF_RANK_LABEL, type Position, type TeamProfileSummary, type UserDetail } from '../api/types'
import { useAuthStore } from '../store/auth'
import { Alert, Avatar, Badge, Button, Card, EmptyState, Field, LoadError, SectionTitle, Spinner } from '../components/ui'
import { Content, Screen, TabBar, TopBar } from '../components/layout'
import { CourtLines } from '../components/court-lines'
import { startKakao } from './auth'

import { useMe } from '../lib/me'
import { forgetReturnTo } from '../lib/return-to'
import { PositionPicker } from '../components/position-picker'

export function ProfilePage() {
  const me = useMe()
  const profile = useQuery({ queryKey: ['profile'], queryFn: surveyApi.myProfile })
  const logout = useAuthStore((s) => s.logout)
  const nav = useNavigate()
  const u = me.data
  const p = profile.data
  const [chosen, setChosen] = useState<number | null>(null)
  const [now] = useState(() => Date.now())  // 화면을 연 시각 — "설문 다시 하기" 를 보일지 정한다
  // 기록이 있는 팀을 먼저, 그 안에서는 기본 팀을 먼저 — 기본 팀에 아직 쿼터가 없으면 빈 화면 대신 기록 있는 팀이 먼저 보인다
  const teams = [...(p?.teams ?? [])].sort((a, b) =>
    (Number(b.quarters_played > 0) - Number(a.quarters_played > 0)) || (Number(b.team_id === u?.primary_team_id) - Number(a.team_id === u?.primary_team_id)))
  const current = teams.find((t) => t.team_id === chosen) ?? teams[0]
  return (
    <Screen>
      <TopBar tone="navy" title="내 프로필" />
      {u && <ProfileHero teams={teams} current={current} primaryTeamId={u.primary_team_id} onChoose={setChosen} />}
      <Content>
        {me.isLoading ? <Spinner page /> : !u ? (
          <LoadError message={errorMessage(me.error, '내 정보를 불러오지 못했어요.')} onRetry={() => me.refetch()} retrying={me.isFetching} />
        ) : (
          <>
            <AccountCard user={u} />

            <section>
              <SectionTitle>포지션</SectionTitle>
              <div className="space-y-2">
                {/* 설문을 건너뛴 사람도 포지션은 고칠 수 있다 — 비어 있으면 1번 · 5번 확보 계산이 틀어진다 (docs/09 3-8) */}
                {p && <PositionEditor key={p.playable_positions.join(',')} current={p.playable_positions} />}
                {!u.onboarding_completed && (
                  <Card className="flex items-center justify-between gap-3">
                    <div><p className="font-semibold text-ink">설문을 마쳐 주세요</p><p className="text-xs text-muted">실력 프로필이 아직 없어요.</p></div>
                    <Button onClick={() => nav('/survey')}>설문하기</Button>
                  </Card>
                )}
                {/* 조용한 권유 — 다시 할 수 있을 때(마지막 설문에서 30일 뒤)만 보이고, 안 해도 달라지는 것은 없다 (docs/09 3-10) */}
                {u.onboarding_completed && p?.survey_retake_at && new Date(p.survey_retake_at).getTime() <= now && (
                  <p className="px-1 text-xs text-muted">
                    실력이 달라졌다면 설문을 다시 할 수 있어요.{' '}
                    <Link to="/survey?retake=1" className="inline-flex min-h-11 items-center font-semibold text-brand-ink underline underline-offset-2">설문 다시 하기</Link>
                  </p>
                )}
              </div>
            </section>

            {current && (
              <section className="space-y-2">
                <SectionTitle>{teams.length > 1 ? `${current.team_name} 설정` : '팀별 설정'}</SectionTitle>
                <Card className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-muted">이 팀에서 내 실력 위치</p>
                    {current.self_rank_level ? (
                      <p className="mt-0.5"><Badge tone="court">{SELF_RANK_LABEL[current.self_rank_level]}</Badge></p>
                    ) : (
                      <p className="mt-0.5 text-sm font-semibold text-brand-ink">아직 답하지 않았어요. 팀을 고르게 나누는 데 가장 중요해요</p>
                    )}
                  </div>
                  <Button variant="link" aria-label={current.self_rank_level ? '내 실력 위치 수정하기' : '내 실력 위치 답하기'} className="shrink-0 text-sm" onClick={() => nav(`/teams/${current.team_id}/self-rank`)}>{current.self_rank_level ? '수정하기' : '답하기'}</Button>
                </Card>
              </section>
            )}

            {current ? (
              <RecordsSection key={current.team_id} teamName={current.team_name} playerId={current.player_id} many={false} />
            ) : (
              <section>
                <SectionTitle>기록</SectionTitle>
                <EmptyState title="아직 경기 기록이 없어요" desc="팀에 가입하고 경기 기록이 쌓이면 여기에 보여요." />
              </section>
            )}

            <Card onClick={() => nav('/help')} label="도움말 · 문의" className="flex items-center justify-between gap-3">
              <div><p className="font-semibold text-ink">도움말 · 문의</p><p className="text-xs text-muted">기능 설명, 실력 공개 범위, 개발자 연락처</p></div>
              <span className="text-faint" aria-hidden="true">→</span>
            </Card>

            <AccountSection user={u} onLoggedOut={() => { forgetReturnTo(); logout(); nav('/login', { replace: true }) }} />
          </>
        )}
      </Content>
      <TabBar />
    </Screen>
  )
}

/**
 * 머리(히어로) — 고른 팀에서 내 등급 · 참석 · 출전 · 이긴 쿼터를 숫자체로 크게 (docs/11 규칙 2 · 3).
 * 팀이 여럿이면 팀 고르기 칩도 여기에 — 칩을 바꾸면 머리 숫자와 아래 팀별 설정 · 기록이 함께 바뀐다.
 * 등급은 나에게만 보인다. 다른 사람 카드에는 등급이 실리지 않는다 (9.2절 표시 정책)
 */
function ProfileHero({ teams, current, primaryTeamId, onChoose }: { teams: TeamProfileSummary[]; current: TeamProfileSummary | undefined; primaryTeamId: number | null; onChoose: (id: number) => void }) {
  const q = useQuery({ queryKey: ['stats', current?.player_id], queryFn: () => peerApi.stats(current!.player_id), enabled: !!current })
  const s = q.data
  const stat = (label: string, v: number | undefined, tail?: string) => (
    <div><p className="font-display text-[28px] font-bold leading-none text-bar-ink">{v ?? '–'}{tail && <span className="text-base text-bar-sub">{tail}</span>}</p><p className="mt-1 text-[11px] text-bar-sub">{label}</p></div>
  )
  return (
    <div className="relative overflow-hidden bg-bar px-4 pb-4 text-bar-ink">
      <CourtLines className="-right-16 -top-10 w-56" />
      {teams.length > 1 && (
        <div className="relative -mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1">
          {teams.map((t) => (
            <button key={t.team_id} onClick={() => onChoose(t.team_id)} aria-pressed={current?.team_id === t.team_id} className={`min-h-11 shrink-0 rounded-full px-3 text-xs font-semibold ${current?.team_id === t.team_id ? 'bg-bar-accent text-on-bar-accent' : 'bg-white/10 text-bar-sub'}`}>
              {t.team_name}{primaryTeamId === t.team_id ? ' (기본)' : ''}
            </button>
          ))}
        </div>
      )}
      {!current ? (
        <p className="relative text-sm text-bar-sub">팀에 가입하면 내 등급과 기록이 여기에 보여요.</p>
      ) : (
        <>
          <div className="relative flex items-end gap-5">
            <div className="shrink-0">
              <p className="text-[11px] font-semibold text-bar-sub">내 등급</p>
              <p className={`font-display text-[56px] font-bold leading-none ${current.skill_grade ? 'text-bar-accent' : 'text-bar-sub'}`}>{current.skill_grade ?? '–'}</p>
            </div>
            <div className="grid flex-1 grid-cols-3 gap-2 pb-1 text-center">
              {stat('참석 일정', s?.events_attended)}
              {stat('출전 쿼터', s?.quarters_played)}
              {stat('이긴 쿼터', s ? s.margin_trend.reduce((a, m) => a + m.wins, 0) : undefined)}
            </div>
          </div>
          <p className="relative mt-3 text-xs text-bar-sub">
            {current.skill_grade ? `${current.team_name} 팀원 사이의 위치예요(상위 10%가 A). 나만 볼 수 있어요.` : '설문과 경기 기록이 쌓이면 등급이 생겨요.'}{' '}
            <Link to="/help#privacy" className="inline-flex min-h-11 items-center font-semibold text-court-300 underline underline-offset-2">등급은 어떻게 정해지나요?</Link>
          </p>
        </>
      )}
    </div>
  )
}

/** 계정 카드 — 사진 · 이름 · 로그인 수단. "수정하기" 를 누르면 같은 카드에서 이름 · 닉네임 · 키를 고친다 (카카오 가입자는 키를 넣을 곳이 여기뿐) */
export function AccountCard({ user: u }: { user: UserDetail }) {
  const qc = useQueryClient()
  const setTokens = useAuthStore((s) => s.setTokens)
  const hasKakao = u.identities.some((i) => i.provider === 'KAKAO')
  // 비밀번호가 있어야 끊을 수 있다 — 카카오가 유일한 로그인 수단이면 끊는 순간 계정에 못 들어온다 (서버도 400 으로 막는다)
  const canUnlinkKakao = hasKakao && u.identities.some((i) => i.provider === 'LOCAL')
  const unlinkKakao = useMutation({
    mutationFn: authApi.kakaoUnlink,
    // 서버가 다른 기기의 로그인을 끊고 이 기기용 새 토큰을 준다 — 바꿔 끼우지 않으면 이 기기도 로그아웃된다
    onSuccess: (pair) => { setTokens(pair); qc.invalidateQueries({ queryKey: ['me'] }); toast('카카오 연결을 해제했어요.') },
    onError: (e) => toast(errorMessage(e, '카카오 연결을 해제하지 못했어요.'), 'error'),
  })
  const [editing, setEditing] = useState(false)
  const [f, setF] = useState({ name: '', nickname: '', height: '' })
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const h = f.height ? Number(f.height) : null
  const heightError = h !== null && (h < 120 || h > 250) ? '120~250 사이로 입력해 주세요.' : undefined  // 서버 범위(UserUpdate)와 같다
  const save = useMutation({
    // 닉네임 · 키는 비우면 null 로 보내 지운다
    mutationFn: () => authApi.updateMe({ name: f.name.trim(), nickname: f.nickname.trim() || null, height_cm: h }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['me'] }); qc.invalidateQueries({ queryKey: ['profile'] }); setEditing(false); toast('프로필을 저장했어요.') },
    onError: (e) => {
      const fe: Record<string, string> = {}
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') e.details.forEach((d) => { if (d.field) fe[d.field.replace(/^body\./, '')] = d.reason })
      setFieldErrors(fe)
      toast(errorMessage(e, '프로필을 저장하지 못했어요.'), 'error')
    },
  })
  if (editing) {
    return (
      <Card>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
          <Field label="이름" autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={50} error={fieldErrors.name ?? (f.name.trim() ? undefined : '이름은 비울 수 없어요.')} required />
          <Field label="닉네임 (선택)" autoComplete="nickname" value={f.nickname} onChange={(e) => setF({ ...f, nickname: e.target.value })} maxLength={50} hint="팀원에게 보이는 이름이에요. 비우면 이름을 써요." error={fieldErrors.nickname} />
          <Field label="키 (cm)" type="text" inputMode="numeric" value={f.height} onChange={(e) => setF({ ...f, height: e.target.value.replace(/\D/g, '').slice(0, 3) })} placeholder="178" hint="골밑 능력 계산에만 쓰이고 다른 팀원에게 보이지 않아요." error={heightError ?? fieldErrors.height_cm} />
          {/* 팀에 보이는 이름(players.display_name)은 '닉네임, 없으면 이름' — 바꾸면 내가 속한 모든 팀에 바로 반영된다 (docs/09 3-3) */}
          <p className="text-xs text-muted">팀원 목록 · 배정표에는 닉네임이, 없으면 이름이 보여요. 바꾸면 내가 속한 모든 팀에 바로 반영돼요.</p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setEditing(false)}>취소</Button>
            <Button type="submit" full loading={save.isPending} disabled={!f.name.trim() || !!heightError}>저장</Button>
          </div>
        </form>
      </Card>
    )
  }
  return (
    <Card className="space-y-2">
      <div className="flex items-center gap-4">
        <AvatarEditor user={u} />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold text-ink">{u.nickname ?? u.name}</p>
          <p className="truncate text-sm text-muted">{u.email ?? '이메일 없음 (카카오 계정)'}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {u.identities.map((i) => <Badge key={i.provider} tone={i.provider === 'KAKAO' ? 'warn' : 'navy'}>{i.provider === 'KAKAO' ? '카카오' : '이메일'}</Badge>)}
            {u.global_role === 'ADMIN' && <Badge tone="court">관리자</Badge>}
            {u.height_cm && <Badge>{u.height_cm}cm</Badge>}
          </div>
        </div>
      </div>
      {/* 한 번 하면 끝인 연결이라 칩 줄에서 빼 아래 수정하기 줄과 같은 무게로 (U-20) */}
      {!hasKakao && (
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 flex-1 text-xs text-muted">카카오로도 로그인하기</p>
          <Button variant="link" className="-my-1 shrink-0 text-sm" onClick={() => startKakao('link', (m) => toast(m, 'error'))}>카카오 연결하기</Button>
        </div>
      )}
      {canUnlinkKakao && (
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 flex-1 text-xs text-muted">카카오 로그인이 연결돼 있어요</p>
          {/* 끊는 동작이라 빨강 글자 (docs/11 규칙 9). Button 의 색 변형과 섞이지 않게 맨 버튼으로 둔다 */}
          <button
            type="button" aria-label="카카오 연결 해제" className="-my-1 min-h-11 shrink-0 rounded-xl px-4 text-sm font-semibold text-danger-ink disabled:opacity-50" disabled={unlinkKakao.isPending}
            onClick={async () => {
              if (await confirm({ title: '카카오 연결을 해제할까요?', body: '이 카카오로는 더 이상 이 계정에 로그인할 수 없어요. 다른 기기에 로그인해 둔 것도 함께 끊겨요. 나중에 다시 연결할 수 있어요.', confirmLabel: '연결 해제', danger: true })) unlinkKakao.mutate()
            }}
          >연결 해제</button>
        </div>
      )}
      <div className="flex items-center justify-between gap-3">
        <p className={`min-w-0 flex-1 text-xs ${u.height_cm ? 'text-muted' : 'font-semibold text-brand-ink'}`}>{u.height_cm ? '이름 · 닉네임 · 키' : '키를 입력하면 골밑 능력이 정확해져요'}</p>
        <Button variant="link" aria-label="이름 · 닉네임 · 키 수정하기" className="-my-1 shrink-0 text-sm" onClick={() => { setF({ name: u.name, nickname: u.nickname ?? '', height: u.height_cm ? String(u.height_cm) : '' }); setFieldErrors({}); save.reset(); setEditing(true) }}>수정하기</Button>
      </div>
    </Card>
  )
}

/** 계정 관리 — 비밀번호 변경(이메일 로그인 계정만), 로그아웃, 계정 삭제 */
export function AccountSection({ user, onLoggedOut }: { user: UserDetail; onLoggedOut: () => void }) {
  const hasPassword = user.identities.some((i) => i.provider === 'LOCAL')
  const [open, setOpen] = useState(false)
  const [cur, setCur] = useState('')
  const [nw, setNw] = useState('')
  const setTokens = useAuthStore((s) => s.setTokens)
  // 결과 종류를 문구로 짐작하지 않고 따로 들고 있는다
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  const change = useMutation({
    mutationFn: () => authApi.changePassword(cur, nw),
    onSuccess: (pair) => {
      // 서버가 새 토큰을 주면(다른 기기는 로그아웃) 이 기기는 그 토큰으로 계속 로그인돼 있게 한다. 본문이 없으면 지금 토큰 유지
      if (pair?.access_token) setTokens(pair)
      setMsg({ kind: 'info', text: '비밀번호를 바꿨어요.' }); setOpen(false); setCur(''); setNw('')
    },
    onError: (e) => setMsg({ kind: 'error', text: errorMessage(e, '바꾸지 못했어요.') }),
  })
  const logoutOthers = useMutation({
    mutationFn: authApi.logoutAll,
    // 서버가 지금까지의 로그인을 모두 끊고 이 기기용 새 토큰을 준다 — 바꿔 끼워야 이 기기는 로그인된 채로 남는다
    onSuccess: (pair) => { setTokens(pair); setMsg({ kind: 'info', text: '다른 기기의 로그인을 모두 끊었어요.' }) },
    onError: (e) => setMsg({ kind: 'error', text: errorMessage(e, '다른 기기의 로그인을 끊지 못했어요.') }),
  })
  // 계정 삭제 — 되돌릴 수 없어서 안내를 읽은 뒤 본인인지 한 번 더 확인한다. 비밀번호가 있으면 현재 비밀번호를(서버가 확인),
  // 카카오로만 쓰는 계정은 비밀번호가 없어 "삭제" 를 직접 입력받는다 (잠금이 풀린 휴대폰을 잡은 사람 · 잘못 누름 방지)
  const [deleting, setDeleting] = useState(false)
  const [proof, setProof] = useState('')
  const [proofError, setProofError] = useState<string | null>(null)
  const closeDelete = () => { setDeleting(false); setProof(''); setProofError(null) }
  const remove = useMutation({
    mutationFn: () => authApi.deleteMe(hasPassword ? proof : undefined),
    onSuccess: () => { toast('계정을 삭제했어요. 그동안 고마웠어요.'); onLoggedOut() },
    onError: (e) => {
      // 비밀번호가 틀린 것은 그 칸에, 그 밖의 까닭(유일한 매니저 등)은 위 알림에 보여 준다
      if (e instanceof ApiError && e.code === 'INVALID_CREDENTIALS') setProofError(e.message)
      else { closeDelete(); setMsg({ kind: 'error', text: errorMessage(e, '계정을 삭제하지 못했어요.') }) }
    },
  })
  const submitDelete = () => {
    // 버튼을 꺼 두지 않고, 눌렀을 때 빠진 칸을 표시한다 (docs/11 규칙 10)
    if (hasPassword && proof.length === 0) return setProofError('비밀번호를 입력해 주세요.')
    if (!hasPassword && proof.trim() !== '삭제') return setProofError('"삭제"라고 정확히 입력해 주세요.')
    setProofError(null)
    remove.mutate()
  }
  return (
    <section className="space-y-2">
      <SectionTitle>계정</SectionTitle>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {hasPassword ? (
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-ink">비밀번호 변경</p>
            <Button variant="link" className="text-sm" onClick={() => setOpen((o) => !o)}>{open ? '닫기' : '바꾸기'}</Button>
          </div>
          {open && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); change.mutate() }}>
              <Field label="현재 비밀번호" type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required />
              <Field label="새 비밀번호" type="password" value={nw} onChange={(e) => setNw(e.target.value)} autoComplete="new-password" minLength={8} maxLength={72} required hint="8자 이상" />
              <Button type="submit" full loading={change.isPending} disabled={cur.length === 0 || nw.length < 8}>저장</Button>
            </form>
          )}
        </Card>
      ) : (
        // 비밀번호 재설정은 이메일로 계정을 찾는다 — 이메일이 없는 카카오 계정에게는 그 길을 권하지 않는다 (docs/09 3-15)
        <Card><p className="text-sm text-muted">{user.email
          ? `카카오로만 로그인하는 계정이에요. 이메일(${user.email})로도 로그인하려면 로그인 화면의 '비밀번호 찾기'로 비밀번호를 만들어 주세요.`
          : '카카오로만 로그인하는 계정이에요. 카카오에서 이메일을 받지 않아 이메일 로그인은 만들 수 없어요. 카카오로 로그인해 주세요.'}</p></Card>
      )}
      <Card className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">다른 기기에서 로그아웃</p>
          <p className="mt-0.5 text-xs text-muted">잃어버린 휴대폰이나 빌려 쓴 PC에 로그인이 남아 있을 때 눌러 주세요.</p>
        </div>
        {/* 이름에 "로그아웃" 을 넣지 않는다 — 아래 "로그아웃" 버튼과 이름으로 구분되게 (docs/11) */}
        <Button
          variant="link" aria-label="다른 기기 끊기" className="shrink-0 text-sm" disabled={logoutOthers.isPending}
          onClick={async () => {
            if (await confirm({ title: '다른 기기에서 로그아웃할까요?', body: '이 기기만 남기고, 다른 휴대폰 · PC에 로그인해 둔 것을 모두 끊어요. 비밀번호는 그대로예요.', confirmLabel: '모두 끊기' })) logoutOthers.mutate()
          }}
        >끊기</Button>
      </Card>
      <Button variant="ghost" full className="border border-line" onClick={onLoggedOut}>로그아웃</Button>
      {deleting ? (
        <Card>
          <form className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); submitDelete() }}>
            <p className="text-sm font-semibold text-danger-ink">계정을 삭제하면 되돌릴 수 없어요.</p>
            {hasPassword ? (
              <Field
                label="비밀번호 다시 입력" type="password" autoComplete="current-password" autoFocus
                value={proof} onChange={(e) => { setProof(e.target.value); setProofError(null) }}
                hint="본인 확인을 위해 지금 쓰는 비밀번호를 입력해 주세요." error={proofError ?? undefined}
              />
            ) : (
              <Field
                label="확인 문구" autoComplete="off" autoFocus
                value={proof} onChange={(e) => { setProof(e.target.value); setProofError(null) }}
                hint={'계정을 삭제하려면 "삭제"라고 입력해 주세요.'} error={proofError ?? undefined}
              />
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="secondary" onClick={closeDelete} disabled={remove.isPending}>지우지 않기</Button>
              <Button type="submit" variant="danger" loading={remove.isPending}>영구 삭제</Button>
            </div>
          </form>
        </Card>
      ) : (
        <button
          className="min-h-11 w-full text-center text-xs text-faint underline underline-offset-2"
          onClick={async () => {
            // 먼저 무엇이 지워지는지 알리고, 이어서 본인 확인 칸을 연다
            if (await confirm({ title: '계정을 삭제할까요?', body: '이메일 · 이름 · 사진이 삭제되고 팀에서 나가요. 경기 기록은 "탈퇴한 회원"으로 남아요.', confirmLabel: '다음', danger: true })) setDeleting(true)
          }}
        >
          계정 삭제
        </button>
      )}
    </section>
  )
}

/** 가능 포지션을 선호 순서대로 고르는 편집기. 첫 번째가 가장 선호. 저장하면 소속 팀 전부에 반영된다. */
function PositionEditor({ current }: { current: Position[] }) {
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [order, setOrder] = useState<Position[]>(current)
  const save = useMutation({
    mutationFn: () => surveyApi.updatePositions(order.map((position) => ({ position }))),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['profile'] }); qc.invalidateQueries({ queryKey: ['team'] }); setEditing(false); toast('포지션을 저장했어요.') },
    onError: (e) => toast(errorMessage(e, '포지션을 저장하지 못했어요.'), 'error'),
  })
  if (!editing) {
    return (
      <Card className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {current.length === 0 && <span className="text-sm text-muted">포지션 정보 없음</span>}
          {current.map((pos, i) => <Badge key={pos} tone={i === 0 ? 'court' : 'navy'}>{i === 0 ? `${pos} 선호` : pos}</Badge>)}
        </div>
        <Button variant="link" aria-label="포지션 수정하기" className="shrink-0 text-sm" onClick={() => { setOrder(current); setEditing(true) }}>수정하기</Button>
      </Card>
    )
  }
  return (
    <Card className="space-y-3">
      <p className="text-sm text-muted">할 수 있는 포지션을 <b>선호하는 순서대로</b> 눌러 주세요. 다시 누르면 빠져요.</p>
      <PositionPicker value={order} onChange={setOrder} />
      <div className="flex gap-2">
        <Button variant="ghost" onClick={() => setEditing(false)}>취소</Button>
        <Button full loading={save.isPending} disabled={order.length === 0} onClick={() => save.mutate()}>저장</Button>
      </div>
    </Card>
  )
}

/** S-17 기록 — 참여 회차·출전 쿼터·회차별 마진·내가 뛴 쿼터. 실력 수치·등급은 본인에게 보이지 않는다 (FR-28). */
function RecordsSection({ teamName, playerId, many }: { teamName: string; playerId: number; many: boolean }) {
  const q = useQuery({ queryKey: ['stats', playerId], queryFn: () => peerApi.stats(playerId) })
  const s = q.data
  return (
    <section>
      <SectionTitle>기록{many ? ` · ${teamName}` : ''}</SectionTitle>
      {q.isLoading ? <Spinner /> : !s ? (
        <LoadError message={errorMessage(q.error, '기록을 불러오지 못했어요.')} onRetry={() => q.refetch()} retrying={q.isFetching} />
      ) : s.quarters_played === 0 ? (
        <EmptyState title="아직 경기 기록이 없어요" desc={`참석 ${s.events_attended}회 · 매니저가 경기를 기록하면 여기에 보여요.`} />
      ) : (
        <div className="space-y-2">
          <MarginTrend points={s.margin_trend} />
          <QuarterList records={s.recent_quarters} />
        </div>
      )}
    </section>
  )
}

/** D-day 표기: 오늘 = D-DAY, 내일 = D-1 */
/** 프로필 사진 — 눌러서 고르고, 256px 로 줄여 올린다. 사진이 있으면 길게 누르지 않아도 바로 지울 수 있게 X 를 띄운다 */
function AvatarEditor({ user }: { user: UserDetail }) {
  const qc = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const [err, setErr] = useState<string | null>(null)
  const done = () => { qc.invalidateQueries({ queryKey: ['me'] }); qc.invalidateQueries({ queryKey: ['team'] }) }
  const upload = useMutation({
    mutationFn: async (file: File) => authApi.setAvatar(await toAvatarDataUrl(file)),
    onSuccess: () => { setErr(null); done() },
    onError: (e) => setErr(e instanceof Error ? e.message : '사진을 올리지 못했어요.'),  // ApiError 도 Error — 서버 문구 그대로
  })
  const remove = useMutation({
    mutationFn: authApi.deleteAvatar,
    onSuccess: () => { setErr(null); done() },
    onError: (e) => setErr(errorMessage(e, '사진을 삭제하지 못했어요.')),
  })
  const busy = upload.isPending || remove.isPending
  return (
    <div className="shrink-0">
      <div className="relative">
        <button
          type="button" onClick={() => fileRef.current?.click()} disabled={busy}
          aria-label={user.profile_image_url ? '프로필 사진 바꾸기' : '프로필 사진 추가하기'}
          className="relative block rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50"
        >
          <Avatar name={user.nickname ?? user.name} src={user.profile_image_url} size="xl" />
          <span className="absolute -bottom-0.5 -right-0.5 flex size-7 items-center justify-center rounded-full border-2 border-white bg-brand text-xs font-bold text-on-brand">
            {busy ? '…' : user.profile_image_url ? '✎' : '+'}
          </span>
        </button>
        {user.profile_image_url && !busy && (
          <button
            type="button" onClick={async () => { if (await confirm({ title: '프로필 사진을 삭제할까요?', body: '이름 첫 글자로 돌아가요.', confirmLabel: '삭제', danger: true })) remove.mutate() }}
            aria-label="프로필 사진 삭제"
            className="absolute -right-3.5 -top-3.5 flex size-11 items-center justify-center"
          >
            <span className="flex size-6 items-center justify-center rounded-full border border-line bg-surface text-xs text-muted shadow-sm">×</span>
          </button>
        )}
      </div>
      <input
        ref={fileRef} type="file" accept="image/*" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload.mutate(f) }}
      />
      {err && <p className="mt-1 w-20 text-[11px] leading-tight text-danger-ink">{err}</p>}
    </div>
  )
}
