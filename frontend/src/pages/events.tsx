/**
 * S-10 일정 상세/RSVP · S-11 참석자 현황·게스트 등록 (F4, F13, guest-feature-spec 6절).
 * 게스트 등록 바텀시트는 플레이어(S-10)와 매니저(S-11)가 같은 컴포넌트를 쓴다 (components/event-guests).
 * S-09 일정 등록 · 수정은 pages/event-form, 경기 결과 · 투표 현황 카드와 참석자 줄은 components/event-cards.
 */
import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { errorMessage as errMsg } from '../api/client'
import { eventsApi } from '../api/events'
import { announceShare, shareText } from '../lib/kakao'
import { POSITIONS, type AttendanceList, type AttendanceView, type EventView } from '../api/types'
import { byPressed, moveAttendance } from '../lib/attendance'
import { invalidateAssignment, invalidateEvent } from '../lib/invalidate'
import { confirm, toast } from '../store/feedback'
import { CLOSE_RSVP_DONE } from '../lib/copy'
import { dateParts, fmtDeadline, fmtTime } from '../lib/format'
import { hasEnded } from '../lib/event-time'
import { L, isEn, people } from '../lib/i18n'
import { CourtLines } from '../components/court-lines'
import { eventShareText, eventShareUrl, sharesNames } from '../lib/event-share'
import { useMe } from '../lib/me'
import { Alert, Badge, Button, Card, LoadError, Spinner } from '../components/ui'
import { BottomAction, Content, Screen, TopBar } from '../components/layout'
import { PickedCheck, Tick } from '../components/motion'
import { EventTactics } from '../components/tactics'
import { AdoptedNotes, AdoptedSection, MyTeamCard } from '../components/adopted'
import { AttendeeRow, ResultCard, SurveyProgressCard } from '../components/event-cards'
import { GuestSheet } from '../components/event-guests'

/**
 * 끝난 일정의 "경기 전 안내" — 배정 설명(AI) · 단체방에 팀 구성 보내기(매니저) · 추천 전술을 한 줄로 접어 둔다.
 * 경기 전에 보는 것들인데 끝난 일정을 열 때마다 AI 호출 세 번과 전술 추천이 나가고 화면이 휴대폰 세 장 반 길이였다.
 * 펼칠 때만 그려서 요청도 그때 나간다
 */
function PreGameNotes({ event }: { event: EventView }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="space-y-3">
      <button onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 text-left" aria-expanded={open}>
        <span className="text-sm font-semibold text-ink">{L('경기 전 안내', 'Pre-game notes')} <span className="font-normal text-muted">{L('배정 설명 · 추천 전술', 'squad notes · plays')}</span></span>
        <span className="text-xs text-faint">{open ? L('접기 ▴', 'Hide ▴') : L('펼치기 ▾', 'Show ▾')}</span>
      </button>
      {open && <><AdoptedNotes event={event} /><EventTactics event={event} /></>}
    </section>
  )
}

