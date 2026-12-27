/** S-07 팀 상세 — 일정 · 기록 · 전술 · 팀원 탭 (FR-06). 팀 만들기 · 가입은 team-join, 팀원 관리는 team-members. */
import { useState } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { ApiError, errorMessage as errMsg } from '../api/client'
import { teamsApi } from '../api/teams'
import { eventsApi } from '../api/events'
import { EventRow, GuestClaimCards } from './home'
import { copyText } from '../lib/kakao'
import { confirm, toast } from '../store/feedback'
import { AdoptedSummary } from '../components/adopted'
import { surveyApi } from '../api/survey'
import { localISODate } from '../api/types'
import { Alert, Button, EmptyState, LoadError, SectionTitle, Spinner, TeamStatusBadge } from '../components/ui'
import { Content, Screen, TabBar, TopBar } from '../components/layout'
import { CourtLines } from '../components/court-lines'
import { RecordsTab } from '../components/records'
import { TacticsTab } from '../components/tactics'
import { shareInvite } from '../lib/team-invite'
import { PlayerRow } from '../components/player-row'
import { useMe, useMyTeams } from '../lib/me'
import { TeamSwitcher } from '../components/team-switcher'
import { RecapAgainLink } from '../components/recap-banner'
import { fmtDay } from '../lib/format'
import { pendingVote, voteCutoff } from '../lib/vote-prompt'
import { L, count, isEn } from '../lib/i18n'

/** 지난 일정을 한 쪽에 보여 주는 수 */
const EVENTS_PAGE = 5
/** 예정 일정은 가까운 이만큼만 먼저 보인다 — 한 달 치를 미리 올려 둔 팀에서도 지난 일정이 첫 화면에 들어오게 */
const UPCOMING_SHOWN = 3
/** 일정 탭이 서버에서 한 번에 받는 일정 수. 더 있으면(meta.has_next) "지난 일정 더 불러오기" 로 다음 묶음을 받는다 */
const EVENTS_FETCH = 50
type TeamTab = 'events' | 'records' | 'tactics' | 'members'
const seenMonthKey = (teamId: number) => `hooply:records-seen-month:${teamId}`

/**
 * 첫 탭 결정. 평소엔 일정 탭. 달이 바뀐 뒤 처음 팀 화면을 열면 딱 한 번 기록 탭을 먼저 보여 준다 —
 * 지난달 월간 랭킹이 확정됐다는 뜻이라서. "지난 방문 달" 을 이 기기에 기억하고, 없으면(첫 방문) 그냥 적어만 둔다.
 */
function initialTab(teamId: number): { tab: TeamTab; newMonth: boolean } {
  const cur = localISODate().slice(0, 7)
  try {
    const seen = localStorage.getItem(seenMonthKey(teamId))
    localStorage.setItem(seenMonthKey(teamId), cur)
    if (seen && seen !== cur) return { tab: 'records', newMonth: true }
  } catch { /* 저장소를 못 쓰면 늘 일정 탭 */ }
  return { tab: 'events', newMonth: false }
}


/* ---------- S-07 팀 상세 ---------- */
export function TeamDetailPage() {
  const { teamId } = useParams()
  // 팀 고르기 칩(U-B) · 하단 메뉴 "팀"으로 다른 팀에 가면 같은 화면이 주소만 바뀐 채 남는다 —
  // 고른 탭 · 일정 쪽 번호 · "이달 첫 방문" 표시를 팀마다 새로 잡게 팀이 바뀌면 화면을 다시 만든다
  return <TeamDetail key={teamId} id={Number(teamId)} />
}

