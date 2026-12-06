/**
 * 전술 편집기 (docs/07 FR-57 ~ FR-59, S-30). 경로: /teams/:teamId/plays/new · /teams/:teamId/plays/:playId/edit
 * 팀원 누구나 만든다. 고치기 · 지우기는 만든 사람과 매니저 (v1.7).
 *
 * 1. 시작 위치 — 동그라미를 끌어서 옮기고, 처음 공을 가질 사람을 고른다
 * 2. 단계 — 단계를 고른 뒤 "누가(동그라미) → 무엇을(칩) → 누구에게(동그라미) / 어디로(코트)" 순서로 누르면 동작이 들어간다.
 *    한 단계 안의 동작은 동시에 재생된다. 같은 사람이 한 단계에 두 동작을 하면 새 것으로 바뀐다
 * 3. 그리는 동안 서버가 재생 가능성을 검사하고(어느 단계가 왜 안 되는지) 동작에서 역할을 뽑는다(규칙)
 * 4. 역할은 동작에서 규칙으로 뽑고(3), 매니저가 자리마다 바꿀 수 있다. "AI로 이유 설명 받기"(체인 D)는 역할을 바꾸지 않고
 *    자리마다 무엇을 하는지 문장으로 풀어 준다 — AI 가 역할을 고르게 했더니 규칙보다 나아지지 않았다 (docs/07 O11)
 * 5. 이 전술이 가정한 상대 수비(맨투맨 · 지역 2-3)와 스크린 대응(스위치 · 스테이) — 전술판의 수비가 이대로 움직인다.
 *    기본 전술은 이 값이 고정이고, 여기서만 고른다 (v1.7)
 * 6. 미리 보기(상대 수비 포함) · 막히면 · 저장
 * 7. 되돌리기(바로 앞 변경 취소, 50번까지) · 처음으로(이 화면을 열었을 때의 움직임으로) — 시작 위치 · 처음 공 · 단계·동작이 대상
 * 8. 저장하지 않은 편집은 이 탭에 보관한다(lib/play-draft) — 뒤로 가기 · 제스처 · 새로고침으로 나갔다 돌아오면 이어서 할지 묻는다.
 *    TopBar 뒤로 · 새로고침은 그 전에 한 번 더 묻는다
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { ApiError, errorMessage } from '../api/client'
import { confirm, toast } from '../store/feedback'
import { teamPlaysApi } from '../api/tactics'
import type { CourtPoint, OppDefense, Play, PlayAction, PlayActionType, PlayStep, RoleSource, ScreenCall, Situation, TacticRole, TeamPlayIn } from '../api/types'
import { BottomAction, Content, Screen, TopBar, useFinish } from '../components/layout'
import { ActionMark, Court, H, OOB_H, R, TONE, TacticBoard, W, sx, sy } from '../components/tactic-board'
import { CIRCLED, ROLE_HINT } from '../components/tactics'
import { Alert, Button, Field, LoadError, SectionTitle, Spinner } from '../components/ui'
import { CORNER_Y, COURT_H, rimDistance, zoneOf } from '../lib/court'
import { josa } from '../lib/josa'
import { ACTION_LABEL, ROLE_LABEL, renderCounter, stepStates } from '../lib/tactics'
import { useDebounced } from '../lib/typewriter'
import { clearPlayDraft, playDraftKey, readPlayDraft, writePlayDraft, type PlayDraftBody } from '../lib/play-draft'
import { useMe } from '../lib/me'

const BALL_TYPES: PlayActionType[] = ['dribble', 'pass', 'handoff', 'shot']
const OFF_TYPES: PlayActionType[] = ['move', 'cut', 'screen']
const ROLES = Object.keys(ROLE_LABEL) as TacticRole[]
const DEFAULT_START: CourtPoint[] = [
  { x: 0.5, y: 0.66 }, { x: 0.85, y: 0.48 }, { x: 0.15, y: 0.48 }, { x: 0.34, y: 0.16 }, { x: 0.66, y: 0.16 },
]

/** 동작 설명 자동 문장: "5번 스크린 → 1번 · 1번 드리블" */
const autoCaption = (actions: PlayAction[]) =>
  actions.map((a) => `${a.slot}번 ${ACTION_LABEL[a.type]}${a.target ? ` → ${a.target}번` : ''}`).join(' · ').slice(0, 80)

interface Pending { slot: number; type?: PlayActionType; target?: number }

/** 좌표 → 사람이 부르는 자리 이름 (화면 읽기 · 키보드 안내용). 3점 · 미들 · 페인트 판정은 lib/court. 왼쪽 · 오른쪽은 화면 기준 */
function spotName({ x, y }: CourtPoint): string {
  if (y < 0) return '코트 밖'
  const side = x < 0.35 ? '왼쪽 ' : x > 0.65 ? '오른쪽 ' : ''
  const zone = zoneOf(x, y)
  if (zone === 'paint') return rimDistance(x, y) < 2.5 ? '골밑' : '페인트존'
  if (zone === 'three') return side ? `${side}${y * COURT_H <= CORNER_Y ? '코너' : '윙'}` : '탑'
  return side ? `${side}미들` : '자유투 라인 뒤'
}
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

