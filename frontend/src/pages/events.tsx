/**
 * S-09 일정 등록 · S-10 일정 상세/RSVP · S-11 참석자 현황·게스트 등록 (F4, F13, guest-feature-spec 6절).
 * 게스트 등록 바텀시트는 플레이어(S-10)와 매니저(S-11)가 같은 컴포넌트를 쓴다.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { errorMessage as errMsg } from '../api/client'
import { eventsApi } from '../api/events'
import { peerApi } from '../api/peer'
import { quartersApi } from '../api/quarters'
import { scoreTone } from '../lib/quarter-draft'
import { announceShare, shareText } from '../lib/kakao'
import { POSITIONS, localISODate, type AttendanceView, type EventCreateInput, type EventGuestInput, type EventGuestUpdate, type EventUpdateInput, type EventView, type GuestSuggestion, type PlayerCard, type Position } from '../api/types'
import { invalidateAssignment, invalidateEvent } from '../lib/invalidate'
import { confirm, toast } from '../store/feedback'
import { CLOSE_RSVP_DONE } from '../lib/copy'
import { dateParts, fmtDeadline, fmtEvent, fmtTime } from '../lib/format'
import { CourtLines } from '../components/court-lines'
import { eventShareText, eventShareUrl, resultShareText, sharesNames } from '../lib/event-share'
import { useMe } from '../lib/me'
import { Alert, Avatar, Badge, Button, Card, Field, GradeDot, LoadError, Sheet, Spinner } from '../components/ui'
import { BottomAction, Content, Screen, TopBar, useFinish, useGoBack } from '../components/layout'
import { EventTactics } from '../components/tactics'
import { AdoptedSection, MyTeamCard } from '../components/adopted'
import { useDebounced } from '../lib/typewriter'
import { addMinutes, endsNextDay, spanMinutes, weeksUntilUpcoming } from '../lib/event-time'



/* ---------- S-09 일정 등록 ---------- */

const DEFAULT_DURATION_MIN = 120

const EMPTY_EVENT = { title: '', event_date: '', start_time: '20:00', end_time: '22:00', venue: '', rsvp_date: '', rsvp_time: '', memo: '', capacity: '' }

