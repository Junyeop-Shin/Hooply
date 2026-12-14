/**
 * 지난 기록 추가 (매니저) — 앱을 쓰기 전 모임의 참석 · 경기 기록을 남긴다 (팀 관리 → 지난 기록 추가).
 * 1) 날짜 · 시간 · 장소 → 2) 참석한 팀원 체크 + 게스트 이름 추가 (+ 사람마다 그날 뛴 팀) → 3) 기존 경기 기록 화면(S-15)으로 이동.
 * 모두 팀을 고르면(팀마다 5명 이상) 그 팀으로 배정을 만들어 확정해 둔다 — 쿼터마다 그 팀 사람이 미리 체크돼 쉰 사람만 풀면 된다.
 * 일정은 2단계의 맨 아래 버튼을 누를 때 만든다 — 그 전에 나가도 빈 "지난 일정"이 남지 않게.
 * 기존 일정 · 게스트 · 쿼터 API 를 그대로 쓴다.
 */
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { errorMessage as errMsg } from '../api/client'
import { toast } from '../store/feedback'
import { invalidateEvent } from '../lib/invalidate'
import { assignmentsApi } from '../api/assignments'
import { eventsApi } from '../api/events'
import { teamsApi } from '../api/teams'
import { localISODate, type PlayerCard } from '../api/types'
import { squadName, squadStyle } from '../lib/squads'
import { Alert, Avatar, Badge, Button, Card, Field, LoadError, SectionTitle, Spinner } from '../components/ui'
import { BottomAction, Content, Screen, TopBar } from '../components/layout'

type GuestChoice = { existing_player_id: number } | { force_new: true }
type LocalGuest = { key: number; name: string; height: number | null; grade: number | null }

