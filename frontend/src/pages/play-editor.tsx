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
 *
 * 편집용 코트는 components/play-editor-court, 단계 탭 · 고르기 칸 · 막히면 문장 · 자리별 역할 목록은 components/play-editor-fields 에 있다.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { ApiError, errorMessage } from '../api/client'
import { confirm, toast } from '../store/feedback'
import { teamPlaysApi } from '../api/tactics'
import type { CourtPoint, OppDefense, Play, PlayAction, PlayActionType, PlayStep, RoleSource, ScreenCall, Situation, TacticRole, TeamPlayIn } from '../api/types'
import { BottomAction, Content, Screen, TopBar, useFinish } from '../components/layout'
import { TacticBoard } from '../components/tactic-board'
import { EditorCourt } from '../components/play-editor-court'
import { Choice, CounterInput, RoleList, StepTab } from '../components/play-editor-fields'
import { Alert, Button, Field, LoadError, SectionTitle, Spinner } from '../components/ui'
import { ACTION_LABEL, renderCounter, stepStates } from '../lib/tactics'
import { useDebounced } from '../lib/typewriter'
import { clearPlayDraft, playDraftKey, readPlayDraft, writePlayDraft, type PlayDraftBody } from '../lib/play-draft'
import { useMe } from '../lib/me'
import { L, isEn } from '../lib/i18n'

const BALL_TYPES: PlayActionType[] = ['dribble', 'pass', 'handoff', 'shot']
const OFF_TYPES: PlayActionType[] = ['move', 'cut', 'screen']
const DEFAULT_START: CourtPoint[] = [
  { x: 0.5, y: 0.66 }, { x: 0.85, y: 0.48 }, { x: 0.15, y: 0.48 }, { x: 0.34, y: 0.16 }, { x: 0.66, y: 0.16 },
]

// 영어 문장에 쓰는 동작 꼴 — 표의 이름("Screen")을 문장에 끼우지 않고 문장을 통째로 쓴다 (docs/12 4-1)
const EN_VERB: Record<PlayActionType, string> = { move: 'moves', dribble: 'dribbles', pass: 'passes to', screen: 'screens for', cut: 'cuts', handoff: 'hands off to', shot: 'shoots' }
/** 영어 동작 문장: "player 5 screens for player 1" · "player 1 dribbles" */
const actionEn = (a: PlayAction) => `player ${a.slot} ${EN_VERB[a.type]}${a.target ? ` player ${a.target}` : ''}`
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** 영어 자동 문장: "Player 5 screens for player 1; player 1 dribbles". 80자(설명 한도)에 다 안 들어가면 들어가는 동작까지만 적고 "…" */
const autoCaptionEn = (actions: PlayAction[]) => {
  const parts = actions.map(actionEn)
  let n = parts.length
  while (n > 1 && parts.slice(0, n).join('; ').length + (n < parts.length ? 1 : 0) > 80) n--
  return capital(parts.slice(0, n).join('; ')) + (n < parts.length ? '…' : '')
}

/** 동작 설명 자동 문장: "5번 스크린 → 1번 · 1번 드리블" */
const autoCaption = (actions: PlayAction[]) => (isEn
  ? autoCaptionEn(actions)
  : actions.map((a) => `${a.slot}번 ${ACTION_LABEL[a.type]}${a.target ? ` → ${a.target}번` : ''}`).join(' · ').slice(0, 80))

interface Pending { slot: number; type?: PlayActionType; target?: number }

/**
 * 설명을 비우고 저장하면 서버가 넣어 두는 기본 설명 (team_play_service.DEFAULT_SUMMARY) — 저장한 때의 언어로 남는다.
 * 고치러 들어오면 사람이 쓴 글이 아니므로 빈 칸으로 보여 준다
 */
