/** S-05 팀 생성 · S-06 팀 가입 (FR-04 · FR-05). */
import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { ApiError, errorMessage as errMsg } from '../api/client'
import { teamsApi } from '../api/teams'
import { authApi, ME_STALE } from '../api/auth'
import { eventsApi } from '../api/events'
import { copyText } from '../lib/kakao'
import { toast } from '../store/feedback'
import { localISODate } from '../api/types'
import { Alert, Button, Field } from '../components/ui'
import { BottomAction, Content, Screen, TopBar } from '../components/layout'
import { shareInvite } from '../lib/team-invite'


/* ---------- S-05 팀 생성 ---------- */
export function TeamCreatePage() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const [form, setForm] = useState({ name: '', description: '', home_court: '' })
  const [created, setCreated] = useState<{ id: number; team_code: string } | null>(null)
  const m = useMutation({
    mutationFn: () => teamsApi.create({ name: form.name, description: form.description || undefined, home_court: form.home_court || undefined }),
    // 'me' 접두어 — 내 팀 목록과 함께 시작 안내 단계(['me', 'tutorial'])와 기본 팀이 적힌 내 정보(['me'])도 새로 받는다
    onSuccess: (res) => { setCreated(res); qc.invalidateQueries({ queryKey: ['me'] }) },
    meta: { inlineError: true },
  })

  if (created) {
    return (
      <Screen>
        <TopBar title="팀이 만들어졌어요" />
        <Content className="flex flex-col items-center justify-center text-center">
          <p className="text-lg font-bold text-ink">{form.name}</p>
          <p className="text-sm text-muted">아래 코드를 팀원에게 공유해 주세요. 관리자 승인이 끝나고 5명이 모이면 일정을 만들 수 있어요.</p>
          <Alert kind="info">새 팀은 관리자가 확인한 뒤 승인해요. 보통 하루 안에 끝나고, 그동안에도 팀원을 모을 수 있어요.</Alert>
          <TeamCodeBox code={created.team_code} teamName={form.name} />
        </Content>
        <BottomAction>
          <Button full onClick={() => nav(`/teams/${created.id}`, { replace: true })}>팀으로 이동</Button>
        </BottomAction>
      </Screen>
    )
  }

  return (
    <Screen>
      <TopBar title="팀 만들기" back="/" />
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); m.mutate() }} className="flex flex-1 flex-col">
        <Content>
          <div data-tutorial="CREATE_TEAM"><Field label="팀 이름" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="화요농구" maxLength={50} required /></div>
          <Field label="소개 (선택)" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="매주 화요일 8시, 초보 환영" />
          <Field label="홈 코트 (선택)" value={form.home_court} onChange={(e) => setForm({ ...form, home_court: e.target.value })} placeholder="서초체육관" maxLength={100} />
          {m.isError && <Alert>{errMsg(m.error, '팀을 만들지 못했어요.')}</Alert>}
          <Alert kind="info">팀을 만든 사람이 매니저가 돼요. 나중에 다른 팀원에게 권한을 넘길 수 있어요.</Alert>
        </Content>
        <BottomAction>
          {!form.name.trim() && <p className="mb-2 text-center text-xs text-muted">팀 이름을 입력하면 코드를 받을 수 있어요</p>}
          <div data-tutorial="CREATE_TEAM"><Button type="submit" full loading={m.isPending} disabled={!form.name.trim()}>팀 코드 발급받기</Button></div>
        </BottomAction>
      </form>
    </Screen>
  )
}

function TeamCodeBox({ code, teamName }: { code: string; teamName: string }) {
  const copy = () => copyText(code, '팀 코드를 복사했어요.')
  const share = () => shareInvite(teamName, code)
  return (
    <div className="mt-2 w-full rounded-2xl border-2 border-dashed border-court-300 bg-brand-soft p-4">
      <p className="text-xs font-semibold text-brand-ink">팀 코드</p>
      <p className="my-1 font-mono text-3xl font-black tracking-[0.3em] text-ink">{code}</p>
      <div className="flex justify-center gap-2">
        <Button variant="secondary" onClick={copy} className="text-sm">복사</Button>
        <button onClick={share} className="min-h-11 rounded-xl bg-[#FEE500] px-4 text-sm font-semibold text-[#191919] active:brightness-95">카카오톡 공유</button>
      </div>
    </div>
  )
}