export function EventCreatePage() {
  const { teamId, eventId } = useParams()
  const editId = eventId ? Number(eventId) : null  // /events/:eventId/edit — 같은 폼을 수정에 쓴다
  // 고치기 폼은 늘 서버에서 새로 받아 채운다 — 기기에 남긴 옛 값으로 채우면 저장할 때 다른 매니저의 수정을 덮어쓴다
  const existing = useQuery({ queryKey: ['events', editId], queryFn: () => eventsApi.get(editId!), enabled: editId !== null, refetchOnMount: 'always' })
  const id = editId !== null ? (existing.data?.team_id ?? 0) : Number(teamId)
  const nav = useNavigate()
  const finish = useFinish()
  const qc = useQueryClient()
  const [f, setF] = useState(EMPTY_EVENT)
  const [prefilled, setPrefilled] = useState(false)
  // 매주 같은 일정을 한 번에 — 팀원이 미리 응답할 수 있고 매니저의 매주 일이 하나 준다 (docs/10 F-5). 등록할 때만
  const [weeks, setWeeks] = useState(1)
  // 시작 시각을 바꾸면 종료도 같은 간격만큼 따라온다. 기본 2시간이고, 종료를 직접 고치거나 지난 일정을 채우면
  // 그 길이를 기억해 이후 시작 변경에도 유지한다 (3시간짜리 모임이 2시간으로 줄어들지 않게)
  const [durationMin, setDurationMin] = useState(DEFAULT_DURATION_MIN)
  useEffect(() => {
    if (!existing.data || existing.isFetching || prefilled) return
    const e = existing.data
    const dl = e.rsvp_deadline ? new Date(e.rsvp_deadline) : null
    const pad = (n: number) => String(n).padStart(2, '0')
    setF({
      title: e.title ?? '', event_date: e.event_date, start_time: e.start_time?.slice(0, 5) ?? '', end_time: e.end_time?.slice(0, 5) ?? '',
      venue: e.venue ?? '', rsvp_date: dl ? localISODate(dl) : '', rsvp_time: dl ? `${pad(dl.getHours())}:${pad(dl.getMinutes())}` : '', memo: e.memo ?? '',
      capacity: e.capacity ? String(e.capacity) : '',
    })
    const span = spanMinutes(e.start_time?.slice(0, 5) ?? '', e.end_time?.slice(0, 5) ?? '')
    if (span !== null) setDurationMin(span)  // 고치는 일정의 길이를 기억한다 (자정을 넘는 일정도)
    setPrefilled(true)
  }, [existing.data, existing.isFetching, prefilled])
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((prev) => ({ ...prev, [k]: e.target.value }))
  const setStart = (e: { target: { value: string } }) => {
    const v = e.target.value
    setF((prev) => ({ ...prev, start_time: v, end_time: v ? addMinutes(v, durationMin) : prev.end_time }))
  }
  const setEnd = (e: { target: { value: string } }) => {
    const v = e.target.value
    const gap = spanMinutes(f.start_time, v)
    if (gap !== null) setDurationMin(gap)
    setF((prev) => ({ ...prev, end_time: v }))
  }
  // 마감 날짜만 고르면 시각은 밤 10시로 채워 둔다 (비워 두면 마감이 안 걸린다)
  const setRsvpDate = (e: { target: { value: string } }) => {
    const v = e.target.value
    setF((prev) => ({ ...prev, rsvp_date: v, rsvp_time: v && !prev.rsvp_time ? '22:00' : prev.rsvp_time }))
  }

  // 지난 일정 불러오기: 제목·시작/종료·장소·메모는 그대로, 날짜와 응답 마감은 같은 요일로 오늘 이후가 될 때까지 일주일씩 뒤로.
  // 입력만 채우고 저장은 하지 않는다
  const recent = useQuery({ queryKey: ['events', 'team', id, 'all', 50], queryFn: () => eventsApi.list(id, { size: 50 }), enabled: editId === null && id > 0 })
  const lastEvent = (recent.data?.items ?? []).filter((e) => e.status !== 'CANCELED').sort((a, b) => b.event_date.localeCompare(a.event_date) || b.id - a.id)[0]
  const [loadedFrom, setLoadedFrom] = useState<{ label: string; weeks: number } | null>(null)
  const loadFromLast = () => {
    if (!lastEvent) return
    const weeks = weeksUntilUpcoming(lastEvent.event_date, localISODate(new Date()))
    const plus7 = (d: Date) => new Date(d.getTime() + weeks * 7 * 86_400_000)
    const deadline = lastEvent.rsvp_deadline ? plus7(new Date(lastEvent.rsvp_deadline)) : null
    const pad = (n: number) => String(n).padStart(2, '0')
    const start = lastEvent.start_time?.slice(0, 5) ?? ''
    const end = lastEvent.end_time?.slice(0, 5) ?? ''
    setF({
      title: lastEvent.title ?? '',
      event_date: localISODate(plus7(new Date(lastEvent.event_date + 'T00:00:00'))),
      start_time: start,
      end_time: end,
      venue: lastEvent.venue ?? '',
      rsvp_date: deadline ? localISODate(deadline) : '',
      rsvp_time: deadline ? `${pad(deadline.getHours())}:${pad(deadline.getMinutes())}` : '',
      memo: lastEvent.memo ?? '',
      capacity: lastEvent.capacity ? String(lastEvent.capacity) : '',
    })
    setDurationMin(spanMinutes(start, end) ?? DEFAULT_DURATION_MIN)  // 불러온 일정의 진행 시간을 유지한다
    setLoadedFrom({ label: fmtEvent(lastEvent), weeks })
  }

  const payload = (): EventCreateInput => ({
    title: f.title || undefined, event_date: f.event_date, start_time: f.start_time || undefined, end_time: f.end_time || undefined,
    venue: f.venue || undefined,
    rsvp_deadline: f.rsvp_date ? new Date(`${f.rsvp_date}T${f.rsvp_time || '22:00'}`).toISOString() : undefined,
    memo: f.memo || undefined,
    capacity: f.capacity ? Number(f.capacity) : undefined,
  })
  // 수정할 때 비운 칸은 null 로 보내 지운다 — undefined 는 JSON 에서 빠져 서버가 '변경 없음' 으로 받는다 (docs/09 2-8)
  const patchPayload = (): EventUpdateInput => {
    const c = payload()
    return { ...c, title: c.title ?? null, start_time: c.start_time ?? null, end_time: c.end_time ?? null, venue: c.venue ?? null, rsvp_deadline: c.rsvp_deadline ?? null, memo: c.memo ?? null, capacity: c.capacity ?? null }
  }
  // k주 뒤의 같은 일정 — 날짜와 응답 마감을 7일씩 민다
  const shifted = (k: number): EventCreateInput => {
    const plus = (d: string) => localISODate(new Date(new Date(`${d}T00:00:00`).getTime() + k * 7 * 86_400_000))
    const c = payload()
    return { ...c, event_date: plus(f.event_date), rsvp_deadline: f.rsvp_date ? new Date(`${plus(f.rsvp_date)}T${f.rsvp_time || '22:00'}`).toISOString() : undefined }
  }
  const createWeeks = async () => {
    const first = await eventsApi.create(id, payload())
    for (let k = 1; k < weeks; k++) {
      // 중간에 실패하면 이미 만든 일정은 남는다 — 오류로 폼에 머물면 다시 눌러 1주차부터 또 만들므로, 첫 일정 화면으로 가며 알린다
      try { await eventsApi.create(id, shifted(k)) } catch (e) {
        toast(`${k}주 일정은 만들었지만 ${k + 1}주차부터는 만들지 못했어요. 남은 주는 따로 만들어 주세요. ${errMsg(e, '')}`.trim(), 'error')
        break
      }
    }
    return first
  }
  const m = useMutation({
    mutationFn: () => (editId !== null ? eventsApi.update(editId, patchPayload()) : createWeeks()),
    // 등록은 새 화면으로 바꿔치기, 수정은 들어온 일정 화면으로 한 칸 되감는다 — 뒤로가 수정 화면이나 같은 일정으로 가지 않게
    onSuccess: (ev) => {
      invalidateEvent(qc, ev.id, ev.team_id)
      if (editId !== null) { finish(`/events/${ev.id}`, 1); return }
      qc.invalidateQueries({ queryKey: ['me', 'tutorial'] })  // 시작 안내 "첫 일정 만들기" 단계가 바로 끝난 것으로
      nav(`/events/${ev.id}`, { replace: true })
    },
    meta: { inlineError: true },
  })

  return (
    <Screen>
      <TopBar title={editId !== null ? '일정 수정' : '일정 등록'} back={editId !== null ? `/events/${editId}` : `/teams/${id}`} />
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); m.mutate() }} className="flex flex-1 flex-col">
        <Content>
          {editId !== null && (existing.data?.status === 'DONE'
            ? <Alert kind="info">경기 기록이 있는 일정이에요. 날짜를 바꾸면 실력 지표를 바뀐 날짜 순서대로 다시 계산해요.</Alert>
            : <Alert kind="info">응답은 그대로 남아요. 날짜나 시간을 바꿨다면 팀원에게 알려 주세요.</Alert>)}
          {loadedFrom && <Alert kind="info">{loadedFrom.label} 일정으로 채웠어요. 날짜와 응답 마감은 {loadedFrom.weeks === 1 ? '일주일' : `${loadedFrom.weeks}주`} 뒤예요.</Alert>}
          {editId === null && lastEvent && !loadedFrom && (
            <Card className="space-y-3 border-brand-line bg-brand-soft">
              <div>
                <p className="text-sm font-bold text-ink">지난 일정과 똑같이 채우기</p>
                <p className="text-xs text-muted">날짜와 응답 마감은 같은 요일로, 오늘 이후가 되게 채워요. 채운 뒤 수정할 수 있어요.</p>
              </div>
              <div className="space-y-1 rounded-xl bg-surface px-3 py-2.5 text-sm">
                {lastEvent.title && <p className="font-semibold text-ink">{lastEvent.title}</p>}
                <p className="text-muted">{fmtEvent(lastEvent)}</p>
                {lastEvent.venue && <p className="text-muted">{lastEvent.venue}</p>}
                {lastEvent.memo && <p className="line-clamp-2 text-muted">{lastEvent.memo}</p>}
              </div>
              <Button variant="secondary" full className="text-sm" onClick={loadFromLast}>이 내용으로 채우기</Button>
            </Card>
          )}
          <Field label="제목 (선택)" value={f.title} onChange={set('title')} placeholder="일정 이름" hint="비워 두면 날짜로 보여요." />
          <div data-tutorial="FIRST_EVENT"><Field label="날짜" type="date" value={f.event_date} onChange={set('event_date')} required /></div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="시작" type="time" value={f.start_time} onChange={setStart} />
            <Field label="종료" type="time" value={f.end_time} onChange={setEnd} hint={endsNextDay(f.start_time, f.end_time) ? '다음 날 끝나요' : undefined} />
          </div>
          <Field label="장소" value={f.venue} onChange={set('venue')} placeholder="체육관 이름" />
          <div className="grid grid-cols-2 gap-3">
            <Field label="응답 마감 (선택)" type="date" value={f.rsvp_date} onChange={setRsvpDate} max={f.event_date || undefined} />
            <Field label="마감 시각" type="time" value={f.rsvp_time} onChange={set('rsvp_time')} disabled={!f.rsvp_date} />
          </div>
          <p className="-mt-2 px-1 text-xs text-muted">마감 뒤에는 팀원이 응답을 바꿀 수 없어요. 매니저는 대신 바꿀 수 있어요.</p>
          <Field label="메모 (선택)" value={f.memo} onChange={set('memo')} placeholder="회비, 준비물, 주차 안내 등" />
          <Field
            label="정원 (선택)" type="number" inputMode="numeric" min={1} max={100} value={f.capacity} onChange={set('capacity')} placeholder="비우면 제한 없음"
            hint={f.capacity ? `${f.capacity}명이 차면 다음 사람부터 대기예요. 빠지는 사람이 생기면 먼저 대기한 순서로 참석이 돼요.` : undefined}
          />
          {editId === null && (
            <div>
              <label htmlFor="event-weeks" className="mb-1.5 block text-sm font-medium text-ink">반복</label>
              <select id="event-weeks" value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} aria-describedby="event-weeks-desc" className="block min-h-11 w-full rounded-xl border border-line-field bg-surface px-3.5 text-base text-ink">
                <option value={1}>이번 한 번만</option>
                {[2, 3, 4, 6, 8].map((n) => <option key={n} value={n}>{n}주 동안 매주</option>)}
              </select>
              {weeks > 1 && <p id="event-weeks-desc" className="mt-1 px-1 text-xs text-muted">같은 요일 · 시간 · 장소로 {weeks}개를 만들어요. 응답 마감도 일주일씩 뒤로 가요.</p>}
            </div>
          )}
          {m.isError && <Alert>{errMsg(m.error, editId !== null ? '일정을 고치지 못했어요.' : '일정을 만들지 못했어요.')}</Alert>}
        </Content>
        <BottomAction><div data-tutorial="FIRST_EVENT"><Button type="submit" full loading={m.isPending} disabled={!f.event_date || (editId !== null && !prefilled)}>{editId !== null ? '수정 내용 저장' : '등록하고 응답 받기'}</Button></div></BottomAction>
      </form>
    </Screen>
  )
}