export function PastRecordPage() {
  const { teamId } = useParams()
  const id = Number(teamId)
  const nav = useNavigate()
  const qc = useQueryClient()
  const [step, setStep] = useState<1 | 2>(1)
  const [f, setF] = useState({ title: '', event_date: '', start_time: '10:00', end_time: '12:00', venue: '' })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const players = useQuery({ queryKey: ['team', id, 'players'], queryFn: () => teamsApi.players(id), enabled: step === 2 })
  const [attending, setAttending] = useState<number[]>([])
  const [guests, setGuests] = useState<LocalGuest[]>([])
  const [guestName, setGuestName] = useState('')
  const [guestHeight, setGuestHeight] = useState('')
  const [guestGrade, setGuestGrade] = useState('')
  // 그날 뛴 팀 — 'm<선수 id>' · 'g<게스트 key>' → 1 블랙 · 2 화이트 (없으면 아직 안 고름)
  const [team, setTeam] = useState<Record<string, 1 | 2>>({})
  const cycleTeam = (k: string) => setTeam((t) => { const n = { ...t }; if (!n[k]) n[k] = 1; else if (n[k] === 1) n[k] = 2; else delete n[k]; return n })
  const [guestPid, setGuestPid] = useState<Record<number, number>>({})  // 등록한 게스트 key → 선수 id (팀 배정에 쓴다)
  // 저장하다 중간에 실패했을 때 다시 누르면 이어서 하도록, 이미 만든 일정과 반영한 사람을 기억한다
  const [eventId, setEventId] = useState<number | null>(null)
  const [synced, setSynced] = useState<number[]>([])
  const [sent, setSent] = useState<number[]>([])
  const [similar, setSimilar] = useState<{ guest: LocalGuest; items: PlayerCard[] } | null>(null)

  const members = players.data?.items.filter((p) => p.kind === 'MEMBER') ?? []
  const count = attending.length + guests.length
  const keys = [...attending.map((m) => `m${m}`), ...guests.map((g) => `g${g.key}`)]
  const black = keys.filter((k) => team[k] === 1).length, white = keys.filter((k) => team[k] === 2).length
  const allPicked = count > 0 && black + white === count
  const presetTeams = allPicked && black >= 5 && white >= 5  // 팀마다 5명은 있어야 배정이 된다 (인원이 달라도 된다)

  const addGuest = () => {
    if (!guestName.trim()) return
    setGuests([...guests, { key: Date.now(), name: guestName.trim(), height: guestHeight ? Number(guestHeight) : null, grade: guestGrade ? Number(guestGrade) : null }])
    setGuestName(''); setGuestHeight(''); setGuestGrade('')
  }

  // 일정 만들기 → 참석 반영 → 게스트 등록. 같은 이름의 지난 게스트가 있으면 멈추고 같은 사람인지 묻는다(pick 으로 이어서)
  const save = useMutation({
    mutationFn: async (pick?: { key: number; choice: GuestChoice }) => {
      const payload = { title: f.title || '지난 일정', event_date: f.event_date, start_time: f.start_time || undefined, end_time: f.end_time || undefined, venue: f.venue || undefined }
      const ev = eventId === null ? await eventsApi.create(id, payload) : await eventsApi.update(eventId, payload)
      setEventId(ev.id)
      const pidOf = { ...guestPid }  // 이번 실행에서 등록한 게스트까지 — 상태는 다음 렌더에야 바뀐다
      for (const m of members) {
        const on = attending.includes(m.id)
        if (on === synced.includes(m.id)) continue
        await eventsApi.setAttendance(ev.id, m.id, on ? 'ATTEND' : 'ABSENT')
        setSynced((prev) => (on ? [...prev, m.id] : prev.filter((x) => x !== m.id)))
      }
      for (const g of guests) {
        if (sent.includes(g.key)) continue
        const r = await eventsApi.registerGuest(ev.id, { display_name: g.name, height_cm: g.height, skill_grade: g.grade, team_lock_request: false, ...(pick?.key === g.key ? pick.choice : {}) })
        if (r.kind === 'similar') return { ask: { guest: g, items: r.similar } }
        setSent((prev) => [...prev, g.key])
        pidOf[g.key] = r.view.player.id
        setGuestPid({ ...pidOf })
      }
      if (presetTeams) {
        // 모두 미리 배치 → 어느 전략이든 같은 팀이라 첫 안을 확정한다
        const pins = [
          ...attending.map((m) => ({ player_id: m, squad_no: team[`m${m}`] })),
          ...guests.map((g) => ({ player_id: pidOf[g.key], squad_no: team[`g${g.key}`] })),
        ]
        const run = await assignmentsApi.run(ev.id, { team_count: 2, strategies: ['BALANCED'], constraints: { lock_groups: [], separate_groups: [], pins } })
        await assignmentsApi.adopt(run.candidates[0].id)
      }
      return { done: ev.id }
    },
    onSuccess: (r) => {
      if (r.ask) { setSimilar(r.ask); return }
      invalidateEvent(qc, r.done, id)
      nav(`/events/${r.done}/quarters`, { replace: true })
    },
    onError: (e) => toast(errMsg(e, eventId === null ? '일정을 만들지 못했어요.' : '저장 중 문제가 생겼어요. 다시 눌러 주세요.'), 'error'),
    onSettled: (r) => { if (!r?.ask) setSimilar(null) },
  })

  if (step === 1) {
    return (
      <Screen>
        <TopBar title="지난 기록 추가" back={`/teams/${id}/members`} />
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); setStep(2) }} className="flex flex-1 flex-col">
          <Content>
            <Alert kind="info">앱을 쓰기 전에 했던 경기를 남겨요. 날짜와 참석한 사람을 고르고 쿼터 점수를 적으면 실력에 그대로 반영돼요.</Alert>
            <Field label="제목 (선택)" value={f.title} onChange={set('title')} placeholder="지난 일정" />
            <Field label="날짜" type="date" value={f.event_date} onChange={set('event_date')} max={localISODate()} required />
            <div className="grid grid-cols-2 gap-3">
              <Field label="시작" type="time" value={f.start_time} onChange={set('start_time')} />
              <Field label="종료" type="time" value={f.end_time} onChange={set('end_time')} />
            </div>
            <Field label="장소 (선택)" value={f.venue} onChange={set('venue')} />
          </Content>
          <BottomAction><Button type="submit" full disabled={!f.event_date}>다음 · 참석한 사람 고르기</Button></BottomAction>
        </form>
      </Screen>
    )
  }

  return (
    <Screen>
      {/* 뒤로는 날짜 단계로 — 고른 사람은 그대로 남는다 */}
      <TopBar title="참석한 사람" back={`/teams/${id}/members`} beforeBack={() => { setStep(1); return false }} />
      <Content>
        <section>
          <SectionTitle>팀원 · 참석 {attending.length}명</SectionTitle>
          {players.isLoading ? <Spinner /> : !players.data ? (
            <LoadError message={errMsg(players.error, '팀원을 불러오지 못했어요.')} onRetry={() => players.refetch()} retrying={players.isFetching} />
          ) : (
            <Card className="divide-y divide-line p-0">
              {members.map((p) => {
                const on = attending.includes(p.id)
                return (
                  <label key={p.id} className="flex min-h-12 items-center gap-3 px-4 py-2">
                    <input type="checkbox" checked={on} disabled={save.isPending} onChange={() => setAttending(on ? attending.filter((x) => x !== p.id) : [...attending, p.id])} className="size-5 accent-brand" />
                    <Avatar name={p.display_name} src={p.profile_image_url} size="sm" />
                    <span className="flex-1 text-sm font-semibold text-ink">{p.display_name}</span>
                    <span className="text-xs text-faint">{p.primary_position ?? ''}</span>
                    {on && <TeamToggle no={team[`m${p.id}`]} name={p.display_name} disabled={save.isPending} onClick={(e) => { e.preventDefault(); cycleTeam(`m${p.id}`) }} />}
                  </label>
                )
              })}
            </Card>
          )}
        </section>

        <section>
          <SectionTitle>게스트 · {guests.length}명</SectionTitle>
          <Card className="space-y-3">
            {guests.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {guests.map((g) => (
                  <span key={g.key} className={`inline-flex items-center gap-1.5 rounded-full bg-sunken pl-1 text-xs font-semibold text-ink ${sent.includes(g.key) ? 'pr-2.5' : ''}`}>
                    <TeamToggle no={team[`g${g.key}`]} name={g.name} disabled={save.isPending} onClick={() => cycleTeam(`g${g.key}`)} small />
                    {g.name}{g.grade ? <span className="text-faint">{g.grade}</span> : null}
                    {/* 이미 일정에 넣은 게스트는 여기서 빼지 않는다 (경기 기록 화면의 명단에서 뺄 수 있다) */}
                    {!sent.includes(g.key) && <button className="-my-2 flex min-h-11 min-w-9 items-center justify-center text-faint" onClick={() => { setGuests(guests.filter((x) => x.key !== g.key)); if (similar?.guest.key === g.key) setSimilar(null) }} disabled={save.isPending} aria-label={`${g.name} 빼기`}>×</button>}
                  </span>
                ))}
              </div>
            )}
            {similar ? (
              <div className="space-y-2">
                <p className="text-sm text-ink">{similar.guest.name} — 같은 이름의 게스트가 있어요. 같은 사람이면 골라 주세요. 기록이 이어져요.</p>
                {similar.items.map((p) => (
                  <button key={p.id} disabled={save.isPending} onClick={() => save.mutate({ key: similar.guest.key, choice: { existing_player_id: p.id } })} className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-line px-3 py-2 text-left active:bg-surface-2 disabled:opacity-50">
                    <Avatar name={p.display_name} src={p.profile_image_url} size="sm" />
                    <span className="flex-1 text-sm font-semibold text-ink">{p.display_name}</span>
                    <Badge>{p.playable_positions.join(' · ') || '포지션 없음'}</Badge>
                    <span className="text-xs font-semibold text-brand-ink">같은 사람</span>
                  </button>
                ))}
                <Button variant="secondary" full className="text-sm" loading={save.isPending} onClick={() => save.mutate({ key: similar.guest.key, choice: { force_new: true } })}>다른 사람 · 새 게스트로 추가</Button>
              </div>
            ) : (
              <div className="flex gap-2">
                <input value={guestName} onChange={(e) => setGuestName(e.target.value)} aria-label="게스트 이름" placeholder="게스트 이름" maxLength={50} className="min-h-11 min-w-0 flex-1 rounded-xl border border-line-field px-3.5 text-base outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addGuest() } }} />
                <input value={guestHeight} onChange={(e) => setGuestHeight(e.target.value.replace(/\D/g, '').slice(0, 3))} inputMode="numeric" aria-label="게스트 키 (cm)" placeholder="키" className="min-h-11 w-16 rounded-xl border border-line-field px-2.5 text-base outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand" />
                {/* 대략적인 실력 1 초보 … 5 우리 팀 최상위. 비우면 팀 평균 */}
                <select value={guestGrade} onChange={(e) => setGuestGrade(e.target.value)} aria-label="게스트 대략적인 실력 (1 초보 … 5 최상위)" className="min-h-11 w-16 rounded-xl border border-line-field bg-surface px-1.5 text-base text-ink outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand">
                  <option value="">실력</option>
                  {[1, 2, 3, 4, 5].map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
                <Button variant="secondary" disabled={!guestName.trim() || save.isPending} onClick={addGuest}>추가</Button>
              </div>
            )}
          </Card>
        </section>
        <p className="px-1 text-xs text-muted">
          {presetTeams ? `블랙 ${black}명 · 화이트 ${white}명 — 쿼터마다 그 팀 사람이 미리 체크돼요. 쉰 사람만 체크를 해제해 주세요.`
            : allPicked ? `블랙 ${black}명 · 화이트 ${white}명 — 팀마다 5명은 있어야 미리 나눌 수 있어요. 이대로면 쿼터마다 뛴 5명을 직접 골라요.`
            : '이름 옆 팀 버튼을 눌러 그날 뛴 팀을 고르세요(안 고름 → 블랙 → 화이트). 모두 고르면 쿼터마다 그 팀 사람이 미리 체크돼요. 고르지 않으면 쿼터마다 뛴 5명을 직접 골라요.'}
        </p>
      </Content>
      <BottomAction>
        {count < 10 && <p className="mb-2 text-center text-xs text-muted">참석 10명부터 기록할 수 있어요 · 지금 {count}명</p>}
        <Button full disabled={count < 10 || similar !== null} loading={save.isPending} onClick={() => save.mutate(undefined)}>경기 기록하러 가기</Button>
      </BottomAction>
    </Screen>
  )
}

/** 그날 뛴 팀 — 누를 때마다 안 고름 → 블랙 → 화이트 */
function TeamToggle({ no, name, onClick, disabled, small }: { no: 1 | 2 | undefined; name: string; onClick: (e: React.MouseEvent) => void; disabled?: boolean; small?: boolean }) {
  return (
    <button
      type="button" disabled={disabled} onClick={onClick} aria-label={`${name} 팀: ${no ? squadName(no) : '안 고름'} (눌러서 바꾸기)`}
      className={`flex shrink-0 items-center justify-center rounded-lg border text-xs font-bold ${small ? '-my-2 min-h-11 min-w-12 px-1' : 'min-h-11 min-w-16 px-2'} ${no ? squadStyle(no).card : 'border-dashed border-line bg-surface text-faint'}`}
    >
      {no ? squadName(no) : '팀?'}
    </button>
  )
}