function TeamDetail({ id }: { id: number }) {
  const nav = useNavigate()
  // 팀이 둘 이상이면 머리 오른쪽에 "팀 변경"을 둔다(components/team-switcher) — 하단 메뉴 "팀"은 늘 기본 팀만 열어서
  // 다른 팀으로 갈 길이 홈의 "내 팀" 카드뿐이었다 (U-B). 하단 메뉴 · 홈과 같은 캐시(['me'] · ['me', 'teams'])라 따로 받지 않는다
  const me = useMe()
  const myTeams = useMyTeams().data?.items ?? []
  const [{ tab, newMonth }, setTabState] = useState(() => initialTab(id))
  const setTab = (t: TeamTab) => setTabState((s) => ({ ...s, tab: t }))
  const team = useQuery({ queryKey: ['team', id], queryFn: () => teamsApi.get(id) })
  const players = useQuery({ queryKey: ['team', id, 'players'], queryFn: () => teamsApi.players(id), enabled: tab === 'members' })
  // 최신순 50개씩. 예정 일정은 날짜가 가장 늦어 첫 묶음에 들어오고, 오래된 지난 일정은 "더 불러오기" 로 받는다
  const events = useInfiniteQuery({
    queryKey: ['events', 'team', id, 'pages'],
    queryFn: ({ pageParam }) => eventsApi.list(id, { size: EVENTS_FETCH, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.meta.has_next ? last.meta.page + 1 : undefined),
    enabled: tab === 'events',
  })
  const profile = useQuery({ queryKey: ['profile'], queryFn: surveyApi.myProfile })
  const myTeamProfile = profile.data?.teams.find((t) => t.team_id === id)
  const today = localISODate()
  const [openedAt] = useState(() => Date.now())  // 화면을 연 시각 — 렌더마다 달라지지 않게
  const [page, setPage] = useState(0)  // 지난 일정의 쪽
  const [allUpcoming, setAllUpcoming] = useState(false)
  // 예정 일정(가까운 순)과 지난 일정(최근 순)을 따로 묶어 보여 준다. 전에는 한 목록(예정 → 지난)을 5개씩 넘겨서,
  // 예정이 5개 이상이면 지난 경기를 보려고 "다음 ›" 을 눌러야 했다
  const fetched = events.data?.pages.flatMap((p) => p.items) ?? []
  const all = fetched.filter((e, i) => e.status !== 'CANCELED' && fetched.findIndex((x) => x.id === e.id) === i)  // 묶음 사이에 새 일정이 끼면 겹칠 수 있다
  const upcomingList = all.filter((e) => e.event_date >= today).sort((a, b) => a.event_date.localeCompare(b.event_date) || (a.start_time ?? '').localeCompare(b.start_time ?? ''))
  const pastList = all.filter((e) => e.event_date < today).sort((a, b) => b.event_date.localeCompare(a.event_date))
  const shownUpcoming = allUpcoming ? upcomingList : upcomingList.slice(0, UPCOMING_SHOWN)
  const pastPages = Math.ceil(pastList.length / EVENTS_PAGE)
  // 확정 요약은 가장 가까운 확정 일정 하나만 — 일정마다 배정 결과를 따로 부르지 않게
  const nextAdoptedId = upcomingList.find((e) => e.adopted_candidate_id)?.id
  // 경기 후 투표 안내는 일주일 안에 끝난 일정 중 가장 최근 하나만 — 지난 일정마다 띠가 쌓이지 않게 (docs/09 3-9).
  // 그 일정에 투표했으면 그 전 일정으로 되돌아가 묻지 않는다 — 홈의 LAST GAME 줄과 같은 규칙이다 (lib/vote-prompt).
  // 지난 기록 추가로 넣은 몇 달 전 경기도 여기서 걸러진다. 투표 화면 자체는 링크로 계속 열 수 있다
  const voteEvent = pendingVote(all, voteCutoff(openedAt))

  if (team.isLoading) return <Screen><TopBar title={L('팀', 'Team')} back="/" /><Spinner page /></Screen>
  if (team.isError || !team.data) {
    // 내 팀이 아니거나 없는 팀 — 팀을 나간 뒤 뒤로 가기로 되돌아온 경우가 대부분이라 머물 이유가 없다. 홈으로 바꿔치기
    if (team.error instanceof ApiError && (team.error.status === 403 || team.error.status === 404)) return <Navigate to="/" replace />
    return <Screen><TopBar title={L('팀', 'Team')} back="/" /><Content><LoadError message={errMsg(team.error, L('팀을 불러오지 못했어요.', "Couldn't load the team."))} onRetry={() => team.refetch()} retrying={team.isFetching} /></Content></Screen>
  }
  const t = team.data
  const isManager = t.my_role === 'MANAGER'
  const need = Math.max(0, t.min_members - t.member_count)
  // 일정 등록이 막힌 이유 — 버튼 라벨 대신 버튼 위 한 줄로 보인다
  const eventBlock = t.status === 'ACTIVE' ? null : t.approval_status !== 'APPROVED' ? L('관리자 승인 뒤에 등록할 수 있어요', 'You can create events after an admin approves the team') : L(`5명이 모이면 일정을 등록할 수 있어요 · 지금 ${t.member_count}명`, `You can create events once the team has 5 members · ${t.member_count} now`)

  return (
    <Screen>
      {/* 머리 오른쪽 — 팀원은 "팀 변경"만, 매니저는 "팀 변경 · 팀 관리". "팀 변경"은 팀이 둘 이상일 때만 보인다 (U-B) */}
      <TopBar
        tone="navy" title={t.name} back="/"
        right={(
          <div className="-mr-1 flex items-center">
            <TeamSwitcher teams={myTeams} currentId={id} primaryTeamId={me.data?.primary_team_id ?? null} />
            {isManager && <Link to={`/teams/${id}/members`} className="flex min-h-11 items-center px-2 text-sm font-semibold text-court-300">{L('팀 관리', 'Manage team')}</Link>}
          </div>
        )}
      />
      {/* 머리(히어로) — 팀원 수를 숫자체로 크게 (docs/11 규칙 2 · 3) */}
      <div className="relative overflow-hidden bg-bar px-4 pb-4 text-bar-ink">
        <CourtLines className="-right-16 -top-10 w-56" />
        <div className="relative flex items-end gap-3 text-sm text-bar-sub">
          <p className="flex shrink-0 items-baseline gap-1">{isEn ? <><span className="font-display text-[40px] font-bold leading-none text-bar-ink">{t.member_count}</span> {t.member_count === 1 ? 'member' : 'members'}</> : <>팀원 <span className="font-display text-[40px] font-bold leading-none text-bar-ink">{t.member_count}</span>명</>}</p>
          <p className="min-w-0 flex-1 truncate pb-0.5">{t.home_court ?? L('홈 코트 미정', 'Home court not set')}</p>
          <span className="shrink-0 pb-0.5"><TeamStatusBadge status={t.status} approval={t.approval_status} /></span>
        </div>
        {t.status === 'PENDING' && (
          <div className="relative mt-3 rounded-xl bg-white/10 px-3.5 py-3 text-sm">
            <p className="font-semibold">
              {t.approval_status === 'REJECTED' ? L('관리자가 팀 승인을 거절했어요. 문의해 주세요.', 'An admin rejected the team. Contact us.') : t.approval_status === 'PENDING' ? L(`관리자 승인을 기다리고 있어요${need > 0 ? ` · ${need}명이 더 모여야 해요` : ''}`, `Waiting for admin approval${need > 0 ? ` · needs ${count(need, 'more member')}` : ''}`) : L(`${need}명 더 모이면 일정을 만들 수 있어요`, `You can create events once ${count(need, 'more member')} ${need === 1 ? 'joins' : 'join'}`)}
            </p>
            <div data-tutorial="INVITE" className="mt-2 flex items-center justify-between gap-2">
              <span className="font-mono text-lg font-black tracking-[0.25em]">{t.team_code}</span>
              <span className="flex gap-1.5">
                <button className="min-h-11 rounded-lg bg-brand px-3 text-xs font-semibold text-on-brand" onClick={() => copyText(t.team_code, L('팀 코드를 복사했어요.', 'Copied the team code.'))}>{L('코드 복사', 'Copy code')}</button>
                <button className="min-h-11 rounded-lg bg-[#FEE500] px-3 text-xs font-semibold text-[#191919]" onClick={() => shareInvite(t.name, t.team_code)}>{L('카카오톡 공유', 'Share via KakaoTalk')}</button>
              </span>
            </div>
          </div>
        )}
        {t.status === 'ACTIVE' && (
          // 활성 팀에서도 팀원 누구나 친구를 초대할 수 있게 (docs/09 3-16). 이미 굴러가는 팀에서는 초대가 주인공이 아니라
          // 조용한 글자 버튼으로 둔다 — 노란 면은 팀 화면에서 일정보다 먼저 눈에 들어왔다 (docs/10 U-1)
          <div className="relative mt-2 flex items-center justify-between gap-2 text-sm">
            <span className="text-bar-sub">{L('팀 코드', 'Team code')} <button className="min-h-11 font-mono font-bold tracking-[0.15em] text-bar-ink" onClick={() => copyText(t.team_code, L('팀 코드를 복사했어요.', 'Copied the team code.'))} aria-label={L(`팀 코드 ${t.team_code} 복사`, `Copy team code ${t.team_code}`)}>{t.team_code}</button></span>
            <button className="-mr-2 min-h-11 px-2 text-xs font-semibold text-bar-ink underline underline-offset-2" onClick={() => shareInvite(t.name, t.team_code)}>{L('카카오톡으로 초대', 'Invite via KakaoTalk')}</button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-4 border-b border-line bg-surface" role="tablist" aria-label={L('팀 화면', 'Team screen')}>
        {(['events', 'records', 'tactics', 'members'] as const).map((k) => (
          <button key={k} type="button" role="tab" id={`team-tab-${k}`} aria-controls="team-panel" aria-selected={tab === k} onClick={() => setTab(k)} className={`min-h-11 text-sm ${tab === k ? 'border-b-[3px] border-brand font-extrabold text-ink' : 'font-semibold text-muted'}`}>
            {k === 'events' ? L('일정', 'Events') : k === 'records' ? L('기록', 'Records') : k === 'tactics' ? L('전술', 'Plays') : L(`팀원 ${t.member_count}`, `Members ${t.member_count}`)}
          </button>
        ))}
      </div>

      <Content>
        <GuestClaimCards teamId={id} />
        {myTeamProfile && myTeamProfile.self_rank_level === null && (
          <button onClick={() => nav(`/teams/${id}/self-rank`)} className="flex min-h-11 w-full items-center justify-between rounded-2xl border border-brand-line bg-brand-soft px-4 py-3 text-left text-sm font-semibold text-brand-ink">
            <span>{L('이 팀에서 내 실력 위치를 알려 주세요', 'Tell us your skill level in this team')}<br /><span className="text-xs font-normal">{L('팀을 고르게 나누는 데 가장 중요한 질문이에요', 'The most important question for splitting squads evenly')}</span></span>
            <span>→</span>
          </button>
        )}
        <div role="tabpanel" id="team-panel" aria-labelledby={`team-tab-${tab}`} className="space-y-4">
        {tab === 'events' ? (
          <>
            {voteEvent && (
              <button onClick={() => nav(`/events/${voteEvent.id}/vote`)} className="flex min-h-11 w-full items-center justify-between rounded-2xl border border-brand-line bg-brand-soft px-4 py-2.5 text-left text-sm font-semibold text-brand-ink">
                <span>{isEn ? `How was the ${fmtDay(voteEvent.event_date)} game? Pick who you'd like to play with (30 seconds)` : <>{Number(voteEvent.event_date.slice(5, 7))}/{Number(voteEvent.event_date.slice(8, 10))} 경기 어땠어요? 같이 뛰고 싶은 사람 뽑기 (30초)</>}</span><span>→</span>
              </button>
            )}
            {isManager && (
              <div>
                {eventBlock && <p className="mb-1.5 px-1 text-xs text-muted">{eventBlock}</p>}
                <Button full variant="secondary" disabled={!!eventBlock} onClick={() => nav(`/teams/${id}/events/new`)}>{L('+ 일정 등록', '+ Create event')}</Button>
              </div>
            )}
            {events.isError && !events.data ? (
              // 못 받았는데 "등록된 일정이 없어요" 를 보여 주면 일정이 지워진 줄 안다
              <LoadError message={errMsg(events.error, L('일정을 불러오지 못했어요.', "Couldn't load events."))} onRetry={() => events.refetch()} retrying={events.isFetching} />
            ) : events.isLoading ? <Spinner /> : all.length ? (
              <>
                {upcomingList.length > 0 && (
                  <section aria-label={L('예정 일정', 'Upcoming events')}>
                    <SectionTitle>{L('예정 일정', 'Upcoming events')} <span className="font-display font-semibold text-muted">{upcomingList.length}</span></SectionTitle>
                    <div className="space-y-2">
                      {shownUpcoming.map((e) => (
                        <div key={e.id}>
                          <EventRow e={e} withDetail={!!e.adopted_candidate_id} />
                          {e.id === nextAdoptedId && <AdoptedSummary eventId={e.id} isManager={isManager} />}
                        </div>
                      ))}
                      {upcomingList.length > shownUpcoming.length && (
                        <button type="button" onClick={() => setAllUpcoming(true)} className="min-h-11 w-full rounded-xl text-sm font-semibold text-muted">{L(`예정 일정 ${upcomingList.length - shownUpcoming.length}개 더 보기`, `Show ${count(upcomingList.length - shownUpcoming.length, 'more upcoming event')}`)}</button>
                      )}
                    </div>
                  </section>
                )}
                {pastList.length > 0 && (
                  <section aria-label={L('지난 일정', 'Past events')}>
                    <SectionTitle>{L('지난 일정', 'Past events')} <span className="font-display font-semibold text-muted">{pastList.length}{events.hasNextPage ? '+' : ''}</span></SectionTitle>
                    <div className="space-y-2">
                      {pastList.slice(page * EVENTS_PAGE, page * EVENTS_PAGE + EVENTS_PAGE).map((e) => <EventRow key={e.id} e={e} past />)}
                      {/* 쪽 넘김은 목록 아래 — 5개를 읽고 다시 위로 올라가지 않게 */}
                      {pastPages > 1 && (
                        <div className="flex items-center justify-between text-xs">
                          <button disabled={page === 0} onClick={() => setPage(page - 1)} className="min-h-11 rounded-lg px-3 font-semibold text-ink-2 disabled:opacity-30">{L('‹ 이전', '‹ Previous')}</button>
                          <span className="text-center text-muted">{page + 1} / {pastPages}{events.hasNextPage ? '+' : ''}</span>
                          <button disabled={page + 1 >= pastPages} onClick={() => setPage(page + 1)} className="min-h-11 rounded-lg px-3 font-semibold text-ink-2 disabled:opacity-30">{L('다음 ›', 'Next ›')}</button>
                        </div>
                      )}
                    </div>
                  </section>
                )}
                {/* 지난 일정의 마지막 쪽까지 봤는데 서버에 더 오래된 일정이 남아 있으면 다음 묶음을 받는다. 못 받았으면 쪽을 넘기지 않고 알린다 (빈 쪽이 되지 않게) */}
                {events.hasNextPage && page + 1 >= pastPages && (
                  <Button variant="link" full loading={events.isFetchingNextPage} onClick={async () => {
                    const before = events.data?.pages.length ?? 0
                    // 보던 쪽이 꽉 차 있었으면 새로 받은 일정은 다음 쪽부터다 — 그때만 넘긴다 (덜 찬 쪽이면 그 쪽에 이어 붙는다)
                    const wasFull = pastList.length > 0 && pastList.length % EVENTS_PAGE === 0
                    const r = await events.fetchNextPage()
                    if (!r.isError && (r.data?.pages.length ?? 0) > before) { if (wasFull) setPage((p) => p + 1) }
                    else toast(errMsg(r.error, L('지난 일정을 더 불러오지 못했어요.', "Couldn't load more past events.")), 'error')
                  }}>{L('지난 일정 더 불러오기', 'Load more past events')}</Button>
                )}
              </>
            ) : (
              <EmptyState
                title={L('등록된 일정이 없어요', 'No events yet')}
                desc={isManager ? (eventBlock ?? L("위의 '+ 일정 등록'으로 첫 일정을 만들어 주세요.", "Create your first event with '+ Create event' above.")) : L('매니저가 일정을 올리면 여기에 보여요.', 'Events show up here once a manager posts one.')}
              />
            )}
          </>
        ) : tab === 'records' ? (
          <>
            {/* 연말 리캡을 다시 — 닫을 때(이듬해 1월 3일)까지 (components/recap-banner) */}
            <RecapAgainLink teamId={id} />
            <RecordsTab teamId={id} myPlayerId={t.my_player_id} newMonth={newMonth} />
          </>
        ) : tab === 'tactics' ? (
          <TacticsTab teamId={id} />
        ) : players.isLoading ? <Spinner /> : (
          <div className="space-y-2">
            {players.isError && !players.data && <LoadError message={errMsg(players.error, L('팀원을 불러오지 못했어요.', "Couldn't load members."))} onRetry={() => players.refetch()} retrying={players.isFetching} />}
            {players.data?.items.map((p) => <PlayerRow key={p.id} p={p} isMe={p.id === t.my_player_id} />)}
            <LeaveTeamButton teamId={id} teamName={t.name} />
          </div>
        )}
        </div>
      </Content>
      {/* 하단 메뉴의 "팀"이 이 화면이다 — 여기서도 홈 · 프로필로 바로 갈 수 있게 (docs/11 규칙 6) */}
      <TabBar />
    </Screen>
  )
}

/** 팀 나가기 — 기록은 남고, 팀 코드로 다시 들어올 수 있다. 유일한 매니저는 서버가 거부한다 */
function LeaveTeamButton({ teamId, teamName }: { teamId: number; teamName: string }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const [msg, setMsg] = useState<string | null>(null)
  const leave = useMutation({
    mutationFn: () => teamsApi.leave(teamId),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['me'] }); qc.invalidateQueries({ queryKey: ['team'] }); qc.invalidateQueries({ queryKey: ['profile'] }); nav('/', { replace: true }) },
    onError: (e) => setMsg(errMsg(e, L('나가지 못했어요.', "Couldn't leave the team."))),
  })
  return (
    <div className="pt-2">
      {msg && <Alert>{msg}</Alert>}
      <button
        className="min-h-11 w-full text-center text-xs text-faint underline underline-offset-2" disabled={leave.isPending}
        onClick={async () => { if (await confirm({ title: L(`'${teamName}' 팀에서 나갈까요?`, `Leave '${teamName}'?`), body: L('기록은 남고, 팀 코드로 다시 들어올 수 있어요.', 'Your records stay, and you can rejoin with the team code.'), confirmLabel: L('나가기', 'Leave'), danger: true })) leave.mutate() }}
      >
        {L('팀 나가기', 'Leave team')}
      </button>
    </div>
  )
}
