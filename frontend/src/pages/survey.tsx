/**
 * S-03 온보딩 설문 (survey-feature-spec 8절, v2 문항).
 * 문항 카드 1개씩 · 진행률 바 · 이전/다음 · 응답 전엔 다음 비활성 · 마지막은 [설문 마치기].
 * 단일선택 문항은 고르는 즉시 다음으로 넘어간다. group_label 이 같은 문항(D3A/D3B)은 한 화면에 묶는다.
 * D 섹션 다중선택(가능 포지션)은 고른 순서가 선호 순서이므로 칩에 순번을 표시한다.
 * 이미 제출했으면 홈으로 리다이렉트.
 * 다시 하기(`/survey?retake=1`, 프로필의 링크 — docs/09 3-10): 지난 답을 채워 두고 달라진 것만 고친다. 30일에 한 번이고 하라고 하지 않는다.
 *
 * SelfRankPage — "이 팀에서 내 실력 위치" (구 E3). 팀 가입 직후 팀별로 한 번 묻고, 프로필에서 다시 고칠 수 있다.
 */
import { useEffect, useMemo, useRef, useState, type Ref } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { STATIC_QUERY } from '../queryClient'
import { surveyApi } from '../api/survey'
import { errorMessage, errorMessageWithDetails } from '../api/client'
import { SELF_RANK_LABEL, localISODate, type SelfRankLevel, type SurveyAnswerIn, type SurveyMyResponse, type SurveyQuestion } from '../api/types'
import { useMe } from '../lib/me'
import { fmtDay } from '../lib/format'
import { L } from '../lib/i18n'
import { Alert, Button, EmptyState, LoadError, Spinner } from '../components/ui'
import { BottomAction, Content, Screen, TopBar, useGoBack } from '../components/layout'
import { takeReturnTo } from '../lib/return-to'
import { toast } from '../store/feedback'

type Answer = { optionIds: number[]; numeric?: number }

const SECTION_NAME: Record<string, string> = { A: L('기본', 'Basics'), B: L('공격', 'Offense'), C: L('수비', 'Defense'), D: L('포지션', 'Positions'), E: L('성향', 'Play style') }
const AUTO_ADVANCE_MS = 260

/** 답하던 설문을 이 탭에 보관 — 새로고침하거나 잠깐 다른 화면에 다녀와도 이어서 한다. 제출하면 지운다 */
const surveyDraftKey = (templateId: number, retake: boolean) => `survey-draft-${templateId}${retake ? '-retake' : ''}`
type SurveyDraft = { step: number; answers: Record<number, Answer> }
function readSurveyDraft(key: string, steps: number): SurveyDraft | null {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const d = JSON.parse(raw) as SurveyDraft
    if (typeof d.step !== 'number' || typeof d.answers !== 'object' || d.answers === null) return null
    return { step: Math.min(Math.max(0, d.step), steps - 1), answers: d.answers }
  } catch { return null }
}

/** 지난 답을 지금 문항에 맞춰 채운다. 설문 버전이 바뀌었거나 없어진 선택지가 섞인 문항은 비워 둔다 */
function previousAnswers(prev: SurveyMyResponse, templateId: number, questions: SurveyQuestion[]): Record<number, Answer> {
  if (prev.template_id !== templateId) return {}
  const byId = new Map(questions.map((q) => [q.id, q]))
  const out: Record<number, Answer> = {}
  for (const a of prev.answers) {
    const q = byId.get(a.question_id)
    if (!q) continue
    if (q.answer_type === 'STEPPER') {
      if (a.numeric_value !== null) out[q.id] = { optionIds: [], numeric: Number(a.numeric_value) }
      continue
    }
    const valid = new Set(q.options.map((o) => o.id))
    if (a.selected_option_ids.length > 0 && a.selected_option_ids.every((id) => valid.has(id))) out[q.id] = { optionIds: a.selected_option_ids }
  }
  return out
}