/* ---------- S-10 + S-11 일정 상세 ---------- */
export function EventDetailPage() {
  const { eventId } = useParams()
  const id = Number(eventId)
  const goBack = useGoBack()
  const nav = useNavigate()
  const qc = useQueryClient()
  const ev = useQuery({ queryKey: ['events', id], queryFn: () => eventsApi.get(id) })
  const att = useQuery({ queryKey: ['events', id, 'attendances'], queryFn: () => eventsApi.attendances(id) })
  const me = useMe()
  const [sheet, setSheet] = useState<'new' | AttendanceView | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ ABSENT: true })
  const [showAtt, setShowAtt] = useState(false)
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
      toast(errMsg(e, '응답하지 못했어요.'), 'error')
    },
    // 연달아 누르면 아직 보낼 응답이 남아 있다(자기 자신도 센다) — 마지막 것만 다시 받아 화면이 번갈아 깜빡이지 않게
    onSettled: () => { if (qc.isMutating({ mutationKey: rsvpKey }) <= 1) refresh() },
  })
  // 지운 일정의 캐시는 화면을 떠난 뒤에 버린다 — 떠 있는 채로 지우면 이 화면이 빈 데이터로 다시 그려진다
  const deleted = useRef(false)
  useEffect(() => () => { if (deleted.current) qc.removeQueries({ queryKey: ['events', id] }) }, [qc, id])
  const remove = useMutation({
    mutationFn: () => eventsApi.remove(id),
    // 먼저 나가고 팀 일정 목록만 다시 받는다 (지운 일정 자체는 다시 부르지 않는다)
    onSuccess: () => { deleted.current = true; goBack('/'); qc.invalidateQueries({ queryKey: ev.data?.team_id ? ['events', 'team', ev.data.team_id] : ['events', 'team'] }) },
    onError: (e) => toast(errMsg(e, '일정을 삭제하지 못했어요.'), 'error'),
  })
  const closeRsvp = useMutation({
    mutationFn: () => eventsApi.closeRsvp(id),
    onSuccess: () => { refresh(); toast(CLOSE_RSVP_DONE, 'info', { label: '되돌리기', run: () => reopenRsvp.mutate() }) },
    onError: (e) => toast(errMsg(e, '마감하지 못했어요.'), 'error'),
  })
  const reopenRsvp = useMutation({
    mutationFn: () => eventsApi.reopenRsvp(id),
    onSuccess: () => { toast('응답을 다시 받아요. 팀원이 참석을 바꿀 수 있어요.'); refresh() },
    onError: (e) => toast(errMsg(e, '응답을 다시 열지 못했어요.'), 'error'),
  })
  const removeGuest = useMutation({
    mutationFn: (pid: number) => eventsApi.removeGuest(id, pid),
    onSuccess: refresh,
    onError: (e) => toast(errMsg(e, '참석을 취소하지 못했어요.'), 'error'),
  })
  const setAtt = useMutation({
    mutationFn: ({ pid, status }: { pid: number; status: 'ATTEND' | 'ABSENT' }) => eventsApi.setAttendance(id, pid, status),
    onSuccess: refresh,
    onError: (e) => toast(errMsg(e, '참석 상태를 바꾸지 못했어요.'), 'error'),
  })
  // 마감 뒤 남은 미응답을 한 번에 불참으로 — 되돌릴 수 있어(한 명씩 참석 처리) 묻지 않는다
  const pendingToAbsent = useMutation({
    mutationFn: async (pids: number[]) => { for (const pid of pids) await eventsApi.setAttendance(id, pid, 'ABSENT') },
    onSuccess: (_r, pids) => { toast(`미응답 ${pids.length}명을 불참으로 바꿨어요.`); refresh() },
    onError: (e) => { toast(errMsg(e, '불참으로 바꾸지 못했어요.'), 'error'); refresh() },
  })

  if (ev.isLoading) return <Screen><TopBar title="일정" back="/" /><Spinner page /></Screen>
  if (!ev.data) return <Screen><TopBar title="일정" back="/" /><Content><LoadError message={errMsg(ev.error, '일정을 불러오지 못했어요.')} onRetry={() => ev.refetch()} retrying={ev.isFetching} /></Content></Screen>
  const e = ev.data
  const when = dateParts(e.event_date)
  const isManager = e.my_role === 'MANAGER'
  const past = e.survey_open || e.status === 'DONE'  // 종료 시각이 지났거나 기록까지 끝난 회차
  const started = e.status !== 'CANCELED' && new Date(`${e.event_date}T${e.start_time ?? '00:00:00'}`) <= new Date()  // 시작 시각 이후에만 쿼터 기록
  const s = att.data?.summary
  const groups = { ATTEND: [] as AttendanceView[], WAITLIST: [] as AttendanceView[], PENDING: [] as AttendanceView[], ABSENT: [] as AttendanceView[] }
  att.data?.items.forEach((i) => groups[i.status].push(i))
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
  // 매니저의 다음 할 일 하나 — 화면 아래에 고정한다 (경기 기록이 있으면 보기 · 고치기, 팀을 나누기 전이면 팀 나누기, 시작했으면 기록)
  const toQuarters = () => nav(`/events/${id}/quarters`)
  const action = !isManager || e.status === 'CANCELED' ? null
    : e.quarter_count > 0 ? { label: '경기 기록 보기 · 수정', go: toQuarters, off: false }
    : canAssign ? { label: '팀 배정하기', go: () => nav(`/events/${id}/assign`), off: attend < 10 }
    : started ? { label: '경기 기록하기', go: toQuarters, off: false }
    : null
  // 경기 결과 — 기록이 있으면 모두에게 점수를, 매니저에게는 "결과 보내기" 도
  const quarterBlock = e.quarter_count > 0 && <ResultCard event={e} onOpen={toQuarters} />

  // 참석 응답 · 요약 · 참석자 목록 (S-10 · S-11). 배정이 확정되면 매니저에게만, 접어서 보여 준다
  const attendanceBlock = (
    <>
        {/* RSVP 토글 (S-10) */}
        <div data-tutorial="FIRST_RSVP"><Card>
          <p className="mb-2 text-sm font-bold text-ink">{past ? '참석 응답' : e.rsvp_open ? '이번 일정, 참석하시나요?' : '참석 응답'}</p>
          <div className="grid grid-cols-2 gap-2">
            {(['ATTEND', 'ABSENT'] as const).map((st) => {
              const waiting = st === 'ATTEND' && e.my_attendance === 'WAITLIST'
              const on = e.my_attendance === st || waiting
              return (
                <button
                  key={st}
                  disabled={!e.rsvp_open}
                  aria-pressed={on}
                  onClick={() => { if (!on) respond.mutate(st) }}
                  className={`min-h-12 rounded-xl border-2 text-[15px] font-bold transition disabled:cursor-not-allowed ${
                    // 마감 뒤에도 내가 고른 쪽은 진하게 — 흐리게 하면 무엇을 골랐는지 안 보였다
                    on ? (st === 'ATTEND' ? 'border-brand bg-brand text-on-brand' : 'border-inverse bg-inverse text-on-inverse') : 'border-line bg-surface text-muted disabled:opacity-50'
                  }`}
                >
                  {waiting ? `대기${e.my_waitlist_no ? ` ${e.my_waitlist_no}번` : ''}` : st === 'ATTEND' ? '참석' : '불참'}
                </button>
              )
            })}
          </div>
          {e.my_attendance === 'WAITLIST' ? (
            <p className="mt-2 text-xs text-muted">정원이 차서 대기 중이에요. 빠지는 사람이 생기면 먼저 대기한 순서로 참석이 돼요.</p>
          ) : e.rsvp_open && e.capacity !== null && e.attend_count >= e.capacity && e.my_attendance !== 'ATTEND' && (
            <p className="mt-2 text-xs text-muted">정원 {e.capacity}명이 찼어요. 참석을 누르면 대기로 들어가요.</p>
          )}
          {isManager && e.rsvp_open && (
            <div className="mt-1 flex justify-end">
              <button
                onClick={() => closeRsvp.mutate()}
                disabled={closeRsvp.isPending}
                className="-mr-2 min-h-11 px-2 text-xs font-semibold text-ink-2 disabled:opacity-50"
              >
                응답 미리 마감하기
              </button>
            </div>
          )}
          {!e.rsvp_open && (
            <p className="mt-2 text-xs text-muted">
              {past ? '응답 기한이 지난 일정이에요.'
                : isManager ? '응답이 마감됐어요. 매니저는 아래에서 참석을 바꾸거나 게스트를 추가할 수 있어요.'
                : '응답이 마감됐어요. 참석을 바꾸거나 게스트를 부르려면 매니저에게 알려 주세요.'}
            </p>
          )}
          {canReopen && !past && (
            deadlinePassed ? (
              <p className="mt-1 text-xs text-muted">응답을 다시 받으려면 일정 수정에서 응답 마감을 늦춰 주세요.</p>
            ) : (
              <div className="mt-1 flex justify-end">
                <button
                  onClick={() => reopenRsvp.mutate()} disabled={reopenRsvp.isPending}
                  className="-mr-2 min-h-11 px-2 text-xs font-semibold text-brand-ink disabled:opacity-50"
                >
                  응답 다시 받기
                </button>
              </div>
            )
          )}
          {canInvite && (
            <button onClick={() => setSheet('new')} className="mt-3 flex min-h-11 w-full items-center justify-between rounded-xl bg-brand-soft px-4 py-3 text-sm font-semibold text-brand-ink">
              + 게스트 추가 <span>→</span>
            </button>
          )}
        </Card></div>

        {/* 설문보다 가입 · 응답을 먼저 하게 됐으므로(docs/10 F-3) 응답하는 자리에서 한 번 권한다 — 막지 않는다. 끝난 일정에는 띄우지 않는다 */}
        {me.data && !me.data.onboarding_completed && !past && e.status !== 'CANCELED' && (
          <Link to="/survey" className="flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-brand-line bg-brand-soft px-4 py-3 text-sm font-semibold text-brand-ink">
            <span>실력 설문을 하면 팀을 더 고르게 나눠요<br /><span className="text-xs font-normal">2분이면 끝나요. 안 하면 팀 평균으로 계산해요.</span></span>
            <span aria-hidden>→</span>
          </Link>
        )}

        {/* 요약 (S-11) */}
        {s && (
          <Card>
            <div className="grid grid-cols-3 text-center">
              {[['참석', s.attend, 'text-brand-ink'], ['미응답', s.pending, 'text-muted'], ['불참', s.absent, 'text-faint']].map(([k, v, c]) => (
                <div key={String(k)}><p className={`font-display text-3xl font-bold leading-none ${c}`}>{v}</p><p className="text-[11px] text-muted">{k}</p></div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {POSITIONS.map((p) => (
                <span key={p} className={`rounded-md px-2 py-0.5 text-xs font-semibold ${s.position_counts[p] ? 'bg-info-soft text-ink-2' : 'bg-sunken text-faint'}`}>{p} {s.position_counts[p]}</span>
              ))}
            </div>
            {isManager && s.warnings.map((w) => <p key={w} className="mt-2 text-xs text-warn-ink">주의 · {w}</p>)}
            {canAnnounce && (
              <div className="mt-3 border-t border-line pt-3">
                <Button variant="secondary" full className="text-sm" onClick={announce}>카카오톡으로 일정 알리기</Button>
                {/* 무엇이 나가는지 미리 알린다 — 이름이 실리는 줄 모르고 보내지 않게 */}
                <p className="mt-1.5 text-center text-xs text-muted">
                  {sharesNames(announceText) ? `아직 응답 안 한 ${pendingNames.length}명의 이름도 함께 보내요.` : '날짜 · 장소 · 응답 현황과 일정 주소를 보내요.'}
                </p>
              </div>
            )}
          </Card>
        )}

        {/* 시작했지만 팀을 나누지 않은 날 — 아래 고정 버튼은 팀 배정이라, 배정 없이 기록할 길을 따로 둔다 */}
        {isManager && canAssign && started && (
          <button onClick={toQuarters} className="min-h-11 w-full text-sm font-semibold text-ink-2 underline underline-offset-2">팀 배정 없이 경기 기록하기</button>
        )}

        {att.isLoading ? <Spinner /> : (
          (['ATTEND', 'WAITLIST', 'PENDING', 'ABSENT'] as const).map((st) => groups[st].length > 0 && (
            <section key={st}>
              <div className="mb-1 flex items-center gap-1">
                <button onClick={() => setCollapsed((c) => ({ ...c, [st]: !c[st] }))} aria-expanded={!collapsed[st]} className="flex min-h-11 min-w-0 flex-1 items-center justify-between px-1">
                  <span className="text-sm font-bold tracking-wide text-muted">{{ ATTEND: '참석', WAITLIST: '대기 (먼저 온 순)', PENDING: '미응답', ABSENT: '불참' }[st]} {groups[st].length}</span>
                  <span className="text-xs text-faint">{collapsed[st] ? '펼치기 ▾' : '접기 ▴'}</span>
                </button>
                {st === 'PENDING' && isManager && !e.rsvp_open && e.status !== 'CANCELED' && (
                  <button
                    onClick={() => pendingToAbsent.mutate(groups.PENDING.map((a) => a.player.id))} disabled={pendingToAbsent.isPending}
                    className="min-h-11 shrink-0 rounded-lg px-2 text-xs font-semibold text-ink-2 underline underline-offset-2 disabled:opacity-50"
                  >
                    모두 불참으로
                  </button>
                )}
              </div>
              <div className={`space-y-2 ${collapsed[st] ? 'hidden' : ''}`}>
                {groups[st].map((a) => (
                  <AttendeeRow
                    key={a.player.id}
                    a={a}
                    isMe={a.player.id === att.data?.my_player_id}
                    onEdit={() => setSheet(a)}
                    // 응답 마감 · 확정 뒤 게스트 참석 취소는 매니저만 (서버도 422 로 막는다) — 확정한 팀이 매니저 모르게 바뀌지 않게
                    onRemove={!isManager && !e.rsvp_open ? undefined : async () => { if (await confirm({ title: `${a.player.display_name}님의 참석을 취소할까요?`, body: '게스트 기록은 남아서 다음에 다시 불러올 수 있어요.', confirmLabel: '참석 취소', danger: true })) removeGuest.mutate(a.player.id) }}
                    onSetStatus={isManager && a.player.kind === 'MEMBER' ? (status) => setAtt.mutate({ pid: a.player.id, status }) : undefined}
                    showGrade={isManager}
                  />
                ))}
              </div>
            </section>
          ))
        )}
    </>
  )

  return (
    <Screen>
      {/* 경기 기록이 있는(DONE) 일정은 실력 지표의 근거라 지울 수 없다. 배정을 확정한 일정(CLOSED)은 지울 수 있다 */}
      {/* 날짜는 아래 머리가 크게 보여 주므로, 제목이 없는 일정의 상단 바에는 날짜를 또 적지 않는다 */}
      <TopBar tone="navy" title={e.title ?? '일정'} back={`/teams/${e.team_id}`} right={isManager && e.status !== 'CANCELED' && (
        <span className="-mr-1 flex text-sm">
          <button className="min-h-11 min-w-11 px-2 font-semibold text-bar-ink" onClick={() => nav(`/events/${id}/edit`)}>수정</button>
          {/* 경기 기록이 있는 일정은 서버가 지우지 않는다 — 수정만 (쿼터를 먼저 지우면 다시 보인다) */}
          {e.status !== 'DONE' && (
            <button
              className="min-h-11 min-w-11 px-2 font-semibold text-bar-sub disabled:opacity-50" disabled={remove.isPending}
              onClick={async () => { if (await confirm({ title: '일정을 삭제할까요?', body: '참석 응답과 팀 배정도 함께 삭제되고 되돌릴 수 없어요.', confirmLabel: '일정 삭제', danger: true })) remove.mutate() }}
            >
              삭제
            </button>
          )}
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
        <p className="relative mt-2 text-sm text-bar-sub">{e.venue ?? '장소 미정'}{e.memo ? ` · ${e.memo}` : ''}</p>
        <div className="relative mt-3 flex items-center gap-3 text-sm">
          <Badge tone={e.rsvp_open ? 'success' : 'neutral'}>{{ OPEN: past ? '종료' : e.rsvp_open ? '응답 받는 중' : '응답 마감', CLOSED: past ? '종료' : '응답 마감', DONE: '기록 완료', CANCELED: '취소됨' }[e.status]}</Badge>
          <span className="flex items-baseline gap-1 text-bar-sub">
            참석 <span className="font-display text-[22px] font-bold leading-none text-bar-ink">{e.attend_count}</span>{e.capacity !== null && <span className="font-display text-base font-semibold text-bar-sub">/{e.capacity}</span>}명
            {e.waitlist_count > 0 && <span> · 대기 {e.waitlist_count}</span>}
          </span>
          {e.rsvp_deadline && <span className="ml-auto text-xs text-bar-sub">마감 {fmtDeadline(e.rsvp_deadline)}</span>}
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
            <AdoptedSection event={e} />
            {isManager && e.status !== 'CANCELED' && (
              e.quarter_count > 0 ? (
                // 경기 기록이 붙은 배정은 바꿀 수 없다 (서버 422 ASSIGNMENT_LOCKED). 늦게 온 사람은 경기 기록 화면의 명단에 넣는다
                <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted">경기 기록이 있는 일정은 팀을 수정하거나 다시 나눌 수 없어요. 늦게 온 사람은 경기 기록 화면에서 명단에 추가해 주세요.</p>
              ) : (
                // 확정 뒤 참석 변경은 매니저만. 더한 사람은 위 "아직 팀이 없는 사람" 에 뜨고, 불참으로 바꾸면 팀에서 빠진다
                <Card className="space-y-2">
                  <div>
                    <p className="text-sm font-bold text-ink">참석이 바뀌었나요?</p>
                    <p className="text-xs text-muted">새로 온 사람을 더하면 위에 "아직 팀이 없는 사람"으로 떠요. 불참으로 바꾸면 팀에서 빠져요.</p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="secondary" className="text-sm" onClick={() => setSheet('new')}>+ 게스트 추가</Button>
                    <Button variant="secondary" className="text-sm" onClick={openAttendance}>팀원 참석 바꾸기</Button>
                  </div>
                  <Button variant="ghost" full className="text-sm" onClick={() => nav(`/events/${id}/assign`)}>팀 다시 배정하기 <span className="font-normal text-muted">· 전원 다시 섞기</span></Button>
                </Card>
              )
            )}
            <EventTactics event={e} />
            {!(isManager && past) && surveyBlock}
            {/* 참석 현황은 매니저만 — 팀원에게는 누가 불참했는지 보여 줄 필요가 없다 */}
            {isManager && (
              <section ref={attRef} className="scroll-mt-16 space-y-3">
                <button onClick={() => setShowAtt(!showAtt)} className="flex w-full items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 text-left" aria-expanded={showAtt}>
                  <span className="text-sm font-semibold text-ink">참석 현황 · 관리 <span className="font-normal text-muted">참석 {e.attend_count}명</span></span>
                  <span className="text-xs text-faint">{showAtt ? '접기 ▴' : '펼치기 ▾'}</span>
                </button>
                {showAtt && attendanceBlock}
              </section>
            )}
          </>
        ) : (
          <>
            {attendanceBlock}
            {/* 경기 후 투표 진입은 팀 화면의 일정 배너에서만 (사용자 결정). 여기서는 매니저 독려 카드만 */}
            {!(isManager && past) && surveyBlock}
          </>
        )}
      </Content>

      {action && (
        <BottomAction>
          {action.off && <p className="mb-2 text-center text-xs text-muted">참석 10명부터 팀을 배정할 수 있어요 · 지금 {attend}명</p>}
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

/** 경기 결과 카드 — 합계 점수(3팀이면 팀별 승패 · 득실). 누르면 경기 기록 화면, 매니저는 결과를 카카오톡으로 보낸다 */
function ResultCard({ event: e, onOpen }: { event: EventView; onOpen: () => void }) {
  const q = useQuery({ queryKey: ['events', e.id, 'quarters'], queryFn: () => quartersApi.list(e.id) })
  const s = q.data?.summary
  // 문구는 이미 받은 값으로 — 누르는 순간 공유 창이 떠야 한다 (서버를 한 번 더 부르면 브라우저가 창을 막을 수 있다)
  const send = async () => { if (s) announceShare(await shareText(resultShareText(e, s), eventShareUrl(e.id))) }
  return (
    <Card className="space-y-2">
      <button onClick={onOpen} className="-my-2 flex min-h-11 w-full items-center justify-between text-left">
        <span className="text-sm font-bold text-ink">경기 결과 <span className="font-normal text-muted">{e.quarter_count}쿼터</span></span>
        <span className="text-xs font-semibold text-brand-ink">자세히 →</span>
      </button>
      {!s ? (q.isError ? <LoadError message={errMsg(q.error, '경기 결과를 불러오지 못했어요.')} onRetry={() => q.refetch()} retrying={q.isFetching} /> : <Spinner />)
        : (s.team_count ?? 2) === 3 ? (
          <div className="space-y-1 text-sm">
            {s.squads.map((t) => (
              <p key={t.squad_no} className="flex items-baseline justify-between gap-2">
                <span className="font-semibold text-ink">{t.squad_name}</span>
                <span className="text-muted"><b className="font-display text-lg text-ink">{t.wins}승 {t.losses}패</b> · {t.points_for} : {t.points_against}</span>
              </p>
            ))}
          </div>
        ) : (
          <div className="text-center">
            <p className="text-sm font-bold"><span className={scoreTone(s.black_total, s.white_total)}>블랙 <span className="font-display text-3xl">{s.black_total}</span></span> <span className="text-faint">:</span> <span className={scoreTone(s.white_total, s.black_total)}><span className="font-display text-3xl">{s.white_total}</span> 화이트</span></p>
            <p className="text-xs text-muted">블랙 {s.black_wins}승 · 화이트 {s.white_wins}승</p>
          </div>
        )}
      {e.my_role === 'MANAGER' && <Button variant="secondary" full className="text-sm" disabled={!s} onClick={send}>결과 보내기</Button>}
    </Card>
  )
}

/** 매니저 뷰 — "경기 후 투표 현황 N/M명 응답" + 독려 메시지 공유. 자동 발송은 없다 (스펙 3.3절) */
function SurveyProgressCard({ eventId, responded, total, onMsg }: { eventId: number; responded: number; total: number; onMsg: (m: string | null) => void }) {
  // 문구를 미리 받아 둔다 — 누른 뒤 서버를 기다리면 브라우저가 "사용자가 누른 것"으로 치지 않아 공유 창이 조용히 막혔다
  const msg = useQuery({ queryKey: ['events', eventId, 'vote-share'], queryFn: () => peerApi.shareMessage(eventId) })
  const share = async () => {
    if (!msg.data) { onMsg(msg.isError ? errMsg(msg.error, '메시지를 만들지 못했어요.') : null); if (msg.isError) msg.refetch(); return }
    // 카카오톡 → OS 공유 시트 → 클립보드 순 (lib/kakao). 링크는 서버가 준 투표 주소. 결과는 다른 공유와 같이 토스트로
    announceShare(await shareText(msg.data.text.replace(msg.data.link, '').trim(), msg.data.link))
  }
  const pct = total ? Math.round((responded / total) * 100) : 0
  return (
    <Card>
      {/* 좁은 화면에서 글자가 버튼 밑으로 들어가지 않게: 글자는 줄어들고(낱말 묶음 단위로 줄바꿈) 버튼은 줄어들지 않는다 (docs/10 U-3) */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-ink">경기 후 투표 현황</p>
          <p className="text-xs text-muted"><span className="inline-block">{responded}/{total}명 응답</span> <span className="inline-block">(팀원 참석자 기준)</span></p>
        </div>
        <Button variant="secondary" className="shrink-0 px-3 text-sm" loading={msg.isLoading} onClick={share}>독려 메시지 공유</Button>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken"><div className="h-full rounded-full bg-brand transition-all" style={{ width: `${pct}%` }} /></div>
    </Card>
  )
}

function AttendeeRow({ a, isMe, onEdit, onRemove, onSetStatus, showGrade }: { a: AttendanceView; isMe: boolean; onEdit: () => void; onRemove?: () => void; onSetStatus?: (s: 'ATTEND' | 'ABSENT') => void; showGrade: boolean }) {
  const p = a.player
  const guest = p.kind === 'GUEST'
  return (
    <Card className="flex items-center gap-3 py-3">
      <Avatar name={p.display_name} src={p.profile_image_url} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate font-semibold text-ink">
          {p.display_name}
          {isMe && <span className="text-[11px] text-brand-ink">(나)</span>}
          {guest && <Badge>게스트</Badge>}
          {guest && p.skill_confidence !== null && Number(p.skill_confidence) === 0 && <Badge tone="warn">?</Badge>}
        </p>
        <p className="truncate text-xs text-muted">
          {p.primary_position ?? (p.playable_positions[0] ?? '포지션 미입력')}
          {guest && a.registered_by_name && <span> · {a.registered_by_name} 초대</span>}
          {a.team_lock_request_player_name && <span className="text-brand-ink"> · 같은 팀 희망</span>}
          {a.note && <span> · {a.note}</span>}
        </p>
      </div>
      {showGrade && <GradeDot grade={p.skill_grade} />}
      {guest && a.can_edit ? (
        <div className="-my-1 -mr-1 flex shrink-0 items-center">
          <button onClick={onEdit} aria-label={`${p.display_name} 수정`} className="flex min-h-11 min-w-11 items-center justify-center px-1">
            <span className="rounded-lg border border-line px-2 py-1 text-[11px] font-semibold text-ink-2">수정</span>
          </button>
          {onRemove && <button onClick={onRemove} aria-label={`${p.display_name} 참석 취소`} className="flex min-h-11 min-w-11 items-center justify-center px-1 text-[11px] font-semibold text-danger-ink">참석 취소</button>}
        </div>
      ) : onSetStatus ? (
        <button onClick={() => onSetStatus(a.status === 'ATTEND' ? 'ABSENT' : 'ATTEND')} className="-my-1 -mr-1 flex min-h-11 shrink-0 items-center px-1">
          <span className="rounded-lg border border-line px-2 py-1 text-[11px] font-semibold text-ink-2">{a.status === 'ATTEND' ? '불참 처리' : '참석 처리'}</span>
        </button>
      ) : null}
    </Card>
  )
}

/* ---------- 게스트 등록/수정 바텀시트 (S-10 · S-11 공용) ---------- */
/** "2026-11-08" → "11/8" */
const shortDate = (iso: string) => { const [, mo, d] = iso.split('-').map(Number); return `${mo}/${d}` }

/** 이름 비교용 — 공백 · 대소문자 무시 */
const normName = (n: string) => n.replace(/\s+/g, '').toLowerCase()

function GuestSheet({ eventId, editing, onClose, onDone, showGrade, memberNames }: {
  eventId: number; editing: AttendanceView | null; onClose: () => void; onDone: () => void; showGrade: boolean; memberNames: string[]
}) {
  const [name, setName] = useState(editing?.player.display_name ?? '')
  // 팀원과 이름이 같으면 명단 · 팀 카드 · 쿼터 칸에서 둘이 헷갈린다 — 구분할 이름을 권한다 (docs/09 2-14)
  const clash = name.trim() ? memberNames.find((m) => normName(m) === normName(name)) : undefined
  const [gradeValue, setGradeState] = useState<number | null>(null)
  const [gradeTouched, setGradeTouched] = useState(false)  // 고칠 때 · 다시 초대할 때는 등급을 건드렸을 때만 보낸다 (null = 미지정으로 되돌리기)
  const setGrade = (g: number | null) => { setGradeState(g); setGradeTouched(true) }
  const [height, setHeight] = useState<string>(editing?.player.height_cm ? String(editing.player.height_cm) : '')
  const [pref, setPref] = useState<Position | null>(editing?.player.primary_position ?? null)
  const [playable, setPlayable] = useState<Position[]>(editing?.player.playable_positions ?? [])
  // 팀원이 친구를 부르면 같은 팀 희망이 기본. 매니저가 등록할 때는 기본으로 끈다 — 매니저가 데려온 사람이 아니라 대신 넣어 주는 경우가
  // 대부분이라, 켜 두면 배정 화면 '모두 승인' 에서 매니저 + 게스트 여럿이 한 묶음이 된다 (게스트를 한 팀에 몰지 않는 배정 원칙과 반대, docs/09 2-6)
  const [lock, setLock] = useState<boolean>(editing ? editing.team_lock_request_player_id !== null : !showGrade)
  const [similar, setSimilar] = useState<PlayerCard[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // 자동완성에서 고른 지난 게스트 — 그 기록에 이어 붙인다. "다른 사람이에요" 를 누르면 같은 이름이어도 새 게스트로
  const [reuse, setReuse] = useState<GuestSuggestion | null>(null)
  const [forceNew, setForceNew] = useState(false)
  // 고칠 때: 등급(1~5)은 게스트 행에서 온다 (can_edit 이라 실려 있다). 건드리지 않으면 보내지 않는다
  const grade = gradeTouched ? gradeValue : editing ? (editing.guest_grade ?? null) : gradeValue
  // 남이 초대한 게스트를 다시 부를 때는 정보를 바꿀 수 없다 — 기록만 이어 붙는다 (서버도 무시한다)
  const readOnly = reuse !== null && !reuse.can_edit

  // 이름 자동완성: 팀에 게스트로 왔던 사람 중 이름이 이 글자로 시작하는 사람 (받침 치기 전 "시" 도 "신준엽" 에 걸린다)
  const typed = useDebounced(name.trim(), 200)
  const suggest = useQuery({
    queryKey: ['events', eventId, 'guest-suggest', typed],
    queryFn: () => eventsApi.suggestGuests(eventId, typed),
    enabled: !editing && !reuse && !forceNew && !similar && typed.length > 0,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  })
  const options = !editing && !reuse && !forceNew && name.trim() ? (suggest.data?.items ?? []) : []
  // 이름을 치기 전: 최근에 온 게스트를 체크해 여러 명을 한 번에 — 한 명씩 넣으면 시트가 매번 닫혀 8명에 24번 넘게 눌렀다
  const recent = useQuery({
    queryKey: ['events', eventId, 'guest-suggest', ''],
    queryFn: () => eventsApi.suggestGuests(eventId, '', 20),
    enabled: !editing,
    staleTime: 30_000,
  })
  const [chosen, setChosen] = useState<GuestSuggestion[]>([])
  const toggleChosen = (sg: GuestSuggestion) => setChosen((c) => (c.some((x) => x.player.id === sg.player.id) ? c.filter((x) => x.player.id !== sg.player.id) : [...c, sg]))
  const showRecent = !editing && !name.trim() && (recent.data?.items.length ?? 0) > 0
  const addMany = useMutation({
    // 차례로 보낸다 — 정원 · 대기 순번이 고른 순서대로 정해지게. 하나가 실패하면 거기서 멈추고 넣은 만큼은 남긴다
    mutationFn: async (list: GuestSuggestion[]) => {
      let done = 0
      try {
        for (const sg of list) {
          await eventsApi.registerGuest(eventId, { display_name: sg.player.display_name, existing_player_id: sg.player.id, team_lock_request: lock })
          done += 1
        }
      } catch (e) { throw Object.assign(e as object, { done }) }
      return done
    },
    onSuccess: (n) => { toast(`게스트 ${n}명을 추가했어요.`); onDone() },
    onError: (e) => {
      const done = (e as { done?: number }).done ?? 0
      toast(`${done ? `${done}명은 추가했지만 ` : ''}${errMsg(e, '게스트를 추가하지 못했어요.')}`, 'error')
      if (done) onDone()
    },
  })

  const pick = (sg: GuestSuggestion) => {
    const p = sg.player
    setReuse(sg); setName(p.display_name); setHeight(p.height_cm ? String(p.height_cm) : ''); setPref(p.primary_position); setPlayable(p.playable_positions)
    setGradeState(sg.guest_grade); setGradeTouched(false); setError(null)
  }
  const unpick = () => { setReuse(null); setForceNew(true); setGradeState(null); setGradeTouched(false) }  // 같은 이름의 다른 사람 — 입력은 비우지 않는다
  const onName = (v: string) => { setName(v); setReuse(null); setForceNew(false); setChosen([]) }

  const create = useMutation({
    mutationFn: (extra: Partial<EventGuestInput>) => {
      const reuseId = extra.existing_player_id ?? reuse?.player.id
      const input: EventGuestInput = { display_name: name.trim(), team_lock_request: lock }
      if (!readOnly) {
        // 새 게스트는 전부, 지난 게스트는 바꾼 것만 (등급은 건드렸을 때만 — 비워 보내면 지금 등급이 그대로 남는다)
        Object.assign(input, { height_cm: height ? Number(height) : null, preferred_position: pref, playable_positions: playable })
        if (!reuseId || gradeTouched) input.skill_grade = grade
      }
      if (reuseId) input.existing_player_id = reuseId
      else if (forceNew) input.force_new = true
      return eventsApi.registerGuest(eventId, { ...input, ...extra })
    },
    onSuccess: (r) => (r.kind === 'similar' ? setSimilar(r.similar) : onDone()),
    onError: (e) => setError(errMsg(e, '등록하지 못했어요.')),
  })
  const update = useMutation({
    mutationFn: () => {
      const patch: EventGuestUpdate = { display_name: name.trim(), preferred_position: pref, playable_positions: playable, team_lock_request: lock }
      if (gradeTouched) patch.skill_grade = grade
      const h = height ? Number(height) : null
      if (h !== (editing!.player.height_cm ?? null)) patch.height_cm = h  // 칸을 비우면 null 로 보내 키를 지운다
      return eventsApi.updateGuest(eventId, editing!.player.id, patch)
    },
    onSuccess: onDone,
    onError: (e) => setError(errMsg(e, '고치지 못했어요.')),
  })
  const busy = create.isPending || update.isPending || addMany.isPending
  const many = chosen.length > 0  // 최근 게스트를 골랐다 — 아래 새 게스트 칸은 감춘다

  return (
    <Sheet label={editing ? '게스트 수정' : '게스트 추가'} title={editing ? '게스트 수정' : '게스트 추가'} onClose={onClose}>
        <p className="mb-4 text-xs text-muted">{editing ? '이름만 있으면 돼요. 실력을 알면 등급까지 입력해 주세요.' : '이름을 치면 전에 왔던 게스트가 아래에 떠요. 처음 온 사람이면 끝까지 입력해 주세요.'}</p>

        {similar ? (
          <div className="space-y-2">
            <Alert kind="info">같은 이름의 게스트가 이미 있어요. 지난번에 온 분이면 골라 주세요.</Alert>
            {/* 보내는 동안은 다시 눌러도 무시 — 같은 게스트가 두 번 등록되지 않게 */}
            {similar.map((p) => (
              <Card key={p.id} onClick={() => { if (!busy) create.mutate({ existing_player_id: p.id }) }} className={`flex items-center gap-3 py-3 ${busy ? 'opacity-50' : ''}`}>
                <Avatar name={p.display_name} src={p.profile_image_url} />
                <div className="flex-1"><p className="font-semibold text-ink">{p.display_name}</p><p className="text-xs text-muted">{p.playable_positions.join(' · ') || '포지션 미입력'}</p></div>
                {showGrade && <GradeDot grade={p.skill_grade} />}
              </Card>
            ))}
            <Button variant="ghost" full onClick={() => create.mutate({ force_new: true })} loading={busy}>다른 사람이에요 — 새 게스트로 추가</Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <Field
                label="이름" value={name} onChange={(e) => onName(e.target.value)} placeholder="게스트 이름을 입력해 주세요" maxLength={50} autoFocus
                autoComplete="off" role="combobox" aria-autocomplete="list" aria-expanded={options.length > 0} aria-controls="guest-suggest"
              />
              {clash && !readOnly && (
                <div className="mt-1.5 flex items-center gap-2 rounded-xl bg-warn-soft px-3 py-1.5 text-xs text-warn-ink">
                  <span className="min-w-0 flex-1">팀원 {clash}님과 이름이 같아 명단에서 헷갈려요.</span>
                  <button type="button" className="-my-1 min-h-11 shrink-0 font-semibold underline underline-offset-2" onClick={() => onName(`${name.trim()}(G)`)}>{name.trim()}(G)로 바꾸기</button>
                </div>
              )}
              {options.length > 0 && (
                <ul id="guest-suggest" role="listbox" aria-label="전에 왔던 게스트" className="mt-1 overflow-hidden rounded-xl border border-line bg-surface">
                  {options.map((sg) => (
                    <li key={sg.player.id} role="option" aria-selected={false} className="border-b border-line last:border-b-0">
                      <button type="button" onClick={() => pick(sg)} className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-ink">{sg.player.display_name}</span>
                          <span className="block truncate text-[11px] text-muted">
                            {sg.last_attended ? `지난번 ${shortDate(sg.last_attended)} · ${sg.attended_count}번 왔어요` : '참석 기록 없음'}
                            {sg.player.primary_position ? ` · ${sg.player.primary_position}` : ''}
                            {sg.player.height_cm ? ` · ${sg.player.height_cm}cm` : ''}
                          </span>
                        </span>
                        {showGrade && <GradeDot grade={sg.player.skill_grade} />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {reuse && (
                <div className="mt-2 flex items-center gap-2 rounded-xl bg-brand-soft px-3 py-2 text-xs text-brand-ink">
                  <span className="min-w-0 flex-1">{reuse.last_attended ? `지난번(${shortDate(reuse.last_attended)})에 온 분의 기록에 이어서 쌓여요.` : '전에 등록한 게스트의 기록에 이어서 쌓여요.'}</span>
                  <button type="button" onClick={unpick} className="-my-2 min-h-11 shrink-0 px-1 font-semibold underline underline-offset-2">다른 사람이에요</button>
                </div>
              )}
              {forceNew && <p className="mt-1 text-[11px] text-muted">같은 이름이어도 새 게스트로 추가해요.</p>}
              {showRecent && (
                <fieldset className="mt-3">
                  <legend className="mb-1 text-xs font-semibold text-ink">최근에 온 게스트 <span className="font-normal text-muted">· 여러 명 골라 한 번에 추가</span></legend>
                  <div className="max-h-64 overflow-y-auto rounded-xl border border-line">
                    {recent.data!.items.map((sg) => {
                      const on = chosen.some((x) => x.player.id === sg.player.id)
                      return (
                        <label key={sg.player.id} className={`flex min-h-11 items-center gap-2 border-b border-line px-3 py-1.5 last:border-b-0 ${on ? 'bg-brand-soft' : ''}`}>
                          <input type="checkbox" checked={on} onChange={() => toggleChosen(sg)} className="size-5 shrink-0 accent-brand" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-ink">{sg.player.display_name}</span>
                            <span className="block truncate text-[11px] text-muted">{sg.last_attended ? `지난번 ${shortDate(sg.last_attended)} · ${sg.attended_count}번 왔어요` : ''}{sg.player.primary_position ? ` · ${sg.player.primary_position}` : ''}</span>
                          </span>
                          {showGrade && <GradeDot grade={sg.player.skill_grade} />}
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
              )}
            </div>
            {readOnly && <Alert kind="info">다른 팀원이 추가했던 게스트라 정보는 그대로 두고 참석만 추가해요. 고칠 게 있으면 매니저에게 알려 주세요.</Alert>}
            {!many && <>
            <Field label="키 (cm, 선택)" type="text" inputMode="numeric" value={height} onChange={(e) => setHeight(e.target.value.replace(/\D/g, '').slice(0, 3))} placeholder="키를 입력해 주세요" hint="팀 평균 키를 계산할 때만 써요." disabled={readOnly} />
            {!readOnly && (
              <div>
                <p className="mb-1.5 text-sm font-medium text-ink">대략적인 실력 <span className="text-faint">(선택)</span></p>
                <div className="grid grid-cols-5 gap-1.5">
                  {[1, 2, 3, 4, 5].map((g) => (
                    <button key={g} type="button" onClick={() => setGrade(grade === g ? null : g)} aria-pressed={grade === g} className={`min-h-11 rounded-xl border text-sm font-bold ${grade === g ? 'border-inverse bg-inverse text-on-inverse' : 'border-line bg-surface text-ink'}`}>{g}</button>
                  ))}
                </div>
                <p className="mt-1 text-[11px] text-muted">
                  {grade === null
                    ? '비워 두면 팀 평균으로 계산해요. 대략이라도 고르면 팀을 더 고르게 나눌 수 있어요 (1 초보 … 5 최상위).'
                    : '1 초보 … 5 우리 팀 최상위. 나중에 바꿀 수 있어요.'}
                </p>
              </div>
            )}
            <fieldset disabled={readOnly} className="space-y-4 disabled:opacity-60">
              <div>
                <p className="mb-1.5 text-sm font-medium text-ink">선호 포지션 <span className="text-faint">(선택)</span></p>
                <PosChips value={pref ? [pref] : []} onChange={(v) => { const np = v[v.length - 1] ?? null; setPref(np); if (np && !playable.includes(np)) setPlayable([...playable, np]) }} single />
              </div>
              <div>
                <p className="mb-1.5 text-sm font-medium text-ink">가능 포지션 <span className="text-faint">(선택)</span></p>
                <PosChips value={playable} onChange={setPlayable} />
              </div>
            </fieldset>
            </>}
            <label className="flex items-center justify-between rounded-xl bg-surface-2 px-4 py-3">
              <span className="text-sm font-medium text-ink">나와 같은 팀으로 묶어 주세요<br /><span className="text-[11px] font-normal text-muted">매니저에게 제안으로 알려요</span></span>
              <input type="checkbox" checked={lock} onChange={(e) => setLock(e.target.checked)} className="size-5 accent-brand" />
            </label>
            {error && <Alert>{error}</Alert>}
            <Button full loading={busy} disabled={!name.trim() && !many} onClick={() => (editing ? update.mutate() : many ? addMany.mutate(chosen) : create.mutate({}))}>
              {editing ? '저장' : many ? `게스트 ${chosen.length}명 추가` : '게스트 추가'}
            </Button>
          </div>
        )}
    </Sheet>
  )
}

export function PosChips({ value, onChange, single }: { value: Position[]; onChange: (v: Position[]) => void; single?: boolean }) {
  return (
    <div className="flex gap-1.5">
      {POSITIONS.map((p) => {
        const on = value.includes(p)
        return (
          <button
            key={p}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== p) : single ? [p] : [...value, p])}
            className={`min-h-11 flex-1 rounded-lg border text-sm font-bold ${on ? 'border-inverse bg-inverse text-on-inverse' : 'border-line bg-surface text-ink'}`}
          >
            {p}
          </button>
        )
      })}
    </div>
  )
}
