/**
 * S-15 쿼터 기록 (F8). 설계서 2.4절·2.5절: 기록은 매니저가 **활동이 끝난 뒤** 한 번에 입력한다.
 *
 * - 쿼터 카드 세로 누적형: 카드마다 스코어 스테퍼 2개 + 사이드별 출전 5명 체크 그리드 + 쿼터 길이(기본 8분, 1~10분).
 * - 체크 그리드 순서: 그 팀에 배정된 사람이 맨 위, 그 아래에 접힌 **다른 팀 사람**(경기 중 팀을 옮긴 경우 펴서 체크),
 *   카드 맨 아래에 두 팀 공통의 "명단에 사람 넣기" (늦게 온 회원 · 당일 처음 온 게스트). 잘못 넣은 사람도 그 패널에서 뺀다.
 *   별도의 명단 요약 섹션은 두지 않는다 — 확정 배정은 일정 화면에서 보고, 여기서는 체크 칸 자체가 명단이다.
 * - 출전 명단은 확정 배정을 기본값으로 삼되 그날 실제로 온 사람에 맞춰 고칠 수 있다 (2.5절 "인원이 매번 가변").
 *   어느 쿼터에 이미 체크된 사람은 그 사이드 명단에서 자동으로 유지된다 — 옮겨도 지난 쿼터 기록이 깨지지 않는다.
 * - 새 쿼터는 두 팀 명단 **전원이 체크된 채로** 시작한다 — 쉰 사람만 풀면 된다. 팀이 딱 5명이면 그대로가 정답이고,
 *   6~7명이면 5명이 넘어 저장되지 않으므로 손대지 않은 명단이 "뛴 것" 으로 저장되는 일이 없다 (X-6).
 * - 저장은 5명씩 채운 쿼터만 보낸다. 덜 채운 새 쿼터는 이 기기에 남기고 화면에 머문다 (X-19). 마지막 쿼터까지 지우고 저장하면 기록 전체를 지운다 (X-12).
 * - 저장 전 입력은 localStorage 에 임시 저장한다 (5.4절 네트워크 오류 대비).
 * - 플레이어에게는 읽기 전용 결과 화면.
 * - 3팀(v1.7): 쿼터 카드 위에 작게 "대진"(첫째 칸 팀 vs 둘째 칸 팀)을 고른다. 두 칸은 그 쿼터에 뛴 두 팀이 되고,
 *   명단·색·득점 칸 이름이 그 팀을 따른다. 결과 화면은 칸 합계 대신 팀별 쿼터 · 득실 · 승패를 보여 준다.
 * - 쿼터 카드는 components/quarter-card, "명단에 사람 넣기" 패널은 components/quarter-roster, 결과 표시(점수 머리 · 결과표 · 출전 쿼터 수)는
 *   components/quarter-result, 초안의 타입과 React 를 모르는 판단은 lib/quarter-draft 에 있다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { ApiError, errorMessage, errorMessageWithDetails as errMsg } from '../api/client'
import { confirm, toast } from '../store/feedback'
import { assignmentsApi } from '../api/assignments'
import { eventsApi } from '../api/events'
import { quartersApi } from '../api/quarters'
import { teamsApi } from '../api/teams'
import type { PlayerCard, QuarterIn, Side } from '../api/types'
import { shownSquadName, squadName } from '../lib/squads'
import { L, isEn, count } from '../lib/i18n'
import { DEFAULT_DURATION, draftMatchesServer, everyone, isPristineQuarter, lineupSig, scoreTone, serverKey, splitForSave, stub, toDrafts, uniq, type Draft, type Extra, type SideKey } from '../lib/quarter-draft'
import { invalidateEvent } from '../lib/invalidate'
import { Alert, Button, Card, LoadError, Spinner } from '../components/ui'
import { BottomAction, Content, Screen, TopBar, useGoBack } from '../components/layout'
import { QuarterCard } from '../components/quarter-card'
import { PlayTime, ScoreBoard, SquadTable } from '../components/quarter-result'
import { FirstTimeTip } from '../components/tutorial'

const draftKey = (eventId: number) => `quarters-draft-${eventId}`
const emptyExtra: Extra = {}
/** 영어 문장에 넣는 쿼터 번호 목록 — "Quarter 3" · "Quarters 3, 4" */
const quartersEn = (nos: number[]) => `${nos.length === 1 ? 'Quarter' : 'Quarters'} ${nos.join(', ')}`

