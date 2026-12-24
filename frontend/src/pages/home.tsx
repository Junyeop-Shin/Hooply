/** S-04 홈 (역할별) · S-17 내 프로필 · 내 팀 목록. */
import { useState } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { authApi } from '../api/auth'
import { eventsApi } from '../api/events'
import { teamsApi } from '../api/teams'
import { localISODate, type EventView, type Page, type TeamRole } from '../api/types'
import { errorMessage } from '../api/client'
import { Avatar, Badge, Button, Card, EmptyState, LoadError, RoleBadge, SectionTitle, Spinner, TeamStatusBadge } from '../components/ui'
import { confirm, toast } from '../store/feedback'
import { TutorialCard, TutorialPrompt } from '../components/tutorial'
import { CourtLines } from '../components/court-lines'
import { PickedCheck, Tick } from '../components/motion'
import { RecapBanner } from '../components/recap-banner'
import { Content, Screen, TabBar } from '../components/layout'
import { dateParts, fmtDay, fmtEvent, fmtTime } from '../lib/format'
import { invalidateEvent } from '../lib/invalidate'
import { josa } from '../lib/josa'
import { useMe, useMyTeams } from '../lib/me'
import { L, count, isEn } from '../lib/i18n'
import { pendingVote, voteCutoff } from '../lib/vote-prompt'
import { shownSquadName } from '../lib/squads'

/** 내 모든 팀의 아직 진행하지 않은 일정 (가까운 순). 지난 일정은 팀 화면 일정 탭에서 본다 */
function useUpcoming(teamIds: number[]) {
  const today = localISODate()
  // 오늘 이후만 서버에서 거른다 — 지난 일정까지 50개씩 받아 버리지 않게
  const results = useQueries({
    queries: teamIds.map((id) => ({ queryKey: ['events', 'team', id, 'upcoming', today], queryFn: () => eventsApi.list(id, { size: 50, from: today }) })),
  })
  const upcoming: EventView[] = results
    .flatMap((r) => r.data?.items ?? [])
    .filter((e) => e.status !== 'CANCELED' && e.event_date >= today)
    .sort((a, b) => a.event_date.localeCompare(b.event_date) || (a.start_time ?? '').localeCompare(b.start_time ?? ''))
  const failed = results.filter((r) => r.isError)
  return {
    upcoming, isLoading: results.some((r) => r.isLoading),
    // 일부 팀만 실패해도 알린다 — "예정된 일정이 없어요" 로 오해하지 않게
    error: failed[0]?.error ?? null,
    retry: () => failed.forEach((r) => r.refetch()),
    retrying: failed.some((r) => r.isFetching),
  }
}

/** 팀의 최근 일정 20개(최신순 — 예정 일정도 든다). "기록 안 한 일정"과 "지난 경기 투표"가 같은 열쇠로 한 번만 받는다 */
const recentQuery = (teamId: number) => ({ queryKey: ['events', 'team', teamId, 'recent', 20], queryFn: () => eventsApi.list(teamId, { size: 20 }) })

const SKIP_KEY = 'hooply-unrecorded-skip'
function readSkipped(): number[] {
  try { return JSON.parse(localStorage.getItem(SKIP_KEY) ?? '[]') as number[] } catch { return [] }
}

/**
 * 매니저 · 기록원의 경기 후 할 일 — 내가 기록할 수 있는 팀마다 최근 일정 20개를 한 번씩만 받아, 팀마다 **마지막으로 기록한 일정 뒤에 끝난**
 * 기록 없는 일정을 모두 (가장 최근 1개만 보여 주면 밀린 기록이 몇 주씩 쌓여도 몰랐다). 기록원에게는 팀 배정이 확정된 일정만 — 그 밖은 적을 수 없다.
 * 그 뒤 일정을 기록했으면 옛 일정을 몇 달씩 붙들고 있지 않는다. "기록 안 함"으로 닫은 일정은 이 기기에서 다시 묻지 않는다 (docs/09 3-11)
 */