/* ---------- S-10 + S-11 일정 상세 ---------- */
export function EventDetailPage() {
  const { eventId } = useParams()
  const id = Number(eventId)
  const nav = useNavigate()
  const qc = useQueryClient()
  const ev = useQuery({ queryKey: ['events', id], queryFn: () => eventsApi.get(id) })
  const att = useQuery({ queryKey: ['events', id, 'attendances'], queryFn: () => eventsApi.attendances(id) })
  const me = useMe()
  const [sheet, setSheet] = useState<'new' | AttendanceView | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ ABSENT: true })
  const [showAtt, setShowAtt] = useState(false)
  // 매니저의 참석자 정렬 — 이름순(서버가 준 순서) 또는 참석을 누른 순. 누른 시각은 서버가 매니저에게만 준다
  const [order, setOrder] = useState<'name' | 'pressed'>('name')
  // 화면 반응 (docs/11 규칙 11) — 방금 내가 누른 응답(그쪽 버튼이 튄다)과, 방금 매니저가 참석을 바꾼 사람(그 줄이 잠깐 밝아진다)
  const [picked, setPicked] = useState<'ATTEND' | 'ABSENT' | null>(null)
  const [flash, setFlash] = useState<number | null>(null)
  // 확정한 일정이면 불참 처리 · 게스트 취소로 팀이 바뀌므로 전술 추천 · AI 도 다시 받는다
  const refresh = () => (ev.data?.adopted_candidate_id ? invalidateAssignment : invalidateEvent)(qc, id, ev.data?.team_id)
  const attRef = useRef<HTMLElement>(null)

  // 참석 응답은 누르는 즉시 바뀐 것처럼 보여 준다 (체육관 통신이 느려도). 실패하면 원래대로 돌린다
  const rsvpKey = ['rsvp', id]
  const respond = useMutation({
    mutationKey: rsvpKey,
    mutationFn: (status: 'ATTEND' | 'ABSENT') => eventsApi.respond(id, status),
    scope: { id: `rsvp-${id}` },  // 연달아 눌러도 순서대로 보낸다
    onMutate: async (status) => {
      setMsg(null)
      await qc.cancelQueries({ queryKey: ['events', id], exact: true })
      const prev = qc.getQueryData<EventView>(['events', id])
      if (prev) {
        // 정원이 찼으면 참석이 대기가 된다 — 이미 대기 중이면 그대로 (정확한 순번은 서버 응답으로)
        const was = prev.my_attendance
        const full = prev.capacity !== null && prev.attend_count >= prev.capacity && was !== 'ATTEND'
        const next = status === 'ATTEND' && (was === 'WAITLIST' || full) ? 'WAITLIST' : status
        const delta = (next === 'ATTEND' ? 1 : 0) - (was === 'ATTEND' ? 1 : 0)
        qc.setQueryData<EventView>(['events', id], { ...prev, my_attendance: next, attend_count: prev.attend_count + delta })
      }
      return { prev }
    },
    onError: (e, _status, ctx) => {
      if (ctx?.prev) qc.setQueryData(['events', id], ctx.prev)
      setPicked(null)
      toast(errMsg(e, L('응답하지 못했어요.', "Couldn't send your reply.")), 'error')
    },
    // 연달아 누르면 아직 보낼 응답이 남아 있다(자기 자신도 센다) — 마지막 것만 다시 받아 화면이 번갈아 깜빡이지 않게
    onSettled: () => { if (qc.isMutating({ mutationKey: rsvpKey }) <= 1) refresh() },
  })
  const closeRsvp = useMutation({
    mutationFn: () => eventsApi.closeRsvp(id),
    onSuccess: () => { refresh(); toast(CLOSE_RSVP_DONE, 'info', { label: L('되돌리기', 'Undo'), run: () => reopenRsvp.mutate() }) },
    onError: (e) => toast(errMsg(e, L('마감하지 못했어요.', "Couldn't close responses.")), 'error'),
  })
  const reopenRsvp = useMutation({
    mutationFn: () => eventsApi.reopenRsvp(id),
    onSuccess: () => { toast(L('응답을 다시 받아요. 팀원이 참석을 바꿀 수 있어요.', 'Responses are open again. Members can change their reply.')); refresh() },
    onError: (e) => toast(errMsg(e, L('응답을 다시 열지 못했어요.', "Couldn't reopen responses.")), 'error'),
  })
  const removeGuest = useMutation({
    mutationFn: (pid: number) => eventsApi.removeGuest(id, pid),
    onSuccess: refresh,
    onError: (e) => toast(errMsg(e, L('참석을 취소하지 못했어요.', "Couldn't remove the guest.")), 'error'),
  })
  // 매니저의 참석 처리 · 불참 처리 — 누르는 즉시 그 사람을 옮겨 보이고, 저장되면 무엇을 했는지 알리면서 되돌릴 길을 준다.
  // 불참 묶음은 접혀 있어서, 알림이 없으면 누른 사람이 그냥 사라진 것처럼 보였다
  const attKey = ['events', id, 'attendances']
  const setAtt = useMutation({
    mutationFn: ({ pid, status }: { pid: number; status: 'ATTEND' | 'ABSENT'; undo?: boolean }) => eventsApi.setAttendance(id, pid, status),
    onMutate: async ({ pid, status }) => {
      await qc.cancelQueries({ queryKey: attKey, exact: true })
      const prev = qc.getQueryData<AttendanceList>(attKey)
      const row = prev?.items.find((i) => i.player.id === pid)
      if (prev) qc.setQueryData<AttendanceList>(attKey, moveAttendance(prev, pid, status))
      setFlash(pid)
      return { prev, was: row?.status, name: row?.player.display_name }
    },
    onSuccess: (_r, { pid, status, undo }, ctx) => {
      refresh()
      if (!ctx.name) return
      const to = status === 'ATTEND' ? L('참석', 'going') : L('불참', 'not going')
      if (undo) return toast(L(`${ctx.name}님을 ${to}으로 되돌렸어요.`, `Changed ${ctx.name} back to ${to}.`))
      // 미응답 · 대기로는 되돌릴 수 없다 (서버가 받는 값은 참석 · 불참뿐) — 그때는 알리기만 한다
      const was = ctx.was === 'ATTEND' || ctx.was === 'ABSENT' ? ctx.was : null
      toast(L(`${ctx.name}님을 ${to}으로 바꿨어요.`, `Marked ${ctx.name} as ${to}.`), 'info', was ? { label: L('되돌리기', 'Undo'), run: () => setAtt.mutate({ pid, status: was, undo: true }) } : undefined)
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(attKey, ctx.prev)
      setFlash(null)
      toast(errMsg(e, L('참석 상태를 바꾸지 못했어요.', "Couldn't change attendance.")), 'error')
    },
  })
  // 마감 뒤 남은 미응답을 한 번에 불참으로 — 되돌릴 수 있어(한 명씩 참석 처리) 묻지 않는다
  const pendingToAbsent = useMutation({
    mutationFn: async (pids: number[]) => { for (const pid of pids) await eventsApi.setAttendance(id, pid, 'ABSENT') },
    onSuccess: (_r, pids) => { toast(L(`미응답 ${pids.length}명을 불참으로 바꿨어요.`, `Marked ${people(pids.length)} with no reply as not going.`)); refresh() },
    onError: (e) => { toast(errMsg(e, L('불참으로 바꾸지 못했어요.', "Couldn't mark them as not going.")), 'error'); refresh() },
  })

  if (ev.isLoading) return <Screen><TopBar title={L('일정', 'Event')} back="/" /><Spinner page /></Screen>
  if (!ev.data) return <Screen><TopBar title={L('일정', 'Event')} back="/" /><Content><LoadError message={errMsg(ev.error, L('일정을 불러오지 못했어요.', "Couldn't load the event."))} onRetry={() => ev.refetch()} retrying={ev.isFetching} /></Content></Screen>
  const e = ev.data
  const when = dateParts(e.event_date)
  const isManager = e.my_role === 'MANAGER'
  // 기록원은 팀 배정이 확정된 일정의 경기 기록만 넣는다 (그 밖에는 서버가 403). 이 화면의 나머지는 일반 팀원과 같다
  const canRecord = isManager || (e.my_role === 'RECORDER' && !!e.adopted_candidate_id)
  const past = e.survey_open || e.status === 'DONE'  // 종료 시각이 지났거나 기록까지 끝난 회차
  const started = e.status !== 'CANCELED' && new Date(`${e.event_date}T${e.start_time ?? '00:00:00'}`) <= new Date()  // 시작 시각 이후에만 쿼터 기록
  // 종료 시각이 지났다 — 배정 설명 · 추천 전술 같은 경기 전 안내를 접어 둔다. `past` 와 다르다: 경기 중에 쿼터를 기록하면
  // past 는 바로 true 가 되지만, 그때는 쉬는 시간에 전술을 봐야 하므로 펼쳐 둔다
  const ended = hasEnded(e)
  const s = att.data?.summary
  const groups = { ATTEND: [] as AttendanceView[], WAITLIST: [] as AttendanceView[], PENDING: [] as AttendanceView[], ABSENT: [] as AttendanceView[] }
  att.data?.items.forEach((i) => groups[i.status].push(i))
  // 누른 순은 가겠다고 누른 두 묶음(참석 · 대기)에만 — 미응답은 누른 적이 없고, 불참은 순서를 따질 일이 없다
  const pressedOrder = isManager && order === 'pressed'
  if (pressedOrder) { groups.ATTEND = byPressed(groups.ATTEND); groups.WAITLIST = byPressed(groups.WAITLIST) }
  const canOrder = isManager && groups.ATTEND.length + groups.WAITLIST.length > 0
  const surveyBlock = isManager && e.survey_open && e.status !== 'CANCELED' && <SurveyProgressCard eventId={id} responded={e.survey_responded} total={e.survey_total} onMsg={setMsg} />
  const attend = s?.attend ?? e.attend_count
  // 종료 시각이 지나도 경기 기록 전이면 팀을 나눌 수 있다 — 종이로 나누고 다음 날 기록하는 경우 (서버도 허용, docs/09 2-5)
  const canAssign = e.status !== 'CANCELED' && !e.adopted_candidate_id && e.quarter_count === 0
  // 미리 마감한 응답 다시 받기 — 팀 확정 전 · 기록 전 · 마감 시각 전만 (docs/09 2-2)
  const deadlinePassed = !!e.rsvp_deadline && new Date(e.rsvp_deadline) <= new Date()
  const canReopen = isManager && e.status === 'CLOSED' && !e.adopted_candidate_id && e.quarter_count === 0
  // 게스트 추가: 팀원은 응답을 받는 동안만, 매니저는 마감 · 확정 뒤에도 경기 기록 전까지 (확정 뒤 참석 변경은 매니저만 — docs/09)
  const canInvite = e.status !== 'CANCELED' && (isManager ? e.quarter_count === 0 : e.rsvp_open && !past)
  // 일정 알리기 (docs/10 F-1) — 매니저가 응답을 받는 동안 단톡방에 보낸다. 문구는 이 화면이 받은 값으로 만든다 (이름은 팀원만: 게스트는 응답할 일이 없다)
  const memberRows = (att.data?.items ?? []).filter((i) => i.player.kind === 'MEMBER')
  const pendingNames = memberRows.filter((i) => i.status === 'PENDING').map((i) => i.player.display_name)
  const announceText = eventShareText(e, { attend, responded: memberRows.length - pendingNames.length, pending: pendingNames })
  const canAnnounce = isManager && e.rsvp_open && !past
  const announce = async () => announceShare(await shareText(announceText, eventShareUrl(id)))
  const openAttendance = () => { setShowAtt(true); requestAnimationFrame(() => attRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })) }
  // 매니저 · 기록원의 다음 할 일 하나 — 화면 아래에 고정한다 (경기 기록이 있으면 보기 · 고치기, 팀을 나누기 전이면 팀 나누기(매니저만), 시작했으면 기록)
  const toQuarters = () => nav(`/events/${id}/quarters`)
  const action = !canRecord || e.status === 'CANCELED' ? null
    : e.quarter_count > 0 ? { label: L('경기 기록 보기 · 수정', 'View or edit game record'), go: toQuarters, off: false }
    : isManager && canAssign ? { label: L('팀 배정하기', 'Split squads'), go: () => nav(`/events/${id}/assign`), off: attend < 10 }
    : started ? { label: L('경기 기록하기', 'Record scores'), go: toQuarters, off: false }
    : null
  // 경기 결과 — 기록이 있으면 모두에게 점수를, 매니저에게는 "결과 보내기" 도
  const quarterBlock = e.quarter_count > 0 && <ResultCard event={e} onOpen={toQuarters} />

  // 참석 응답 · 요약 · 참석자 목록 (S-10 · S-11). 배정이 확정되면 매니저에게만, 접어서 보여 준다
  const attendanceBlock = (
    <>
        {/* RSVP 토글 (S-10) */}
        <div data-tutorial="FIRST_RSVP"><Card>
          <p className="mb-2 text-sm font-bold text-ink">{past ? L('참석 응답', 'Your reply') : e.rsvp_open ? L('이번 일정, 참석하시나요?', 'Are you going to this event?') : L('참석 응답', 'Your reply')}</p>
          <div className="grid grid-cols-2 gap-2">
            {(['ATTEND', 'ABSENT'] as const).map((st) => {
              const waiting = st === 'ATTEND' && e.my_attendance === 'WAITLIST'
              const on = e.my_attendance === st || waiting
              return (
                <button
                  key={st}
                  disabled={!e.rsvp_open}
                  aria-pressed={on}
                  onClick={() => { if (!on) { setPicked(st); respond.mutate(st) } }}
                  className={`min-h-12 rounded-xl border-2 text-[15px] font-bold transition disabled:cursor-not-allowed ${on && picked === st ? 'rsvp-pop ' : ''}${
                    // 마감 뒤에도 내가 고른 쪽은 진하게 — 흐리게 하면 무엇을 골랐는지 안 보였다
                    on ? (st === 'ATTEND' ? 'border-brand bg-brand text-on-brand' : 'border-inverse bg-inverse text-on-inverse') : 'border-line bg-surface text-muted disabled:opacity-50'
                  }`}
                >
                  {/* 고른 쪽에는 체크 — 색만으로 알리지 않는다. 대기는 참석이 된 것이 아니라 붙이지 않는다 */}
                  {on && !waiting && <PickedCheck fresh={picked === st} />}
                  {waiting ? L(`대기${e.my_waitlist_no ? ` ${e.my_waitlist_no}번` : ''}`, `Waitlist${e.my_waitlist_no ? ` #${e.my_waitlist_no}` : ''}`) : st === 'ATTEND' ? L('참석', 'Going') : L('불참', 'Not going')}
                </button>
              )
            })}
          </div>
          {e.my_attendance === 'WAITLIST' ? (
            <p className="mt-2 text-xs text-muted">{L('정원이 차서 대기 중이에요. 빠지는 사람이 생기면 먼저 대기한 순서로 참석이 돼요.', "This event is full, so you're on the waitlist. When someone drops out, the waitlist moves up in order.")}</p>
          ) : e.rsvp_open && e.capacity !== null && e.attend_count >= e.capacity && e.my_attendance !== 'ATTEND' && (
            <p className="mt-2 text-xs text-muted">{L(`정원 ${e.capacity}명이 찼어요. 참석을 누르면 대기로 들어가요.`, `All ${e.capacity} spots are taken. Tap Going to join the waitlist.`)}</p>
          )}
          {isManager && e.rsvp_open && (
            <div className="mt-1 flex justify-end">
              <button
                onClick={() => closeRsvp.mutate()}
                disabled={closeRsvp.isPending}
                className="-mr-2 min-h-11 px-2 text-xs font-semibold text-brand-ink disabled:opacity-50"
              >
                {L('응답 미리 마감하기', 'Close responses early')}
              </button>
            </div>
          )}
          {!e.rsvp_open && (
            <p className="mt-2 text-xs text-muted">
              {past ? L('응답 기한이 지난 일정이에요.', 'The response deadline has passed.')
                : isManager ? L('응답이 마감됐어요. 매니저는 아래에서 참석을 바꾸거나 게스트를 추가할 수 있어요.', 'Responses are closed. As a manager, you can change attendance or add guests below.')
                : L('응답이 마감됐어요. 참석을 바꾸거나 게스트를 부르려면 매니저에게 알려 주세요.', 'Responses are closed. To change your reply or bring a guest, tell a manager.')}
            </p>
          )}
          {canReopen && !past && (
            deadlinePassed ? (
              <p className="mt-1 text-xs text-muted">{L('응답을 다시 받으려면 일정 수정에서 응답 마감을 늦춰 주세요.', 'To reopen responses, move the response deadline later in Edit event.')}</p>
            ) : (
              <div className="mt-1 flex justify-end">
                <button
                  onClick={() => reopenRsvp.mutate()} disabled={reopenRsvp.isPending}
                  className="-mr-2 min-h-11 px-2 text-xs font-semibold text-brand-ink disabled:opacity-50"
                >
                  {L('응답 다시 받기', 'Reopen responses')}
                </button>
              </div>
            )
          )}
          {canInvite && (
            <button onClick={() => setSheet('new')} className="mt-3 flex min-h-11 w-full items-center justify-between rounded-xl bg-brand-soft px-4 py-3 text-sm font-semibold text-brand-ink">
              {L('+ 게스트 추가', '+ Add guest')} <span>→</span>
            </button>
          )}
        </Card></div>

        {/* 설문보다 가입 · 응답을 먼저 하게 됐으므로(docs/10 F-3) 응답하는 자리에서 한 번 권한다 — 막지 않는다. 끝난 일정에는 띄우지 않는다 */}
        {me.data && !me.data.onboarding_completed && !past && e.status !== 'CANCELED' && (
          <Link to="/survey" className="flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-brand-line bg-brand-soft px-4 py-3 text-sm font-semibold text-brand-ink">
            <span>{L('실력 설문을 하면 팀을 더 고르게 나눠요', 'Take the skill survey for more even squads')}<br /><span className="text-xs font-normal">{L('2분이면 끝나요. 안 하면 팀 평균으로 계산해요.', 'It takes 2 minutes. If you skip it, we use the team average.')}</span></span>
            <span aria-hidden>→</span>
          </Link>
        )}

        {/* 요약 (S-11) */}
        {s && (
          <Card>
            <div className="grid grid-cols-3 text-center">
              {[[L('참석', 'Going'), s.attend, 'text-brand-ink'], [L('미응답', 'No reply'), s.pending, 'text-muted'], [L('불참', 'Not going'), s.absent, 'text-faint']].map(([k, v, c]) => (
                <div key={String(k)}><p className={`font-display text-3xl font-bold leading-none ${c}`}><Tick value={v} /></p><p className="text-[11px] text-muted">{k}</p></div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {POSITIONS.map((p) => (
                <span key={p} className={`rounded-md px-2 py-0.5 text-xs font-semibold ${s.position_counts[p] ? 'bg-info-soft text-ink-2' : 'bg-sunken text-faint'}`}>{p} {s.position_counts[p]}</span>
              ))}
            </div>
            {isManager && s.warnings.map((w) => <p key={w} className="mt-2 text-xs text-warn-ink">{L('주의 · ', 'Note · ')}{w}</p>)}
            {canAnnounce && (
              <div className="mt-3 border-t border-line pt-3">
                <Button variant="secondary" full className="text-sm" onClick={announce}>{L('카카오톡으로 일정 알리기', 'Send event via KakaoTalk')}</Button>
                {/* 무엇이 나가는지 미리 알린다 — 이름이 실리는 줄 모르고 보내지 않게 */}
                <p className="mt-1.5 text-center text-xs text-muted">
                  {sharesNames(announceText) ? L(`아직 응답 안 한 ${pendingNames.length}명의 이름도 함께 보내요.`, `Also sends the names of the ${pendingNames.length} with no reply yet.`) : L('날짜 · 장소 · 응답 현황과 일정 주소를 보내요.', 'Sends the date, venue, reply count and event link.')}
                </p>
              </div>
            )}
          </Card>
        )}

        {/* 시작했지만 팀을 나누지 않은 날 — 아래 고정 버튼은 팀 배정이라, 배정 없이 기록할 길을 따로 둔다 */}
        {isManager && canAssign && started && (
          <button onClick={toQuarters} className="min-h-11 w-full text-sm font-semibold text-ink-2 underline underline-offset-2">{L('팀 배정 없이 경기 기록하기', 'Record scores without splitting squads')}</button>
        )}

        {canOrder && (
          // 보이는 칩은 작게, 누르는 칸은 44px (팀원 관리의 정렬 칩과 같은 모양). 아래 묶음 제목과 붙어 보이게 간격을 당긴다
          <div role="group" aria-label={L('참석자 정렬', 'Sort attendees')} className="-mb-3 flex justify-end">
            {([['name', L('이름순', 'By name')], ['pressed', L('누른 순', 'By reply order')]] as const).map(([k, l]) => (
              <button key={k} type="button" onClick={() => setOrder(k)} aria-pressed={order === k} className="flex min-h-11 items-center px-0.5">
                <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${order === k ? 'bg-inverse text-on-inverse' : 'bg-sunken text-muted'}`}>{l}</span>
              </button>
            ))}
          </div>
        )}

        {att.isLoading ? <Spinner /> : (
          (['ATTEND', 'WAITLIST', 'PENDING', 'ABSENT'] as const).map((st) => groups[st].length > 0 && (
            <section key={st}>
              <div className="mb-1 flex items-center gap-1">
                <button onClick={() => setCollapsed((c) => ({ ...c, [st]: !c[st] }))} aria-expanded={!collapsed[st]} className="flex min-h-11 min-w-0 flex-1 items-center justify-between px-1">
                  <span className="text-sm font-bold tracking-wide text-muted">{{ ATTEND: L('참석', 'Going'), WAITLIST: L('대기 (먼저 온 순)', 'Waitlist (in order)'), PENDING: L('미응답', 'No reply'), ABSENT: L('불참', 'Not going') }[st]} {groups[st].length}</span>
                  <span className="text-xs text-faint">{collapsed[st] ? L('펼치기 ▾', 'Show ▾') : L('접기 ▴', 'Hide ▴')}</span>
                </button>
                {st === 'PENDING' && isManager && !e.rsvp_open && e.status !== 'CANCELED' && (
                  <button
                    onClick={() => pendingToAbsent.mutate(groups.PENDING.map((a) => a.player.id))} disabled={pendingToAbsent.isPending}
                    className="min-h-11 shrink-0 rounded-lg px-2 text-xs font-semibold text-ink-2 underline underline-offset-2 disabled:opacity-50"
                  >
                    {L('모두 불참으로', 'Mark all as not going')}
                  </button>
                )}
              </div>
              {/* 묶음마다 카드 하나에 사람을 줄로 담는다 — 한 사람이 카드 하나(64px + 사이 8px)일 때는 16명이면 두 화면이 넘었다 (U-E) */}
              <ul className={`divide-y divide-line rounded-2xl border border-line bg-surface ${collapsed[st] ? 'hidden' : ''}`}>
                {groups[st].map((a, i) => (
                  <AttendeeRow
                    key={a.player.id}
                    a={a}
                    pressedNo={pressedOrder && (st === 'ATTEND' || st === 'WAITLIST') ? i + 1 : undefined}
                    isMe={a.player.id === att.data?.my_player_id}
                    onEdit={() => setSheet(a)}
                    // 응답 마감 · 확정 뒤 게스트 참석 취소는 매니저만 (서버도 422 로 막는다) — 확정한 팀이 매니저 모르게 바뀌지 않게
                    onRemove={!isManager && !e.rsvp_open ? undefined : async () => { if (await confirm({ title: L(`${a.player.display_name}님의 참석을 취소할까요?`, `Remove ${a.player.display_name} from this event?`), body: L('게스트 기록은 남아서 다음에 다시 불러올 수 있어요.', "The guest's record is kept, so you can add them again next time."), confirmLabel: L('참석 취소', 'Remove'), danger: true })) removeGuest.mutate(a.player.id) }}
                    onSetStatus={isManager && a.player.kind === 'MEMBER' ? (status) => setAtt.mutate({ pid: a.player.id, status }) : undefined}
                    flash={flash === a.player.id}
                    onFlashEnd={() => setFlash(null)}
                    showGrade={isManager}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
    </>
  )

  return (
    <Screen>
      {/* 머리에는 "수정"만 둔다 — "삭제"는 수정 화면 맨 아래의 "일정 삭제"로 옮겼다. 같은 무게로 나란히 있어 잘못 누르기 쉬웠다 (U-G) */}
      {/* 날짜는 아래 머리가 크게 보여 주므로, 제목이 없는 일정의 상단 바에는 날짜를 또 적지 않는다 */}
      <TopBar tone="navy" title={e.title ?? L('일정', 'Event')} back={`/teams/${e.team_id}`} right={isManager && e.status !== 'CANCELED' && (
        <span className="-mr-1 flex text-sm">
          <button className="min-h-11 min-w-11 px-2 font-semibold text-court-300" onClick={() => nav(`/events/${id}/edit`)}>{L('수정', 'Edit')}</button>
        </span>
      )} />
      {/* 머리(히어로) — 날짜와 참석 인원을 숫자체로 크게 (docs/11 규칙 2 · 3). 스크린리더에는 한글 날짜를 읽어 준다 */}
      <div className="relative overflow-hidden bg-bar px-4 pb-5 text-bar-ink">
        <CourtLines className="-right-16 -top-8 w-56" />
        <p className="relative flex items-baseline gap-2 font-display font-bold leading-none">
          <span aria-hidden className="text-[44px]">{when.md}</span>
          <span aria-hidden className="text-2xl font-semibold tracking-[0.1em] text-bar-accent">{when.dow}</span>
          <span className="sr-only">{when.ko}</span>
        </p>
        {fmtTime(e) && <p className="relative mt-1.5 font-display text-2xl font-semibold leading-none tracking-[0.02em]">{fmtTime(e)}</p>}
        <p className="relative mt-2 text-sm text-bar-sub">{e.venue ?? L('장소 미정', 'Venue not set')}{e.memo ? ` · ${e.memo}` : ''}</p>
        <div className="relative mt-3 flex items-center gap-3 text-sm">
          <Badge tone={e.rsvp_open ? 'success' : 'neutral'}>{{ OPEN: past ? L('종료', 'Ended') : e.rsvp_open ? L('응답 받는 중', 'Responses open') : L('응답 마감', 'Responses closed'), CLOSED: past ? L('종료', 'Ended') : L('응답 마감', 'Responses closed'), DONE: L('기록 완료', 'Scores recorded'), CANCELED: L('취소됨', 'Canceled') }[e.status]}</Badge>
          <span className="flex items-baseline gap-1 text-bar-sub">
            {/* 영어는 말의 순서가 달라("12/16 going") 통째로 가른다 — 한국어 쪽은 그대로 */}
            {isEn
              ? <><Tick value={e.attend_count} className="font-display text-[22px] font-bold leading-none text-bar-ink" />{e.capacity !== null && <span className="font-display text-base font-semibold text-bar-sub">/{e.capacity}</span>} going</>
              : <>참석 <Tick value={e.attend_count} className="font-display text-[22px] font-bold leading-none text-bar-ink" />{e.capacity !== null && <span className="font-display text-base font-semibold text-bar-sub">/{e.capacity}</span>}명</>}
            {e.waitlist_count > 0 && <span>{L(` · 대기 ${e.waitlist_count}`, ` · ${e.waitlist_count} on waitlist`)}</span>}
          </span>
          {e.rsvp_deadline && <span className="ml-auto text-xs text-bar-sub">{L('마감', 'Deadline')} {fmtDeadline(e.rsvp_deadline)}</span>}
        </div>
      </div>

      <Content>
        {msg && <Alert>{msg}</Alert>}

        {/* 내 팀이 이 화면의 주인공 — 머리 바로 아래, 배정 설명 · 명단보다 먼저 */}
        {e.adopted_candidate_id && <MyTeamCard eventId={id} />}
        {quarterBlock}

        {/* 끝난 일정의 매니저 도구는 그다음: 경기 후 투표 독려 (경기 기록은 아래 고정 버튼) */}
        {isManager && past && surveyBlock}

        {e.adopted_candidate_id ? (
          <>
            {/* 배정이 확정되면 이 화면이 곧 배정 결과다 — 팀 배정(설명 포함) → 이 팀에 맞는 전술 */}
            <AdoptedSection event={e} notes={!ended} />
            {isManager && e.status !== 'CANCELED' && (
              e.quarter_count > 0 ? (
                // 경기 기록이 붙은 배정은 바꿀 수 없다 (서버 422 ASSIGNMENT_LOCKED). 늦게 온 사람은 경기 기록 화면의 명단에 넣는다
                <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted">{L('경기 기록이 있는 일정은 팀을 수정하거나 다시 나눌 수 없어요. 늦게 온 사람은 경기 기록 화면에서 명단에 추가해 주세요.', "Once an event has a game record, you can't edit or redo the squads. Add latecomers on the game record screen.")}</p>
              ) : (
                // 확정 뒤 참석 변경은 매니저만. 더한 사람은 위 "아직 팀이 없는 사람" 에 뜨고, 불참으로 바꾸면 팀에서 빠진다
                <Card className="space-y-2">
                  <div>
                    <p className="text-sm font-bold text-ink">{L('참석이 바뀌었나요?', 'Did attendance change?')}</p>
                    <p className="text-xs text-muted">{L('새로 온 사람을 더하면 위에 "아직 팀이 없는 사람"으로 떠요. 불참으로 바꾸면 팀에서 빠져요.', 'People you add appear above under "Not in a squad yet". Marking someone as not going takes them out of their squad.')}</p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="secondary" className="text-sm" onClick={() => setSheet('new')}>{L('+ 게스트 추가', '+ Add guest')}</Button>
                    <Button variant="secondary" className="text-sm" onClick={openAttendance}>{L('팀원 참석 바꾸기', 'Change member attendance')}</Button>
                  </div>
                  <Button variant="link" full className="text-sm" onClick={() => nav(`/events/${id}/assign`)}>{L('팀 다시 배정하기', 'Redo squad split')} <span className="font-normal text-muted">{L('· 전원 다시 섞기', '· reshuffle everyone')}</span></Button>
                </Card>
              )
            )}
            {ended ? <PreGameNotes event={e} /> : <EventTactics event={e} />}
            {!(isManager && past) && surveyBlock}
            {/* 참석 현황은 매니저만 — 팀원에게는 누가 불참했는지 보여 줄 필요가 없다 */}
            {isManager && (
              <section ref={attRef} className="scroll-mt-16 space-y-3">
                <button onClick={() => setShowAtt(!showAtt)} className="flex w-full items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 text-left" aria-expanded={showAtt}>
                  <span className="text-sm font-semibold text-ink">{L('참석 현황 · 관리', 'Manage attendance')} <span className="font-normal text-muted">{L(`참석 ${e.attend_count}명`, `${e.attend_count} going`)}</span></span>
                  <span className="text-xs text-faint">{showAtt ? L('접기 ▴', 'Hide ▴') : L('펼치기 ▾', 'Show ▾')}</span>
                </button>
                {showAtt && attendanceBlock}
              </section>
            )}
          </>
        ) : (
          <>
            {attendanceBlock}
            {/* 경기 후 투표 진입은 홈 머리의 LAST GAME 줄과 팀 화면의 일정 배너에서만 (사용자 결정). 여기서는 매니저 독려 카드만 */}
            {!(isManager && past) && surveyBlock}
          </>
        )}
      </Content>

      {action && (
        <BottomAction>
          {action.off && <p className="mb-2 text-center text-xs text-muted">{L(`참석 10명부터 팀을 배정할 수 있어요 · 지금 ${attend}명`, `You need at least 10 going to split squads · ${attend} now`)}</p>}
          <Button full disabled={action.off} onClick={action.go}>{action.label}</Button>
        </BottomAction>
      )}

      {sheet && (
        <GuestSheet
          eventId={id}
          editing={sheet === 'new' ? null : sheet}
          onClose={() => setSheet(null)}
          onDone={() => { setSheet(null); refresh() }}
          showGrade={isManager}
          memberNames={(att.data?.items ?? []).filter((a) => a.player.kind === 'MEMBER').map((a) => a.player.display_name)}
        />
      )}
    </Screen>
  )
}