export function SurveyPage() {
  const me = useMe()
  const retake = new URLSearchParams(useLocation().search).get('retake') === '1'
  const done = me.data?.onboarding_completed === true
  const tpl = useQuery({ queryKey: ['survey', 'template'], queryFn: surveyApi.template, ...STATIC_QUERY })
  // 다시 하기: 지난 답과 다시 할 수 있는 날짜. 늘 새로 받는다 (방금 다시 했으면 날짜가 바뀌었다)
  const prev = useQuery({ queryKey: ['survey', 'my-response'], queryFn: surveyApi.myResponse, enabled: retake && done, retry: false, staleTime: 0, gcTime: 0 })
  const title = retake ? L('실력 설문 다시 하기', 'Retake skill survey') : L('실력 설문', 'Skill survey')
  const [now] = useState(() => Date.now())  // 화면을 연 시각 — 렌더마다 달라지지 않게
  if (me.data && retake && !done) return <Navigate to="/survey" replace />  // 아직 한 번도 안 했으면 처음 설문으로
  if (done && !retake) return <Navigate to="/" replace />
  if (me.isLoading || tpl.isLoading || (retake && prev.isLoading)) return <Screen><TopBar title={title} /><Spinner page /></Screen>
  if (!tpl.data) return <Screen><TopBar title={title} back={retake ? '/me' : '/'} /><Content><LoadError message={errorMessage(tpl.error, L('설문을 불러오지 못했어요.', "Couldn't load the survey."))} onRetry={() => tpl.refetch()} retrying={tpl.isFetching} /></Content></Screen>
  if (!retake) return <SurveyForm questions={tpl.data.questions} templateId={tpl.data.template_id} />
  if (!prev.data) return <Screen><TopBar title={title} back="/me" /><Content><LoadError message={errorMessage(prev.error, L('지난 답을 불러오지 못했어요.', "Couldn't load your previous answers."))} onRetry={() => prev.refetch()} retrying={prev.isFetching} /></Content></Screen>
  const at = new Date(prev.data.retake_at)
  if (at.getTime() > now) {
    return (
      <Screen>
        <TopBar title={title} back="/me" />
        <Content>
          <EmptyState title={L('아직 다시 할 수 없어요', "You can't retake it yet")} desc={L(`설문은 ${at.getMonth() + 1}월 ${at.getDate()}일부터 다시 할 수 있어요. 포지션은 내 프로필에서 바로 수정할 수 있어요.`, `You can retake the survey from ${fmtDay(localISODate(at))}. You can edit your positions right away in My profile.`)} />
        </Content>
      </Screen>
    )
  }
  return <SurveyForm questions={tpl.data.questions} templateId={tpl.data.template_id} previous={previousAnswers(prev.data, tpl.data.template_id, tpl.data.questions)} />
}

/** group_label 이 같은 연속 문항을 한 "화면(step)"으로 묶는다 */
function groupSteps(questions: SurveyQuestion[]): SurveyQuestion[][] {
  const steps: SurveyQuestion[][] = []
  for (const q of questions) {
    const last = steps[steps.length - 1]
    if (q.group_label && last && last[0].group_label === q.group_label) last.push(q)
    else steps.push([q])
  }
  return steps
}

const isSingle = (q: SurveyQuestion) => q.answer_type !== 'MULTI_CHIP' && q.answer_type !== 'STEPPER'