function useUnrecorded(teams: { team_id: number; role: TeamRole }[]) {
  const results = useQueries({
    queries: teams.map((t) => recentQuery(t.team_id)),
  })
  const [skipped, setSkipped] = useState(readSkipped)
  const skip = (eventId: number) => {
    const next = [...skipped.filter((x) => x !== eventId), eventId].slice(-50)
    setSkipped(next)
    try { localStorage.setItem(SKIP_KEY, JSON.stringify(next)) } catch { /* 저장 못 해도 이번 화면에서는 닫힌다 */ }
  }
  const events = results
    .flatMap((r, i) => {
      const ended = (r.data?.items ?? [])
        .filter((e) => e.status !== 'CANCELED' && (e.status === 'DONE' || e.survey_open))
        .sort((a, b) => b.event_date.localeCompare(a.event_date) || (b.start_time ?? '').localeCompare(a.start_time ?? ''))
      const lastRecorded = ended.findIndex((e) => e.quarter_count > 0)
      const since = lastRecorded < 0 ? ended : ended.slice(0, lastRecorded)
      return teams[i]?.role === 'MANAGER' ? since : since.filter((e) => !!e.adopted_candidate_id)
    })
    // 10명이 안 모인 날은 기록할 수 없으니 묻지 않는다
    .filter((e) => e.quarter_count === 0 && e.attend_count >= 10 && !skipped.includes(e.id))
    .sort((a, b) => b.event_date.localeCompare(a.event_date))
  return { events, skip }
}

/**
 * 내가 뛴 지난 경기의 투표 안내 — 팀마다 가장 최근 경기 하나를 보고(lib/vote-prompt), 그중 가장 최근 것 하나만 머리에 올린다.
 * 그래서 일반 팀원의 팀도 최근 일정을 받는다 — 매니저 · 기록원의 팀은 "기록 안 한 일정"이 받아 둔 것을 같이 쓴다
 */
function usePendingVote(teamIds: number[]) {
  const results = useQueries({ queries: teamIds.map(recentQuery) })
  const [openedAt] = useState(() => Date.now())  // 화면을 연 시각 — 렌더마다 달라지지 않게
  const cutoff = voteCutoff(openedAt)
  return results
    .map((r) => pendingVote(r.data?.items ?? [], cutoff))
    .filter((e): e is EventView => e !== null)
    .sort((a, b) => b.event_date.localeCompare(a.event_date) || (b.start_time ?? '').localeCompare(a.start_time ?? ''))[0] ?? null
}

/** 기록 안 한 일정 — 하나면 한 줄, 여럿이면 개수를 보여 주고 펴서 하나씩 */
function Unrecorded({ events, onSkip }: { events: EventView[]; onSkip: (id: number) => void }) {
  const [open, setOpen] = useState(false)
  const row = (e: EventView, label: string) => (
    <div key={e.id} className="flex min-h-11 items-center gap-1 pl-4 pr-1">
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <Link to={`/events/${e.id}/quarters`} state={{ from: '/' }} className="flex min-h-11 shrink-0 items-center px-2 font-bold underline underline-offset-2">{L('기록하기', 'Record scores')}</Link>
      <button type="button" onClick={() => onSkip(e.id)} className="min-h-11 shrink-0 px-2 text-xs text-bar-sub">{L('기록 안 함', "Don't record")}</button>
    </div>
  )
  const md = (e: EventView) => L(`${Number(e.event_date.slice(5, 7))}/${Number(e.event_date.slice(8, 10))}`, fmtDay(e.event_date))
  if (events.length === 1) return <div className="mt-4 rounded-xl bg-white/10 text-sm">{row(events[0], L(`${md(events[0])} 기록이 없어요`, `No record for ${md(events[0])}`))}</div>
  return (
    <div className="mt-4 rounded-xl bg-white/10 text-sm">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center justify-between px-4 text-left">
        <span>{isEn ? <><b>{count(events.length, 'event')}</b> not recorded</> : <>기록 안 한 일정 <b>{events.length}개</b></>}</span>
        <span className="text-xs text-bar-sub">{open ? L('접기 ▴', 'Hide ▴') : L('보기 ▾', 'Show ▾')}</span>
      </button>
      {open && <div className="border-t border-white/10">{events.map((e) => row(e, md(e)))}</div>}
    </div>
  )
}