export function QuartersPage() {
  const { eventId } = useParams()
  const id = Number(eventId)
  const goBack = useGoBack()
  const qc = useQueryClient()
  const ev = useQuery({ queryKey: ['events', id], queryFn: () => eventsApi.get(id) })
  const att = useQuery({ queryKey: ['events', id, 'attendances'], queryFn: () => eventsApi.attendances(id) })
  const adopted = useQuery({ queryKey: ['events', id, 'adopted'], queryFn: () => assignmentsApi.adopted(id), retry: false })
  // 404 만 "확정한 팀이 없다". 통신 오류를 "없다"로 읽으면 참석자 전원이 양쪽에 깔린 쿼터가 만들어진다
  const adoptFailed = adopted.isError && !adopted.data && !(adopted.error instanceof ApiError && adopted.error.status === 404)
  const saved = useQuery({ queryKey: ['events', id, 'quarters'], queryFn: () => quartersApi.list(id) })
  const [quarters, setQuarters] = useState<Draft[] | null>(null)
  const [extra, setExtra] = useState<Extra>(emptyExtra)
  const [restored, setRestored] = useState(false)
  const [addFor, setAddFor] = useState<number | null>(null)  // 명단에 사람 넣기 패널이 열린 쿼터 카드 index
  const [openOther, setOpenOther] = useState<Record<string, boolean>>({})  // "다른 팀" 명단을 편 칸 (쿼터 index + 칸)
  const [openQ, setOpenQ] = useState<Record<number, boolean>>({})  // 쿼터 번호 → 편/접은 상태. 없으면 5명씩 채운 쿼터는 접고 마지막 쿼터는 편다

  const role = ev.data?.my_role
  const isManager = role === 'MANAGER'
  const isRecorder = role === 'RECORDER'  // 기록원 — 팀 배정이 확정된 일정만 기록한다 (아래 canRecord)
  const teamId = ev.data?.team_id
  // 명단에 넣을 수 있는 사람 전체 — 팀 회원과 팀의 게스트 기록까지 (참석 응답을 안 한 사람도 포함)
  const members = useQuery({ queryKey: ['team', teamId, 'players'], queryFn: () => teamsApi.players(teamId!), enabled: !!teamId && (isManager || isRecorder) })
  const teamGuests = useQuery({ queryKey: ['team', teamId, 'guests'], queryFn: () => teamsApi.guests(teamId!), enabled: !!teamId && (isManager || isRecorder) })

  /** id → 카드. 참석자·팀 회원·게스트·확정 배정·이미 저장된 라인업을 모두 합친다 */
  const people = useMemo(() => {
    const byId = new Map<number, PlayerCard>()
    const put = (p: PlayerCard) => { if (!byId.has(p.id)) byId.set(p.id, p) }
    ;(att.data?.items ?? []).forEach((a) => put(a.player))
    adopted.data?.squads.forEach((s) => s.members.forEach(put))
    ;(members.data?.items ?? []).forEach(put)
    ;(teamGuests.data?.items ?? []).forEach(put)
    saved.data?.items.forEach((q) => q.lineups.forEach((l) => put(stub(l.player_id, l.display_name))))
    return byId
  }, [att.data, adopted.data, members.data, teamGuests.data, saved.data])

  const attendIds = useMemo(() => (att.data?.items ?? []).filter((a) => a.status === 'ATTEND').map((a) => a.player.id), [att.data])
  /** 팀 번호 → 확정 배정 명단 */
  const squadIds = useMemo(() => Object.fromEntries((adopted.data?.squads ?? []).map((s) => [s.squad_no, s.members.map((m) => m.id)])) as Record<number, number[]>, [adopted.data])
  const hasAssignment = (squadIds[1]?.length ?? 0) > 0
  // 입력할 수 있는 사람: 매니저는 언제나, 기록원은 확정된 팀이 있을 때만 (서버도 그 밖에는 403 FORBIDDEN_ROLE)
  const canRecord = isManager || (isRecorder && hasAssignment)
  const teamCount = Math.max(2, adopted.data?.squads.length ?? 2)
  const squadNos = useMemo(() => Array.from({ length: teamCount }, (_, i) => i + 1), [teamCount])
  // 저장된 편 이름은 한국어 기본값이라 영어 화면에서는 shownSquadName 으로 바꿔 보인다 (한국어 화면에서는 저장된 그대로)
  const nameOfSquad = (no: number) => shownSquadName(adopted.data?.squads.find((s) => s.squad_no === no)?.squad_name ?? squadName(no))

  /** 팀별 출전 후보: 확정 배정(없으면 참석자 전원) + 이미 그 팀으로 기록된 사람 + 매니저가 추가한 사람 */
  const pool = useMemo(() => {
    const used = (sq: number) => (quarters ?? []).flatMap((q) => [...(q.home === sq ? q.black : []), ...(q.away === sq ? q.white : [])])
    const build = (sq: number) => {
      const base = hasAssignment ? squadIds[sq] ?? [] : attendIds
      return uniq([...base, ...used(sq), ...(extra[sq] ?? [])]).map((pid) => people.get(pid) ?? stub(pid, `#${pid}`))
    }
    return Object.fromEntries(squadNos.map((sq) => [sq, build(sq)])) as Record<number, PlayerCard[]>
  }, [quarters, extra, people, squadIds, attendIds, hasAssignment, squadNos])

  const nameOf = (pid: number) => people.get(pid)?.display_name ?? `#${pid}`

  // 임시 저장이 어느 서버 기록을 바탕으로 고친 것인지 — 서버 기록이 그대로일 때만 임시 저장을 되살린다
  const serverBase = useMemo(() => serverKey(saved.data?.items ?? []), [saved.data])
  const fromServer: Draft[] = useMemo(() => toDrafts(saved.data?.items ?? []), [saved.data])
  // 초안을 만들 때의 서버 기록 — 임시 저장의 base 는 이 값이다. 뒤에서 서버 기록이 바뀌어도(다른 기기에서 저장) 초안의 바탕은 그대로
  const base = useRef<{ key: string; drafts: Draft[] } | null>(null)
  // 초안을 만든 뒤 서버 기록이 달라졌는데 매니저가 이미 고치고 있던 경우 — 저장을 막고 다시 불러오게 한다
  const [conflict, setConflict] = useState(false)
  const adoptServer = useCallback((next: Draft[]) => {
    base.current = { key: serverBase, drafts: fromServer }
    setQuarters(next); setConflict(false)
  }, [serverBase, fromServer])

  /** 기록이 없을 때 미리 만들어 두는 빈 쿼터 1개 — 배정 팀원 전원을 체크해 둔다 (쉰 사람만 풀면 된다) */
  const seeded = useCallback((): Draft => {
    const lineup = { ...(hasAssignment ? everyone(squadIds[1] ?? [], squadIds[2] ?? []) : { black: [], white: [] }), home: 1, away: 2 }
    return { quarter_no: 1, black_score: 0, white_score: 0, duration_min: DEFAULT_DURATION, ...lineup, seed: lineupSig(lineup) }
  }, [hasAssignment, squadIds])

  // 초기값: 이 서버 기록을 고치던 로컬 임시 저장 > 서버 기록 > (기록 없음) 로컬 임시 저장 > 빈 쿼터 1개
  // 초안이 생긴 뒤 서버 기록이 달라지면(다른 기기에서 저장 · 뒤늦은 재조회): 아직 안 고쳤으면 조용히 새 기록으로 바꿔 끼우고,
  // 고치고 있었으면 알리고 저장을 막는다 (저장은 전체 교체라 다른 기기의 기록을 덮어쓴다)
  useEffect(() => {
    // 서버 기록을 못 받았으면 초안을 만들지 않는다 — 빈 초안을 저장하면 전체 교체(PUT)라 서버 쿼터가 지워진다
    if (!saved.isSuccess || adopted.isLoading || adoptFailed) return
    if (quarters) {
      if (!base.current || base.current.key === serverBase) return
      if (draftMatchesServer(quarters, base.current.drafts)) adoptServer(fromServer.length ? fromServer : [seeded()])
      else setConflict(true)
      return
    }
    const hasSaved = fromServer.length > 0
    base.current = { key: serverBase, drafts: fromServer }
    try {
      const raw = localStorage.getItem(draftKey(id))
      if (raw) {
        const parsed = JSON.parse(raw) as Draft[] | { quarters: Draft[]; extra?: Extra & { black?: number[]; white?: number[] }; base?: string }
        const qs = (Array.isArray(parsed) ? parsed : parsed.quarters)?.map((q) => ({ ...q, home: q.home ?? 1, away: q.away ?? 2 }))  // 예전 형식(배열 · 대진 없음)도 읽는다
        const draftBase = Array.isArray(parsed) ? undefined : parsed.base
        const hasExtra = !Array.isArray(parsed) && Object.values(parsed.extra ?? {}).some((v) => v?.length)
        // 고친 것이 없는 초안(만든 그대로의 빈 쿼터 · 서버 기록 그대로)은 되살리지 않는다 — "되살렸어요" 가 거짓으로 뜬다
        if (qs?.length && (!hasSaved || draftBase === serverBase) && (hasExtra || !draftMatchesServer(qs, fromServer))) {
          setQuarters(qs)
          if (!Array.isArray(parsed) && parsed.extra) {
            const e = parsed.extra
            setExtra(e.black || e.white ? { 1: e.black ?? [], 2: e.white ?? [] } : e)  // 예전 형식은 칸(black/white) 기준
          }
          setRestored(true)
          return
        }
      }
    } catch { /* 저장소 없음 */ }
    setQuarters(hasSaved ? fromServer : [seeded()])
  }, [quarters, saved.isSuccess, adopted.isLoading, adoptFailed, fromServer, serverBase, id, seeded, adoptServer])

  // 임시 저장 — 누를 때마다 쓰지 않고 입력이 0.3초 멈추면 한 번. 바탕이 된 서버 기록(base)을 같이 적는다 — 초안을 만들 때의 것
  const flush = useRef(() => {})
  useEffect(() => {
    if (!quarters || !canRecord) return
    const write = () => {
      try { localStorage.setItem(draftKey(id), JSON.stringify({ quarters, extra, base: base.current?.key ?? serverBase })) } catch { /* ignore */ }
    }
    flush.current = write
    const t = setTimeout(write, 300)
    return () => clearTimeout(t)
  }, [quarters, extra, id, canRecord, serverBase])
  // 0.3초가 되기 전에 화면을 떠나거나 창을 닫아도 마지막 입력이 남게 — 떠날 때 한 번 더 쓴다
  useEffect(() => {
    const f = () => flush.current()
    window.addEventListener('pagehide', f)
    return () => { window.removeEventListener('pagehide', f); f() }
  }, [])

  const save = useMutation({
    mutationFn: (send: Draft[]) => {
      const payload: QuarterIn[] = send.map((q) => ({
        quarter_no: q.quarter_no, black_score: q.black_score, white_score: q.white_score, duration_min: q.duration_min,
        home_squad_no: q.home, away_squad_no: q.away,
        lineups: [...q.black.map((pid) => ({ player_id: pid, side: 'BLACK' as Side })), ...q.white.map((pid) => ({ player_id: pid, side: 'WHITE' as Side }))],
      }))
      return quartersApi.bulkSave(id, payload)
    },
    onSuccess: async (_r, send) => {
      const later = quarters!.filter((q) => !send.includes(q))
      if (later.length > 0) {
        // 덜 채운 쿼터가 남았다 — 화면에 머물고 초안도 이 기기에 둔다. 초안의 바탕을 방금 저장한 기록으로 맞춘다
        // (그 전에 바탕을 비워 둬야 재조회가 "다른 기기의 변경" 으로 보이지 않는다)
        base.current = null
        toast(L(`${send.length}쿼터를 저장했어요. ${later.map((q) => q.quarter_no).join(', ')}쿼터는 출전 인원이 5명이 아니어서 저장하지 않고 이 기기에 남겨 뒀어요.`, `Saved ${count(send.length, 'quarter')}. ${quartersEn(later.map((q) => q.quarter_no))}: not saved because each squad needs exactly 5 players. Kept on this device.`))
        invalidateEvent(qc, id, teamId)
        qc.invalidateQueries({ queryKey: ['team'] }); qc.invalidateQueries({ queryKey: ['profile'] }); qc.invalidateQueries({ queryKey: ['stats'] })
        const r = await saved.refetch()
        if (r.data) base.current = { key: serverKey(r.data.items), drafts: toDrafts(r.data.items) }
        flush.current()
        return
      }
      flush.current = () => {}  // 화면을 떠날 때 방금 지운 임시 저장을 다시 쓰지 않게
      try { localStorage.removeItem(draftKey(id)) } catch { /* ignore */ }
      base.current = null  // 저장한 것이 곧 서버 기록 — 뒤따르는 재조회를 "다른 기기의 변경" 으로 보지 않는다
      // 뛴 사람은 서버가 참석으로 맞춘다. 참석인데 한 쿼터도 안 뛴 사람은 안 왔을 수도, 와서 쉬기만 했을 수도 있어 묻는다 (docs/09 2-1)
      const played = new Set(send.flatMap((q) => [...q.black, ...q.white]))
      const idle = played.size > 0 ? attendIds.filter((pid) => !played.has(pid)) : []
      if (idle.length > 0) {
        const names = idle.map(nameOf)
        const ok = await confirm({
          title: L(`한 쿼터도 안 뛴 참석자가 ${idle.length}명 있어요`, `${count(idle.length, 'person', 'people')} marked as going didn't play a quarter`),
          body: L(`${names.slice(0, 6).join(', ')}${names.length > 6 ? ` 외 ${names.length - 6}명` : ''}. 오지 않았다면 불참으로 바꿀까요? 참석 · 투표에서 빠져요. 와서 쉬기만 했다면 그대로 두세요.`, `${names.slice(0, 6).join(', ')}${names.length > 6 ? ` and ${names.length - 6} more` : ''}. If they didn't come, mark them as not going? They're taken out of attendance and the post-game vote. If they came and only sat out, leave them as they are.`),
          confirmLabel: L('불참으로 바꾸기', 'Mark as not going'), cancelLabel: L('그대로 두기', 'Leave as is'),
        })
        if (ok) {
          try {
            for (const pid of idle) await eventsApi.setAttendance(id, pid, 'ABSENT')
            toast(L(`${idle.length}명을 불참으로 바꿨어요.`, `Marked ${count(idle.length, 'person', 'people')} as not going.`))
          } catch (e) { toast(errMsg(e, L('불참으로 바꾸지 못했어요. 참석 관리에서 바꿔 주세요.', "Couldn't mark them as not going. Change it in Manage attendance.")), 'error') }
        }
      }
      // 이 일정(쿼터 · 상태 · 쿼터 수 · 참석)과 팀 일정 목록 · 리더보드 기간, 실력이 바뀐 팀원 · 프로필 · 기록
      invalidateEvent(qc, id, teamId)
      qc.invalidateQueries({ queryKey: ['team'] }); qc.invalidateQueries({ queryKey: ['profile'] }); qc.invalidateQueries({ queryKey: ['stats'] })
      toast(send.length ? L(`${send.length}쿼터 기록을 저장했어요.`, `Saved scores for ${count(send.length, 'quarter')}.`) : L('경기 기록을 모두 삭제했어요.', 'Deleted the whole game record.'))
      goBack(`/events/${id}`)
    },
    onError: (e) => toast(errMsg(e, L('저장하지 못했어요.', "Couldn't save.")), 'error'),
  })

  if (!ev.data && ev.isError) return <Screen><TopBar title={L('경기 기록', 'Game record')} back={`/events/${id}`} /><Content><LoadError message={errorMessage(ev.error, L('일정을 불러오지 못했어요.', "Couldn't load the event."))} onRetry={() => ev.refetch()} retrying={ev.isFetching} /></Content></Screen>
  if (!quarters && saved.isError) {
    return (
      <Screen>
        <TopBar title={L('경기 기록', 'Game record')} back={`/events/${id}`} />
        <Content><LoadError message={errorMessage(saved.error, L('저장된 경기 기록을 불러오지 못했어요. 불러온 뒤에 수정할 수 있어요.', "Couldn't load the saved game record. You can edit it once it loads."))} onRetry={() => saved.refetch()} retrying={saved.isFetching} /></Content>
      </Screen>
    )
  }
  if (!quarters && adoptFailed) {
    return (
      <Screen>
        <TopBar title={L('경기 기록', 'Game record')} back={`/events/${id}`} />
        <Content><LoadError message={errorMessage(adopted.error, L('확정된 팀 배정을 불러오지 못했어요. 불러온 뒤에 기록할 수 있어요.', "Couldn't load the confirmed squads. You can record scores once they load."))} onRetry={() => adopted.refetch()} retrying={adopted.isFetching} /></Content>
      </Screen>
    )
  }
  if (ev.isLoading || att.isLoading || saved.isLoading || !quarters || !ev.data) return <Screen><TopBar title={L('경기 기록', 'Game record')} back={`/events/${id}`} /><Spinner page /></Screen>
  const total = quarters.reduce((a, q) => ({ black: a.black + q.black_score, white: a.white + q.white_score }), { black: 0, white: 0 })
  const savedCount = saved.data?.summary.quarter_count ?? 0
  const { full, later, blocked } = splitForSave(quarters, fromServer.map((q) => q.quarter_no))
  const emptied = quarters.length === 0 && savedCount > 0  // 마지막 쿼터까지 지웠다
  const clearAll = emptied && isManager  // 저장하면 기록 전체를 지운다 — 매니저만 (기록원이 보내면 서버가 403)
  const onSave = async () => {
    if (clearAll && !(await confirm({ title: L('경기 기록을 모두 삭제할까요?', 'Delete the whole game record?'), body: L(`저장된 ${savedCount}쿼터와 출전 기록이 삭제되고, 실력 지표도 기록 전으로 돌아가요. 삭제한 뒤에는 팀을 다시 배정할 수 있어요.`, `Deletes the ${count(savedCount, 'saved quarter')} and who played in each, and skill ratings go back to where they were before this record. After deleting, you can split squads again.`), confirmLabel: L('모두 삭제', 'Delete all'), danger: true }))) return
    save.mutate(full)
  }
  const update = (i: number, patch: Partial<Draft>) => setQuarters((qs) => qs!.map((q, j) => (j === i ? { ...q, ...patch } : q)))
  const toggle = (i: number, side: SideKey, pid: number) =>
    setQuarters((qs) => qs!.map((q, j) => {
      if (j !== i) return q
      const list = q[side]
      const other = side === 'black' ? q.white : q.black
      if (other.includes(pid)) return q  // 같은 쿼터에 양 팀으로 동시에 뛸 수 없다
      return { ...q, [side]: list.includes(pid) ? list.filter((x) => x !== pid) : [...list, pid] }
    }))
  /** 새 쿼터 — 앞 쿼터의 대진 · 길이를 잇고, 출전은 두 팀 명단 전원을 체크해 둔다 (쉰 사람만 풀면 된다) */
  const addQuarter = () => setQuarters((qs) => {
    const last = qs![qs!.length - 1]
    if (!last) return [seeded()]
    const ids = (sq: number) => (pool[sq] ?? []).map((p) => p.id)
    const lineup = { ...everyone(ids(last.home), ids(last.away)), home: last.home, away: last.away }
    return [...qs!, { quarter_no: last.quarter_no + 1, black_score: 0, white_score: 0, duration_min: last.duration_min, ...lineup, seed: lineupSig(lineup) }]
  })
  /** 3팀 대진 바꾸기 — 한 칸의 팀을 바꾸면 그 칸 출전은 새 팀 전원으로. 이미 다른 칸에 있는 팀을 고르면 두 칸을 맞바꾼다 */
  const setMatchup = (i: number, side: SideKey, sq: number) => setQuarters((qs) => qs!.map((q, j) => {
    if (j !== i) return q
    const cur = side === 'black' ? q.home : q.away
    const other = side === 'black' ? q.away : q.home
    if (sq === cur) return q
    if (sq === other) return { ...q, home: q.away, away: q.home, black: q.white, white: q.black, black_score: q.white_score, white_score: q.black_score }
    const all = (pool[sq] ?? []).map((p) => p.id).filter((pid) => !(side === 'black' ? q.white : q.black).includes(pid))
    return side === 'black' ? { ...q, home: sq, black: all } : { ...q, away: sq, white: all }
  }))
  const removeQuarter = async (i: number) => {
    const q = quarters[i]
    // 점수나 명단을 넣은 쿼터는 한 번 묻는다 (저장 전이라도 손으로 넣은 것이 사라진다)
    if (!isPristineQuarter(q) && !(await confirm({ title: L(`${q.quarter_no}쿼터를 삭제할까요?`, `Delete quarter ${q.quarter_no}?`), body: L(`${nameOfSquad(q.home)} ${q.black_score} : ${q.white_score} ${nameOfSquad(q.away)} · 출전 명단도 함께 빠져요. 아래 저장을 눌러야 실제로 삭제돼요.`, `${nameOfSquad(q.home)} ${q.black_score} : ${q.white_score} ${nameOfSquad(q.away)} · the lineup is removed too. It's only deleted once you save below.`), confirmLabel: L('삭제', 'Delete'), danger: true }))) return
    setQuarters((qs) => qs!.filter((_, j) => j !== i).map((qq, j) => ({ ...qq, quarter_no: j + 1 })))
  }
  const addToSquad = (sq: number, pid: number) => setExtra((e) => ((e[sq] ?? []).includes(pid) ? e : { ...e, [sq]: [...(e[sq] ?? []), pid] }))
  const dropFromSquad = (sq: number, pid: number) => setExtra((e) => ({ ...e, [sq]: (e[sq] ?? []).filter((x) => x !== pid) }))
  /** 어떤 쿼터에도 그 팀으로 체크되지 않았고 확정 배정에도 없는 사람만 명단에서 뺄 수 있다 */
  const removable = (sq: number, pid: number) =>
    (extra[sq] ?? []).includes(pid) && !quarters.some((q) => (q.home === sq && q.black.includes(pid)) || (q.away === sq && q.white.includes(pid)))
  const three = teamCount === 3
  const discardDraft = async () => {
    if (!(await confirm({ title: L('복원한 입력을 버릴까요?', 'Discard the restored input?'), body: L('저장된 기록으로 돌아가요. 버린 입력은 되찾을 수 없어요.', "You go back to the saved record. Discarded input can't be recovered."), confirmLabel: L('버리기', 'Discard'), cancelLabel: L('계속 입력', 'Keep editing'), danger: true }))) return
    try { localStorage.removeItem(draftKey(id)) } catch { /* ignore */ }
    setRestored(false); setExtra(emptyExtra); setOpenOther({})
    adoptServer(fromServer.length ? fromServer : [seeded()])
  }

  // ---- 플레이어 · 확정된 팀이 없는 일정의 기록원: 읽기 전용 ----
  if (!canRecord) {
    const s = saved.data?.summary
    const has = !!s && s.quarter_count > 0
    const myId = att.data?.my_player_id ?? adopted.data?.my_player_id ?? null
    return (
      <Screen>
        {/* 기록이 있으면 점수가 이 화면의 주인공 — 남색 머리에 숫자체로 (docs/11 규칙 3) */}
        <TopBar tone={has ? 'navy' : 'light'} title={L('경기 기록', 'Game record')} back={`/events/${id}`} />
        {has && ((s.team_count ?? 2) === 3
          ? <SquadTable squads={s.squads} quarters={s.quarter_count} />
          : <ScoreBoard black={s.black_total} white={s.white_total} sub={L(`${s.quarter_count}쿼터 · 블랙 ${s.black_wins}승 · 화이트 ${s.white_wins}승`, `${count(s.quarter_count, 'quarter')} · Black ${s.black_wins}W · White ${s.white_wins}W`)} />)}
        <Content>
          {/* 기록이 이미 있는 일정은 팀을 새로 확정할 수 없다 — "확정하면 적을 수 있다"는 말은 기록이 없을 때만 */}
          {isRecorder && <Alert kind="info">{has
            ? L('기록원은 팀 배정이 확정된 일정만 기록할 수 있어요. 이 기록을 고치려면 매니저에게 알려 주세요.', 'A scorekeeper can only record events whose squads are confirmed. To change this record, let a manager know.')
            : L('기록원은 팀 배정이 확정된 일정만 기록할 수 있어요. 매니저가 팀을 확정하면 여기서 바로 적을 수 있어요.', 'A scorekeeper can only record events whose squads are confirmed. Once a manager confirms the squads, you can record right here.')}</Alert>}
          {!has ? !isRecorder && <Alert kind="info">{L('매니저가 경기 뒤에 기록하면 여기에 보여요.', 'Shows up here once a manager records a game.')}</Alert> : (
            <>
              {saved.data!.items.map((q) => {
                const played = q.lineups.some((l) => l.player_id === myId)
                // 내가 뛴 쿼터는 오렌지 테두리 + "출전" — 한눈에 찾게
                const names = (side: Side) => q.lineups.filter((l) => l.side === side).map((l) => l.display_name).join(' · ')
                return (
                  <Card key={q.id} className={`space-y-1 ${played ? 'border-brand ring-1 ring-brand' : ''}`}>
                    <div className="flex items-center justify-between">
                      <p className="flex items-center gap-1.5 font-bold text-ink">{L(`${q.quarter_no}쿼터`, `Quarter ${q.quarter_no}`)}{played && <span className="rounded-md bg-brand-soft px-1.5 py-0.5 text-[11px] font-semibold text-brand-ink">{L('출전', 'Played')}</span>}</p>
                      <p className="text-sm font-bold"><span className={scoreTone(q.black_score, q.white_score)}>{nameOfSquad(q.home_squad_no)} <span className="font-display text-xl">{q.black_score}</span></span> : <span className={scoreTone(q.white_score, q.black_score)}><span className="font-display text-xl">{q.white_score}</span> {nameOfSquad(q.away_squad_no)}</span></p>
                    </div>
                    <p className="text-xs text-muted"><b>{nameOfSquad(q.home_squad_no)}</b> {names('BLACK')}</p>
                    <p className="text-xs text-muted"><b>{nameOfSquad(q.away_squad_no)}</b> {names('WHITE')}</p>
                  </Card>
                )
              })}
              <PlayTime per={s.per_player} squadNos={squadNos} nameOf={nameOfSquad} />
            </>
          )}
        </Content>
      </Screen>
    )
  }

  // ---- 매니저 · 기록원: 입력 ----
  return (
    <Screen>
      <TopBar title={L('경기 기록', 'Game record')} back={`/events/${id}`} right={three ? undefined : <span className="mr-2 text-sm font-bold"><span className={scoreTone(total.black, total.white)}>{L('블랙', 'Black')} <span className="font-display text-lg">{total.black}</span></span> <span className="text-faint">:</span> <span className={scoreTone(total.white, total.black)}><span className="font-display text-lg">{total.white}</span> {L('화이트', 'White')}</span></span>} />
      <Content>
        <FirstTimeTip id="quarters" />
        <p className="px-1 text-xs text-muted">{L('경기가 끝난 뒤 한 번에 입력해 주세요. 저장 전 내용은 이 기기에 임시로 보관돼요.', 'Enter everything at once after the game. Until you save, your input is kept on this device.')}</p>
        {restored && (
          <Alert kind="info">
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0 flex-1">{L('저장하지 않은 입력을 복원했어요.', 'Restored your unsaved input.')}</span>
              <button type="button" onClick={discardDraft} className="-my-2 min-h-11 shrink-0 px-2 text-sm font-semibold underline underline-offset-2">{L('버리고 저장된 기록 보기', 'Discard and view the saved record')}</button>
            </div>
          </Alert>
        )}
        {conflict && (
          <Alert kind="warn">
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0 flex-1">{L('다른 기기에서 기록이 바뀌었어요. 지금 입력을 저장하면 그 기록을 덮어써요 — 다시 불러온 뒤 수정해 주세요.', 'The record was changed on another device. Saving your input now would overwrite it — reload, then make your changes.')}</span>
              <button type="button" onClick={() => { setRestored(false); adoptServer(fromServer.length ? fromServer : [seeded()]) }} className="-my-2 min-h-11 shrink-0 px-2 text-sm font-semibold underline underline-offset-2">{L('다시 불러오기', 'Reload')}</button>
            </div>
          </Alert>
        )}
        {adoptFailed && <LoadError message={L('확정된 팀 배정을 불러오지 못했어요.', "Couldn't load the confirmed squads.")} onRetry={() => adopted.refetch()} retrying={adopted.isFetching} />}
        {!hasAssignment && !adoptFailed && <Alert kind="warn">{L('확정된 팀 배정이 없어 참석자 전원이 양쪽에 보여요. 팀마다 5명씩 골라 주세요.', 'There are no confirmed squads, so everyone going is listed on both sides. Pick 5 players for each squad.')}</Alert>}
        {three && <p className="px-1 text-xs text-muted">{isEn ? <>There are three squads. For each quarter, pick the two squads that played under <b>Matchup</b> above.</> : <>세 팀이에요. 쿼터마다 위의 <b>대진</b>에서 뛴 두 팀을 골라 주세요.</>}</p>}

        {quarters.map((q, i) => (
          <QuarterCard
            key={q.quarter_no} q={q} i={i} quarters={quarters} openQ={openQ} setOpenQ={setOpenQ} three={three} squadNos={squadNos} nameOfSquad={nameOfSquad}
            update={update} toggle={toggle} setMatchup={setMatchup} removeQuarter={removeQuarter}
            people={people} pool={pool} openOther={openOther} setOpenOther={setOpenOther} addFor={addFor} setAddFor={setAddFor}
            id={id} teamId={teamId} attendIds={attendIds} addToSquad={addToSquad} removable={removable} dropFromSquad={dropFromSquad}
          />
        ))}
        <div>
          <Button variant="link" full onClick={addQuarter}>{L('+ 쿼터 추가', '+ Add quarter')}</Button>
          <p className="mt-1 px-1 text-center text-xs text-muted">{L('팀원 전원이 체크된 채로 시작해요. 쉰 사람만 체크를 해제해 주세요.', 'It starts with everyone in both squads checked. Uncheck only those who sat out.')}</p>
        </div>
        {later.length + blocked.length > 0 && <Alert kind="warn">{L(`${[...blocked, ...later].sort((a, b) => a.quarter_no - b.quarter_no).map((q) => `${q.quarter_no}쿼터`).join(', ')}의 출전이 5명이 아니에요.`, `${quartersEn([...blocked, ...later].map((q) => q.quarter_no).sort((a, b) => a - b))}: each squad needs exactly 5 players.`)}</Alert>}
        {saved.data && saved.data.summary.quarter_count > 0 && <PlayTime per={saved.data.summary.per_player} squadNos={squadNos} nameOf={nameOfSquad} />}
        <p className="px-1 text-[11px] text-faint">{L('명단에 넣은 사람: ', 'Added to the roster: ')}{Object.values(extra).flat().length ? uniq(Object.values(extra).flat()).map(nameOf).join(' · ') : L('없음', 'none')}</p>
      </Content>
      <BottomAction>
        {/* 서버 기록을 지금 받은 상태일 때만 저장한다 (불러오기에 실패한 채로 저장하면 서버 쿼터를 덮어쓴다) */}
        {saved.isError && <div className="mb-2"><LoadError message={L('저장된 기록을 다시 확인하지 못했어요. 다시 불러온 뒤 저장할 수 있어요.', "Couldn't recheck the saved record. You can save once it reloads.")} onRetry={() => saved.refetch()} retrying={saved.isFetching} /></div>}
        {conflict ? <p className="mb-2 px-1 text-xs text-warn-ink">{L('다른 기기에서 기록이 바뀌어 저장할 수 없어요. 위에서 다시 불러와 주세요.', "The record was changed on another device, so you can't save. Reload it above.")}</p>
          : emptied && !isManager ? <p className="mb-2 px-1 text-xs text-warn-ink">{L('경기 기록을 모두 지우는 것은 매니저만 할 수 있어요. 쿼터를 하나 이상 남겨 주세요.', 'Only a manager can delete the whole game record. Keep at least one quarter.')}</p>
          : blocked.length > 0 ? <p className="mb-2 px-1 text-xs text-muted">{L(`${blocked.map((q) => q.quarter_no).join(', ')}쿼터는 저장된 기록이라 팀별로 5명씩 맞춰야 저장할 수 있어요.`, `${quartersEn(blocked.map((q) => q.quarter_no))}: already saved, so each squad needs exactly 5 players before you can save.`)}</p>
          : quarters.length > 0 && full.length === 0 ? <p className="mb-2 px-1 text-xs text-muted">{L('쿼터마다 팀별로 5명씩 골라야 저장할 수 있어요.', 'To save, pick 5 players for each squad in every quarter.')}</p>
          : later.length > 0 && <p className="mb-2 px-1 text-xs text-muted">{L('5명씩 채운 쿼터만 저장하고, 나머지는 이 기기에 남겨 둬요.', 'Only quarters with 5 players per squad are saved; the rest stay on this device.')}</p>}
        <Button
          full loading={save.isPending} variant={clearAll ? 'danger' : undefined} onClick={onSave}
          disabled={(full.length === 0 && !clearAll) || blocked.length > 0 || !saved.isSuccess || saved.isFetching || conflict}
        >
          {clearAll ? L('경기 기록 모두 삭제', 'Delete the whole game record') : L(`${full.length}쿼터 ${savedCount > 0 ? '수정해서 저장' : '저장'}`, `${savedCount > 0 ? 'Save changes to' : 'Save'} ${count(full.length, 'quarter')}`)}
        </Button>
      </BottomAction>
    </Screen>
  )
}