export function PlayEditorPage() {
  const { teamId: tid = '', playId: pidParam } = useParams()
  const teamId = Number(tid)
  const playId = pidParam ? Number(pidParam) : null
  // 고치기는 늘 서버에서 새로 받은 전술로 시작한다 — 전술은 다시 받지 않는 값이라, 남이 고친 뒤 옛 값으로 열어 저장하면 덮어썼다
  const existing = useQuery({ queryKey: ['tactics', 'team-play', teamId, playId], queryFn: () => teamPlaysApi.get(teamId, playId!), enabled: playId !== null, retry: false, refetchOnMount: 'always' })
  const [fresh, setFresh] = useState(playId === null)  // 한 번 새로 받았으면 그 뒤 다시 받아도 편집기를 내리지 않는다
  useEffect(() => { if (!fresh && existing.isSuccess && !existing.isFetching) setFresh(true) }, [fresh, existing.isSuccess, existing.isFetching])
  const me = useMe()  // 초안 키에 사용자 번호를 넣는다 — 같은 기기의 다른 계정과 섞이지 않게
  if (existing.data && !existing.data.can_edit) {
    return (
      <Screen>
        <TopBar title="전술 수정" back={`/tactics/team_${playId}?team=${teamId}`} />
        <Content><Alert>만든 사람이나 매니저만 수정할 수 있어요.</Alert></Content>
      </Screen>
    )
  }
  if (playId !== null && (!existing.data || (!fresh && !existing.isError))) {
    return (
      <Screen>
        <TopBar title="전술 수정" back={`/teams/${teamId}`} />
        {existing.isFetching ? <Spinner page /> : <Content><LoadError message={errorMessage(existing.error, '전술을 불러오지 못했어요.')} onRetry={() => existing.refetch()} retrying={existing.isFetching} /></Content>}
      </Screen>
    )
  }
  if (me.isLoading) return <Screen><TopBar title={playId ? '전술 수정' : '새 전술 만들기'} back={`/teams/${teamId}`} /><Spinner page /></Screen>
  return (
    <Editor
      key={playId ?? 'new'} teamId={teamId} playId={playId} userId={me.data?.id ?? 0}
      initial={existing.data?.play ?? null} initialSource={existing.data?.role_source ?? 'RULE'} updatedAt={existing.data?.updated_at ?? null}
    />
  )
}