export function HomePage() {
  const me = useMe()
  const teams = useMyTeams()
  const primaryId = me.data?.primary_team_id ?? null
  const teamList = [...(teams.data?.items ?? [])].sort((a, b) => Number(b.team_id === primaryId) - Number(a.team_id === primaryId))  // 기본 팀이 맨 위
  const upcoming = useUpcoming(teamList.map((t) => t.team_id))
  const nameOf = (id: number) => teamList.find((t) => t.team_id === id)?.team_name
  const isManagerSomewhere = teamList.some((t) => t.role === 'MANAGER')
  // 머리에 올릴 일정 — 가장 가까운 일정이되, 응답이 마감됐는데 내가 참석자가 아닌 일정(오늘 경기에 안 가는 사람 · 경기 당일에 막
  // 가입한 사람)은 건너뛰고 응답을 받는 다음 일정을 올린다. 그런 일정뿐이면 가장 가까운 것을 그대로 둔다
  const next = upcoming.upcoming.find((e) => e.rsvp_open || e.my_attendance === 'ATTEND') ?? upcoming.upcoming[0]
  const later = upcoming.upcoming.filter((e) => e.id !== next?.id)
  // 여러 주를 미리 만들어 두면 목록이 길어져 아래 "내 팀"이 밀린다 — 다음 3개만, 나머지는 눌러서 (docs/10 U-7)
  const [showAll, setShowAll] = useState(false)
  const shownLater = showAll ? later : later.slice(0, 3)
  const displayName = me.data ? (me.data.nickname ?? me.data.name) : ''
  const { events: unrecorded, skip: skipUnrecorded } = useUnrecorded(teamList.filter((t) => t.role !== 'PLAYER'))
  const lastGame = usePendingVote(teamList.map((t) => t.team_id))

  return (
    <Screen>
      {/* 머리(히어로) — 남색 코트 위에 다음 경기를 크게 보여 준다 (docs/11 규칙 3). 홈에는 상단 바를 따로 두지 않는다 */}
      <header className="relative overflow-hidden bg-bar px-5 pb-5 pt-3 text-bar-ink">
        <CourtLines className="-right-14 top-16 w-64" />
        <div className="relative flex items-center justify-between">
          <h1 className="font-display text-[22px] font-bold tracking-[0.14em]">HOOPLY</h1>
          {/* 이름은 "프로필"을 피한다 — 하단 메뉴의 "프로필" 링크와 이름으로 구분되게 (이름으로 찾는 E2E · 스크린리더) */}
          <Link to="/me" aria-label={L('내 정보', 'My info')} className="-mr-1 flex size-11 items-center justify-center rounded-full">
            <Avatar name={displayName || '…'} src={me.data?.profile_image_url} />
          </Link>
        </div>
        {/* 다음 일정이 먼저 — 설문을 안 한 사람도 응답부터 할 수 있게 (docs/10 F-3 · X-2). 설문 안내는 그 아래 */}
        {next ? <NextEvent e={next} teamName={nameOf(next.team_id)} /> : (
          <div className="relative mt-6">
            <p className="text-sm text-bar-sub">{L('안녕하세요,', 'Hello,')}</p>
            <p className="text-xl font-bold">{me.data ? L(`${displayName}님`, displayName) : '…'}</p>
          </div>
        )}
        <div className="relative">
          {lastGame && <LastGame e={lastGame} teamName={teamList.length > 1 ? nameOf(lastGame.team_id) : undefined} />}
          {unrecorded.length > 0 && <Unrecorded events={unrecorded} onSkip={skipUnrecorded} />}
          {me.data && !me.data.onboarding_completed && me.data.tutorial_state !== 'ACTIVE' ? (  /* 시작 안내 중이면 체크리스트가 대신 안내한다 */
            <Link to="/survey" className="mt-3 flex min-h-11 items-center justify-between rounded-xl border border-brand-line bg-brand-soft px-4 py-3 text-sm font-semibold text-brand-ink">
              {L('실력 설문을 아직 안 하셨어요 · 2분이면 끝나요', "You haven't done the skill survey yet · it takes 2 minutes")} <span>→</span>
            </Link>
          ) : null}
        </div>
      </header>
      <Content>
        {/* 연말 리캡 — 열려 있는 동안만 팀마다 배너 하나. 열리기 전에는 매니저에게만 미리 보기 한 줄 (components/recap-banner) */}
        {teamList.map((t) => <RecapBanner key={t.team_id} teamId={t.team_id} />)}
        {me.data && <TutorialCard me={me.data} />}
        {me.data && <TutorialPrompt me={me.data} />}

        <GuestClaimCards />

        {/* 가장 가까운 일정은 위의 머리가 보여 주므로 목록은 그다음 일정부터. 일정이 하나뿐이면 이 구역을 비워 두지 않고 숨긴다 */}
        {(later.length > 0 || !next) && (
          <section>
            <SectionTitle>{L('다가오는 일정', 'Upcoming events')}</SectionTitle>
            {upcoming.error && <div className="mb-2"><LoadError message={errorMessage(upcoming.error, L('일정을 불러오지 못했어요.', "Couldn't load events."))} onRetry={upcoming.retry} retrying={upcoming.retrying} /></div>}
            {upcoming.isLoading || teams.isLoading ? <Spinner /> : later.length ? (
              <div className="space-y-2">
                {shownLater.map((e) => <EventRow key={e.id} e={e} teamName={teamList.length > 1 ? nameOf(e.team_id) : undefined} />)}
                {later.length > shownLater.length && (
                  <button type="button" onClick={() => setShowAll(true)} className="min-h-11 w-full rounded-xl text-sm font-semibold text-muted">{L(`일정 ${later.length - shownLater.length}개 더 보기`, `Show ${count(later.length - shownLater.length, 'more event')}`)}</button>
                )}
              </div>
            ) : upcoming.error || teams.isError ? null : (
              <EmptyState title={L('예정된 일정이 없어요', 'No upcoming events')} desc={isManagerSomewhere ? L('팀 화면에서 일정을 등록해 주세요.', 'Create an event from the team screen.') : L('매니저가 일정을 올리면 여기에 보여요.', 'Events show up here once a manager posts one.')} />
            )}
          </section>
        )}
        {next && later.length === 0 && upcoming.error && <LoadError message={errorMessage(upcoming.error, L('일정을 불러오지 못했어요.', "Couldn't load events."))} onRetry={upcoming.retry} retrying={upcoming.retrying} />}

        <section>
          <SectionTitle>{L('내 팀', 'My teams')}</SectionTitle>
          {teams.isLoading ? <Spinner /> : teams.isError && !teams.data ? (
            // 내 팀을 못 받았는데 "팀이 없어요 → 만들기" 를 보여 주면 이미 팀이 있는 사람이 팀을 또 만든다
            <LoadError message={errorMessage(teams.error, L('내 팀을 불러오지 못했어요.', "Couldn't load your teams."))} onRetry={() => teams.refetch()} retrying={teams.isFetching} />
          ) : teamList.length ? (
            <div className="space-y-2">
              {teamList.map((t) => <TeamRow key={t.team_id} {...t} primary={teamList.length > 1 ? (me.data?.primary_team_id ?? teamList[0].team_id) === t.team_id : null} />)}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <Link to="/teams/join" className="flex min-h-11 items-center justify-center rounded-xl border border-dashed border-line-strong bg-surface/60 text-sm font-semibold text-ink-2">{L('+ 팀 코드로 가입', '+ Join with a team code')}</Link>
                <Link to="/teams/new" className="flex min-h-11 items-center justify-center rounded-xl border border-dashed border-line-strong bg-surface/60 text-sm font-semibold text-ink-2">{L('+ 팀 만들기', '+ Create a team')}</Link>
              </div>
            </div>
          ) : (
            <EmptyState title={L('아직 소속된 팀이 없어요', "You're not in a team yet")} desc={L('팀 코드를 받았다면 가입하고, 없다면 직접 만들어 주세요.', 'If you got a team code, join with it. If not, create a team yourself.')}
              action={<div className="flex gap-2"><Link to="/teams/join"><Button variant="secondary">{L('코드로 가입', 'Join with a code')}</Button></Link><Link to="/teams/new"><Button>{L('팀 만들기', 'Create a team')}</Button></Link></div>}
            />
          )}
        </section>
      </Content>
      <TabBar />
    </Screen>
  )
}