/** `previous` 가 있으면 다시 하기 — 지난 답이 채워진 채 시작하고, 저장은 PUT, 끝나면 프로필로 돌아간다 */
function SurveyForm({ questions, templateId, previous }: { questions: SurveyQuestion[]; templateId: number; previous?: Record<number, Answer> }) {
  const nav = useNavigate()
  const goBack = useGoBack()
  const qc = useQueryClient()
  const retake = previous !== undefined
  const draftKey = surveyDraftKey(templateId, retake)
  const steps = useMemo(() => groupSteps(questions), [questions])
  const [initial] = useState(() => readSurveyDraft(draftKey, steps.length))
  const [step, setStep] = useState(initial?.step ?? 0)
  const [answers, setAnswers] = useState<Record<number, Answer>>(initial?.answers ?? previous ?? {})
  useEffect(() => {
    try { sessionStorage.setItem(draftKey, JSON.stringify({ step, answers })) } catch { /* 저장소 없음 */ }
  }, [draftKey, step, answers])
  const [error, setError] = useState<string | null>(null)
  const timer = useRef<number | null>(null)

  const current = steps[step]
  const done = (q: SurveyQuestion, a?: Answer) => (q.answer_type === 'STEPPER' ? a?.numeric !== undefined : (a?.optionIds.length ?? 0) > 0)
  const stepDone = current.every((q) => done(q, answers[q.id]))
  const last = step === steps.length - 1

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current) }, [])
  // 문항이 (저절로) 바뀌면 새 문항 제목으로 포커스를 옮긴다 — 스크린리더 · 키보드가 지난 문항에 남지 않게. 처음 들어올 때는 두지 않는다
  const heading = useRef<HTMLHeadingElement>(null)
  const firstStep = useRef(true)
  useEffect(() => { if (firstStep.current) firstStep.current = false; else heading.current?.focus() }, [step])

  /**
   * 처음 하는 설문을 마친 뒤. 팀에 먼저 가입하고 설문을 나중에 하는 사람이 있으므로(docs/10 F-3), "이 팀에서 내 위치"를 아직
   * 안 정한 팀이 있으면 그 문항으로 보낸다 — 설문과 합쳐져 팀을 나누는 데 가장 쓸모 있는 답이다.
   * 그런 팀이 없으면 맡겨 둔 주소(예전 흐름의 초대 링크)로, 그것도 없으면 설문을 시작한 화면(홈 · 일정)으로 되돌아간다
   */
  const afterFirstSurvey = async () => {
    const link = takeReturnTo()
    const mine = await qc.fetchQuery({ queryKey: ['profile'], queryFn: surveyApi.myProfile, staleTime: 0 }).catch(() => null)
    const team = mine?.teams.find((t) => t.self_rank_level === null)
    if (team) nav(`/teams/${team.team_id}/self-rank`, { replace: true, state: { ...(link ? { from: link } : {}), after: 'survey' } })
    else if (link) nav(link, { replace: true })
    else goBack('/')
  }

  const submit = useMutation({
    mutationFn: () => {
      const payload: SurveyAnswerIn[] = questions.map((q) => {
        const a = answers[q.id]
        return q.answer_type === 'STEPPER'
          ? { question_id: q.id, numeric_value: a?.numeric }
          : { question_id: q.id, selected_option_ids: a?.optionIds ?? [] }
      })
      return retake ? surveyApi.retake(templateId, payload) : surveyApi.submit(templateId, payload)
    },
    onSuccess: () => {
      try { sessionStorage.removeItem(draftKey) } catch { /* ignore */ }
      qc.invalidateQueries({ queryKey: ['me'] })
      qc.invalidateQueries({ queryKey: ['profile'] })
      if (retake) {
        // 포지션 · 사전값이 바뀌어 팀 화면의 등급 · 포지션과 기록의 실력 근거도 달라진다
        qc.invalidateQueries({ queryKey: ['team'] }); qc.invalidateQueries({ queryKey: ['stats'] })
        toast(L('설문을 다시 저장했어요. 포지션과 실력에 반영했어요.', 'Saved the survey again. Your positions and skill are updated.'))
        goBack('/me')
        return
      }
      void afterFirstSurvey()
    },
    onError: (e) => setError(errorMessageWithDetails(e, L('설문을 저장하지 못했어요. 다시 시도해 주세요.', "Couldn't save the survey. Try again."))),
  })

  /** 답을 반영하고, 이 화면의 단일선택 문항이 모두 채워졌으면 잠깐 뒤 자동으로 다음 화면으로 */
  const answer = (q: SurveyQuestion, a: Answer) => {
    const next = { ...answers, [q.id]: a }
    setAnswers(next)
    if (!isSingle(q) || last) return
    if (current.every((cq) => done(cq, next[cq.id]))) {
      if (timer.current) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setStep((s) => Math.min(s + 1, steps.length - 1)), AUTO_ADVANCE_MS)
    }
  }

  return (
    <Screen>
      <TopBar title={retake ? L('실력 설문 다시 하기', 'Retake skill survey') : L('실력 설문', 'Skill survey')} back={step === 0 ? (retake ? '/me' : '/') : undefined} />
      <div className="h-1.5 bg-line">
        <div className="h-full bg-brand transition-all" style={{ width: `${((step + 1) / steps.length) * 100}%` }} />
      </div>
      <Content>
        <p className="text-xs font-semibold text-brand-ink">
          {SECTION_NAME[current[0].section] ?? current[0].section} · {step + 1}/{steps.length}
        </p>
        {current[0].group_label && <h2 ref={heading} tabIndex={-1} className="text-xl font-bold text-ink outline-none">{current[0].group_label}</h2>}
        {current.map((q, i) => (
          <QuestionCard key={q.id} q={q} titleRef={i === 0 && !current[0].group_label ? heading : undefined} compact={current.length > 1} answer={answers[q.id]} onChange={(a) => answer(q, a)} />
        ))}
        {retake && step === 0 && <p className="text-xs text-muted">{L('지난번 답이 채워져 있어요. 달라진 것만 바꾸고 "다음"으로 넘어가세요.', 'Your previous answers are filled in. Change only what is different, then tap "Next".')}</p>}
        {!last && current.every(isSingle) && <p className="text-xs text-muted">{L('고르면 다음 질문으로 넘어가요.', 'Picking an answer moves you to the next question.')}</p>}
        {error && <Alert>{error}</Alert>}
      </Content>
      <BottomAction>
        <div className="flex gap-2">
          <Button variant="ghost" className="shrink-0 whitespace-nowrap px-4" onClick={() => setStep(step - 1)} disabled={step === 0}>{L('이전', 'Previous')}</Button>
          {last ? (
            <Button full disabled={!stepDone} loading={submit.isPending} onClick={() => submit.mutate()}>{L('설문 마치기', 'Finish survey')}</Button>
          ) : (
            <Button full disabled={!stepDone} onClick={() => setStep(step + 1)}>{L('다음', 'Next')}</Button>
          )}
        </div>
      </BottomAction>
    </Screen>
  )
}