function Editor({ teamId, playId, userId, initial, initialSource, updatedAt }: {
  teamId: number; playId: number | null; userId: number; initial: Play | null; initialSource: RoleSource
  /** 서버 전술의 마지막 저장 시각 — 이보다 오래된 초안은 되살리지 않는다 */
  updatedAt: string | null
}) {
  const nav = useNavigate()
  const finish = useFinish()
  const qc = useQueryClient()
  const draftKey = playDraftKey(userId, teamId, playId)  // 편집 중 내용의 보관 키 (아래 "편집 중 내용을 이 탭에 보관")
  const [name, setName] = useState(initial?.name ?? '')
  const [summary, setSummary] = useState(initial?.summary === '우리 팀이 만든 전술' ? '' : initial?.summary ?? '')
  const [oppDefense, setOppDefense] = useState<OppDefense>(initial?.opp_defense ?? (initial?.defense === 'zone' ? 'zone' : 'man'))
  const [screenCall, setScreenCall] = useState<ScreenCall>(initial?.screen_call ?? 'stay')
  const [situation, setSituation] = useState<Situation>(initial?.situation ?? 'half_court')
  const [counter, setCounter] = useState(initial?.counter ?? '')
  const [start, setStart] = useState<CourtPoint[]>(initial?.start ?? DEFAULT_START)
  const [ball, setBall] = useState(initial?.ball ?? 1)
  const [steps, setSteps] = useState<PlayStep[]>(initial?.steps ?? [])
  const [edited, setEdited] = useState<Set<number>>(() => new Set(initial ? initial.steps.map((_, i) => i) : [])) // 직접 고친 단계 설명
  const [mode, setMode] = useState<'start' | number>('start')
  const [pending, setPending] = useState<Pending | null>(null)
  const [roles, setRoles] = useState<TacticRole[] | null>(initial?.roles ?? null) // null = 규칙 추출을 따라간다
  const [roleSource, setRoleSource] = useState<RoleSource>(initialSource)
  // AI 설명 — 설명을 받을 때의 움직임 · 역할(key)이 그대로일 때만 보인다
  const [aiReasons, setAiReasons] = useState<{ key: string; reasons: string[]; fallback: boolean } | null>(null)
  const [rolesFor, setRolesFor] = useState<string | null>(null) // 역할을 직접 고칠 때의 동작 (바뀌면 다시 확인하라고 알린다)
  const [said, setSaid] = useState('') // 키보드로 옮긴 결과를 화면 읽기에 알리는 한 줄

  // 서버에 보낼 값 — 빈 단계는 빼고, 비어 있는 설명은 자동 문장으로
  const cleanSteps = useMemo(
    () => steps.filter((s) => s.actions.length).map((s) => ({ caption: s.caption.trim() || autoCaption(s.actions), actions: s.actions })),
    [steps],
  )
  const body: TeamPlayIn = useMemo(() => ({
    name, summary, defense: null, opp_defense: oppDefense, screen_call: screenCall, situation, counter, start, ball,
    steps: cleanSteps, roles, role_source: roles ? roleSource : 'RULE',
  }), [name, summary, oppDefense, screenCall, situation, counter, start, ball, cleanSteps, roles, roleSource])
  const shape = JSON.stringify({ start: body.start, ball: body.ball, steps: body.steps.map((s) => s.actions), situation })
  const settled = useDebounced(shape, 400)
  const check = useQuery({
    queryKey: ['tactics', 'play-check', teamId, settled],
    queryFn: () => teamPlaysApi.check(teamId, { ...body, roles: null }),
    enabled: body.steps.length > 0 && settled === shape,
    placeholderData: (prev) => prev, retry: false,
  })
  const shownRoles: TacticRole[] = roles ?? check.data?.roles ?? (['spacer', 'spacer', 'spacer', 'spacer', 'spacer'] as TacticRole[])
  const reasonKey = `${shape}|${shownRoles.join()}`
  const explained = aiReasons?.key === reasonKey ? aiReasons : null
  const shownReasons = explained?.reasons ?? (roles ? null : check.data?.reasons) ?? null
  const playable = body.steps.length > 0 && !!check.data?.playable && settled === shape

  // 편집 중 상태: 고른 단계를 시작할 때의 위치와 공
  const draftPlay: Play = {
    key: 'draft', name: name || '새 전술', summary, defense: oppDefense, opp_defense: oppDefense, screen_call: screenCall,
    situation, counter, start, ball, roles: shownRoles, steps,
  }
  const states = stepStates(draftPlay)
  // 미리 보기 전술 — 움직임 · 수비 · 역할이 바뀔 때만 새로 만든다. 이름 · 설명 · 막히면을 칠 때마다 수비 계산을 다시 하지 않게
  const previewRoles = shownRoles.join()
  const preview: Play = useMemo(
    () => ({ key: 'draft', name: '미리 보기', summary: '', counter: '', defense: oppDefense, opp_defense: oppDefense, screen_call: screenCall, situation, start, ball, roles: previewRoles.split(',') as TacticRole[], steps: cleanSteps }),
    [oppDefense, screenCall, situation, start, ball, previewRoles, cleanSteps],
  )
  const k = mode === 'start' ? null : mode
  const before = k === null ? states[0] : states[k]
  const holder = before.holder

  const ai = useMutation({
    mutationFn: (_key: string) => teamPlaysApi.aiRoles(teamId, { ...body, roles: shownRoles }),
    onSuccess: (r, key) => setAiReasons({ key, reasons: r.reasons, fallback: r.fallback }),
    meta: { inlineError: true },
  })
  const save = useMutation({
    mutationFn: () => (playId ? teamPlaysApi.update(teamId, playId, body) : teamPlaysApi.create(teamId, body)),
    onSuccess: (v) => {
      leaving.current = true
      clearPlayDraft(draftKey)
      qc.invalidateQueries({ queryKey: ['tactics', 'team-plays', teamId] })
      qc.setQueryData(['tactics', 'team-play', teamId, v.id], v)
      // 새 전술은 편집기를 전술판으로 바꿔치기, 고치기는 들어온 전술판으로 한 칸 되감는다 (뒤로가 같은 전술판으로 가지 않게)
      if (playId) finish(`/tactics/team_${v.id}?team=${teamId}`, 1)
      else nav(`/tactics/team_${v.id}?team=${teamId}`, { replace: true })
    },
    meta: { inlineError: true },
  })
  const remove = useMutation({
    mutationFn: () => teamPlaysApi.remove(teamId, playId!),
    onSuccess: () => {
      leaving.current = true
      clearPlayDraft(draftKey)
      qc.invalidateQueries({ queryKey: ['tactics', 'team-plays', teamId] })
      qc.removeQueries({ queryKey: ['tactics', 'team-play', teamId, playId] })  // 지운 전술판이 캐시로 다시 그려지지 않게
      qc.invalidateQueries({ queryKey: ['tactics', 'recommend'] })  // 지운 전술이 일정의 추천에 남지 않게
      toast('전술을 삭제했어요.')
      finish(`/teams/${teamId}`, 2)  // 팀 → 전술판 → 편집기 를 되감아 팀 화면으로
    },
    onError: (e) => toast(errorMessage(e, '전술을 삭제하지 못했어요.'), 'error'),
  })
  const leaving = useRef(false)  // 저장 · 삭제로 나갈 때는 묻지 않는다

  // 되돌리기: 움직임(시작 위치 · 처음 공 · 단계)을 바꾸기 직전 모습을 쌓아 둔다
  type Snapshot = { start: CourtPoint[]; ball: number; steps: PlayStep[]; edited: Set<number> }
  const [history, setHistory] = useState<Snapshot[]>([])
  const [initialShape] = useState<Snapshot>(() => ({ start, ball, steps, edited }))  // 이 화면을 열었을 때의 움직임
  // 바로 앞 기록과 같은 모습이면 쌓지 않는다 (동그라미를 눌렀다가 옮기지 않은 경우)
  const remember = () => setHistory((h) => {
    const last = h[h.length - 1]
    return last && last.start === start && last.ball === ball && last.steps === steps ? h : [...h.slice(-49), { start, ball, steps, edited }]
  })
  const restore = (snap: Snapshot) => {
    setStart(snap.start); setBall(snap.ball); setSteps(snap.steps); setEdited(snap.edited)
    setMode((m) => (m === 'start' || snap.steps.length === 0 ? 'start' : Math.min(m, snap.steps.length - 1)))
    setPending(null)
  }
  const undo = () => {
    const last = history[history.length - 1]
    if (!last) return
    setHistory((h) => h.slice(0, -1))
    restore(last)
    setSaid('방금 바꾼 내용을 되돌렸어요.')
  }
  const resetAll = async () => {
    if (!(await confirm(playId
      ? { title: '수정 전 움직임으로 되돌릴까요?', body: '되돌리기(↶)로 다시 가져올 수 있어요.', confirmLabel: '되돌리기' }
      : { title: '처음부터 다시 그릴까요?', body: '그린 움직임이 모두 지워져요. 되돌리기(↶)로 다시 가져올 수 있어요.', confirmLabel: '처음부터', danger: true }))) return
    remember() // 처음으로 돌린 것도 되돌리기로 취소할 수 있다
    restore(initialShape)
  }
  const changed = start !== initialShape.start || ball !== initialShape.ball || steps !== initialShape.steps
  // 저장하지 않은 입력이 있는지 — 움직임 · 이름 · 설명 · 막히면 · 상대 수비 · 역할
  const [initialMeta] = useState(() => ({ name, summary, counter, oppDefense, screenCall, situation, roles }))
  const dirty = changed || name !== initialMeta.name || summary !== initialMeta.summary || counter !== initialMeta.counter
    || oppDefense !== initialMeta.oppDefense || screenCall !== initialMeta.screenCall || situation !== initialMeta.situation || roles !== initialMeta.roles
  // 새로고침 · 탭 닫기 · 주소 이동 전에 브라우저가 한 번 묻게
  useEffect(() => {
    if (!dirty) return
    const onUnload = (e: BeforeUnloadEvent) => { if (leaving.current) return; e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [dirty])
  const askLeave = async () => !dirty || confirm({ title: '저장하지 않고 나갈까요?', body: '그린 움직임과 적은 내용이 사라져요.', confirmLabel: '나가기', cancelLabel: '계속 그리기', danger: true })

  // 편집 중 내용을 이 탭에 보관 — 브라우저 뒤로 가기 · 제스처 · 새로고침은 beforeBack · beforeunload 가 못 막으므로, 돌아오면 이어서 할지 묻는다
  const current: PlayDraftBody = { name, summary, oppDefense, screenCall, situation, counter, start, ball, steps, edited: [...edited], roles, roleSource }
  const [pendingDraft, setPendingDraft] = useState(() => readPlayDraft(draftKey, {
    updatedAt, initial: { ...initialMeta, roleSource: initialSource, start: initialShape.start, ball: initialShape.ball, steps: initialShape.steps, edited: [...initialShape.edited] },
  }))
  const asked = useRef(false)
  useEffect(() => {
    if (!pendingDraft || asked.current) return
    asked.current = true
    const d = pendingDraft
    confirm({ title: '저장하지 않고 그리던 전술이 있어요', body: '이어서 그릴까요? 버리면 이 화면을 열었을 때의 내용으로 시작해요.', confirmLabel: '이어서 하기', cancelLabel: '버리기' }).then((ok) => {
      if (ok) {
        setName(d.name); setSummary(d.summary); setOppDefense(d.oppDefense); setScreenCall(d.screenCall); setSituation(d.situation); setCounter(d.counter)
        setStart(d.start); setBall(d.ball); setSteps(d.steps); setEdited(new Set(d.edited)); setRoles(d.roles); setRoleSource(d.roleSource)
        setMode('start'); setPending(null); setHistory([])
      } else clearPlayDraft(draftKey)
      setPendingDraft(null)
    })
  }, [pendingDraft, draftKey])
  // 고칠 때마다 쓰지 않고 입력이 0.3초 멈추면 한 번. 고친 것이 없으면 초안도 없앤다. 되살릴지 묻는 동안은 덮어쓰지 않는다
  const currentKey = JSON.stringify(current)
  useEffect(() => {
    if (pendingDraft) return
    const t = window.setTimeout(() => { if (dirty) writePlayDraft(draftKey, JSON.parse(currentKey) as PlayDraftBody); else clearPlayDraft(draftKey) }, 300)
    return () => window.clearTimeout(t)
  }, [currentKey, dirty, draftKey, pendingDraft])

  const setStep = (i: number, next: PlayStep) => setSteps((ss) => ss.map((s, j) => (j === i ? next : s)))
  const addAction = (a: PlayAction) => {
    if (k === null) return
    remember()
    const cur = steps[k]
    const isBall = BALL_TYPES.includes(a.type)
    // 한 사람은 한 단계에 동작 하나, 공 동작도 한 단계에 하나 — 겹치면 새 것으로 바꾼다
    const kept = cur.actions.filter((x) => x.slot !== a.slot && !(isBall && BALL_TYPES.includes(x.type)))
    const actions = [...kept, a].sort((x, y) => x.slot - y.slot)
    setStep(k, { caption: edited.has(k) ? cur.caption : autoCaption(actions), actions })
    setPending(null)
    setSaid(`${a.slot}번 ${ACTION_LABEL[a.type]} 동작을 넣었어요.`)
  }
  const removeAction = (i: number) => {
    if (k === null) return
    remember()
    const actions = steps[k].actions.filter((_, j) => j !== i)
    setStep(k, { caption: edited.has(k) ? steps[k].caption : autoCaption(actions), actions })
  }
  const addStep = () => {
    remember()
    setSteps((ss) => [...ss, { caption: '', actions: [] }])
    setMode(steps.length)
    setPending(null)
  }
  const deleteStep = () => {
    if (k === null) return
    remember()
    setSteps((ss) => ss.filter((_, j) => j !== k))
    setEdited((e) => new Set([...e].filter((j) => j !== k).map((j) => (j > k ? j - 1 : j))))
    setMode(k > 0 ? k - 1 : 'start')
    setPending(null)
  }

  const tapSlot = (slot: number) => {
    if (k === null) return
    if (pending?.type && ['pass', 'handoff', 'screen'].includes(pending.type) && pending.target === undefined) {
      if (slot === pending.slot) return
      if (pending.type === 'screen') { setPending({ ...pending, target: slot }); return }
      addAction({ type: pending.type, slot: pending.slot, to: null, target: slot })
      return
    }
    setPending({ slot })
  }
  const tapCourt = (p: CourtPoint) => {
    if (k === null || !pending?.type) return
    if (['move', 'cut', 'dribble'].includes(pending.type)) addAction({ type: pending.type, slot: pending.slot, to: p, target: null })
    else if (pending.type === 'screen' && pending.target !== undefined) addAction({ type: 'screen', slot: pending.slot, to: p, target: pending.target })
  }
  const chooseType = (t: PlayActionType) => {
    if (!pending) return
    if (t === 'shot') { addAction({ type: 'shot', slot: pending.slot, to: null, target: null }); return }
    setPending({ slot: pending.slot, type: t })
  }

  const prompt = k === null
    ? '동그라미를 끌어 시작 위치를 정해 주세요.'
    : !pending ? '움직일 사람(동그라미)을 눌러 주세요.'
      : !pending.type ? `${pending.slot}번이 무엇을 할까요?`
        : pending.type === 'pass' || pending.type === 'handoff' ? `${pending.slot}번이 누구에게 ${ACTION_LABEL[pending.type]}할까요? 받을 사람을 눌러 주세요.`
          : pending.type === 'screen' && pending.target === undefined ? `${pending.slot}번이 누구에게 스크린을 걸까요? 동료를 눌러 주세요.`
            : pending.type === 'screen' ? '스크린을 설 자리를 코트에서 눌러 주세요.'
              : `${pending.slot}번이 어디로 ${ACTION_LABEL[pending.type]}할까요? 코트를 눌러 주세요.`
  // 코트에서 목적지를 골라야 하는 때 — 키보드 커서가 여기서 출발한다. 스크린은 받는 동료 바로 옆(스크리너 쪽)에서
  const mover = pending ? before.pos[pending.slot - 1] : null
  const mate = pending?.target !== undefined ? before.pos[pending.target - 1] : null
  const aimFrom: CourtPoint | null = k === null || !mover || !pending?.type ? null
    : ['move', 'cut', 'dribble'].includes(pending.type) ? mover
      : pending.type === 'screen' && mate ? { x: mate.x + Math.sign(mover.x - mate.x) * 0.06, y: mate.y + Math.sign(mover.y - mate.y) * 0.04 } : null
  const saveError = save.error instanceof ApiError ? save.error : null

  return (
    <Screen>
      <TopBar title={playId ? '전술 수정' : '새 전술 만들기'} back={playId ? `/tactics/team_${playId}?team=${teamId}` : `/teams/${teamId}`} beforeBack={askLeave} />
      <Content>
        <section className="space-y-3">
          <Field label="전술 이름" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="예: 우리 팀 픽앤롤" />
          <Field label="한 줄 설명 (선택)" value={summary} maxLength={80} onChange={(e) => setSummary(e.target.value)} placeholder="예: 빅맨 스크린 뒤 골밑으로" />
          <Choice label="상대 수비" value={oppDefense} onChange={setOppDefense} options={[['man', '맨투맨'], ['zone', '지역 (2-3)']]} />
          <Choice label="스크린 대응" value={screenCall} onChange={setScreenCall} options={[['switch', '스위치'], ['stay', '스테이']]} />
          <p className="-mt-1 px-1 text-xs text-muted">
            <span className="block">{oppDefense === 'zone' ? '지역 (2-3): 앞에 2명 · 뒤에 3명이 자리를 지켜요.' : '맨투맨: 한 사람씩 맡아서 막아요.'}</span>
            <span className="block">{screenCall === 'switch' ? '스위치: 스크린을 만나면 막는 사람을 서로 바꿔요.' : '스테이: 스크린을 만나도 맡은 사람을 끝까지 따라가요.'}</span>
            <span className="block">전술판의 상대 수비가 이대로 움직이고, 앱도 이 수비를 상대할 때만 이 전술을 추천해요.</span>
          </p>
          <Choice label="상황" value={situation} onChange={setSituation} options={[['half_court', '하프코트'], ['inbound', '인바운드']]} />
        </section>

        <section className="space-y-2">
          <SectionTitle action={
            <span className="flex gap-3">
              <button type="button" onClick={undo} disabled={!history.length} className="-my-2 min-h-11 text-sm font-semibold text-brand-ink disabled:opacity-30">↶ 되돌리기</button>
              <button type="button" onClick={resetAll} disabled={!changed} className="-my-2 min-h-11 text-sm font-semibold text-muted disabled:opacity-30">처음으로</button>
            </span>
          }>움직임 그리기</SectionTitle>
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="단계">
            <StepTab id="step-tab-start" active={mode === 'start'} onClick={() => { setMode('start'); setPending(null) }}>시작 위치</StepTab>
            {steps.map((s, i) => (
              <StepTab key={i} id={`step-tab-${i}`} active={mode === i} onClick={() => { setMode(i); setPending(null) }} warn={!s.actions.length}>{i + 1}단계</StepTab>
            ))}
            <StepTab id="step-tab-add" active={false} onClick={addStep}>+ 단계</StepTab>
          </div>
          <div role="tabpanel" aria-labelledby={`step-tab-${mode}`} className="space-y-2">
          <p className="min-h-5 px-1 text-sm font-semibold text-ink" aria-live="polite">{prompt}</p>
          <p className="sr-only" aria-live="polite">{said}</p>
          <EditorCourt
            aimFrom={aimFrom} stage={pending ? `${pending.slot}${pending.type ?? ''}${pending.target ?? ''}` : ''} onSay={setSaid} onCancel={() => setPending(null)}
            positions={before.pos} holder={holder} inbound={situation === 'inbound'}
            actions={k !== null ? steps[k].actions : []} to={k !== null ? states[k + 1].pos : before.pos}
            selected={pending?.slot ?? null} targeting={pending?.target ?? null}
            onDrag={k === null ? (slot, p) => setStart((ps) => ps.map((q, i) => (i === slot - 1 ? p : q))) : undefined}
            onDragStart={remember}
            onTapSlot={tapSlot} onTapCourt={tapCourt}
          />
          {/* 손가락으로 쓰는 화면에는 필요 없는 안내 — 마우스 · 키보드가 있는 기기에서만 */}
          <p className="hidden px-1 text-xs text-muted [@media(pointer:fine)]:block">
            키보드로는 동그라미에서 {k === null ? '화살표 키로 옮겨요 (Shift 와 함께 누르면 크게).' : 'Enter 로 고르고, 목적지는 화살표 키로 옮긴 뒤 Enter 로 정해요.'}
          </p>
          {k === null ? (
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-muted">공 시작</span>
              {[1, 2, 3, 4, 5].map((s) => (
                <button key={s} type="button" aria-pressed={ball === s} onClick={() => { if (s !== ball) { remember(); setBall(s) } }} aria-label={`공 시작 ${s}번`} className={`min-h-11 min-w-11 rounded-full border text-sm font-bold ${ball === s ? 'border-inverse bg-inverse text-on-inverse' : 'border-line bg-surface text-ink-2'}`}>{s}</button>
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {pending && !pending.type && (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="동작 고르기">
                  {(pending.slot === holder ? BALL_TYPES : OFF_TYPES).map((t) => (
                    <button key={t} type="button" onClick={() => chooseType(t)} className="min-h-11 rounded-full border border-brand-line bg-brand-soft px-3.5 text-sm font-bold text-brand-ink">{ACTION_LABEL[t]}</button>
                  ))}
                  <button type="button" onClick={() => setPending(null)} className="min-h-11 px-2 text-sm text-muted">취소</button>
                </div>
              )}
              {holder === null && <Alert kind="warn">앞 단계에서 슛을 해서 공이 없어요. 이 단계를 삭제하거나 앞 단계를 수정해 주세요.</Alert>}
              <ul className="space-y-1">
                {steps[k].actions.map((a, i) => (
                  <li key={i} className="flex min-h-11 items-center gap-2 rounded-xl bg-sunken pl-3 text-sm">
                    <span className="flex-1 text-ink">{a.slot}번 {ACTION_LABEL[a.type]}{a.target ? ` → ${a.target}번` : ''}</span>
                    <button type="button" onClick={() => removeAction(i)} aria-label={`${a.slot}번 ${ACTION_LABEL[a.type]} 삭제`} className="size-11 shrink-0 text-lg text-faint">×</button>
                  </li>
                ))}
              </ul>
              <Field
                label={`${k + 1}단계 설명`} value={steps[k].caption} maxLength={80}
                onChange={(e) => { setEdited((s) => new Set(s).add(k)); setStep(k, { ...steps[k], caption: e.target.value }) }}
                placeholder="비워 두면 앱이 동작을 보고 적어요"
              />
              <Button variant="danger" onClick={deleteStep}>{k + 1}단계 삭제</Button>
            </div>
          )}
          {check.data && !check.data.playable && body.steps.length > 0 && (
            <Alert kind="warn">
              <span className="block font-semibold">이대로는 재생할 수 없어요</span>
              {check.data.errors.map((e) => <span key={e} className="block">{e}</span>)}
            </Alert>
          )}
          </div>
        </section>

        {playable && (
          <section className="space-y-2">
            <SectionTitle>미리 보기</SectionTitle>
            <TacticBoard key={`${shape}${oppDefense}${screenCall}`} play={preview} />
          </section>
        )}

        <section className="space-y-2">
          <SectionTitle action={
            <button type="button" onClick={() => ai.mutate(reasonKey)} disabled={!playable || ai.isPending || !!explained} className="-my-2 min-h-11 text-sm font-semibold text-brand-ink disabled:opacity-40">
              {ai.isPending ? 'AI가 살펴보는 중…' : 'AI로 이유 설명 받기'}
            </button>
          }>
            자리별 역할
          </SectionTitle>
          <p className="px-1 text-xs text-muted">
            {roles === null ? '앱이 움직임을 보고 정한 역할이에요. 추천할 때 이 역할에 맞는 사람을 세워요.'
              : roleSource === 'MANAGER' ? '직접 정한 역할이에요.' : roleSource === 'AI' ? 'AI가 정한 역할이에요.' : '움직임에서 뽑아 저장한 역할이에요.'}
            {roles && rolesFor && rolesFor !== shape && ' 움직임을 바꿨다면 역할도 다시 확인해 주세요.'}
            {explained && (explained.fallback ? ' AI를 쓸 수 없어 움직임을 보고 정리한 이유를 보여 줘요.' : ' 아래 설명은 AI가 전술을 보고 쓴 거예요.')}
          </p>
          {ai.isError && <Alert>{errorMessage(ai.error, '설명을 불러오지 못했어요.')}</Alert>}
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
            {shownRoles.map((r, i) => (
              <li key={i} className="flex items-start gap-3 px-4 py-2.5">
                <span className="w-5 pt-2.5 text-center text-sm font-bold text-brand-ink">{CIRCLED[i]}</span>
                <div className="min-w-0 flex-1">
                  <label className="sr-only" htmlFor={`role-${i}`}>{i + 1}번 역할</label>
                  <select
                    id={`role-${i}`} value={r}
                    onChange={(e) => { const next = [...shownRoles]; next[i] = e.target.value as TacticRole; setRoles(next); setRoleSource('MANAGER'); setRolesFor(shape) }}
                    className="min-h-11 w-full rounded-xl border border-line-field bg-surface px-2 text-base text-ink"
                  >
                    {ROLES.map((x) => <option key={x} value={x}>{ROLE_LABEL[x]}</option>)}
                  </select>
                  <p className="mt-1 text-xs text-muted">{shownReasons?.[i] || ROLE_HINT[r]}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-2">
          <SectionTitle>막히면 (선택)</SectionTitle>
          <CounterInput value={counter} onChange={setCounter} />
          {counter.trim() && <p className="px-1 text-xs text-muted">보이는 모습: {renderCounter(counter)}</p>}
        </section>

        {save.isError && !saveError && <Alert>{errorMessage(save.error, '저장하지 못했어요.')}</Alert>}
        {saveError && (
          <Alert>
            <span className="block font-semibold">{saveError.message}</span>
            {saveError.details.map((d, i) => <span key={i} className="block">{d.reason}</span>)}
          </Alert>
        )}
        {playId && (
          <Button variant="danger" full loading={remove.isPending} onClick={async () => { if (await confirm({ title: '이 전술을 삭제할까요?', body: '자리 배치와 댓글도 함께 삭제되고 되돌릴 수 없어요.', confirmLabel: '삭제', danger: true })) remove.mutate() }}>
            전술 삭제
          </Button>
        )}
      </Content>
      <BottomAction>
        {(!name.trim() || !playable) && <p className="mb-2 px-1 text-xs text-muted" role="status">{!name.trim() ? '전술 이름을 적으면 저장할 수 있어요.' : '움직임을 끝까지 그리면 저장할 수 있어요.'}</p>}
        <Button full loading={save.isPending} disabled={!name.trim() || !playable} onClick={() => save.mutate()}>
          {playId ? '수정 내용 저장' : '전술 저장'}
        </Button>
      </BottomAction>
    </Screen>
  )
}

function StepTab({ id, active, warn, onClick, children }: { id: string; active: boolean; warn?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button" role="tab" id={id} aria-selected={active} onClick={onClick}
      className={`min-h-11 shrink-0 rounded-full px-3.5 text-sm font-bold ${active ? 'border border-inverse bg-inverse text-on-inverse' : warn ? 'border border-warn-line bg-warn-soft text-warn-ink' : 'border border-line bg-surface text-ink-2'}`}
    >
      {children}
    </button>
  )
}

function Choice<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium text-ink">{label}</p>
      <div role="radiogroup" aria-label={label} className="grid rounded-xl bg-sunken p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map(([v, text]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)} className={`min-h-11 rounded-lg text-sm font-bold ${value === v ? 'bg-inverse text-on-inverse shadow' : 'text-muted'}`}>{text}</button>
        ))}
      </div>
    </div>
  )
}

/** 막히면 문장 — ①~⑤ 칩을 누르면 {n} 이 들어가고, 그날 배치가 있으면 선수 이름으로 바뀐다 */
function CounterInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const insert = (n: number) => {
    const el = ref.current
    const at = el ? el.selectionStart : value.length
    const next = `${value.slice(0, at)}{${n}}${value.slice(at)}`.slice(0, 120)
    onChange(next)
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + 3, at + 3) })
  }
  return (
    <div className="space-y-1.5">
      <label className="sr-only" htmlFor="counter">막히면</label>
      <textarea
        id="counter" ref={ref} rows={2} value={value} maxLength={120} onChange={(e) => onChange(e.target.value)}
        placeholder="예: {5}의 롤이 막히면 코너 {2}에게 빼 줘요"
        className="block w-full resize-none rounded-xl border border-line-field bg-surface px-3.5 py-2.5 text-base outline-none focus:border-brand focus:ring-2 focus:ring-brand/25"
      />
      <div className="flex items-center gap-1.5">
        <span className="text-xs text-muted">자리 넣기</span>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" onClick={() => insert(n)} aria-label={`${n}번 자리 넣기`} className="min-h-11 min-w-11 rounded-full border border-line bg-surface text-sm font-bold text-brand-ink">{CIRCLED[n - 1]}</button>
        ))}
      </div>
    </div>
  )
}