/**
 * 홈에서 바로 응답 (docs/10 F-2) — 일정 화면의 응답과 같은 API · 같은 순서 보장(scope)을 쓴다.
 * 이 팀의 일정 목록 캐시를 먼저 바꿔 누르는 즉시 바뀐 것처럼 보여 주고, 실패하면 되돌린다.
 */
function useQuickRsvp(e: EventView) {
  const qc = useQueryClient()
  const lists = ['events', 'team', e.team_id]
  const key = ['rsvp', e.id]
  return useMutation({
    mutationKey: key,
    mutationFn: (status: 'ATTEND' | 'ABSENT') => eventsApi.respond(e.id, status),
    scope: { id: `rsvp-${e.id}` },  // 연달아 눌러도 순서대로 보낸다
    onMutate: async (status) => {
      await qc.cancelQueries({ queryKey: lists })
      const prev = qc.getQueriesData<unknown>({ queryKey: lists })
      // 같은 접두어 아래에 일정 목록이 아닌 캐시(리더보드 기간 · 팀 화면의 이어 받기)도 있어, 일정 목록 모양일 때만 바꾼다
      qc.setQueriesData<Page<EventView>>({ queryKey: lists }, (old) => !old || !Array.isArray(old.items) ? old : {
        ...old,
        items: old.items.map((x) => x.id !== e.id || !('my_attendance' in x) ? x
          : (() => {
            // 정원이 찼으면 참석이 대기가 된다 — 이미 대기 중이면 그대로 (순번은 서버 응답으로)
            const full = x.capacity !== null && x.attend_count >= x.capacity && x.my_attendance !== 'ATTEND'
            const next = status === 'ATTEND' && (x.my_attendance === 'WAITLIST' || full) ? 'WAITLIST' : status
            return { ...x, my_attendance: next, attend_count: x.attend_count + (next === 'ATTEND' ? 1 : 0) - (x.my_attendance === 'ATTEND' ? 1 : 0) }
          })()),
      })
      return { prev }
    },
    onError: (err, _status, ctx) => {
      ctx?.prev.forEach(([k, data]) => qc.setQueryData(k, data))
      toast(errorMessage(err, L('응답하지 못했어요.', "Couldn't send your reply.")), 'error')
    },
    // 연달아 누르면 아직 보낼 응답이 남아 있다(자기 자신도 센다) — 마지막 것만 다시 받는다. 시작 안내의 "참석 응답" 단계도 여기서 끝난다
    onSettled: () => {
      if (qc.isMutating({ mutationKey: key }) > 1) return
      invalidateEvent(qc, e.id, e.team_id)
      qc.invalidateQueries({ queryKey: ['me', 'tutorial'] })
    },
  })
}

