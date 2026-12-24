/**
 * S-09 일정 등록 · 수정 (F4). 경로: /teams/:teamId/events/new · /events/:eventId/edit — 같은 폼을 수정에도 쓴다.
 * 일정 상세(S-10 · S-11)는 pages/events.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { errorMessage as errMsg } from '../api/client'
import { eventsApi } from '../api/events'
import { localISODate, type EventCreateInput, type EventUpdateInput } from '../api/types'
import { invalidateEvent } from '../lib/invalidate'
import { confirm, toast } from '../store/feedback'
import { fmtEvent } from '../lib/format'
import { L, count } from '../lib/i18n'
import { Alert, Button, Card, Field } from '../components/ui'
import { BottomAction, Content, Screen, TopBar, useFinish } from '../components/layout'
import { addMinutes, endsNextDay, spanMinutes, weeksUntilUpcoming } from '../lib/event-time'

/* ---------- S-09 일정 등록 ---------- */

const DEFAULT_DURATION_MIN = 120

const EMPTY_EVENT = { title: '', event_date: '', start_time: '20:00', end_time: '22:00', venue: '', rsvp_date: '', rsvp_time: '', memo: '', capacity: '' }

/** 날짜 칸의 id — 비운 채 저장을 누르면 이 칸으로 초점을 옮긴다 */
const DATE_FIELD_ID = 'event-date'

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
  // 꼭 넣어야 하는 날짜를 비운 채 눌렀다 — 버튼을 꺼 두는 대신 그 칸을 빨갛게 표시하고 한 번 흔든다 (U-C)
  const [dateMissing, setDateMissing] = useState(false)
  const [shaking, setShaking] = useState(false)
  const dateError = dateMissing && !f.event_date ? L('날짜를 골라 주세요.', 'Pick a date.') : undefined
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
        toast(L(`${k}주 일정은 만들었지만 ${k + 1}주차부터는 만들지 못했어요. 남은 주는 따로 만들어 주세요. ${errMsg(e, '')}`, `Created ${count(k, 'event')}, but couldn't create the rest from week ${k + 1}. Create the remaining weeks separately. ${errMsg(e, '')}`).trim(), 'error')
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
  // 일정 삭제 — 수정 화면 맨 아래에 둔다 (U-G). 지운 일정의 캐시는 화면을 떠난 뒤에 버린다 — 떠 있는 채로 지우면 이 화면이 빈 데이터로 다시 그려진다
  const deleted = useRef(false)
  useEffect(() => () => { if (deleted.current && editId !== null) qc.removeQueries({ queryKey: ['events', editId] }) }, [qc, editId])
  const remove = useMutation({
    mutationFn: () => eventsApi.remove(editId!),
    // 수정 화면과 그 앞의 (이제 없는) 일정 화면까지 두 칸 되감아, 일정에 들어오기 전 화면(팀 · 홈)으로 간다.
    // 팀 일정 목록만 다시 받는다 (지운 일정 자체는 다시 부르지 않는다)
    onSuccess: () => { deleted.current = true; finish(id ? `/teams/${id}` : '/', 2); qc.invalidateQueries({ queryKey: id ? ['events', 'team', id] : ['events', 'team'] }) },
    onError: (e) => toast(errMsg(e, L('일정을 삭제하지 못했어요.', "Couldn't delete the event.")), 'error'),
  })
  // 경기 기록이 있는(DONE) 일정은 실력 지표의 근거라 서버가 지우지 않는다 (쿼터를 먼저 지우면 다시 보인다). 배정을 확정한 일정(CLOSED)은 지울 수 있다
  const canDelete = editId !== null && prefilled && !!existing.data && existing.data.status !== 'DONE' && existing.data.status !== 'CANCELED'

  return (
    <Screen>
      <TopBar title={editId !== null ? L('일정 수정', 'Edit event') : L('일정 등록', 'Create event')} back={editId !== null ? `/events/${editId}` : `/teams/${id}`} />
      <form
        // 브라우저 기본 검사 말풍선 대신 우리 표시를 쓴다 — 날짜가 비었으면 보내지 않고 그 칸으로 데려간다
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          if (remove.isPending) return
          if (!f.event_date) { setDateMissing(true); setShaking(true); document.getElementById(DATE_FIELD_ID)?.focus(); return }
          m.mutate()
        }}
        className="flex flex-1 flex-col"
      >
        <Content>
          {editId !== null && (existing.data?.status === 'DONE'
            ? <Alert kind="info">{L('경기 기록이 있는 일정이에요. 날짜를 바꾸면 실력 지표를 바뀐 날짜 순서대로 다시 계산해요.', 'This event has a game record. If you change the date, skill ratings are recalculated in the new date order.')}</Alert>
            : <Alert kind="info">{L('응답은 그대로 남아요. 날짜나 시간을 바꿨다면 팀원에게 알려 주세요.', 'Replies are kept. If you change the date or time, let members know.')}</Alert>)}
          {loadedFrom && <Alert kind="info">{L(`${loadedFrom.label} 일정으로 채웠어요. 날짜와 응답 마감은 ${loadedFrom.weeks === 1 ? '일주일' : `${loadedFrom.weeks}주`} 뒤예요.`, `Filled in from the event on ${loadedFrom.label}. The date and response deadline are ${count(loadedFrom.weeks, 'week')} later.`)}</Alert>}
          {editId === null && lastEvent && !loadedFrom && (
            <Card className="space-y-3 border-brand-line bg-brand-soft">
              <div>
                <p className="text-sm font-bold text-ink">{L('지난 일정과 똑같이 채우기', 'Fill in from the last event')}</p>
                <p className="text-xs text-muted">{L('날짜와 응답 마감은 같은 요일의 다음 날짜로 채워요. 채운 뒤 수정할 수 있어요.', 'The date and response deadline move to the next same weekday. You can edit them afterwards.')}</p>
              </div>
              <div className="space-y-1 rounded-xl bg-surface px-3 py-2.5 text-sm">
                {lastEvent.title && <p className="font-semibold text-ink">{lastEvent.title}</p>}
                <p className="text-muted">{fmtEvent(lastEvent)}</p>
                {lastEvent.venue && <p className="text-muted">{lastEvent.venue}</p>}
                {lastEvent.memo && <p className="line-clamp-2 text-muted">{lastEvent.memo}</p>}
              </div>
              <Button variant="secondary" full className="text-sm" onClick={loadFromLast}>{L('이 내용으로 채우기', 'Use these details')}</Button>
            </Card>
          )}
          <Field label={L('제목 (선택)', 'Title (optional)')} value={f.title} onChange={set('title')} placeholder={L('일정 이름', 'Event name')} hint={L('비워 두면 날짜로 보여요.', 'If empty, the date is shown instead.')} />
          <div data-tutorial="FIRST_EVENT" data-shake={shaking && dateError ? 'true' : undefined} className={shaking && dateError ? 'shake-once' : undefined} onAnimationEnd={() => setShaking(false)}>
            <Field id={DATE_FIELD_ID} label={L('날짜', 'Date')} type="date" value={f.event_date} onChange={set('event_date')} aria-required="true" error={dateError} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={L('시작', 'Start')} type="time" value={f.start_time} onChange={setStart} />
            <Field label={L('종료', 'End')} type="time" value={f.end_time} onChange={setEnd} hint={endsNextDay(f.start_time, f.end_time) ? L('다음 날 끝나요', 'Ends the next day') : undefined} />
          </div>
          <Field label={L('장소', 'Venue')} value={f.venue} onChange={set('venue')} placeholder={L('체육관 이름', 'Gym name')} />
          <div className="grid grid-cols-2 gap-3">
            <Field label={L('응답 마감 (선택)', 'Response deadline (optional)')} type="date" value={f.rsvp_date} onChange={setRsvpDate} max={f.event_date || undefined} />
            <Field label={L('마감 시각', 'Deadline time')} type="time" value={f.rsvp_time} onChange={set('rsvp_time')} disabled={!f.rsvp_date} />
          </div>
          <p className="-mt-2 px-1 text-xs text-muted">{L('마감 뒤에는 팀원이 응답을 바꿀 수 없어요. 매니저는 대신 바꿀 수 있어요.', "After the deadline, members can't change their reply. Managers can change it for them.")}</p>
          <Field label={L('메모 (선택)', 'Note (optional)')} value={f.memo} onChange={set('memo')} placeholder={L('회비, 준비물, 주차 안내 등', 'Fees, what to bring, parking and so on')} />
          <Field
            label={L('정원 (선택)', 'Capacity (optional)')} type="number" inputMode="numeric" min={1} max={100} value={f.capacity} onChange={set('capacity')} placeholder={L('비우면 제한 없음', 'No limit if empty')}
            hint={f.capacity ? L(`${f.capacity}명이 차면 다음 사람부터 대기예요. 빠지는 사람이 생기면 먼저 대기한 순서로 참석이 돼요.`, `Once ${f.capacity} are going, the next person joins the waitlist. When someone drops out, the waitlist moves up in order.`) : undefined}
          />
          {editId === null && (
            <div>
              <label htmlFor="event-weeks" className="mb-1.5 block text-sm font-medium text-ink">{L('반복', 'Repeat')}</label>
              <select id="event-weeks" value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} aria-describedby="event-weeks-desc" className="block min-h-11 w-full rounded-xl border border-line-field bg-surface px-3.5 text-base text-ink">
                <option value={1}>{L('이번 한 번만', 'Just this once')}</option>
                {[2, 3, 4, 6, 8].map((n) => <option key={n} value={n}>{L(`${n}주 동안 매주`, `Weekly for ${n} weeks`)}</option>)}
              </select>
              {weeks > 1 && <p id="event-weeks-desc" className="mt-1 px-1 text-xs text-muted">{L(`같은 요일 · 시간 · 장소로 ${weeks}개를 만들어요. 응답 마감도 일주일씩 뒤로 가요.`, `Creates ${weeks} events on the same weekday, time and venue. Each response deadline moves a week later too.`)}</p>}
            </div>
          )}
          {m.isError && <Alert>{errMsg(m.error, editId !== null ? L('일정을 수정하지 못했어요.', "Couldn't save the event.") : L('일정을 만들지 못했어요.', "Couldn't create the event."))}</Alert>}
          {/* 지우는 동작이라 빨강 글자. 폼 안이라 type="button" — 없으면 눌렀을 때 폼이 제출된다 */}
          {canDelete && (
            <button
              type="button" disabled={remove.isPending || m.isPending}
              className="min-h-11 w-full text-sm font-semibold text-danger-ink disabled:opacity-50"
              onClick={async () => { if (await confirm({ title: L('일정을 삭제할까요?', 'Delete this event?'), body: L('참석 응답과 팀 배정도 함께 삭제되고 되돌릴 수 없어요.', "Replies and the squad split are deleted too. This can't be undone."), confirmLabel: L('일정 삭제', 'Delete event'), danger: true })) remove.mutate() }}
            >
              {L('일정 삭제', 'Delete event')}
            </button>
          )}
        </Content>
        <BottomAction>
          <div data-tutorial="FIRST_EVENT">
            {/* 버튼은 늘 켜 둔다 — 꺼져 있으면 왜 안 되는지 알 길이 없었다. 날짜가 비었으면 눌렀을 때 그 칸을 표시한다 (U-C).
                수정 화면이 값을 불러오는 동안만 꺼 둔다 (아직 채워지지 않은 값을 저장하지 않게) */}
            <Button type="submit" full loading={m.isPending} disabled={editId !== null && !prefilled}>{editId !== null ? L('수정 내용 저장', 'Save changes') : L('등록하고 응답 받기', 'Create and open responses')}</Button>
          </div>
        </BottomAction>
      </form>
    </Screen>
  )
}
