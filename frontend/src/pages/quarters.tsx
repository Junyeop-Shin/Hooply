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
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { ApiError, errorMessage, errorMessageWithDetails as errMsg } from '../api/client'
import { confirm, toast } from '../store/feedback'
import { assignmentsApi } from '../api/assignments'
import { eventsApi } from '../api/events'
import { quartersApi } from '../api/quarters'
import { teamsApi } from '../api/teams'
import type { PlayerCard, QuarterIn, QuarterView, Side, SquadTally } from '../api/types'
import { squadName, squadStyle } from '../lib/squads'
import { MAX_SCORE, draftMatchesServer, isPristineQuarter, lineupSig, scoreTone, splitForSave } from '../lib/quarter-draft'
import { invalidateEvent } from '../lib/invalidate'
import { Alert, Badge, Button, Card, LoadError, Spinner } from '../components/ui'
import { BottomAction, Content, Screen, TopBar, useGoBack } from '../components/layout'
import { CourtLines } from '../components/court-lines'
import { FirstTimeTip } from '../components/tutorial'

/** 쿼터 입력. black/white 는 두 칸(첫째 · 둘째)의 득점·출전이고, 그 칸에 선 팀이 home/away (2팀이면 늘 1 · 2) */
type Draft = {
  quarter_no: number; black_score: number; white_score: number; duration_min: number; black: number[]; white: number[]; home: number; away: number
  /** 이 화면에서 새로 만든 쿼터의 처음 명단 — 점수도 명단도 그대로면 지울 때 묻지 않는다. 서버에서 받은 쿼터는 없음 */
  seed?: string
}
type SideKey = 'black' | 'white'
/** 확정 배정 밖에서 매니저가 팀 명단에 넣은 사람 (그날 늦게 온 회원·게스트·팀을 옮긴 사람). 팀 번호 → player_id */
type Extra = Record<number, number[]>


/** 쿼터 길이 — 백엔드 app/schemas/game.py 와 같은 값 */
const DEFAULT_DURATION = 8
const MIN_DURATION = 1
const MAX_DURATION = 10
const DURATIONS = Array.from({ length: MAX_DURATION - MIN_DURATION + 1 }, (_, k) => MIN_DURATION + k)

const draftKey = (eventId: number) => `quarters-draft-${eventId}`

/** 서버 기록 → 비교용 한 줄 · 초안. 저장 직후 다시 받은 기록으로 초안의 바탕을 맞출 때도 쓴다 */
const serverKey = (items: QuarterView[]) => JSON.stringify(items.map((q) => [
  q.quarter_no, q.black_score, q.white_score, q.duration_min, q.home_squad_no, q.away_squad_no, q.lineups.map((l) => `${l.player_id}${l.side}`).sort(),
]))
const toDrafts = (items: QuarterView[]): Draft[] => items.map((q) => ({ quarter_no: q.quarter_no, black_score: q.black_score, white_score: q.white_score, duration_min: q.duration_min, home: q.home_squad_no ?? 1, away: q.away_squad_no ?? 2, black: q.lineups.filter((l) => l.side === 'BLACK').map((l) => l.player_id), white: q.lineups.filter((l) => l.side === 'WHITE').map((l) => l.player_id) }))
/** 두 칸 전원 체크 — 두 팀에 다 든 사람(팀을 옮긴 사람)은 첫째 칸에만 */
const everyone = (home: number[], away: number[]) => { const black = [...new Set(home)]; return { black, white: [...new Set(away)].filter((pid) => !black.includes(pid)) } }