type Nudge = (e: ReactKeyboardEvent, p: CourtPoint) => CourtPoint | null

/** 키보드용 목적지 커서 — 화살표 키로 옮기고 Enter 로 정한다. 키보드로 포커스가 왔을 때만 보이고 터치는 통과시킨다 */
function Aim({ from, nudge, onSay, onPick, onCancel }: { from: CourtPoint; nudge: Nudge; onSay: (msg: string) => void; onPick: (p: CourtPoint) => void; onCancel: () => void }) {
  const ref = useRef<SVGGElement>(null)
  const [p, setP] = useState(from)
  useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])
  return (
    <g
      ref={ref} role="button" tabIndex={0} aria-label="목적지 커서, 화살표 키로 옮기고 Enter 로 정해요" pointerEvents="none" className="opacity-0 outline-none focus-visible:opacity-100"
      onKeyDown={(e) => {
        if (e.key === 'Escape') { onCancel(); return }
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(p); return }
        const next = nudge(e, p)
        if (next) { setP(next); onSay(`목적지 ${spotName(next)}`) }
      }}
    >
      <circle cx={sx(p)} cy={sy(p)} r={R + 1.8} style={{ fill: 'var(--color-surface)', fillOpacity: 0.6, stroke: 'var(--color-ink)' }} strokeWidth={1.2} strokeDasharray="2 1.4" />
      <path d={`M${sx(p) - 3},${sy(p)} h6 M${sx(p)},${sy(p) - 3} v6`} style={{ stroke: 'var(--color-ink)' }} strokeWidth={0.9} />
    </g>
  )
}