function QuestionCard({ q, answer, onChange, compact, titleRef }: { q: SurveyQuestion; answer?: Answer; onChange: (a: Answer) => void; compact: boolean; titleRef?: Ref<HTMLHeadingElement> }) {
  const picked = answer?.optionIds ?? []
  const multi = q.answer_type === 'MULTI_CHIP'
  const ordered = multi && q.section === 'D' // 가능 포지션: 고른 순서 = 선호 순서
  const chip = multi || q.answer_type === 'SINGLE_CHOICE' || q.answer_type === 'TRIO'
  const toggle = (id: number) =>
    onChange({ optionIds: multi ? (picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]) : [id] })

  return (
    <div className={compact ? 'rounded-2xl border border-line bg-surface p-4' : ''}>
      <h2 ref={titleRef} tabIndex={-1} className={`outline-none ${compact ? 'text-base font-bold text-ink' : 'text-xl font-bold text-ink'}`}>{q.question_text}</h2>
      {q.help_text && <p className="mt-1 text-sm text-muted">{q.help_text}</p>}
      <div className={`mt-3 ${chip ? 'flex flex-wrap gap-2' : 'space-y-2'}`}>
        {q.answer_type === 'STEPPER' ? (
          <NumberStepper value={answer?.numeric} onChange={(v) => onChange({ optionIds: [], numeric: v })} />
        ) : (
          q.options.map((o, i) => {
            const on = picked.includes(o.id)
            const rank = ordered ? picked.indexOf(o.id) + 1 : 0
            return chip ? (
              <button
                key={o.id}
                type="button"
                onClick={() => toggle(o.id)}
                aria-pressed={on}
                className={`relative min-h-11 rounded-full border px-4 text-sm font-semibold ${on ? 'border-inverse bg-inverse text-on-inverse' : 'border-line-strong bg-surface text-ink'}`}
              >
                {rank > 0 && <span className="absolute -left-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-on-brand">{rank}</span>}
                {o.label}
              </button>
            ) : (
              <button
                key={o.id}
                type="button"
                onClick={() => toggle(o.id)}
                aria-pressed={on}
                className={`block w-full rounded-xl border px-4 py-3.5 text-left text-[15px] ${on ? 'border-court-500 bg-brand-soft font-semibold text-ink' : 'border-line bg-surface text-ink-2'}`}
              >
                <span className="mr-2 text-xs text-faint">{i + 1}</span>{o.label}
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}

/** STEPPER 문항용 (v1 호환. v2 에는 숫자 문항이 없다) */
function NumberStepper({ value, onChange }: { value?: number; onChange: (v: number | undefined) => void }) {
  const v = value ?? 175
  return (
    <div className="flex items-center justify-center gap-4 rounded-2xl border border-line bg-surface py-4">
      <button type="button" aria-label={L('1 줄이기', 'Decrease by 1')} onClick={() => onChange(Math.max(120, v - 1))} className="size-12 rounded-xl bg-sunken text-2xl font-bold">−</button>
      <input type="number" inputMode="numeric" aria-label={L('값', 'Value')} value={value ?? ''} placeholder="175" onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} className="w-28 bg-transparent text-center text-4xl font-black text-ink outline-none focus-visible:rounded-lg focus-visible:outline-2 focus-visible:outline-brand" />
      <button type="button" aria-label={L('1 늘리기', 'Increase by 1')} onClick={() => onChange(Math.min(250, v + 1))} className="size-12 rounded-xl bg-brand-soft text-2xl font-bold text-brand-ink">+</button>
    </div>
  )
}

/* ---------- 팀 가입 직후 · 프로필에서 고치기: 이 팀에서 내 실력 위치 (구 E3) ---------- */
const LEVELS: SelfRankLevel[] = ['TOP10', 'TOP30', 'MID', 'BOT30', 'BOT10']

export function SelfRankPage() {
  const { teamId } = useParams()
  const id = Number(teamId)
  const goBack = useGoBack()
  const nav = useNavigate()
  const loc = useLocation()
  // 팀 가입 직후(가입 화면이 이 화면으로 바뀌어 state.from 에 팀이 적혀 있다)면 그 팀으로 — 히스토리를 되감으면 홈으로 가 버린다.
  // 프로필 · 팀 화면에서 왔으면 들어온 화면으로 되감는다. 어느 쪽이든 뒤로가 이 화면으로 돌아오지 않는다
  const from = (loc.state as { from?: string } | null)?.from
  const afterSurvey = (loc.state as { after?: string } | null)?.after === 'survey'  // 설문을 막 마치고 왔다 (가입은 그 전에 했다)
  const done = () => (from ? nav(from, { replace: true }) : goBack(`/teams/${id}`))
  const qc = useQueryClient()
  const profile = useQuery({ queryKey: ['profile'], queryFn: surveyApi.myProfile })
  const mine = profile.data?.teams.find((t) => t.team_id === id)
  const [picked, setPicked] = useState<SelfRankLevel | null>(null)
  const m = useMutation({
    mutationFn: (level: SelfRankLevel) => surveyApi.setSelfRank(id, level),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['profile'] }); qc.invalidateQueries({ queryKey: ['team', id] }); qc.invalidateQueries({ queryKey: ['me', 'tutorial'] }); done() },  // 시작 안내의 "내 위치" 단계도
    meta: { inlineError: true },
  })
  const current = picked ?? mine?.self_rank_level ?? null
  const answered = !!mine?.self_rank_level

  return (
    <Screen>
      <TopBar title={mine ? mine.team_name : L('내 실력 위치', 'My skill level')} back={`/teams/${id}`} />
      {/* 이미 답한 적이 있으면(프로필의 "수정하기"로 들어옴) 가입 직후의 진행 막대 · "마지막 질문" 은 보여 주지 않는다 */}
      {!answered && <div className="h-1.5 bg-line"><div className="h-full w-full bg-brand" /></div>}
      <Content>
        <p className="text-xs font-semibold text-brand-ink">{answered ? L('내 위치 수정', 'Edit my skill level') : afterSurvey ? L('설문 완료 · 마지막 질문 하나', 'Survey done · one last question') : L('팀 가입 완료 · 마지막 질문 하나', 'Joined the team · one last question')}</p>
        <h2 className="text-xl font-bold text-ink">{L('이 팀에서 내 실력은 어디쯤인가요?', 'Where does your skill stand in this team?')}</h2>
        <p className="text-sm text-muted">{L('점수가 아니라 이 팀 안에서의 위치예요. 팀을 고르게 나누는 데 가장 중요한 질문이라 팀마다 따로 물어봐요. 나중에 바꿀 수 있어요.', "It's not a score but where you stand within this team. It's the most important question for splitting squads evenly, so we ask it for each team separately. You can change it later.")}</p>
        <div className="space-y-2">
          {LEVELS.map((lv, i) => (
            <button
              key={lv}
              type="button"
              disabled={m.isPending}
              aria-pressed={current === lv}
              onClick={() => { setPicked(lv); m.mutate(lv) }}
              className={`block w-full rounded-xl border px-4 py-3.5 text-left text-[15px] ${current === lv ? 'border-court-500 bg-brand-soft font-semibold text-ink' : 'border-line bg-surface text-ink-2'}`}
            >
              <span className="mr-2 text-xs text-faint">{i + 1}</span>{SELF_RANK_LABEL[lv]}
            </button>
          ))}
        </div>
        {m.isError && <Alert>{errorMessage(m.error, L('저장하지 못했어요.', "Couldn't save."))}</Alert>}
      </Content>
      <BottomAction>
        <Button variant="ghost" full onClick={done}>{answered ? L('그대로 둘게요', 'Keep it as is') : L('나중에 할게요', "I'll do it later")}</Button>
      </BottomAction>
    </Screen>
  )
}