const emptyExtra: Extra = {}
const uniq = (ids: number[]) => [...new Set(ids)]
const stub = (id: number, name: string): PlayerCard => ({
  id, user_id: null, kind: 'MEMBER', display_name: name, role: 'PLAYER', profile_image_url: null,
  skill_grade: null, primary_position: null, playable_positions: [], attendance_rate: null, skill_confidence: null, height_cm: null,
})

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

  const isManager = ev.data?.my_role === 'MANAGER'
  const teamId = ev.data?.team_id
  // 명단에 넣을 수 있는 사람 전체 — 팀 회원과 팀의 게스트 기록까지 (참석 응답을 안 한 사람도 포함)
  const members = useQuery({ queryKey: ['team', teamId, 'players'], queryFn: () => teamsApi.players(teamId!), enabled: !!teamId && !!isManager })
  const teamGuests = useQuery({ queryKey: ['team', teamId, 'guests'], queryFn: () => teamsApi.guests(teamId!), enabled: !!teamId && !!isManager })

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
  const teamCount = Math.max(2, adopted.data?.squads.length ?? 2)
  const squadNos = useMemo(() => Array.from({ length: teamCount }, (_, i) => i + 1), [teamCount])
  const nameOfSquad = (no: number) => adopted.data?.squads.find((s) => s.squad_no === no)?.squad_name ?? squadName(no)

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
    if (!quarters || !isManager) return
    const write = () => {
      try { localStorage.setItem(draftKey(id), JSON.stringify({ quarters, extra, base: base.current?.key ?? serverBase })) } catch { /* ignore */ }
    }
    flush.current = write
    const t = setTimeout(write, 300)
    return () => clearTimeout(t)
  }, [quarters, extra, id, isManager, serverBase])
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
        toast(`${send.length}쿼터를 저장했어요. ${later.map((q) => q.quarter_no).join(', ')}쿼터는 출전 인원이 5명이 아니어서 저장하지 않고 이 기기에 남겨 뒀어요.`)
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
          title: `한 쿼터도 안 뛴 참석자가 ${idle.length}명 있어요`,
          body: `${names.slice(0, 6).join(', ')}${names.length > 6 ? ` 외 ${names.length - 6}명` : ''}. 오지 않았다면 불참으로 바꿀까요? 참석 · 투표에서 빠져요. 와서 쉬기만 했다면 그대로 두세요.`,
          confirmLabel: '불참으로 바꾸기', cancelLabel: '그대로 두기',
        })
        if (ok) {
          try {
            for (const pid of idle) await eventsApi.setAttendance(id, pid, 'ABSENT')
            toast(`${idle.length}명을 불참으로 바꿨어요.`)
          } catch (e) { toast(errMsg(e, '불참으로 바꾸지 못했어요. 참석 관리에서 바꿔 주세요.'), 'error') }
        }
      }
      // 이 일정(쿼터 · 상태 · 쿼터 수 · 참석)과 팀 일정 목록 · 리더보드 기간, 실력이 바뀐 팀원 · 프로필 · 기록
      invalidateEvent(qc, id, teamId)
      qc.invalidateQueries({ queryKey: ['team'] }); qc.invalidateQueries({ queryKey: ['profile'] }); qc.invalidateQueries({ queryKey: ['stats'] })
      toast(send.length ? `${send.length}쿼터 기록을 저장했어요.` : '경기 기록을 모두 삭제했어요.')
      goBack(`/events/${id}`)
    },
    onError: (e) => toast(errMsg(e, '저장하지 못했어요.'), 'error'),
  })

  if (!ev.data && ev.isError) return <Screen><TopBar title="경기 기록" back={`/events/${id}`} /><Content><LoadError message={errorMessage(ev.error, '일정을 불러오지 못했어요.')} onRetry={() => ev.refetch()} retrying={ev.isFetching} /></Content></Screen>
  if (!quarters && saved.isError) {
    return (
      <Screen>
        <TopBar title="경기 기록" back={`/events/${id}`} />
        <Content><LoadError message={errorMessage(saved.error, '저장된 경기 기록을 불러오지 못했어요. 불러온 뒤에 수정할 수 있어요.')} onRetry={() => saved.refetch()} retrying={saved.isFetching} /></Content>
      </Screen>
    )
  }
  if (!quarters && adoptFailed) {
    return (
      <Screen>
        <TopBar title="경기 기록" back={`/events/${id}`} />
        <Content><LoadError message={errorMessage(adopted.error, '확정된 팀 배정을 불러오지 못했어요. 불러온 뒤에 기록할 수 있어요.')} onRetry={() => adopted.refetch()} retrying={adopted.isFetching} /></Content>
      </Screen>
    )
  }
  if (ev.isLoading || att.isLoading || saved.isLoading || !quarters || !ev.data) return <Screen><TopBar title="경기 기록" back={`/events/${id}`} /><Spinner page /></Screen>
  const total = quarters.reduce((a, q) => ({ black: a.black + q.black_score, white: a.white + q.white_score }), { black: 0, white: 0 })
  const savedCount = saved.data?.summary.quarter_count ?? 0
  const { full, later, blocked } = splitForSave(quarters, fromServer.map((q) => q.quarter_no))
  const clearAll = quarters.length === 0 && savedCount > 0  // 마지막 쿼터까지 지웠다 — 저장하면 기록 전체를 지운다
  const onSave = async () => {
    if (clearAll && !(await confirm({ title: '경기 기록을 모두 삭제할까요?', body: `저장된 ${savedCount}쿼터와 출전 기록이 삭제되고, 실력 지표도 기록 전으로 돌아가요. 삭제한 뒤에는 팀을 다시 배정할 수 있어요.`, confirmLabel: '모두 삭제', danger: true }))) return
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
    if (!isPristineQuarter(q) && !(await confirm({ title: `${q.quarter_no}쿼터를 삭제할까요?`, body: `${nameOfSquad(q.home)} ${q.black_score} : ${q.white_score} ${nameOfSquad(q.away)} · 출전 명단도 함께 빠져요. 아래 저장을 눌러야 실제로 삭제돼요.`, confirmLabel: '삭제', danger: true }))) return
    setQuarters((qs) => qs!.filter((_, j) => j !== i).map((qq, j) => ({ ...qq, quarter_no: j + 1 })))
  }
  const addToSquad = (sq: number, pid: number) => setExtra((e) => ((e[sq] ?? []).includes(pid) ? e : { ...e, [sq]: [...(e[sq] ?? []), pid] }))
  const dropFromSquad = (sq: number, pid: number) => setExtra((e) => ({ ...e, [sq]: (e[sq] ?? []).filter((x) => x !== pid) }))
  /** 어떤 쿼터에도 그 팀으로 체크되지 않았고 확정 배정에도 없는 사람만 명단에서 뺄 수 있다 */
  const removable = (sq: number, pid: number) =>
    (extra[sq] ?? []).includes(pid) && !quarters.some((q) => (q.home === sq && q.black.includes(pid)) || (q.away === sq && q.white.includes(pid)))
  const three = teamCount === 3
  const discardDraft = async () => {
    if (!(await confirm({ title: '복원한 입력을 버릴까요?', body: '저장된 기록으로 돌아가요. 버린 입력은 되찾을 수 없어요.', confirmLabel: '버리기', cancelLabel: '계속 입력', danger: true }))) return
    try { localStorage.removeItem(draftKey(id)) } catch { /* ignore */ }
    setRestored(false); setExtra(emptyExtra); setOpenOther({})
    adoptServer(fromServer.length ? fromServer : [seeded()])
  }

  // ---- 플레이어: 읽기 전용 ----
  if (!isManager) {
    const s = saved.data?.summary
    const has = !!s && s.quarter_count > 0
    const myId = att.data?.my_player_id ?? adopted.data?.my_player_id ?? null
    return (
      <Screen>
        {/* 기록이 있으면 점수가 이 화면의 주인공 — 남색 머리에 숫자체로 (docs/11 규칙 3) */}
        <TopBar tone={has ? 'navy' : 'light'} title="경기 기록" back={`/events/${id}`} />
        {has && ((s.team_count ?? 2) === 3
          ? <SquadTable squads={s.squads} quarters={s.quarter_count} />
          : <ScoreBoard black={s.black_total} white={s.white_total} sub={`${s.quarter_count}쿼터 · 블랙 ${s.black_wins}승 · 화이트 ${s.white_wins}승`} />)}
        <Content>
          {!has ? <Alert kind="info">매니저가 경기 뒤에 기록하면 여기에 보여요.</Alert> : (
            <>
              {saved.data!.items.map((q) => {
                const played = q.lineups.some((l) => l.player_id === myId)
                // 내가 뛴 쿼터는 오렌지 테두리 + "출전" — 한눈에 찾게
                const names = (side: Side) => q.lineups.filter((l) => l.side === side).map((l) => l.display_name).join(' · ')
                return (
                  <Card key={q.id} className={`space-y-1 ${played ? 'border-brand ring-1 ring-brand' : ''}`}>
                    <div className="flex items-center justify-between">
                      <p className="flex items-center gap-1.5 font-bold text-ink">{q.quarter_no}쿼터{played && <span className="rounded-md bg-brand-soft px-1.5 py-0.5 text-[11px] font-semibold text-brand-ink">출전</span>}</p>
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

  // ---- 매니저: 입력 ----
  return (
    <Screen>
      <TopBar title="경기 기록" back={`/events/${id}`} right={three ? undefined : <span className="mr-2 text-sm font-bold"><span className={scoreTone(total.black, total.white)}>블랙 <span className="font-display text-lg">{total.black}</span></span> <span className="text-faint">:</span> <span className={scoreTone(total.white, total.black)}><span className="font-display text-lg">{total.white}</span> 화이트</span></span>} />
      <Content>
        <FirstTimeTip id="quarters" />
        <p className="px-1 text-xs text-muted">경기가 끝난 뒤 한 번에 입력해 주세요. 저장 전 내용은 이 기기에 임시로 보관돼요.</p>
        {restored && (
          <Alert kind="info">
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0 flex-1">저장하지 않은 입력을 복원했어요.</span>
              <button type="button" onClick={discardDraft} className="-my-2 min-h-11 shrink-0 px-2 text-sm font-semibold underline underline-offset-2">버리고 저장된 기록 보기</button>
            </div>
          </Alert>
        )}
        {conflict && (
          <Alert kind="warn">
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0 flex-1">다른 기기에서 기록이 바뀌었어요. 지금 입력을 저장하면 그 기록을 덮어써요 — 다시 불러온 뒤 수정해 주세요.</span>
              <button type="button" onClick={() => { setRestored(false); adoptServer(fromServer.length ? fromServer : [seeded()]) }} className="-my-2 min-h-11 shrink-0 px-2 text-sm font-semibold underline underline-offset-2">다시 불러오기</button>
            </div>
          </Alert>
        )}
        {adoptFailed && <LoadError message="확정된 팀 배정을 불러오지 못했어요." onRetry={() => adopted.refetch()} retrying={adopted.isFetching} />}
        {!hasAssignment && !adoptFailed && <Alert kind="warn">확정된 팀 배정이 없어 참석자 전원이 양쪽에 보여요. 팀마다 5명씩 골라 주세요.</Alert>}
        {three && <p className="px-1 text-xs text-muted">세 팀이에요. 쿼터마다 위의 <b>대진</b>에서 뛴 두 팀을 골라 주세요.</p>}

        {quarters.map((q, i) => {
          const complete = q.black.length === 5 && q.white.length === 5
          if (!(openQ[q.quarter_no] ?? (!complete || i === quarters.length - 1))) return (
            <Card key={q.quarter_no}>
              {/* 다 채운 쿼터는 한 줄로 — 8쿼터를 다 펴 두면 화면이 너무 길다 */}
              <button type="button" aria-expanded={false} aria-label={`${q.quarter_no}쿼터 펼치기`} onClick={() => setOpenQ((o) => ({ ...o, [q.quarter_no]: true }))} className="-my-2 flex min-h-11 w-full items-center gap-2 text-left">
                <span className="font-bold text-ink">{q.quarter_no}쿼터</span>
                <span className="text-xs text-muted">{q.duration_min}분</span>
                <span className="ml-auto text-sm font-bold"><span className={scoreTone(q.black_score, q.white_score)}>{nameOfSquad(q.home)} <span className="font-display text-lg">{q.black_score}</span></span> <span className="text-faint">:</span> <span className={scoreTone(q.white_score, q.black_score)}><span className="font-display text-lg">{q.white_score}</span> {nameOfSquad(q.away)}</span></span>
                <span className="text-faint" aria-hidden>▾</span>
              </button>
            </Card>
          )
          return (
          <Card key={q.quarter_no} className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="font-bold text-ink">{q.quarter_no}쿼터
                <label className="ml-2 text-xs font-normal text-muted">
                  {/* 숫자 칸은 휴대폰에서 지우면 바로 8로 돌아가 고치기 어렵다 — 1~10분 중에서 고른다 */}
                  <select
                    value={q.duration_min} onChange={(ev2) => update(i, { duration_min: Number(ev2.target.value) })}
                    aria-label={`${q.quarter_no}쿼터 길이(분)`}
                    className="min-h-11 rounded-lg border border-line-field bg-surface px-1 text-center text-base text-ink"
                  >
                    {DURATIONS.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>분
                </label>
              </p>
              <span className="-my-2 -mr-2 flex">
                {complete && <button type="button" aria-expanded aria-label={`${q.quarter_no}쿼터 접기`} className="min-h-11 px-3 text-xs font-semibold text-muted" onClick={() => setOpenQ((o) => ({ ...o, [q.quarter_no]: false }))}>접기 ▴</button>}
                <button type="button" aria-label={`${q.quarter_no}쿼터 삭제`} className="min-h-11 px-3 text-xs font-semibold text-danger-ink" onClick={() => removeQuarter(i)}>삭제</button>
              </span>
            </div>
            {three && (
              <div className="flex items-center gap-2 text-xs" aria-label={`${q.quarter_no}쿼터 대진`}>
                <span className="font-semibold text-muted">대진</span>
                <select value={q.home} onChange={(e) => setMatchup(i, 'black', Number(e.target.value))} aria-label={`${q.quarter_no}쿼터 첫째 팀`} className="min-h-11 flex-1 rounded-lg border border-line-field bg-surface px-2 text-base font-semibold text-ink">
                  {squadNos.map((sq) => <option key={sq} value={sq}>{nameOfSquad(sq)}</option>)}
                </select>
                <span className="text-faint">vs</span>
                <select value={q.away} onChange={(e) => setMatchup(i, 'white', Number(e.target.value))} aria-label={`${q.quarter_no}쿼터 둘째 팀`} className="min-h-11 flex-1 rounded-lg border border-line-field bg-surface px-2 text-base font-semibold text-ink">
                  {squadNos.map((sq) => <option key={sq} value={sq}>{nameOfSquad(sq)}</option>)}
                </select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Stepper label={nameOfSquad(q.home)} squadNo={q.home} value={q.black_score} onChange={(v) => update(i, { black_score: v })} />
              <Stepper label={nameOfSquad(q.away)} squadNo={q.away} value={q.white_score} onChange={(v) => update(i, { white_score: v })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(['black', 'white'] as const).map((side) => {
                const list = q[side]
                const ok = list.length === 5  // 모자라면 팀 색 위에서 읽히는 고정 빨강 — 화이트 칸은 어두운 화면에서도 밝아 danger-ink 가 안 맞는다
                const otherSide: SideKey = side === 'black' ? 'white' : 'black'
                const sq = side === 'black' ? q.home : q.away
                const st = squadStyle(sq)
                const ownIds = new Set((pool[sq] ?? []).map((p) => p.id))
                // 다른 팀 사람들 — 팀을 옮긴 경우를 대비해 아래에 둔다
                const others = uniq(squadNos.filter((x) => x !== sq).flatMap((x) => (pool[x] ?? []).map((p) => p.id))).filter((pid) => !ownIds.has(pid)).map((pid) => people.get(pid) ?? stub(pid, `#${pid}`))
                const k = `${i}${side}`
                const open = openOther[k] ?? others.some((p) => list.includes(p.id))  // 다른 팀 사람이 이미 체크돼 있으면 편 채로
                const row = (p: PlayerCard, dim: boolean) => {
                  const on = list.includes(p.id)
                  const blocked = q[otherSide].includes(p.id)
                  return (
                    <label key={p.id} className={`flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-1 py-1.5 text-sm ${on ? (sq === 1 ? 'bg-white/20' : st.picked) : dim ? st.sub : ''} ${blocked ? 'opacity-30' : ''}`}>
                      {/* 다른 팀 사람을 건드리면 편 상태를 굳힌다 — 마지막 체크를 풀어도 명단이 갑자기 접히지 않게 */}
                      <input type="checkbox" checked={on} disabled={blocked} onChange={() => { if (dim) setOpenOther((o) => ({ ...o, [k]: true })); toggle(i, side, p.id) }} className="size-5 shrink-0 accent-brand" />
                      <span className="truncate">{p.display_name}</span>
                      {p.kind === 'GUEST' && <span className={`text-[11px] ${on ? '' : st.sub}`}>G</span>}
                    </label>
                  )
                }
                return (
                  <div key={side} className={`rounded-xl border p-2 ${st.card}`}>
                    <p className={`mb-1 text-[11px] font-bold ${ok ? '' : sq === 2 ? 'text-rose-800' : 'text-rose-100'}`}>{nameOfSquad(sq)} 출전 {list.length}/5{list.length > 5 && ` · 쉰 ${list.length - 5}명 풀기`}</p>
                    <div className="space-y-0.5" data-roster={`${side}-own`}>{(pool[sq] ?? []).map((p) => row(p, false))}</div>
                    {others.length > 0 && (
                      <>
                        <button type="button" aria-expanded={open} onClick={() => setOpenOther((o) => ({ ...o, [k]: !open }))} className={`mt-2 flex min-h-11 w-full items-center border-t border-current/20 text-left text-xs font-semibold ${st.sub}`}>다른 팀 사람 넣기 {open ? '▴' : '▾'}</button>
                        {open && <div className="space-y-0.5" data-roster={`${side}-other`}>{others.map((p) => row(p, true))}</div>}
                      </>
                    )}
                  </div>
                )
              })}
            </div>
            <button
              type="button" onClick={() => setAddFor((v) => (v === i ? null : i))}
              className="flex min-h-11 w-full items-center justify-center rounded-xl border border-dashed border-line-strong text-sm font-semibold text-ink-2"
            >
              {addFor === i ? '닫기' : '+ 명단에 추가'}
            </button>
            {addFor === i && (
              <RosterEditor
                eventId={id} people={people} pool={pool} attendIds={attendIds} squadNos={squadNos} nameOf={nameOfSquad}
                onAdd={addToSquad} removable={removable} onRemove={dropFromSquad}
                onError={(m) => toast(m, 'error')}
                onGuestAdded={() => { qc.invalidateQueries({ queryKey: ['events', id, 'attendances'] }); qc.invalidateQueries({ queryKey: ['team', teamId, 'guests'] }) }}
              />
            )}
          </Card>
          )
        })}
        <div>
          <Button variant="ghost" full onClick={addQuarter}>+ 쿼터 추가</Button>
          <p className="mt-1 px-1 text-center text-xs text-muted">팀원 전원이 체크된 채로 시작해요. 쉰 사람만 체크를 해제해 주세요.</p>
        </div>
        {later.length + blocked.length > 0 && <Alert kind="warn">{[...blocked, ...later].sort((a, b) => a.quarter_no - b.quarter_no).map((q) => `${q.quarter_no}쿼터`).join(', ')}의 출전이 5명이 아니에요.</Alert>}
        {saved.data && saved.data.summary.quarter_count > 0 && <PlayTime per={saved.data.summary.per_player} squadNos={squadNos} nameOf={nameOfSquad} />}
        <p className="px-1 text-[11px] text-faint">명단에 넣은 사람: {Object.values(extra).flat().length ? uniq(Object.values(extra).flat()).map(nameOf).join(' · ') : '없음'}</p>
      </Content>
      <BottomAction>
        {/* 서버 기록을 지금 받은 상태일 때만 저장한다 (불러오기에 실패한 채로 저장하면 서버 쿼터를 덮어쓴다) */}
        {saved.isError && <div className="mb-2"><LoadError message="저장된 기록을 다시 확인하지 못했어요. 다시 불러온 뒤 저장할 수 있어요." onRetry={() => saved.refetch()} retrying={saved.isFetching} /></div>}
        {conflict ? <p className="mb-2 px-1 text-xs text-warn-ink">다른 기기에서 기록이 바뀌어 저장할 수 없어요. 위에서 다시 불러와 주세요.</p>
          : blocked.length > 0 ? <p className="mb-2 px-1 text-xs text-muted">{blocked.map((q) => q.quarter_no).join(', ')}쿼터는 저장된 기록이라 팀별로 5명씩 맞춰야 저장할 수 있어요.</p>
          : quarters.length > 0 && full.length === 0 ? <p className="mb-2 px-1 text-xs text-muted">쿼터마다 팀별로 5명씩 골라야 저장할 수 있어요.</p>
          : later.length > 0 && <p className="mb-2 px-1 text-xs text-muted">5명씩 채운 쿼터만 저장하고, 나머지는 이 기기에 남겨 둬요.</p>}
        <Button
          full loading={save.isPending} variant={clearAll ? 'danger' : undefined} onClick={onSave}
          disabled={(full.length === 0 && !clearAll) || blocked.length > 0 || !saved.isSuccess || saved.isFetching || conflict}
        >
          {clearAll ? '경기 기록 모두 삭제' : `${full.length}쿼터 ${savedCount > 0 ? '수정해서 저장' : '저장'}`}
        </Button>
      </BottomAction>
    </Screen>
  )
}

/** 명단에 사람 넣기 — 팀 회원·게스트를 어느 팀 명단에 넣을지 고르고, 당일 처음 온 게스트는 여기서 바로 등록한다. 두 팀 공통 */
function RosterEditor({
  eventId, people, pool, attendIds, squadNos, nameOf, onAdd, removable, onRemove, onError, onGuestAdded,
}: {
  eventId: number
  people: Map<number, PlayerCard>
  pool: Record<number, PlayerCard[]>
  attendIds: number[]
  squadNos: number[]
  nameOf: (sq: number) => string
  onAdd: (sq: number, pid: number) => void
  /** 매니저가 넣었고 아직 어느 쿼터에도 체크되지 않은 사람만 뺄 수 있다 */
  removable: (sq: number, pid: number) => boolean
  onRemove: (sq: number, pid: number) => void
  onError: (m: string) => void
  onGuestAdded: () => void
}) {
  const [q, setQ] = useState('')
  const [guestName, setGuestNameRaw] = useState('')
  // 같은 이름의 지난 게스트가 있으면 새로 만들기 전에 묻는다 — 예전에는 늘 새로 만들어 같은 사람 기록이 둘로 갈라졌다 (docs/09 2-7)
  const [similar, setSimilar] = useState<{ sq: number; people: PlayerCard[] } | null>(null)
  const setGuestName = (v: string) => { setGuestNameRaw(v); setSimilar(null) }
  const inSquad = Object.fromEntries(squadNos.map((sq) => [sq, new Set((pool[sq] ?? []).map((p) => p.id))])) as Record<number, Set<number>>
  const inAny = (pid: number) => squadNos.some((sq) => inSquad[sq].has(pid))
  const attend = new Set(attendIds)
  const rows = [...people.values()]
    .filter((p) => squadNos.some((sq) => !inSquad[sq].has(p.id) || removable(sq, p.id)))
    .filter((p) => !q.trim() || p.display_name.includes(q.trim()))
    // 아직 어느 명단에도 없는 사람(늦게 온 회원·게스트)이 먼저, 그다음 참석 응답자, 그다음 이름순 — 40명에서 자르므로 순서가 중요하다
    .sort((a, b) => Number(inAny(a.id)) - Number(inAny(b.id)) || Number(attend.has(b.id)) - Number(attend.has(a.id)) || a.display_name.localeCompare(b.display_name, 'ko'))
    .slice(0, 40)

  // existing: 고른 지난 게스트(기록을 이어 붙인다) · forceNew: "다른 사람이에요" — 둘 다 없으면 서버가 같은 이름을 찾아 similar 로 돌려준다
  const addGuest = useMutation({
    mutationFn: async ({ sq, existing, forceNew }: { sq: number; existing?: number; forceNew?: boolean }) => {
      const res = await eventsApi.registerGuest(eventId, {
        display_name: guestName.trim(), ...(existing ? { existing_player_id: existing } : {}), ...(forceNew ? { force_new: true } : {}),
      })
      return res.kind === 'registered' ? { sq, player: res.view.player, similar: null } : { sq, player: null, similar: res.similar }
    },
    onSuccess: ({ sq, player, similar: same }) => {
      if (!player) { setSimilar({ sq, people: same ?? [] }); return }
      onAdd(sq, player.id); setGuestName(''); onGuestAdded()
    },
    onError: (e) => onError(errMsg(e, '게스트를 등록하지 못했어요.')),
  })

  return (
    <div className="space-y-3 rounded-xl bg-surface-2 p-3">
      <p className="text-xs text-muted">넣으면 그 팀 명단에 올라와요. 출전은 위에서 체크해 주세요.</p>
      <div>
        <input
          value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름으로 찾기" aria-label="명단에 넣을 사람 찾기"
          className="min-h-11 w-full rounded-xl border border-line-field px-3 py-2 text-base"
        />
        <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
          {rows.map((p) => (
            <div key={p.id} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate text-ink">
                {p.display_name}
                {p.kind === 'GUEST' && <Badge>게스트</Badge>}
                {!attend.has(p.id) && <span className="ml-1 text-[11px] text-faint">참석 응답 없음</span>}
              </span>
              {squadNos.map((sq) => {
                const already = inSquad[sq].has(p.id)
                const canRemove = already && removable(sq, p.id)
                return (
                  <button
                    key={sq} disabled={already && !canRemove} onClick={() => (canRemove ? onRemove(sq, p.id) : onAdd(sq, p.id))}
                    aria-label={canRemove ? `${p.display_name} ${nameOf(sq)} 명단에서 빼기` : undefined}
                    className={`min-h-11 shrink-0 rounded-lg border px-3 text-xs font-semibold ${canRemove ? 'border-danger-line text-danger-ink' : already ? 'border-transparent bg-sunken text-faint' : squadStyle(sq).card}`}
                  >
                    {canRemove ? `${nameOf(sq)} 빼기` : already ? '있음' : `+${nameOf(sq)}`}
                  </button>
                )
              })}
            </div>
          ))}
          {rows.length === 0 && <p className="text-xs text-faint">찾는 사람이 없어요. 아래에서 게스트로 추가해 주세요.</p>}
        </div>
      </div>
      <div className="border-t border-line pt-3">
        <p className="mb-1 text-xs font-semibold text-ink">처음 온 게스트 추가</p>
        <div className="flex items-center gap-2">
          <input
            value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="이름" aria-label="새 게스트 이름"
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-line-field px-3 py-2 text-base"
          />
          {squadNos.map((sq) => (
            <button
              key={sq} disabled={!guestName.trim() || addGuest.isPending} onClick={() => addGuest.mutate({ sq })}
              className={`min-h-11 shrink-0 rounded-lg border px-3 text-xs font-semibold disabled:opacity-40 ${squadStyle(sq).card}`}
            >
              +{nameOf(sq)}
            </button>
          ))}
        </div>
        {similar && (
          <div className="mt-2 space-y-1.5 rounded-xl border border-brand-line bg-surface p-2.5">
            <p className="text-xs font-semibold text-ink">전에 온 같은 이름 게스트가 있어요. 같은 사람인가요?</p>
            {similar.people.map((p) => (
              <button
                key={p.id} type="button" disabled={addGuest.isPending} onClick={() => addGuest.mutate({ sq: similar.sq, existing: p.id })}
                className="flex min-h-11 w-full items-center justify-between rounded-lg border border-line px-3 text-left text-sm"
              >
                <span className="text-ink">{p.display_name} <span className="text-xs text-muted">{[p.primary_position, p.height_cm ? `${p.height_cm}cm` : null].filter(Boolean).join(' · ')}</span></span>
                <span className="text-xs font-semibold text-brand-ink">이 사람이에요 → {nameOf(similar.sq)}</span>
              </button>
            ))}
            <button
              type="button" disabled={addGuest.isPending} onClick={() => addGuest.mutate({ sq: similar.sq, forceNew: true })}
              className="min-h-11 w-full rounded-lg text-xs font-semibold text-muted underline"
            >
              다른 사람이에요 · 새 게스트로 {nameOf(similar.sq)}에 넣기
            </button>
          </div>
        )}
        <p className="mt-1 text-[11px] text-faint">이 일정 참석자로도 함께 등록돼요. 전에 왔던 게스트는 위 '이름으로 찾기'에서도 찾을 수 있어요.</p>
      </div>
    </div>
  )
}

/** 화면 순서상 다음 득점 칸으로 (한 자리 점수는 Enter · 키보드의 "다음") */
function nextScore(from: HTMLInputElement) {
  const all = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-score]'))
  all[all.indexOf(from) + 1]?.focus()
}

function Stepper({ label, squadNo, value, onChange }: { label: string; squadNo: number; value: number; onChange: (v: number) => void }) {
  const dark = squadNo !== 2
  return (
    <div className={`rounded-xl border p-1.5 ${squadStyle(squadNo).card}`}>
      <p className={`px-0.5 text-[11px] font-semibold ${squadStyle(squadNo).sub}`}>{label}</p>
      <div className="flex items-center justify-between">
        <button type="button" aria-label={`${label} 1점 빼기`} onClick={() => onChange(Math.max(0, value - 1))} className={`size-11 shrink-0 rounded-lg text-lg font-bold ${dark ? 'bg-white/10' : 'bg-stone-200'}`}>−</button>
        <input
          type="text" inputMode="numeric" pattern="[0-9]*" enterKeyHint="next" value={value} aria-label={`${label} 득점`} data-score
          onChange={(e) => {
            const d = e.target.value.replace(/\D/g, '').slice(-2)  // 두 자리가 찬 뒤 더 치면 앞자리가 밀린다 (13 → 4 입력 → 34)
            onChange(d === '' ? 0 : Math.min(MAX_SCORE, Number(d)))
            if (d.length === 2) nextScore(e.target)  // 두 자리를 치면 다음 득점 칸으로
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); nextScore(e.currentTarget) } }}
          onFocus={(e) => e.target.select()}
          className="w-10 min-w-0 flex-1 bg-transparent text-center font-display text-[30px] font-bold tabular-nums outline-none focus-visible:rounded-lg focus-visible:outline-2 focus-visible:outline-brand"
        />
        <button type="button" aria-label={`${label} 1점 더하기`} onClick={() => onChange(Math.min(MAX_SCORE, value + 1))} className={`size-11 shrink-0 rounded-lg text-lg font-bold ${dark ? 'bg-white/10' : 'bg-stone-200'}`}>+</button>
      </div>
    </div>
  )
}

/** 경기 기록 머리(2팀) — 합계 점수를 숫자체로 크게. 남색 상단 바 바로 아래에 붙는다 (docs/11 규칙 2 · 3) */
export function ScoreBoard({ black, white, sub }: { black: number; white: number; sub?: string }) {
  return (
    <div className="relative overflow-hidden bg-bar px-4 pb-5 text-bar-ink">
      <CourtLines className="-right-16 -top-8 w-56" />
      <div className="relative flex items-end justify-center gap-6">
        <div className="text-center"><p className="text-xs text-bar-sub">블랙</p><p className="font-display text-[64px] font-bold leading-none">{black}</p></div>
        <span className="pb-2 font-display text-3xl text-bar-sub">:</span>
        <div className="text-center"><p className="text-xs text-bar-sub">화이트</p><p className="font-display text-[64px] font-bold leading-none">{white}</p></div>
      </div>
      {sub && <p className="relative mt-2 text-center text-xs text-bar-sub">{sub}</p>}
    </div>
  )
}

function PlayTime({ per, squadNos, nameOf }: { per: { player_id: number; display_name: string; side: Side; squad_no: number; quarters: number }[]; squadNos: number[]; nameOf: (sq: number) => string }) {
  if (!per.length) return null
  // 팀(마지막으로 뛴 팀) 기준으로 묶는다. 예전 응답(squad_no 없음)은 칸으로
  const squadOf = (p: { side: Side; squad_no?: number }) => p.squad_no ?? (p.side === 'BLACK' ? 1 : 2)
  return (
    <Card>
      <p className="mb-1 text-sm font-bold text-ink">출전 쿼터 수</p>
      <div className={`grid gap-x-3 text-xs ${squadNos.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {squadNos.map((sq) => (
          <div key={sq} className="min-w-0">
            <p className="mb-0.5 font-semibold text-muted">{nameOf(sq)}</p>
            {per.filter((p) => squadOf(p) === sq).map((p) => <p key={p.player_id} className="flex justify-between gap-1 text-ink-2"><span className="truncate">{p.display_name}</span><Badge>{p.quarters}</Badge></p>)}
          </div>
        ))}
      </div>
    </Card>
  )
}

/** 3팀 결과표 — 팀별 쿼터 · 득실 · 승패 */
function SquadTable({ squads, quarters }: { squads: SquadTally[]; quarters: number }) {
  return (
    <div className="relative overflow-hidden bg-bar px-4 pb-5 text-bar-ink">
      <CourtLines className="-right-16 -top-8 w-56" />
      <p className="relative mb-2 text-xs text-bar-sub">{quarters}쿼터 · 쿼터마다 두 팀</p>
      <div className="relative grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-4 gap-y-1.5 text-sm">
        <span className="text-[11px] text-bar-sub">팀</span><span className="text-[11px] text-bar-sub">쿼터</span><span className="text-[11px] text-bar-sub">득 : 실</span><span className="text-[11px] text-bar-sub">승 · 패</span>
        {squads.map((t) => (
          <Fragment key={t.squad_no}>
            <span className="flex items-center gap-1.5 font-bold"><span className={`size-2.5 rounded-full ${squadStyle(t.squad_no).dot}`} aria-hidden="true" />{t.squad_name}</span>
            <span className="text-center font-display text-xl font-semibold tabular-nums">{t.quarters}</span>
            <span className="text-center font-display text-xl font-semibold tabular-nums">{t.points_for} : {t.points_against}</span>
            <span className="text-center font-display text-xl font-semibold tabular-nums">{t.wins} · {t.losses}</span>
          </Fragment>
        ))}
      </div>
    </div>
  )
}