/**
 * 홈 머리의 "다음 경기" (docs/11 규칙 2 · 3) — 남은 날(D-7)과 날짜를 숫자체로 크게, 그 아래에 참석 · 불참.
 * 응답을 받는 중이면 일정 화면까지 가지 않고 여기서 고른다 — 고른 쪽이 눌린 채로 남아 다시 바꿀 수 있다.
 * 화면에 보이는 영어(NEXT GAME · SUN) 옆에는 스크린리더가 읽을 한글을 함께 둔다
 */
function NextEvent({ e, teamName }: { e: EventView; teamName?: string }) {
  const respond = useQuickRsvp(e)
  const mine = e.my_attendance
  const [picked, setPicked] = useState<'ATTEND' | 'ABSENT' | null>(null)  // 방금 누른 쪽 — 그 버튼이 튀고 체크가 그려진다 (docs/11 규칙 11)
  const { md, dow, ko } = dateParts(e.event_date)
  const start = e.start_time?.slice(0, 5)
  return (
    <div className="relative mt-5">
      <p className="font-display text-[15px] font-semibold tracking-[0.2em] text-bar-accent"><span aria-hidden>NEXT GAME</span><span className="sr-only">{L('다음 일정', 'Next game')}</span></p>
      <p className="mt-1 font-display text-[112px] font-bold leading-[0.86]">{dday(e.event_date)}</p>
      <Link to={`/events/${e.id}`} state={{ from: '/' }} className="mt-3 flex min-h-11 flex-col justify-center gap-1">
        <span className="font-display text-[32px] font-semibold leading-none tracking-[0.02em]">
          <span aria-hidden>{md} {dow}{start ? ` · ${start}` : ''}</span><span className="sr-only">{ko}{start ? ` ${start}` : ''}</span>
        </span>
        <span className="truncate text-sm text-bar-sub">{[e.venue ?? L('장소 미정', 'Venue not set'), teamName].filter(Boolean).join(' · ')}</span>
      </Link>
      {e.my_squad_name && <p className="mt-1 text-sm font-bold text-bar-accent">{L('배정 확정', 'Squads confirmed')} · {shownSquadName(e.my_squad_name)}{e.my_assigned_position ? ` ${e.my_assigned_position}` : ''}</p>}
      {e.rsvp_open ? (
        <div role="group" aria-label={L('참석 응답', 'Your reply')} className="mt-4 grid grid-cols-2 gap-2">
          {(['ATTEND', 'ABSENT'] as const).map((st) => {
            const waiting = st === 'ATTEND' && mine === 'WAITLIST'
            const on = mine === st || waiting
            return (
              <button
                key={st} type="button" aria-pressed={on}
                onClick={() => { if (!on) { setPicked(st); respond.mutate(st, { onError: () => setPicked(null) }) } }}
                className={`min-h-[52px] rounded-xl border-[1.5px] text-base font-bold transition ${on && picked === st ? 'rsvp-pop ' : ''}${
                  on ? (st === 'ATTEND' ? 'border-bar-accent bg-bar-accent text-on-bar-accent' : 'border-bar-ink bg-bar-ink text-bar') : 'border-white/50 text-bar-ink'
                }`}
              >
                {on && !waiting && <PickedCheck fresh={picked === st} />}
                {waiting ? L(`대기${e.my_waitlist_no ? ` ${e.my_waitlist_no}번` : ''}`, `Waitlist${e.my_waitlist_no ? ` #${e.my_waitlist_no}` : ''}`) : st === 'ATTEND' ? L('참석', 'Going') : L('불참', 'Not going')}
              </button>
            )
          })}
        </div>
      ) : (
        // 응답이 닫힌 일정 — 내 응답만 알린다. 아래의 "참석 N명"(전체 인원)과 헷갈리지 않게 "내 응답"을 붙인다
        <p className="mt-3"><span className={`inline-flex rounded-md px-2.5 py-1 text-xs font-bold ${mine === 'ATTEND' ? 'bg-bar-accent text-on-bar-accent' : 'bg-white/10 text-bar-sub'}`}>{mine === 'ATTEND' ? L('내 응답 · 참석', 'My reply · Going') : mine === 'WAITLIST' ? L(`내 응답 · 대기${e.my_waitlist_no ? ` ${e.my_waitlist_no}번` : ''}`, `My reply · Waitlist${e.my_waitlist_no ? ` #${e.my_waitlist_no}` : ''}`) : mine === 'ABSENT' ? L('내 응답 · 불참', 'My reply · Not going') : L('응답 마감', 'Responses closed')}</span></p>
      )}
      {/* 응답하면 이 줄(인원 · 안내)이 바뀐다 — 바뀐 것을 알아보게 줄째로 한 번 솟는다 */}
      <p className="mt-3 text-[13px] text-bar-sub">
        <Tick value={
          L(`참석 ${e.attend_count}${e.capacity !== null ? `/${e.capacity}` : ''}명${e.waitlist_count > 0 ? ` · 대기 ${e.waitlist_count}` : ''}`, `${e.attend_count}${e.capacity !== null ? `/${e.capacity}` : ''} going${e.waitlist_count > 0 ? ` · ${e.waitlist_count} on waitlist` : ''}`)
          + (e.rsvp_open && mine === 'PENDING' ? L(' · 아직 응답 전이에요', " · you haven't replied yet") : e.rsvp_open && mine !== 'ATTEND' && mine !== 'WAITLIST' && e.capacity !== null && e.attend_count >= e.capacity ? L(' · 정원이 차서 참석하면 대기예요', " · it's full, so Going puts you on the waitlist") : '')
        } />
      </p>
    </div>
  )
}

/**
 * 홈 머리의 "지난 경기" (docs/11 규칙 2 · 3) — 위의 NEXT GAME 과 짝을 이루는 한 줄. 내가 뛴 가장 최근 경기에 아직 투표하지 않았을 때만
 * 보이고(lib/vote-prompt), 누르면 그 경기의 투표 화면이다. 닫는 버튼은 없다 — 투표를 내거나 일주일이 지나면 사라진다.
 * 상자 없이 가는 선 하나로 다음 경기와 가른다. 좁은 화면 · 긴 영어 문구는 날짜 아래로 줄이 넘어간다
 */
function LastGame({ e, teamName }: { e: EventView; teamName?: string }) {
  const { md, dow, ko } = dateParts(e.event_date)
  return (
    <Link to={`/events/${e.id}/vote`} state={{ from: '/' }} className="mt-[18px] flex items-center gap-3 border-t border-white/15 pt-4">
      <span className="min-w-0 flex-1">
        <span className="block font-display text-[13px] font-semibold leading-tight tracking-[0.2em] text-bar-accent"><span aria-hidden>LAST GAME</span><span className="sr-only">{L('지난 경기', 'Last game')}</span></span>
        <span className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <span className="whitespace-nowrap font-display text-2xl font-semibold leading-none tracking-[0.02em]"><span aria-hidden>{md} {dow}</span><span className="sr-only">{ko}</span></span>
          <span className="text-[15px] font-semibold">{L('같이 뛰고 싶은 사람 뽑기', "Pick who you'd like to play with")}</span>
        </span>
        {teamName && <span className="mt-1 block truncate text-[13px] text-bar-sub">{teamName}</span>}
      </span>
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full border-[1.5px] border-white/50 pb-0.5 text-lg leading-none">›</span>
    </Link>
  )
}

/**
 * 일정 한 줄 (홈 · 팀 화면). 날짜는 숫자체로 "12.06 / SUN", 아랫줄은 시간 · 장소만 — 날짜를 두 번 적지 않는다 (docs/10 U-4).
 * 오른쪽은 내 응답 칩과 참석 인원. 아직 응답 안 한 일정은 남색 칩으로 눈에 띄게 (docs/11 규칙 5)
 */
export function EventRow({ e, teamName, withDetail, past }: { e: EventView; teamName?: string; withDetail?: boolean; past?: boolean }) {
  const nav = useNavigate()
  const my = e.my_attendance
  const { md, dow, ko } = dateParts(e.event_date)
  const open = e.rsvp_open && !past
  return (
    <Card onClick={() => nav(`/events/${e.id}`, { state: { from: window.location.pathname } })} label={L(`${e.title ?? fmtEvent(e)} 일정 열기`, `Open event ${e.title ?? fmtEvent(e)}`)} className={`flex items-center gap-3.5 ${withDetail ? 'rounded-b-none' : ''} ${past ? 'opacity-75' : ''}`}>
      <div className="flex w-[58px] shrink-0 flex-col gap-0.5 font-display">
        <span aria-hidden className={`text-[26px] font-bold leading-none ${past ? 'text-muted' : 'text-ink'}`}>{md}</span>
        <span aria-hidden className="text-[13px] font-semibold leading-none tracking-[0.12em] text-muted">{dow}</span>
        <span className="sr-only">{ko}</span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-bold text-ink">{e.title ?? fmtEvent(e)}</p>
        {/* 홈에서 보려는 건 언제 · 어디 — 팀 이름은 뒤로, 제목과 같으면 빼고 (U-24) */}
        <p className="truncate text-[13px] text-muted">{[fmtTime(e), e.venue, teamName !== e.title ? teamName : null].filter(Boolean).join(' · ') || L('시간 · 장소 미정', 'Time and venue not set')}</p>
        {e.my_squad_name && !withDetail && <p className="text-xs font-semibold text-brand-ink">{L('배정 확정', 'Squads confirmed')} · {shownSquadName(e.my_squad_name)}{e.my_assigned_position ? ` ${e.my_assigned_position}` : ''}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {e.status === 'CANCELED' ? <Badge>{L('취소됨', 'Canceled')}</Badge> : my === 'ATTEND' ? <Badge tone="success">{L('참석', 'Going')}</Badge> : my === 'WAITLIST' ? <Badge tone="strong">{L('대기', 'Waitlist')}</Badge> : my === 'ABSENT' ? <Badge>{L('불참', 'Not going')}</Badge> : <Badge tone={open ? 'strong' : 'neutral'}>{L('미응답', 'No reply')}</Badge>}
        <span className="text-[11px] text-muted">{e.attend_count}{e.capacity !== null ? `/${e.capacity}` : ''}{L('명', ' going')}</span>
      </div>
    </Card>
  )
}

/** 팀 카드. 팀이 둘 이상이면 "기본" 표시와 "기본 팀으로" 버튼 — 목록 맨 위·프로필이 먼저 보여줄 팀 */
function TeamRow(t: { team_id: number; team_name: string; team_status: 'PENDING' | 'ACTIVE' | 'ARCHIVED'; approval_status: 'PENDING' | 'APPROVED' | 'REJECTED'; role: TeamRole; member_count: number; primary: boolean | null }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const setPrimary = useMutation({
    mutationFn: () => authApi.updateMe({ primary_team_id: t.team_id }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['me'] }); toast(L(`${t.team_name}${josa(t.team_name, '을')} 기본 팀으로 정했어요.`, `Set ${t.team_name} as your default team.`)) },
    onError: (e) => toast(errorMessage(e, L('기본 팀을 바꾸지 못했어요.', "Couldn't change your default team.")), 'error'),
  })
  // "기본 팀으로" 는 카드 밖에 둔다 — 카드 안에 두면 터치 영역(44px)이 카드 가운데를 덮어, 팀을 열려다 기본 팀이 바뀐다
  return (
    <div>
      <Card onClick={() => nav(`/teams/${t.team_id}`)} label={L(`${t.team_name} 팀 열기`, `Open team ${t.team_name}`)} className="flex items-center gap-3">
        <span className="flex size-11 items-center justify-center rounded-xl bg-brand-soft text-base font-black text-brand-ink">{t.team_name.slice(0, 1)}</span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate font-bold text-ink">{t.team_name}{t.primary && <Badge tone="court">{L('기본', 'Default')}</Badge>}</p>
          <p className="text-xs text-muted">{L(`팀원 ${t.member_count}명`, count(t.member_count, 'member'))}</p>
        </div>
        <div className="flex flex-col items-end gap-1"><RoleBadge role={t.role} /><TeamStatusBadge status={t.team_status} approval={t.approval_status} /></div>
      </Card>
      {t.primary === false && (
        <div className="-mb-2 flex items-center justify-end gap-1 pl-1">
          <span className="min-w-0 truncate text-xs text-muted">{t.team_name}</span>
          <button type="button" onClick={() => setPrimary.mutate()} disabled={setPrimary.isPending} aria-label={L(`${t.team_name} 기본 팀으로`, `Make ${t.team_name} the default team`)} className="min-h-11 shrink-0 px-2 text-xs font-semibold text-ink-2 underline underline-offset-2 disabled:opacity-50">
            {L('기본 팀으로', 'Make default')}
          </button>
        </div>
      )}
    </div>
  )
}

function dday(date: string) {
  const diff = Math.round((new Date(date + 'T00:00:00').getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000)
  return diff <= 0 ? 'D-DAY' : `D-${diff}`
}

/**
 * "지난 일정에 게스트로 온 기록이 있어요. 본인이 맞나요?" — 같은 이름의, 아직 이어 주지 않은 게스트가 있을 때만 보인다.
 * 맞다고 하면 매니저에게 합쳐 달라는 요청이 가고(매니저가 확인하고 합친다), 아니라고 하면 다시 묻지 않는다.
 */
export function GuestClaimCards({ teamId }: { teamId?: number } = {}) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['me', 'guest-claims'], queryFn: teamsApi.myGuestClaims })
  const [busy, setBusy] = useState<number | null>(null)
  const decide = useMutation({
    mutationFn: ({ gid, accept }: { gid: number; accept: boolean }) => teamsApi.claimGuest(gid, accept),
    onMutate: ({ gid }) => setBusy(gid),
    onSuccess: (_, v) => {
      qc.invalidateQueries({ queryKey: ['me'] }); qc.invalidateQueries({ queryKey: ['profile'] }); qc.invalidateQueries({ queryKey: ['stats'] }); qc.invalidateQueries({ queryKey: ['team'] })
      toast(v.accept ? L('매니저에게 알렸어요. 매니저가 확인하면 기록이 합쳐져요.', 'Told the manager. The records are merged once the manager confirms.') : L('알겠어요. 다시 묻지 않을게요.', "Got it. We won't ask again."))
    },
    onError: (e) => toast(errorMessage(e, L('저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.', "Couldn't save. Try again in a moment.")), 'error'),
    onSettled: () => setBusy(null),
  })
  const items = (q.data?.items ?? []).filter((c) => teamId === undefined || c.team_id === teamId)
  if (items.length === 0) return null
  return (
    <div className="space-y-2">
      {items.map((c) => (
        <Card key={c.guest.id} className="border-brand-line bg-brand-soft">
          <p className="text-sm font-bold text-ink">{L('지난 일정에 게스트로 온 기록이 있어요. 본인이 맞나요?', 'There are guest records from past events. Is this you?')}</p>
          <p className="mt-1 text-sm text-ink-2">
            {isEn ? (
              <>Guest <b>{c.guest.display_name}</b> in <b>{c.team_name}</b> · attended {count(c.events_attended, 'time')} · played {count(c.quarters_played, 'quarter')}{c.last_event_date ? ` · last on ${fmtDay(c.last_event_date)}` : ''}</>
            ) : (
              <>
                <b>{c.team_name}</b>에 게스트 <b>{c.guest.display_name}</b>{josa(c.guest.display_name, '으로')} 참석 {c.events_attended}회 · 출전 {c.quarters_played}쿼터
                {c.last_event_date ? ` · 마지막 ${Number(c.last_event_date.slice(5, 7))}/${Number(c.last_event_date.slice(8, 10))}` : ''}
              </>
            )}
          </p>
          <p className="mt-1 text-xs text-muted">{L('맞으면 매니저가 확인한 뒤 내 기록으로 합쳐 줘요. 아니면 다시 묻지 않아요.', "If it's you, a manager confirms and merges them into your records. If not, we won't ask again.")}</p>
          <div className="mt-3 flex flex-col-reverse gap-1">
            <Button variant="ghost" full className="text-sm" disabled={busy === c.guest.id} onClick={() => decide.mutate({ gid: c.guest.id, accept: false })}>{L('내 기록이 아니에요', 'Not my records')}</Button>
            <Button full variant="secondary" className="text-sm" loading={busy === c.guest.id} onClick={async () => { if (await confirm({ title: L('매니저에게 합쳐 달라고 할까요?', 'Ask the manager to merge them?'), body: L(`${c.team_name}의 게스트 ${c.guest.display_name} 기록(참석 ${c.events_attended}회 · 출전 ${c.quarters_played}쿼터)이 내 기록이 맞다고 매니저에게 알려요. 매니저가 확인하면 합쳐져요.`, `Tells the manager that the records of guest ${c.guest.display_name} in ${c.team_name} (attended ${count(c.events_attended, 'time')} · played ${count(c.quarters_played, 'quarter')}) are yours. They're merged once the manager confirms.`), confirmLabel: L('매니저에게 알리기', 'Tell the manager') })) decide.mutate({ gid: c.guest.id, accept: true }) }}>{L('내 기록이 맞아요', 'Yes, these are mine')}</Button>
          </div>
        </Card>
      ))}
    </div>
  )
}