/* ---------- S-06 팀 가입 ---------- */
export function TeamJoinPage() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const [code, setCode] = useState(() => (new URLSearchParams(window.location.search).get('code') ?? '').toUpperCase().slice(0, 8))  // 초대 링크 ?code= 미리 채움
  /**
   * 가입한 뒤 갈 곳 (docs/10 F-3). 설문을 한 사람은 "이 팀에서 내 위치" 문항으로 — 설문과 합쳐 바로 쓰인다.
   * 설문을 아직 안 한 사람(대개 초대 링크로 막 온 새 팀원)에게는 그 문항이 아직 쓰이지 않으니 건너뛰고, 응답을 받는 가장 가까운
   * 일정으로 보낸다 — 가입하자마자 참석 · 불참부터 고르게. 그런 일정이 없거나 못 받았으면 팀 화면으로
   */
  const afterJoin = async (teamId: number): Promise<string> => {
    const me = await qc.fetchQuery({ queryKey: ['me'], queryFn: authApi.me, staleTime: ME_STALE }).catch(() => null)
    if (!me || me.onboarding_completed) return `/teams/${teamId}/self-rank`
    const today = localISODate()
    const list = await eventsApi.list(teamId, { size: 50, from: today }).catch(() => null)
    const next = (list?.items ?? [])
      .filter((e) => e.rsvp_open && e.status !== 'CANCELED' && e.event_date >= today)
      .sort((a, b) => a.event_date.localeCompare(b.event_date) || (a.start_time ?? '').localeCompare(b.start_time ?? ''))[0]
    return next ? `/events/${next.id}` : `/teams/${teamId}`
  }
  const m = useMutation({
    mutationFn: () => teamsApi.join(code.trim().toUpperCase()),
    // 'me' 접두어 — 내 팀 목록 · 시작 안내 단계 · 기본 팀이 적힌 내 정보를 함께 새로 받는다
    onSuccess: async (team) => {
      qc.invalidateQueries({ queryKey: ['me'] }); qc.invalidateQueries({ queryKey: ['profile'] })
      nav(await afterJoin(team.id), { replace: true, state: { from: `/teams/${team.id}` } })
    },
    // 이미 가입한 팀의 초대 링크를 다시 눌렀으면 막다른 안내 대신 그 팀 화면으로 (설계 5.4절, docs/09 3-12).
    // 오류에 팀 번호가 없어서 내 팀 목록에서 코드로 찾는다. 못 찾으면 아래 Alert 가 서버 문구를 그대로 보여 준다
    onError: async (e) => {
      if (!(e instanceof ApiError) || e.code !== 'ALREADY_MEMBER') return
      const mine = await qc.fetchQuery({ queryKey: ['me', 'teams'], queryFn: authApi.myTeams }).catch(() => null)
      const team = mine?.items.find((t) => t.team_code === code.trim().toUpperCase())
      if (!team) return
      toast(`이미 가입한 팀이에요. ${team.team_name} 화면으로 갈게요.`)
      nav(`/teams/${team.team_id}`, { replace: true })
    },
    meta: { inlineError: true },  // 아래 Alert 가 서버 문구(제외된 팀 재가입 403 등)를 그대로 보여 준다
  })
  const err = m.error instanceof ApiError ? m.error : null
  return (
    <Screen>
      <TopBar title="팀 코드로 가입" back="/" />
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); m.mutate() }} className="flex flex-1 flex-col">
        <Content>
          <div data-tutorial="JOIN_TEAM"><Field
            label="팀 코드"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="ABCD2345"
            maxLength={8}
            autoCapitalize="characters"
            className="font-mono text-2xl tracking-[0.3em] uppercase"
            error={err?.code === 'TEAM_CODE_NOT_FOUND' ? '없는 팀 코드예요. 매니저에게 코드를 다시 확인해 주세요.' : undefined}
            hint="매니저가 카카오톡으로 보내 준 8자리 코드예요."
            required
          /></div>
          {/* 서버 문구 그대로 — 제외된 팀에 다시 가입하면 403 과 함께 이유가 온다 */}
          {err && err.code !== 'TEAM_CODE_NOT_FOUND' && (
            <Alert kind={err.code === 'ALREADY_MEMBER' ? 'info' : 'error'}>{err.message}</Alert>
          )}
          {m.isError && !err && <Alert>{errMsg(m.error, '가입하지 못했어요. 잠시 뒤 다시 시도해 주세요.')}</Alert>}
        </Content>
        <BottomAction>
          {code.length !== 8 && <p className="mb-2 text-center text-xs text-muted">팀 코드 8자리를 모두 입력하면 가입할 수 있어요 · 지금 {code.length}자리</p>}
          <div data-tutorial="JOIN_TEAM"><Button type="submit" full loading={m.isPending} disabled={code.length !== 8}>가입하기</Button></div>
        </BottomAction>
      </form>
    </Screen>
  )
}