/** 편집용 코트 — 시작 위치에서는 끌어서(키보드는 화살표 키로) 옮기고, 단계에서는 동그라미·코트를 눌러 동작을 넣는다 */
function EditorCourt({ positions, to, holder, inbound, actions, selected, targeting, aimFrom, stage, onDrag, onDragStart, onTapSlot, onTapCourt, onSay, onCancel }: {
  positions: CourtPoint[]; to: CourtPoint[]; holder: number | null; inbound: boolean; actions: PlayAction[]
  selected: number | null; targeting: number | null
  /** 코트에서 목적지를 골라야 할 때 키보드 커서가 출발할 자리 */
  aimFrom: CourtPoint | null
  /** 지금 고르는 중인 것(누가 · 무엇을 · 누구에게) — 바뀌면 커서를 새로 놓고 포커스를 챙긴다 */
  stage: string
  onDrag?: (slot: number, p: CourtPoint) => void; onDragStart?: () => void; onTapSlot: (slot: number) => void; onTapCourt: (p: CourtPoint) => void
  onSay: (msg: string) => void; onCancel: () => void
}) {
  const svg = useRef<SVGSVGElement>(null)
  const slots = useRef<(SVGGElement | null)[]>([])
  const lastSelected = useRef<number | null>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const top = inbound ? OOB_H : 0
  const colors = TONE.neutral
  const r3 = (v: number) => Math.round(v * 1000) / 1000
  // 코트 밖으로 못 나가게 — 끌기 · 누르기 · 화살표 키가 같이 쓴다
  const clamp = (x: number, y: number): CourtPoint => ({ x: r3(Math.min(0.97, Math.max(0.03, x))), y: r3(Math.min(0.97, Math.max(inbound ? -0.07 : 0.02, y))) })
  const nudge: Nudge = (e, p) => {
    const d = ARROWS[e.key]
    if (!d) return null
    e.preventDefault()  // 화면이 같이 스크롤되지 않게
    const s = e.shiftKey ? 0.1 : 0.02
    return clamp(p.x + d[0] * s, p.y + d[1] * s)
  }
  // 동작 칩 · 목적지 커서가 사라지면 포커스가 갈 곳을 잃는다 — 키보드로 이어 갈 수 있게 방금 고른 자리로 돌려놓는다
  useEffect(() => {
    const s = selected ?? lastSelected.current
    if (s && (!document.activeElement || document.activeElement === document.body)) slots.current[s - 1]?.focus({ preventScroll: true })
    lastSelected.current = selected
  }, [stage, selected])

  const toCourt = (e: { clientX: number; clientY: number }): CourtPoint | null => {
    const el = svg.current
    const ctm = el?.getScreenCTM()
    if (!el || !ctm) return null
    const pt = el.createSVGPoint()
    pt.x = e.clientX; pt.y = e.clientY
    const p = pt.matrixTransform(ctm.inverse())
    return clamp(p.x / W, p.y / H)
  }
  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (drag === null || !onDrag) return
    const p = toCourt(e)
    if (p) onDrag(drag, p)
  }
  return (
    <svg
      ref={svg} viewBox={`0 ${-top} ${W} ${H + top}`} className="w-full touch-none select-none rounded-2xl" role="group" aria-label="전술 편집 코트"
      onPointerMove={move} onPointerUp={() => setDrag(null)} onPointerLeave={() => setDrag(null)}
    >
      <defs>
        <marker id="ed-ah" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
          <path d="M0,0 L6,3 L0,6 z" style={{ fill: 'var(--color-ink)' }} />
        </marker>
      </defs>
      {inbound && <rect x={0} y={-top} width={W} height={top} style={{ fill: 'var(--color-sunken)' }} />}
      <g onClick={(e) => { const p = toCourt(e); if (p) onTapCourt(p) }}>
        {inbound && <rect x={0} y={-top} width={W} height={top} fill="transparent" />}
        <Court />
      </g>
      <g pointerEvents="none">
        {actions.map((a, i) => <ActionMark key={i} a={a} from={positions} to={to} arrow="url(#ed-ah)" brandArrow="url(#ed-ah)" />)}
        {actions.filter((a) => a.to).map((a, i) => (
          <circle key={`g${i}`} cx={sx(a.to!)} cy={sy(a.to!)} r={R} style={{ fill: 'none', stroke: 'var(--color-ink)' }} strokeWidth={0.5} strokeDasharray="1.4 1.2" />
        ))}
      </g>
      {positions.map((p, i) => {
        const slot = i + 1
        const ring = selected === slot ? 'var(--color-court-500)' : targeting === slot ? 'var(--color-info-ink)' : null
        const spot = spotName(p)
        return (
          <g
            key={i} ref={(el) => { slots.current[i] = el }} role="button" tabIndex={0} className="group cursor-pointer outline-none"
            aria-label={`${slot}번`} aria-describedby={`ed-spot-${slot}`} aria-pressed={onDrag ? undefined : selected === slot}
            onPointerDown={(e) => { if (onDrag) { e.preventDefault(); svg.current?.setPointerCapture(e.pointerId); onDragStart?.(); setDrag(slot) } }}
            onClick={(e) => { e.stopPropagation(); if (!onDrag) onTapSlot(slot) }}
            onKeyDown={(e) => {
              if (!onDrag) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTapSlot(slot) } return }
              const next = nudge(e, p)
              if (!next) return
              if (!e.repeat) onDragStart?.()  // 키를 누르고 있는 동안은 되돌리기 한 번으로 묶는다
              onDrag(slot, next)
              onSay(`${slot}번 자리를 ${spotName(next)}${josa(spotName(next), '로')} 옮겼어요.`)
            }}
          >
            <desc id={`ed-spot-${slot}`}>{`${spot}${holder === slot ? ', 공을 가지고 있어요' : ''}${onDrag ? ', 화살표 키로 옮겨요' : ''}`}</desc>
            <circle cx={sx(p)} cy={sy(p)} r={R + 4} fill="transparent" />
            <circle cx={sx(p)} cy={sy(p)} r={R + 3.2} className="opacity-0 group-focus-visible:opacity-100" style={{ fill: 'none', stroke: 'var(--color-ink)' }} strokeWidth={1} />
            {ring && <circle cx={sx(p)} cy={sy(p)} r={R + 1.8} style={{ fill: 'none', stroke: ring }} strokeWidth={1.2} />}
            <circle cx={sx(p)} cy={sy(p)} r={R} style={{ fill: colors.fill, stroke: colors.stroke }} strokeWidth={0.6} />
            <text x={sx(p)} y={sy(p) + 1.9} textAnchor="middle" fontSize={5.4} fontWeight={800} style={{ fill: colors.ink }}>{slot}</text>
            {holder === slot && <circle cx={sx(p) + 4} cy={sy(p) + 3.4} r={2.3} style={{ fill: 'var(--color-court-500)' }} stroke="#7c2d12" strokeWidth={0.5} />}
          </g>
        )
      })}
      {aimFrom && <Aim key={stage} from={aimFrom} nudge={nudge} onSay={onSay} onPick={onTapCourt} onCancel={onCancel} />}
    </svg>
  )
}
