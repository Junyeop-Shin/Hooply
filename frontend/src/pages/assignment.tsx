/**
 * S-12 배정 실행 · S-13 배정 결과(매니저) · S-14 배정 결과(플레이어) — F5 · F6 · F7 · F15.
 *
 * 3팀(v1.7): 참석이 15명을 넘으면 "3팀으로 나누기" 체크 → 블랙 · 화이트 · 레드 세 칸. 결과에서는 한 명을 고른 뒤 옮길 팀을 고른다.
 *   18명이 넘는데 2팀이면 3팀을 권하는 안내만 붙인다 — 2팀도 그대로 짤 수 있다.
 * S-12: 대기 칸(참석자 칩) + 블랙/화이트(/레드) 팀 칸. 칩을 길게(여기서는 탭) 다중 선택 → 같은 팀으로 묶기 / 갈라놓기 /
 *       블랙·화이트에 사전 배치. 제약을 바꿀 때마다 프리플라이트(validate)로 실행 버튼을 잠근다 (FR-20).
 *       게스트의 "묶기 제안"은 배지로 보이고 승인하면 묶음이 된다 (guest-feature-spec 6절).
 * S-13: 전략 3탭, 팀 카드(평균·편차·포지션), 설명, 두 선수 탭해서 교체, 확정.
 * S-14: 내 팀 강조, 배정 포지션, 상대 팀, 문장 설명. 수치 없음.
 */