const DEFAULT_SUMMARIES = ['우리 팀이 만든 전술', 'A play made by our team']  // i18n-ok — 서버에 저장된 값과 견주는 자료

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
        <TopBar title={L('전술 수정', 'Edit play')} back={`/tactics/team_${playId}?team=${teamId}`} />
        <Content><Alert>{L('만든 사람이나 매니저만 수정할 수 있어요.', 'Only the creator or a manager can edit this play.')}</Alert></Content>
      </Screen>
    )
  }
  if (playId !== null && (!existing.data || (!fresh && !existing.isError))) {
    return (
      <Screen>
        <TopBar title={L('전술 수정', 'Edit play')} back={`/teams/${teamId}`} />
        {existing.isFetching ? <Spinner page /> : <Content><LoadError message={errorMessage(existing.error, L('전술을 불러오지 못했어요.', "Couldn't load the play."))} onRetry={() => existing.refetch()} retrying={existing.isFetching} /></Content>}
      </Screen>
    )
  }
  if (me.isLoading) return <Screen><TopBar title={playId ? L('전술 수정', 'Edit play') : L('새 전술 만들기', 'Create a play')} back={`/teams/${teamId}`} /><Spinner page /></Screen>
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
  const [summary, setSummary] = useState(initial?.summary && DEFAULT_SUMMARIES.includes(initial.summary) ? '' : initial?.summary ?? '')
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
    key: 'draft', name: name || L('새 전술', 'New play'), summary, defense: oppDefense, opp_defense: oppDefense, screen_call: screenCall,
    situation, counter, start, ball, roles: shownRoles, steps,
  }
  const states = stepStates(draftPlay)
  // 미리 보기 전술 — 움직임 · 수비 · 역할이 바뀔 때만 새로 만든다. 이름 · 설명 · 막히면을 칠 때마다 수비 계산을 다시 하지 않게
  const previewRoles = shownRoles.join()
  const preview: Play = useMemo(
    () => ({ key: 'draft', name: L('미리 보기', 'Preview'), summary: '', counter: '', defense: oppDefense, opp_defense: oppDefense, screen_call: screenCall, situation, start, ball, roles: previewRoles.split(',') as TacticRole[], steps: cleanSteps }),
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
      toast(L('전술을 삭제했어요.', 'Deleted the play.'))
      finish(`/teams/${teamId}`, 2)  // 팀 → 전술판 → 편집기 를 되감아 팀 화면으로
    },
    onError: (e) => toast(errorMessage(e, L('전술을 삭제하지 못했어요.', "Couldn't delete the play.")), 'error'),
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
    setSaid(L('방금 바꾼 내용을 되돌렸어요.', 'Undid the last change.'))
  }
  const resetAll = async () => {
    if (!(await confirm(playId
      ? { title: L('수정 전 움직임으로 되돌릴까요?', 'Revert to the movements before your edits?'), body: L('되돌리기(↶)로 다시 가져올 수 있어요.', 'You can bring your changes back with Undo (↶).'), confirmLabel: L('되돌리기', 'Revert') }
      : { title: L('처음부터 다시 그릴까요?', 'Start drawing from scratch?'), body: L('그린 움직임이 모두 지워져요. 되돌리기(↶)로 다시 가져올 수 있어요.', 'All the movements you drew will be cleared. You can bring them back with Undo (↶).'), confirmLabel: L('처음부터', 'Start over'), danger: true }))) return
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
  const askLeave = async () => !dirty || confirm({ title: L('저장하지 않고 나갈까요?', 'Leave without saving?'), body: L('그린 움직임과 적은 내용이 사라져요.', 'The movements you drew and the text you entered will be lost.'), confirmLabel: L('나가기', 'Leave'), cancelLabel: L('계속 그리기', 'Keep drawing'), danger: true })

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
    confirm({ title: L('저장하지 않고 그리던 전술이 있어요', 'You have an unsaved play in progress'), body: L('이어서 그릴까요? 버리면 이 화면을 열었을 때의 내용으로 시작해요.', 'Continue drawing it? If you discard it, you start from what this screen had when you opened it.'), confirmLabel: L('이어서 하기', 'Continue'), cancelLabel: L('버리기', 'Discard') }).then((ok) => {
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
    setSaid(L(`${a.slot}번 ${ACTION_LABEL[a.type]} 동작을 넣었어요.`, `Added: ${actionEn(a)}.`))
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
    ? L('동그라미를 끌어 시작 위치를 정해 주세요.', 'Drag the circles to set the starting positions.')
    : !pending ? L('움직일 사람(동그라미)을 눌러 주세요.', 'Tap the player (circle) you want to move.')
      : !pending.type ? L(`${pending.slot}번이 무엇을 할까요?`, `What does player ${pending.slot} do?`)
        : pending.type === 'pass' || pending.type === 'handoff' ? L(`${pending.slot}번이 누구에게 ${ACTION_LABEL[pending.type]}할까요? 받을 사람을 눌러 주세요.`, `Who does player ${pending.slot} ${pending.type === 'pass' ? 'pass' : 'hand off'} to? Tap the receiver.`)
          : pending.type === 'screen' && pending.target === undefined ? L(`${pending.slot}번이 누구에게 스크린을 걸까요? 동료를 눌러 주세요.`, `Who does player ${pending.slot} screen for? Tap a teammate.`)
            : pending.type === 'screen' ? L('스크린을 설 자리를 코트에서 눌러 주세요.', 'Tap the court where the screen goes.')
              : L(`${pending.slot}번이 어디로 ${ACTION_LABEL[pending.type]}할까요? 코트를 눌러 주세요.`, `Where does player ${pending.slot} ${pending.type === 'cut' ? 'cut' : pending.type === 'dribble' ? 'dribble' : 'move'} to? Tap the court.`)
  // 코트에서 목적지를 골라야 하는 때 — 키보드 커서가 여기서 출발한다. 스크린은 받는 동료 바로 옆(스크리너 쪽)에서
  const mover = pending ? before.pos[pending.slot - 1] : null
  const mate = pending?.target !== undefined ? before.pos[pending.target - 1] : null
  const aimFrom: CourtPoint | null = k === null || !mover || !pending?.type ? null
    : ['move', 'cut', 'dribble'].includes(pending.type) ? mover
      : pending.type === 'screen' && mate ? { x: mate.x + Math.sign(mover.x - mate.x) * 0.06, y: mate.y + Math.sign(mover.y - mate.y) * 0.04 } : null
  const saveError = save.error instanceof ApiError ? save.error : null

  return (
    <Screen>
      <TopBar title={playId ? L('전술 수정', 'Edit play') : L('새 전술 만들기', 'Create a play')} back={playId ? `/tactics/team_${playId}?team=${teamId}` : `/teams/${teamId}`} beforeBack={askLeave} />
      <Content>
        <section className="space-y-3">
          <Field label={L('전술 이름', 'Play name')} value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder={L('예: 우리 팀 픽앤롤', 'e.g. Our pick and roll')} />
          <Field label={L('한 줄 설명 (선택)', 'One-line summary (optional)')} value={summary} maxLength={80} onChange={(e) => setSummary(e.target.value)} placeholder={L('예: 빅맨 스크린 뒤 골밑으로', 'e.g. The big screens, then rolls to the rim')} />
          <Choice label={L('상대 수비', 'Opponent defense')} value={oppDefense} onChange={setOppDefense} options={[['man', L('맨투맨', 'Man-to-man')], ['zone', L('지역 (2-3)', '2-3 zone')]]} />
          <Choice label={L('스크린 대응', 'Defense on screens')} value={screenCall} onChange={setScreenCall} options={[['switch', L('스위치', 'Switch')], ['stay', L('스테이', 'Stay')]]} />
          <p className="-mt-1 px-1 text-xs text-muted">
            <span className="block">{oppDefense === 'zone' ? L('지역 (2-3): 앞에 2명 · 뒤에 3명이 자리를 지켜요.', '2-3 zone: two defenders up front and three in back hold their spots.') : L('맨투맨: 한 사람씩 맡아서 막아요.', 'Man-to-man: each defender guards one player.')}</span>
            <span className="block">{screenCall === 'switch' ? L('스위치: 스크린을 만나면 막는 사람을 서로 바꿔요.', 'Switch: on a screen, the two defenders swap who they guard.') : L('스테이: 스크린을 만나도 맡은 사람을 끝까지 따라가요.', 'Stay: on a screen, each defender stays with their own player.')}</span>
            <span className="block">{L('전술판의 상대 수비가 이대로 움직이고, 앱도 이 수비를 상대할 때만 이 전술을 추천해요.', 'The defense on the play board moves this way, and the app recommends this play only against this defense.')}</span>
          </p>
          <Choice label={L('상황', 'Situation')} value={situation} onChange={setSituation} options={[['half_court', L('하프코트', 'Half court')], ['inbound', L('인바운드', 'Inbound')]]} />
        </section>

        <section className="space-y-2">
          <SectionTitle action={
            <span className="flex gap-3">
              <button type="button" onClick={undo} disabled={!history.length} className="-my-2 min-h-11 text-sm font-semibold text-brand-ink disabled:opacity-30">{L('↶ 되돌리기', '↶ Undo')}</button>
              <button type="button" onClick={resetAll} disabled={!changed} className="-my-2 min-h-11 text-sm font-semibold text-muted disabled:opacity-30">{L('처음으로', 'Reset')}</button>
            </span>
          }>{L('움직임 그리기', 'Draw the movements')}</SectionTitle>
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label={L('단계', 'Steps')}>
            <StepTab id="step-tab-start" active={mode === 'start'} onClick={() => { setMode('start'); setPending(null) }}>{L('시작 위치', 'Starting positions')}</StepTab>
            {steps.map((s, i) => (
              <StepTab key={i} id={`step-tab-${i}`} active={mode === i} onClick={() => { setMode(i); setPending(null) }} warn={!s.actions.length}>{L(`${i + 1}단계`, `Step ${i + 1}`)}</StepTab>
            ))}
            <StepTab id="step-tab-add" active={false} onClick={addStep}>{L('+ 단계', '+ Add step')}</StepTab>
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
            {isEn
              ? (k === null ? 'With a keyboard, move a circle with the arrow keys (hold Shift for bigger steps).' : 'With a keyboard, press Enter on a circle to pick it, then move the destination with the arrow keys and press Enter to set it.')
              : <>키보드로는 동그라미에서 {k === null ? '화살표 키로 옮겨요 (Shift와 함께 누르면 크게).' : 'Enter로 고르고, 목적지는 화살표 키로 옮긴 뒤 Enter로 정해요.'}</>}
          </p>
          {k === null ? (
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-muted">{L('공 시작', 'Ball starts with')}</span>
              {[1, 2, 3, 4, 5].map((s) => (
                <button key={s} type="button" aria-pressed={ball === s} onClick={() => { if (s !== ball) { remember(); setBall(s) } }} aria-label={L(`공 시작 ${s}번`, `Ball starts with player ${s}`)} className={`min-h-11 min-w-11 rounded-full border text-sm font-bold ${ball === s ? 'border-inverse bg-inverse text-on-inverse' : 'border-line bg-surface text-ink-2'}`}>{s}</button>
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {pending && !pending.type && (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label={L('동작 고르기', 'Choose an action')}>
                  {(pending.slot === holder ? BALL_TYPES : OFF_TYPES).map((t) => (
                    <button key={t} type="button" onClick={() => chooseType(t)} className="min-h-11 rounded-full border border-brand-line bg-brand-soft px-3.5 text-sm font-bold text-brand-ink">{ACTION_LABEL[t]}</button>
                  ))}
                  <button type="button" onClick={() => setPending(null)} className="min-h-11 px-2 text-sm text-muted">{L('취소', 'Cancel')}</button>
                </div>
              )}
              {holder === null && <Alert kind="warn">{L('앞 단계에서 슛을 해서 공이 없어요. 이 단계를 삭제하거나 앞 단계를 수정해 주세요.', 'A shot was taken in an earlier step, so no one has the ball. Delete this step or edit the earlier one.')}</Alert>}
              <ul className="space-y-1">
                {steps[k].actions.map((a, i) => (
                  <li key={i} className="flex min-h-11 items-center gap-2 rounded-xl bg-sunken pl-3 text-sm">
                    <span className="flex-1 text-ink">{isEn ? capital(actionEn(a)) : <>{a.slot}번 {ACTION_LABEL[a.type]}{a.target ? ` → ${a.target}번` : ''}</>}</span>
                    <button type="button" onClick={() => removeAction(i)} aria-label={L(`${a.slot}번 ${ACTION_LABEL[a.type]} 삭제`, `Delete player ${a.slot}'s action`)} className="size-11 shrink-0 text-lg text-faint">×</button>
                  </li>
                ))}
              </ul>
              <Field
                label={L(`${k + 1}단계 설명`, `Step ${k + 1} description`)} value={steps[k].caption} maxLength={80}
                onChange={(e) => { setEdited((s) => new Set(s).add(k)); setStep(k, { ...steps[k], caption: e.target.value }) }}
                placeholder={L('비워 두면 앱이 동작을 보고 적어요', 'Leave blank and the app writes it from the actions')}
              />
              <Button variant="danger" onClick={deleteStep}>{L(`${k + 1}단계 삭제`, `Delete step ${k + 1}`)}</Button>
            </div>
          )}
          {check.data && !check.data.playable && body.steps.length > 0 && (
            <Alert kind="warn">
              <span className="block font-semibold">{L('이대로는 재생할 수 없어요', "This can't be played back as it is")}</span>
              {check.data.errors.map((e) => <span key={e} className="block">{e}</span>)}
            </Alert>
          )}
          </div>
        </section>

        {playable && (
          <section className="space-y-2">
            <SectionTitle>{L('미리 보기', 'Preview')}</SectionTitle>
            <TacticBoard key={`${shape}${oppDefense}${screenCall}`} play={preview} />
          </section>
        )}

        <RoleList
          ai={ai} reasonKey={reasonKey} playable={playable} explained={explained} roles={roles} roleSource={roleSource} rolesFor={rolesFor} shape={shape}
          shownRoles={shownRoles} shownReasons={shownReasons} setRoles={setRoles} setRoleSource={setRoleSource} setRolesFor={setRolesFor}
        />

        <section className="space-y-2">
          <SectionTitle>{L('막히면 (선택)', 'If covered (optional)')}</SectionTitle>
          <CounterInput value={counter} onChange={setCounter} />
          {counter.trim() && <p className="px-1 text-xs text-muted">{L('미리 보기:', 'Preview:')} {renderCounter(counter)}</p>}
        </section>

        {save.isError && !saveError && <Alert>{errorMessage(save.error, L('저장하지 못했어요.', "Couldn't save."))}</Alert>}
        {saveError && (
          <Alert>
            <span className="block font-semibold">{saveError.message}</span>
            {saveError.details.map((d, i) => <span key={i} className="block">{d.reason}</span>)}
          </Alert>
        )}
        {playId && (
          <Button variant="danger" full loading={remove.isPending} onClick={async () => { if (await confirm({ title: L('이 전술을 삭제할까요?', 'Delete this play?'), body: L('자리 배치와 댓글도 함께 삭제되고 되돌릴 수 없어요.', "Its lineups and comments are deleted too, and this can't be undone."), confirmLabel: L('삭제', 'Delete'), danger: true })) remove.mutate() }}>
            {L('전술 삭제', 'Delete play')}
          </Button>
        )}
      </Content>
      <BottomAction>
        {(!name.trim() || !playable) && <p className="mb-2 px-1 text-xs text-muted" role="status">{!name.trim() ? L('전술 이름을 적으면 저장할 수 있어요.', 'Enter a play name to save.') : L('움직임을 끝까지 그리면 저장할 수 있어요.', 'Finish drawing the movements to save.')}</p>}
        <Button full loading={save.isPending} disabled={!name.trim() || !playable} onClick={() => save.mutate()}>
          {playId ? L('수정 내용 저장', 'Save changes') : L('전술 저장', 'Save play')}
        </Button>
      </BottomAction>
    </Screen>
  )
}