import { Fragment, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { errorMessage, errorMessageWithDetails as errMsg } from '../api/client'
import { confirm, toast } from '../store/feedback'
import { CLOSE_RSVP_DONE } from '../lib/copy'
import { invalidateAssignment, invalidateEvent } from '../lib/invalidate'
import { fromConstraintSet, isEmptyDraft, keepAttendees, readAssignDraft, writeAssignDraft } from '../lib/assign-draft'
import { assignmentsApi } from '../api/assignments'
import { eventsApi } from '../api/events'
import { POSITIONS, type AttendanceView, type CandidateView, type ConstraintSet, type SquadView, type Strategy } from '../api/types'
import { Alert, Button, Card, GradeDot, LoadError, SectionTitle, Spinner } from '../components/ui'
import { inSameLock, mergeLock } from '../lib/locks'
import { BottomAction, Content, Screen, TopBar, useFinish } from '../components/layout'
import { FirstTimeTip } from '../components/tutorial'
import { AiExplainCard } from '../components/ai-cards'
import { MarkLegend, SquadCard, rosterKey, type Marks } from '../components/adopted'
import { THREE_TEAM_FROM, THREE_TEAM_SUGGEST_FROM, shownSquadName, squadName, squadStyle } from '../lib/squads'
import { useDebounced } from '../lib/typewriter'
import { L, isEn, people } from '../lib/i18n'

const STRATEGY_LABEL: Record<Strategy, string> = { SKILL: L('실력 우선', 'Skill first'), CHEMISTRY: L('친화도 우선', 'Chemistry first'), BALANCED: L('종합', 'Balanced') }
const teamName = squadName
/** 참석 N명을 T팀으로 가장 고르게: 21·3 → "7 · 7 · 7" */
const splitText = (n: number, t: number) => Array.from({ length: t }, (_, i) => Math.floor(n / t) + (i < n % t ? 1 : 0)).join(' · ')
const toTeam = (no: number) => L(`${teamName(no)} 팀으로`, `Move to ${teamName(no)}`)
/** from 팀 칸에서 to 팀 칸으로 — 칸이 오른쪽이면 "레드 팀으로 →", 왼쪽이면 "← 블랙 팀으로" */
const moveLabel = (from: number, to: number, text: string) => (to > from ? `${text} →` : `← ${text}`)
const LOCK_COLORS = ['border-court-500 ring-brand-line', 'border-navy-500 ring-navy-200', 'border-emerald-500 ring-emerald-200', 'border-amber-500 ring-amber-200']

/* ============================ S-12 배정 실행 ============================ */
export function AssignPage() {
  const { eventId } = useParams()
  const id = Number(eventId)
  const nav = useNavigate()
  const ev = useQuery({ queryKey: ['events', id], queryFn: () => eventsApi.get(id) })
  const att = useQuery({ queryKey: ['events', id, 'attendances'], queryFn: () => eventsApi.attendances(id) })
  const sug = useQuery({ queryKey: ['events', id, 'suggestions'], queryFn: () => eventsApi.suggestions(id) })
  const [selected, setSelected] = useState<number[]>([])
  const [locks, setLocks] = useState<number[][]>([])
  const [seps, setSeps] = useState<number[][]>([])
  const [pins, setPins] = useState<Record<number, number>>({})
  const [threeChosen, setThreeChosen] = useState(false)
  const [dismissed, setDismissed] = useState<number[]>([])
  const [msg, setMsg] = useState<string | null>(null)
  // 돌아왔을 때 조건 되살리기: 이 탭에서 고치던 조건 > 이 일정의 마지막 실행 조건 (lib/assign-draft)
  // 결과 화면에서 자리를 옮기고 돌아올 수 있어 늘 새로 받는다 (아래 "확정 안 한 배정안" 이 옮긴 것을 알아야 한다)
  const runs = useQuery({ queryKey: ['events', id, 'runs'], queryFn: () => assignmentsApi.runs(id), retry: false, refetchOnMount: 'always' })
  const [hydrated, setHydrated] = useState(false)

  const attendees: AttendanceView[] = useMemo(() => att.data?.items.filter((a) => a.status === 'ATTEND') ?? [], [att.data])
  const byId = useMemo(() => new Map(attendees.map((a) => [a.player.id, a.player])), [attendees])
  // 15명이 넘으면 3팀으로 나눌지 묻는다. 인원이 줄면 다시 2팀
  const canThree = attendees.length >= THREE_TEAM_FROM
  const teams: 2 | 3 = canThree && threeChosen ? 3 : 2
  const squadNos = teams === 3 ? [1, 2, 3] : [1, 2]
  const activePins = useMemo(() => Object.fromEntries(Object.entries(pins).filter(([, sq]) => sq <= teams)) as Record<number, number>, [pins, teams])
  const body = useMemo(() => ({
    team_count: teams,
    strategies: ['SKILL', 'CHEMISTRY', 'BALANCED'] as Strategy[],
    constraints: { lock_groups: locks, separate_groups: seps, pins: Object.entries(activePins).map(([pid, sq]) => ({ player_id: Number(pid), squad_no: sq })) } as ConstraintSet,
  }), [locks, seps, activePins, teams])

  // 조건을 바꿀 때마다 부르지 않고 0.3초 모아서. 조합마다 쌓이는 캐시는 1분만 둔다 (조건을 되돌렸을 때 다시 묻지 않게)
  const settledBody = useDebounced(body, 300)
  const validate = useQuery({
    queryKey: ['events', id, 'validate', settledBody], queryFn: () => assignmentsApi.validate(id, settledBody),
    enabled: attendees.length > 0, gcTime: 60_000, placeholderData: (prev) => prev,
  })
  const run = useMutation({
    mutationFn: () => assignmentsApi.run(id, body),
    onSuccess: (r) => nav(`/assignments/runs/${r.id}`),
    onError: (e) => toast(errMsg(e, L('팀을 배정하지 못했어요.', "Couldn't split the squads.")), 'error'),
  })
  const qc = useQueryClient()
  const closeRsvp = useMutation({
    mutationFn: () => eventsApi.closeRsvp(id),
    onSuccess: () => {
      invalidateEvent(qc, id, ev.data?.team_id)
      toast(CLOSE_RSVP_DONE, 'info', {
        label: L('되돌리기', 'Undo'),
        run: () => eventsApi.reopenRsvp(id).then(() => invalidateEvent(qc, id, ev.data?.team_id), (e) => toast(errMsg(e, L('응답을 다시 열지 못했어요.', "Couldn't reopen responses.")), 'error')),
      })
    },
    onError: (e) => toast(errMsg(e, L('마감하지 못했어요.', "Couldn't close responses.")), 'error'),
  })
  const loadLast = useMutation({
    mutationFn: () => assignmentsApi.lastConstraints(id),
    onSuccess: (c) => {
      const ids = new Set(byId.keys())
      setLocks(c.lock_groups.map((g) => g.filter((p) => ids.has(p))).filter((g) => g.length >= 2))
      setSeps(c.separate_groups.map((g) => g.filter((p) => ids.has(p))).filter((g) => g.length >= 2))
      setPins(Object.fromEntries(c.pins.filter((p) => ids.has(p.player_id)).map((p) => [p.player_id, p.squad_no])))
      setMsg(L('지난 일정의 조건을 불러왔어요. 이번에 불참인 사람은 뺐어요.', 'Loaded the rules from the last event. People not going this time were left out.'))
    },
    onError: (e) => toast(errMsg(e, L('지난 일정의 배정 기록이 없어요.', 'The last event has no squad split to load.')), 'error'),
  })

  useEffect(() => { setSelected((s) => s.filter((pid) => byId.has(pid))) }, [byId])

  // 첫 렌더에서 한 번만 (데이터가 오면) — 렌더 중에 상태를 맞추는 React 의 "이전 렌더 정보로 조정" 방식.
  // 마지막 실행 기록이 늦게 와서 그사이 매니저가 조건을 걸기 시작했으면 덮어쓰지 않는다 (이 탭의 초안은 그 조건 자체라 그대로 쓴다)
  if (!hydrated && att.data) {
    const draft = readAssignDraft(id)
    if (draft || !runs.isLoading) {
      const ids = new Set(attendees.map((a) => a.player.id))
      const last = runs.data?.items[0]
      const untouched = isEmptyDraft({ locks, seps, pins }) && !threeChosen
      const d = draft ? keepAttendees(draft, ids) : last && untouched ? keepAttendees(fromConstraintSet(last.constraints, last.team_count), ids) : null
      if (d) { setLocks(d.locks); setSeps(d.seps); setPins(d.pins); setThreeChosen(d.three) }
      if (!draft && d && !isEmptyDraft(d)) setMsg(L('지난번 팀을 배정할 때 걸어 둔 조건을 불러왔어요.', 'Loaded the rules from your last squad split.'))
      setHydrated(true)
    }
  }
  // 2팀으로 돌아오면(체크 해제 · 참석이 줄어듦) 레드 칸의 사전 배치는 지운다 — 보이지 않는 채 초안과 "설정 초기화" 에 남지 않게
  if (teams === 2 && Object.values(pins).some((sq) => sq > 2)) setPins(Object.fromEntries(Object.entries(pins).filter(([, sq]) => sq <= 2)) as Record<number, number>)
  // 참석이 바뀌어 빠진 사람은 조건에서도 뺀다 — 이름 없이 번호로 남거나, 그대로 보내 서버가 거절하지 않게
  if (hydrated && att.data) {
    const gone = (p: number) => !byId.has(p)
    if (locks.some((g) => g.some(gone)) || seps.some((g) => g.some(gone)) || Object.keys(pins).some((p) => gone(Number(p)))) {
      const d = keepAttendees({ locks, seps, pins, three: threeChosen }, new Set(byId.keys()))
      setLocks(d.locks); setSeps(d.seps); setPins(d.pins)
    }
  }
  // 고칠 때마다 이 탭에 보관 — 결과 화면에 갔다가 돌아와도 남는다
  useEffect(() => {
    if (hydrated) writeAssignDraft(id, { locks, seps, pins, three: threeChosen })
  }, [hydrated, id, locks, seps, pins, threeChosen])

  const lockIndexOf = (pid: number) => locks.findIndex((g) => g.includes(pid))
  const sepIndexOf = (pid: number) => seps.findIndex((g) => g.includes(pid))
  const toggle = (pid: number) => setSelected((s) => (s.includes(pid) ? s.filter((x) => x !== pid) : [...s, pid]))
  const addLock = (ids: number[]) => { setLocks((l) => mergeLock(l, ids)); setSelected([]) }  // 이미 묶인 사람이 있으면 그 묶음에 합친다
  const addSep = (ids: number[]) => { setSeps((l) => [...l, ids]); setSelected([]) }  // 버튼이 2명일 때만 켜진다
  const pinTo = (sq: number) => { setPins((p) => ({ ...p, ...Object.fromEntries(selected.map((pid) => [pid, sq])) })); setSelected([]) }
  const unpin = (pid: number) => setPins((p) => { const n = { ...p }; delete n[pid]; return n })
  const nextTeam = (sq: number) => (sq % teams) + 1
  const flipPin = (pid: number) => setPins((p) => ({ ...p, [pid]: nextTeam(p[pid]) }))

  if (ev.isLoading || att.isLoading) return <Screen><TopBar title={L('팀 배정', 'Squad split')} back={`/events/${id}`} /><Spinner page /></Screen>
  if (!ev.data) return <Screen><TopBar title={L('팀 배정', 'Squad split')} back={`/events/${id}`} /><Content><LoadError message={errorMessage(ev.error, L('일정을 불러오지 못했어요.', "Couldn't load the event."))} onRetry={() => ev.refetch()} retrying={ev.isFetching} /></Content></Screen>
  const GRADE_ORDER: Record<string, number> = { A: 0, B: 1, C: 2, D: 3, E: 4 }
  const pool = attendees.filter((a) => !activePins[a.player.id]).sort((x, y) => {  // 등급순 — 게스트도 회원과 같이 섞어 정렬
    const gx = x.player.skill_grade ? GRADE_ORDER[x.player.skill_grade] : 9, gy = y.player.skill_grade ? GRADE_ORDER[y.player.skill_grade] : 9
    return gx - gy || x.player.display_name.localeCompare(y.player.display_name)
  })
  // 게스트와 초대한 사람이 이미 같은 묶음이면 승인할 게 없다. 다른 묶음에 있으면 제안은 남기고, 승인하면 두 묶음이 합쳐진다
  const suggestions = (sug.data?.items ?? []).filter((s) => !inSameLock(locks, s.guest.id, s.target.id))
  const approvable = suggestions.filter((s) => !dismissed.includes(s.guest.id))
  const approveAll = () => setLocks((l) => approvable.reduce((acc, s) => mergeLock(acc, [s.guest.id, s.target.id]), l))
  const current = settledBody === body && !validate.isPlaceholderData
  // 검사 자체가 실패(네트워크 · 서버 오류)하면 실행은 막지 않는다 — 실행할 때 서버가 같은 검사를 다시 한다
  const checkFailed = validate.isError && settledBody === body
  const feasible = checkFailed || (current && (validate.data?.feasible ?? false))  // 이전 조건의 검사 결과로 켜지지 않게
  const locked = ev.data.quarter_count > 0  // 경기 기록이 있으면 서버가 422 ASSIGNMENT_LOCKED
  const checking = attendees.length > 0 && !checkFailed && (!current || validate.isLoading)  // 0.3초 모으는 중이거나 확인 요청이 가는 중
  const runHint = locked ? L('경기 기록이 있어 다시 배정할 수 없어요.', "This event has a game record, so you can't split squads again.") : attendees.length === 0 ? L('참석자가 있어야 배정할 수 있어요.', 'You need people going before you can split squads.') : checking ? L('조건 확인 중…', 'Checking rules…') : !feasible ? L('위 안내대로 조건을 풀면 배정할 수 있어요.', 'Fix the rules as noted above to split squads.') : null
  const hasConstraints = locks.length > 0 || seps.length > 0 || Object.keys(pins).length > 0
  // 확정하지 않은 실행은 하나만 남는다(새로 나누면 지워진다) — 그 안으로 돌아가는 길과, 직접 옮긴 안을 지우기 전 확인 (docs/09 2-4)
  const pendingRun = runs.data?.items.find((r) => !r.candidates.some((c) => c.is_adopted))
  const pendingEdited = !!pendingRun?.candidates.some((c) => c.squads.some((sq) => sq.manual_override_ids.length > 0))
  const runAsk = async () => {
    if (pendingEdited && !(await confirm({ title: L('직접 옮긴 배정안이 지워져요', 'Your moves will be lost'), body: L('확정하지 않은 배정안에서 옮겨 둔 자리는 새로 배정하면 사라져요. 그래도 새로 배정할까요?', 'Moves you made in the unconfirmed options are lost when you split again. Split again anyway?'), confirmLabel: L('새로 배정하기', 'Split again'), danger: true }))) return
    run.mutate()
  }
  const loadLastAsk = async () => {
    if (hasConstraints && !(await confirm({ title: L('지난 일정 조건으로 바꿀까요?', "Replace with the last event's rules?"), body: L('지금 걸어 둔 묶기 · 갈라놓기 · 미리 배치는 지워져요.', 'Your current Keep together, Keep apart and Pre-assign rules will be cleared.'), confirmLabel: L('불러오기', 'Load') }))) return
    loadLast.mutate()
  }

  return (
    <Screen>
      <TopBar title={L('팀 배정', 'Squad split')} back={`/events/${id}`} right={<button className="-mr-1 min-h-11 px-2 text-xs font-semibold text-brand-ink disabled:opacity-50" disabled={loadLast.isPending} onClick={loadLastAsk}>{L('지난 조건 불러오기', 'Load last rules')}</button>} />
      <Content>
        <FirstTimeTip id="assign" />
        {msg && <Alert kind="info">{msg}</Alert>}
        {locked && <Alert kind="warn">{L('경기 기록이 있는 일정은 팀을 다시 배정할 수 없어요. 경기 기록을 먼저 삭제해 주세요.', "Once an event has a game record, you can't split squads again. Delete the game record first.")}</Alert>}
        {ev.data.rsvp_open && (
          <Card className="flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold text-ink">{L('아직 참석 응답을 받고 있어요', 'Responses are still open')}</p>
              <p className="text-xs text-muted">{L('지금 마감하면 참석자가 확정되고 팀원은 응답을 바꿀 수 없어요.', "Closing now locks in who's going, and members can no longer change their reply.")}</p>
            </div>
            <Button variant="secondary" className="shrink-0 whitespace-nowrap text-sm" loading={closeRsvp.isPending} onClick={() => closeRsvp.mutate()}>{L('응답 마감', 'Close responses')}</Button>
          </Card>
        )}
        {pendingRun && !locked && (
          <Card className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">{L('확정하지 않은 배정안이 있어요', 'You have unconfirmed options')}</p>
              <p className="text-xs text-muted">{pendingEdited ? L('직접 옮긴 자리까지 그대로 있어요. ', 'Your moves are still there. ') : ''}{L('새로 배정하면 이 안은 지워져요.', 'Splitting again deletes these options.')}</p>
            </div>
            <Button variant="secondary" className="shrink-0 whitespace-nowrap text-sm" onClick={() => nav(`/assignments/runs/${pendingRun.id}`)}>{L('이어 보기', 'View options')}</Button>
          </Card>
        )}
        {ev.data.adopted_candidate_id && <Alert kind="warn">{L('이미 확정된 배정이 있어요. 새로 배정한 안을 확정하기 전까지는 지금 배정이 그대로 보여요.', 'Squads are already confirmed. They stay as they are until you confirm a new option.')}</Alert>}

        {canThree && (
          <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-line bg-surface p-4">
            <input type="checkbox" checked={teams === 3} onChange={(e) => setThreeChosen(e.target.checked)} className="size-5 shrink-0 accent-brand" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink">{L('3팀으로 배정', 'Make 3 squads')}</span>
              <span className="block text-xs text-muted">{L(`참석 ${attendees.length}명을 ${splitText(attendees.length, 3)}명씩 블랙 · 화이트 · 레드로 나눠요. 경기 기록은 쿼터마다 뛴 두 팀을 골라요.`, `Splits the ${attendees.length} going into Black, White and Red (${splitText(attendees.length, 3)}). When you record scores, you pick the two squads that played each quarter.`)}</span>
              {teams === 2 && attendees.length >= THREE_TEAM_SUGGEST_FROM && (
                <span className="mt-1.5 block text-xs font-semibold text-brand-ink">
                  {L(`2팀이면 한 팀이 ${splitText(attendees.length, 2)}명이라 많이 쉬어요. 3팀으로 배정해 보는 건 어때요?`, `With 2 squads of ${splitText(attendees.length, 2)}, many people sit out. Try making 3 squads.`)}
                </span>
              )}
            </span>
          </label>
        )}

        {suggestions.length > 0 && (
          <section>
            <SectionTitle action={approvable.length >= 2 && (
              <button className="-my-2 min-h-11 px-1 text-xs font-semibold text-brand-ink" onClick={approveAll}>{L(`모두 승인 (${approvable.length})`, `Approve all (${approvable.length})`)}</button>
            )}>{L('묶기 제안', 'Keep together requests')} {suggestions.length}</SectionTitle>
            <div className="space-y-2">
              {suggestions.map((s) => {
                const off = dismissed.includes(s.guest.id)
                const group = locks[lockIndexOf(s.target.id)]  // 초대한 사람이 이미 묶여 있으면 그 묶음에 추가된다
                return (
                  <Card key={s.guest.id} className={`flex items-center gap-3 py-3 ${off ? 'opacity-60' : ''}`}>
                    <p className="min-w-0 flex-1 text-sm leading-snug text-ink">
                      {group
                        ? (isEn
                          ? <>Add guest <b>{s.guest.display_name}</b> to <b>{s.target.display_name}</b>'s Keep together group ({people(group.length)})?</>
                          : <>게스트 <b>{s.guest.display_name}</b>님을 <b>{s.target.display_name}</b>님 묶음({group.length}명)에 함께 넣을까요?</>)
                        : (isEn
                          ? <>Keep guest <b>{s.guest.display_name}</b> on the same squad as <b>{s.target.display_name}</b>?</>
                          : <>게스트 <b>{s.guest.display_name}</b>님을 <b>{s.target.display_name}</b>님과 같은 팀으로 묶을까요?</>)}
                    </p>
                    {off ? (
                      <button className="-my-2 min-h-11 px-2 text-xs font-semibold text-brand-ink" onClick={() => setDismissed((d) => d.filter((x) => x !== s.guest.id))}>{L('다시 보기', 'Show again')}</button>
                    ) : (
                      <>
                        <Button variant="secondary" className="px-3 text-xs" onClick={() => addLock([s.guest.id, s.target.id])}>{L('승인', 'Approve')}</Button>
                        <button className="-my-2 -mr-2 min-h-11 min-w-11 px-2 text-xs text-muted" onClick={() => setDismissed((d) => [...d, s.guest.id])}>{L('묶지 않기', 'Dismiss')}</button>
                      </>
                    )}
                  </Card>
                )
              })}
            </div>
          </section>
        )}

        <section>
          <SectionTitle action={
            <span className="-my-2 flex gap-1">
              {selected.length > 0 && <button className="min-h-11 px-1.5 text-xs text-muted" onClick={() => setSelected([])}>{L('선택 해제', 'Deselect all')}</button>}
              {hasConstraints && (
                <button
                  className="min-h-11 px-1.5 text-xs font-semibold text-danger-ink"
                  onClick={async () => { if (await confirm({ title: L('조건을 초기화할까요?', 'Reset all rules?'), body: L('묶기 · 갈라놓기 · 미리 배치가 모두 사라져요.', 'All Keep together, Keep apart and Pre-assign rules will be cleared.'), confirmLabel: L('초기화', 'Reset'), danger: true })) { setLocks([]); setSeps([]); setPins({}); setSelected([]) } }}
                >
                  {L('조건 초기화', 'Reset rules')}
                </button>
              )}
            </span>
          }>
            {L(`대기 칸 · 참석자 ${attendees.length}명 `, `Pool · ${attendees.length} going `)}{Object.keys(activePins).length > 0 && L(`(미리 배치 ${Object.keys(activePins).length}명 제외)`, `(${Object.keys(activePins).length} pre-assigned not shown)`)}
          </SectionTitle>
          <Card>
            {/* 3열 낮은 칩 — 한 줄에 둘씩이면 16명에 여덟 줄이라 아래 "미리 배치" 칸이 화면 밖으로 밀렸다 */}
            <div className="grid grid-cols-3 gap-1.5">
              {pool.map((a) => {
                const p = a.player
                const on = selected.includes(p.id)
                const li = lockIndexOf(p.id)
                const si = sepIndexOf(p.id)
                return (
                  <button
                    key={p.id}
                    onClick={() => toggle(p.id)}
                    aria-pressed={on}
                    className={`relative flex min-h-11 min-w-0 items-center gap-1 rounded-xl border-2 bg-surface pl-1 pr-1.5 text-[13px] font-semibold ${on ? 'border-court-500 bg-brand-soft ring-2 ring-brand-line' : li >= 0 ? LOCK_COLORS[li % LOCK_COLORS.length] + ' ring-2' : si >= 0 ? 'border-dashed border-danger-line' : 'border-line'}`}
                  >
                    <GradeDot grade={p.skill_grade} small />
                    <span className="min-w-0 flex-1 truncate text-left">{p.display_name}</span>
                    {li >= 0 ? <span className="shrink-0 text-[11px] font-bold text-muted">{L('묶', 'T')}{li + 1}</span>
                      : si >= 0 ? <span className="shrink-0 text-[11px] font-bold text-danger-ink">{L('갈', 'A')}{si + 1}</span>
                      : <span className="shrink-0 text-[11px] text-faint">{p.kind === 'GUEST' ? 'G' : p.primary_position ?? '?'}</span>}
                    {a.team_lock_request_player_id && li < 0 && <span className="absolute -right-1 -top-1.5 rounded-full bg-brand px-1.5 text-[9px] text-on-brand">{L('제안', 'Request')}</span>}
                  </button>
                )
              })}
              {pool.length === 0 && <p className="col-span-3 text-sm text-muted">{L('아직 참석한다고 답한 사람이 없어요. 일정 화면에서 응답을 기다려 주세요.', 'No one is going yet. Wait for replies on the event screen.')}</p>}
            </div>
            {selected.length >= 2 && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="secondary" className="text-sm" onClick={() => addLock(selected)}>{L(`같은 팀으로 묶기 (${selected.length})`, `Keep together (${selected.length})`)}</Button>
                <Button variant="link" className="text-sm" disabled={selected.length !== 2} onClick={() => addSep(selected)}>{L('갈라놓기', 'Keep apart')}</Button>
                {selected.length !== 2 && <p className="w-full text-xs text-muted">{L('갈라놓기는 2명만 골라 주세요', 'To keep apart, pick exactly 2 people')}</p>}
              </div>
            )}
            {selected.length >= 1 && (
              <div className="mt-2 flex gap-2">
                {squadNos.map((sq) => (
                  <button key={sq} onClick={() => pinTo(sq)} className={`min-h-11 flex-1 rounded-xl border text-sm font-semibold ${squadStyle(sq).card}`}>{L(`${teamName(sq)} 팀에 배치`, `Pre-assign to ${teamName(sq)}`)}</button>
                ))}
              </div>
            )}
            {(locks.length > 0 || seps.length > 0) && (
              <div className="mt-3 space-y-1 text-xs text-muted">
                {locks.map((g, i) => <p key={`l${i}`} className="flex items-center gap-1"><span className={`inline-block size-2 shrink-0 rounded-full ${['bg-court-500', 'bg-navy-500', 'bg-emerald-500', 'bg-amber-500'][i % 4]}`} /><span className="min-w-0 flex-1">{L('묶음', 'Together')} {i + 1}: {g.map((p) => byId.get(p)?.display_name).join(' · ')}</span> <button className="-my-2 min-h-11 shrink-0 px-2 font-semibold text-brand-ink" aria-label={L(`묶음 ${i + 1} 풀기`, `Clear Together ${i + 1}`)} onClick={() => setLocks((l) => l.filter((_, j) => j !== i))}>{L('풀기', 'Clear')}</button></p>)}
                {seps.map((g, i) => <p key={`s${i}`} className="flex items-center gap-1"><span className="min-w-0 flex-1">{L('갈라놓기', 'Apart')} {i + 1}: {g.map((p) => byId.get(p)?.display_name).join(' ↔ ')}</span> <button className="-my-2 min-h-11 shrink-0 px-2 font-semibold text-brand-ink" aria-label={L(`갈라놓기 ${i + 1} 풀기`, `Clear Apart ${i + 1}`)} onClick={() => setSeps((l) => l.filter((_, j) => j !== i))}>{L('풀기', 'Clear')}</button></p>)}
              </div>
            )}
          </Card>
        </section>

        <div className={`grid gap-2 ${teams === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {squadNos.map((sq) => {
            const list = attendees.filter((a) => activePins[a.player.id] === sq)
            const st = squadStyle(sq)
            const narrow = teams === 3
            return (
              <div key={sq} className={`min-h-24 rounded-2xl border-2 ${narrow ? 'p-2' : 'p-3'} ${st.card}`}>
                <p className={`${narrow ? 'text-xs' : 'text-sm'} font-bold`}>{L(`${teamName(sq)} 팀 ${narrow ? '' : '미리 배치 '}(${list.length}명)`, `${teamName(sq)} ${narrow ? '' : 'pre-assigned '}(${list.length})`)}</p>
                {list.length === 0 ? <p className={`mt-3 text-center text-[11px] ${st.sub}`}>{narrow ? L('고른 뒤 배치해 주세요', 'Pick, then pre-assign') : L('이름을 고른 뒤 배치해 주세요', 'Pick names above, then pre-assign')}</p> : (
                  <ul className={`mt-2 space-y-1 ${narrow ? 'text-xs' : 'text-sm'}`}>
                    {list.map((a) => (
                      <li key={a.player.id} className="space-y-0.5">
                        <span className="block truncate">{a.player.display_name}</span>
                        <span className="flex shrink-0 gap-2">
                          <button onClick={() => flipPin(a.player.id)} className={`-my-1 min-h-11 text-[11px] font-semibold ${st.sub}`}>{moveLabel(sq, nextTeam(sq), toTeam(nextTeam(sq)))}</button>
                          <button onClick={() => unpin(a.player.id)} aria-label={L(`${a.player.display_name} 미리 배치 빼기`, `Remove ${a.player.display_name} from pre-assign`)} className={`-my-1 min-h-11 min-w-11 text-[11px] ${st.sub}`}>{L('빼기', 'Remove')}</button>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </div>

        {checkFailed && (
          <Alert kind="warn">
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0 flex-1">{L('조건을 미리 확인하지 못했어요. 그대로 눌러도 팀을 배정할 때 다시 확인해요.', "Couldn't check the rules ahead of time. You can still go ahead; they are checked again when you split squads.")}</span>
              <button type="button" onClick={() => validate.refetch()} disabled={validate.isFetching} className="-my-2 min-h-11 shrink-0 px-2 text-sm font-semibold underline underline-offset-2 disabled:opacity-50">{L('다시 확인', 'Check again')}</button>
            </div>
          </Alert>
        )}
        {validate.data && !checkFailed && (
          <div className="space-y-1">
            {validate.data.violations.map((v, i) => <Alert key={i}>{v.message}{v.player_ids.length ? ` — ${v.player_ids.map((p) => byId.get(p)?.display_name ?? p).join(', ')}` : ''}</Alert>)}
            {validate.data.warnings.map((w, i) => <Alert key={`w${i}`} kind="warn">{w}</Alert>)}
          </div>
        )}
      </Content>
      <BottomAction>
        {runHint && <p className="mb-2 px-1 text-xs text-muted" role="status">{runHint}</p>}
        <Button full loading={run.isPending} disabled={!feasible || locked} onClick={runAsk}>{teams === 3 ? L('3팀 배정안 만들기 (3가지)', 'Split into 3 squads (3 options)') : L('3가지 배정안 만들기', 'Split squads (3 options)')}</Button>
      </BottomAction>
    </Screen>
  )
}

/* ============================ S-13 결과 (매니저) ============================ */
export function RunResultPage() {
  const { runId } = useParams()
  const id = Number(runId)
  const finish = useFinish()
  const qc = useQueryClient()
  const run = useQuery({ queryKey: ['runs', id], queryFn: () => assignmentsApi.getRun(id) })
  // 확정한 일정에서 "팀 고치기" 로 왔으면 확정 결과 화면 하나만 되감는다 (배정 실행 화면을 거치지 않았다)
  const fromEvent = (useLocation().state as { fromEvent?: boolean } | null)?.fromEvent === true
  const backDepth = fromEvent ? 1 : 2
  // 쿼터 기록이 생긴 일정은 확정안을 고칠 수 없다 (서버 422 ASSIGNMENT_LOCKED) — 일정을 같이 읽어 미리 잠근다
  const ev = useQuery({ queryKey: ['events', run.data?.event_id], queryFn: () => eventsApi.get(run.data!.event_id), enabled: !!run.data })
  const [chosenTab, setTab] = useState<number | null>(null)
  // 팀 번호 → 그 팀에서 고른 사람들 (많아야 두 팀). 묶음은 한 명을 탭해도 그룹 전체가 들어온다
  const [pick, setPick] = useState<Record<number, number[]>>({})
  const noPick: Record<number, number[]> = {}
  // 옮기기 · 되돌리기는 이 실행만 바뀐다. 확정이나 확정한 안을 고치면 일정 화면(배정 결과) · 전술 추천 · AI 도 바뀐다
  const refresh = (events = false) => {
    qc.invalidateQueries({ queryKey: ['runs', id] })
    if (events && run.data) invalidateAssignment(qc, run.data.event_id, ev.data?.team_id)
  }
  const isAdopted = (cid: number) => run.data?.candidates.some((c) => c.id === cid && c.is_adopted) ?? false
  const exchange = useMutation({
    mutationFn: ({ cid, a, b, to }: { cid: number; a: number[]; b: number[]; to?: number }) => assignmentsApi.exchange(cid, a, b, to),
    onSuccess: (_c, v) => { setPick(noPick); refresh(isAdopted(v.cid)) },
    onError: (e) => toast(errMsg(e, L('옮기지 못했어요.', "Couldn't make the move.")), 'error'),
  })
  const reset = useMutation({
    mutationFn: (cid: number) => assignmentsApi.reset(cid),
    onSuccess: (_c, cid) => { setPick(noPick); refresh(isAdopted(cid)) },
    onError: (e) => toast(errMsg(e, L('되돌리지 못했어요.', "Couldn't undo the moves.")), 'error'),
  })
  const adopt = useMutation({
    mutationFn: (cid: number) => assignmentsApi.adopt(cid),
    onSuccess: () => { refresh(true); finish(`/events/${run.data!.event_id}`, backDepth) },  // 일정 → 배정 → 배정안 을 되감아 일정으로. 뒤로는 일정 목록
    onError: (e) => toast(errMsg(e, L('확정하지 못했어요.', "Couldn't confirm the squads.")), 'error'),
  })

  if (run.isLoading) return <Screen><TopBar title={L('배정 결과', 'Split results')} back="/" /><Spinner page /></Screen>
  if (!run.data) return <Screen><TopBar title={L('배정 결과', 'Split results')} back="/" /><Content><LoadError message={errMsg(run.error, L('결과를 불러오지 못했어요.', "Couldn't load the results."))} onRetry={() => run.refetch()} retrying={run.isFetching} /></Content></Screen>
  const r = run.data
  const adoptedIdx = r.candidates.findIndex((c) => c.is_adopted)
  const tab = chosenTab ?? Math.max(adoptedIdx, 0)  // 확정한 실행이면 확정한 안부터 연다
  const cand: CandidateView = r.candidates[Math.min(tab, r.candidates.length - 1)]
  const adoptedAny = adoptedIdx >= 0
  // 확정한 안도 쿼터 기록 전까지는 고칠 수 있다 — 바꾸면 팀원에게 바로 보인다
  const editable = !(cand.is_adopted && (ev.data?.quarter_count ?? 0) > 0)
  // 제약 표시용: 이 run 에 걸린 묶기 / 갈라놓기 / 사전 배치
  const marks = constraintMarks(r.constraints)
  const squadOf = (pid: number) => cand.squads.find((s) => s.members.some((m) => m.id === pid))?.squad_no
  const sepPartner = (pid: number) => marks.sepGroup.get(pid)?.find((x) => x !== pid)
  const lockMates = (pid: number) => marks.lockGroups.get(pid) ?? [pid]  // 묶음이면 그룹 전체, 아니면 본인만
  const toggleMany = (list: number[], ids: number[]) => (ids.every((x) => list.includes(x)) ? list.filter((x) => !ids.includes(x)) : [...list.filter((x) => !ids.includes(x)), ...ids])
  const onPick = (squadNo: number, pid: number) => {
    if (!editable) return
    const partner = sepPartner(pid)
    const partnerSq = partner !== undefined ? squadOf(partner) : undefined
    if (partner !== undefined && partnerSq !== undefined && partnerSq !== squadNo) {
      // 갈라놓은 사람은 다른 팀의 짝과 함께 잡힌다 → 두 사람의 팀을 통째로 바꾸는 것만 가능
      const already = Object.values(pick).some((ids) => ids.includes(pid))
      setPick(already ? noPick : { [squadNo]: lockMates(pid), [partnerSq]: lockMates(partner) })
      return
    }
    setPick((p) => {
      const others = Object.entries(p).filter(([k, ids]) => Number(k) !== squadNo && ids.length)
      // 다른 팀에 갈라놓은 쌍이 잡혀 있거나, 이미 다른 두 팀에서 골랐으면 풀고 새로 고른다
      const reset = others.some(([, ids]) => ids.some((x) => sepPartner(x) !== undefined)) || (others.length >= 2)
      const base = reset ? noPick : p
      const next = { ...base, [squadNo]: toggleMany(base[squadNo] ?? [], lockMates(pid)) }
      return Object.fromEntries(Object.entries(next).filter(([, ids]) => ids.length)) as Record<number, number[]>
    })
  }
  const picked = Object.entries(pick).map(([k, ids]) => [Number(k), ids] as const).filter(([, ids]) => ids.length).sort((x, y) => x[0] - y[0])
  const pickedSep = picked.some(([, ids]) => ids.some((x) => sepPartner(x) !== undefined))
  const hasPick = picked.length > 0
  const three = cand.squads.length === 3
  const label = (ids: readonly number[]) => L(ids.length === 1 ? '1명' : `${ids.length}명`, people(ids.length))

  return (
    <Screen>
      <TopBar title={L('배정 결과', 'Split results')} back={`/events/${r.event_id}/assign`} />
      <div className="grid grid-cols-3 border-b border-line bg-surface" role="tablist" aria-label={L('배정안', 'Options')}>
        {r.candidates.map((c, i) => (
          <button key={c.id} type="button" role="tab" aria-selected={tab === i} onClick={() => { setTab(i); setPick({}) }} className={`flex min-h-11 flex-col items-center justify-center py-1.5 text-sm font-semibold ${tab === i ? 'border-b-2 border-court-500 text-brand-ink' : 'text-muted'}`}>
            <span>{STRATEGY_LABEL[c.strategy]}{c.is_adopted ? ' ✓' : ''}</span>
            <span className="text-[11px] font-normal text-muted">{L('실력 차', 'Skill gap')} <span className="font-display text-sm font-semibold">{c.metrics.skill_spread}</span></span>
          </button>
        ))}
      </div>
      <Content>
       {/* key: 배정안 탭을 바꾸면 내용이 살짝 올라오며 바뀐다 — 같은 틀이라 바뀐 줄 모르고 지나치기 쉬웠다 (tab-swap, index.css) */}
       <div key={cand.id} role="tabpanel" aria-label={L(`${STRATEGY_LABEL[cand.strategy]} 배정안`, `${STRATEGY_LABEL[cand.strategy]} option`)} className="tab-swap space-y-4">
        {r.warnings.map((w, i) => <Alert key={i} kind="warn">{w}</Alert>)}
        <div className="space-y-1 rounded-xl bg-surface px-3 py-2 text-xs text-muted">
          {/* 영어는 말의 순서가 달라 문단을 통째로 가른다 — 한국어 쪽은 그대로 */}
          {isEn
            ? <p>Expected point difference per quarter <b className="font-display text-base text-ink">{cand.metrics.skill_spread}</b> · the gap we expect in one quarter when {three ? 'the strongest and weakest squads' : 'the two squads'} play each other. The closer to 0, the more even the split.</p>
            : <p>한 쿼터 예상 점수 차 <b className="font-display text-base text-ink">{cand.metrics.skill_spread}</b>점 · {three ? '가장 강한 팀과 가장 약한 팀이 붙었을 때' : '두 팀이 붙었을 때'} 한 쿼터에 날 것으로 예상되는 점수 차예요. 0에 가까울수록 고르게 나뉜 거예요.</p>}
          <p>{L('균형 점수', 'Balance score')} <b className="font-display text-base text-ink">{cand.total_score}</b>{L(' · 실력 차 · 포지션 · 같이 뛰고 싶은 사람을 합친 점수예요. 낮을수록 고르게 나뉜 거예요.', ' · combines skill gap, positions and who people would like to play with. Lower means a more even split.')}</p>
        </div>
        {cand.metrics.manually_edited && (
          <div className="flex items-center justify-between rounded-xl bg-warn-soft px-3 py-2 text-xs text-warn-ink">
            <span>{L('직접 옮긴 사람이 있어요 (↔ 표시).', 'Some people were moved by hand (marked ↔).')}</span>
            <button className="-my-2 -mr-1 min-h-11 shrink-0 px-1 font-semibold text-brand-ink disabled:opacity-50" disabled={reset.isPending || !editable} onClick={async () => { if (await confirm({ title: L('직접 옮긴 것을 모두 되돌릴까요?', 'Undo all your moves?'), body: L('앱이 처음 나눈 배정안으로 돌아가요.', 'The option goes back to how the app first split it.'), confirmLabel: L('되돌리기', 'Undo') })) reset.mutate(cand.id) }}>{L('옮긴 것 되돌리기', 'Undo moves')}</button>
          </div>
        )}
        <div className={`grid gap-2 ${three ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {cand.squads.map((s) => (
            <SquadCard key={s.squad_no} squad={s} picked={pick[s.squad_no] ?? []} onPick={(pid) => onPick(s.squad_no, pid)} showSkill marks={marks} narrow={three} />
          ))}
        </div>
        <MarkLegend squads={cand.squads} marks={marks} />
        {cand.is_adopted && editable && <p className="rounded-xl bg-brand-soft px-3 py-2 text-xs text-brand-ink">{L('확정한 팀이에요. 옮기거나 맞바꾸면 팀원에게 바로 보여요.', 'These squads are confirmed. Any move or swap shows to members right away.')}</p>}
        {!hasPick && editable && (
          <p className="px-1 text-center text-xs text-faint">
            {three ? L('사람을 누른 뒤 옮길 팀을 고르거나, 두 팀에서 골라 맞바꿀 수 있어요.', 'Tap people, then pick the squad to move them to, or pick from two squads to swap.') : L('한 명을 누르면 다른 팀으로 옮기고, 양 팀에서 골라 맞바꿀 수 있어요.', 'Tap one person to move them to the other squad, or pick from both squads to swap.')}{L(' 팀에는 최소 5명이 남아야 해요.', ' Each squad must keep at least 5 people.')}
            {(marks.locked.size > 0 || marks.pinned.size > 0 || marks.sepGroup.size > 0) && <><br />{L('묶은 사람은 함께 움직이고, 미리 배치한 사람은 그대로, 갈라놓은 사람은 짝과 팀을 맞바꿔요.', 'People kept together move together, pre-assigned people stay put, and people kept apart swap squads with their pair.')}</>}
          </p>
        )}
        <AiExplainCard candidateId={cand.id} rosterKey={rosterKey(cand.squads)} fallbackText={cand.explanation} />
        <PositionTable squads={cand.squads} />
       </div>
      </Content>
      <BottomAction>
        {/* 고른 동안에는 옮기기 · 맞바꾸기를 아래 고정 칸에 — 팀 카드 아래로 내려가야 보이던 버튼 */}
        {editable && hasPick ? (
          <div className="space-y-2">
            {picked.length === 1 && cand.squads.filter((s) => s.squad_no !== picked[0][0]).map((s) => (
              <Button key={s.squad_no} full disabled={exchange.isPending} loading={exchange.isPending && exchange.variables?.to === s.squad_no} onClick={() => exchange.mutate({ cid: cand.id, a: [...picked[0][1]], b: [], to: s.squad_no })}>
                {moveLabel(picked[0][0], s.squad_no, L(`선택한 ${label(picked[0][1])}을 ${toTeam(s.squad_no)} 옮기기`, `Move ${people(picked[0][1].length)} to ${teamName(s.squad_no)} squad`))}
              </Button>
            ))}
            {picked.length === 2 && (
              <>
                <p className="px-1 text-center text-xs text-muted">{L(`${teamName(picked[0][0])} 팀 ${label(picked[0][1])} ↔ ${teamName(picked[1][0])} 팀 ${label(picked[1][1])}`, `${people(picked[0][1].length)} from ${teamName(picked[0][0])} ↔ ${people(picked[1][1].length)} from ${teamName(picked[1][0])}`)}</p>
                <Button full loading={exchange.isPending} onClick={() => exchange.mutate({ cid: cand.id, a: [...picked[0][1]], b: [...picked[1][1]] })}>
                  {pickedSep ? L('갈라놓은 두 사람의 팀 맞바꾸기', 'Swap squads for the two kept apart') : picked.every(([, ids]) => ids.length === 1) ? L('두 사람 맞바꾸기', 'Swap the two people') : L('서로 맞바꾸기', 'Swap the selected people')}
                </Button>
              </>
            )}
            {pickedSep && <p className="px-1 text-center text-xs text-muted">{L('갈라놓은 사람은 한 명만 옮길 수 없어요. 두 사람의 팀을 통째로 맞바꿀 수만 있어요.', "People kept apart can't be moved one at a time. You can only swap the two between squads.")}</p>}
            {!pickedSep && picked.some(([, ids]) => ids.some((x) => marks.locked.has(x))) && <p className="px-1 text-center text-xs text-muted">{L('묶은 사람들은 함께 선택되고 함께 옮겨져요.', 'People kept together are selected and moved together.')}</p>}
          </div>
        ) : cand.is_adopted ? (
          <Button full variant="secondary" onClick={() => finish(`/events/${r.event_id}`, backDepth)}>{L('확정된 결과 보기', 'View confirmed squads')}</Button>
        ) : (
          <Button full loading={adopt.isPending} onClick={async () => { if (await confirm({ title: L(`[${STRATEGY_LABEL[cand.strategy]}] 배정안으로 확정할까요?`, `Confirm the [${STRATEGY_LABEL[cand.strategy]}] option?`), body: L(`참석자에게 보여요.${adoptedAny ? ' 먼저 확정한 배정은 취소돼요.' : ''}`, `Everyone going will see it.${adoptedAny ? ' The squads confirmed earlier are replaced.' : ''}`), confirmLabel: L('확정', 'Confirm') })) adopt.mutate(cand.id) }}>
            {L('이 배정안으로 확정', 'Confirm this option')}
          </Button>
        )}
      </BottomAction>
    </Screen>
  )
}

/** run 의 제약을 표시용으로 정리한다: player_id → 묶음 번호·묶음 멤버 / 사전 배치 여부 / 갈라놓기 그룹 */
function constraintMarks(c: ConstraintSet): Marks {
  const locked = new Map<number, number>()
  const lockGroups = new Map<number, number[]>()
  c.lock_groups.forEach((g, i) => g.forEach((pid) => { locked.set(pid, i + 1); lockGroups.set(pid, g) }))
  const pinned = new Set(c.pins.map((p) => p.player_id))
  const sepGroup = new Map<number, number[]>()
  c.separate_groups.forEach((g) => g.forEach((pid) => sepGroup.set(pid, g)))
  return { locked, lockGroups, pinned, sepGroup }
}

function PositionTable({ squads }: { squads: SquadView[] }) {
  return (
    <Card>
      <p className="mb-2 text-sm font-bold text-ink">{L('포지션별 인원', 'Players by position')}</p>
      <div className="grid grid-cols-6 gap-1 text-center text-xs">
        <span />
        {POSITIONS.map((p) => <span key={p} className="font-semibold text-muted">{p}</span>)}
        {squads.map((s) => (
          <Fragment key={s.squad_no}>
            <span className="text-left font-semibold text-ink">{shownSquadName(s.squad_name)}</span>
            {POSITIONS.map((p) => {
              const n = Object.values(s.assigned_positions).filter((x) => x === p).length
              return <span key={`${s.squad_no}${p}`} className={`rounded py-0.5 ${n ? 'bg-info-soft text-ink' : 'bg-danger-soft text-danger-ink'}`}>{n}</span>
            })}
          </Fragment>
        ))}
      </div>
    </Card>
  )
}

/* ============================ S-14 확정 결과 (전원) ============================ */
/** 예전 배정 결과 주소(/events/:id/assignment) — 이제 일정 화면이 곧 배정 결과라 그리로 보낸다 */
export function AdoptedPage() {
  const { eventId } = useParams()
  return <Navigate to={`/events/${eventId}`} replace />
}
