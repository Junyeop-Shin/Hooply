/**
 * 시작 안내(튜토리얼).
 *  - TutorialPrompt: 새 가입자가 홈에 처음 오면 한 번 묻는 팝업. 거절하면 아무 안내도 뜨지 않는다
 *  - TutorialCard  : 홈 맨 위 체크리스트. 며칠 안에 끝나는 준비만 담고, 막힌 단계는 "대기 중" + 이유. × 로 닫으면 끝
 *  - FirstTimeTip  : 배정·경기 기록처럼 나중에 열리는 기능에 처음 들어갔을 때 한 번 뜨는 안내
 * 단계 판정은 서버(GET /me/tutorial)가 실제 데이터로 한다. 문장은 lib/tutorial-content.ts.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { authApi, ME_STALE } from '../api/auth'
import { errorMessage } from '../api/client'
import { tutorialApi } from '../api/tutorial'
import type { TutorialUpdate, UserDetail } from '../api/types'
import { L } from '../lib/i18n'
import { FLOW, SPOTLIGHT, TIPS, type TipId } from '../lib/tutorial-content'
import { Spotlight } from './spotlight'
import { Button, Card, LoadError, Spinner } from './ui'
import { useModal } from './use-modal'

function useTutorialUpdate() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: TutorialUpdate) => tutorialApi.update(body),
    onMutate: (body) => {
      // 팝업·안내가 누르는 즉시 사라지도록 내 정보 캐시를 먼저 고친다
      qc.setQueryData<UserDetail>(['me'], (u) => u && {
        ...u,
        ...(body.state ? { tutorial_state: body.state, ...(body.state === 'ACTIVE' && body.path === undefined ? { tutorial_path: null } : {}) } : {}),
        ...(body.path !== undefined ? { tutorial_path: body.path } : {}),
        ...(body.tip_seen ? { tutorial_tips_seen: [...u.tutorial_tips_seen, body.tip_seen] } : {}),
      })
    },
    onSuccess: (v) => { qc.setQueryData(['me', 'tutorial'], v) },
    onSettled: () => { qc.invalidateQueries({ queryKey: ['me'], exact: true }) },
  })
}

/** 새 가입자에게 한 번 — "안내를 받을까요?" */
export function TutorialPrompt({ me }: { me: UserDetail }) {
  if (me.tutorial_state !== 'PENDING') return null
  return <TutorialPromptDialog />
}

/** 포커스를 안에 가두고 뒤 화면 스크롤을 막는다. Esc 로 닫지는 않는다 — 닫기가 곧 "안내 거절"(영구)이라 두 버튼 중 하나를 고르게 한다 */
function TutorialPromptDialog() {
  const upd = useTutorialUpdate()
  const panel = useRef<HTMLDivElement>(null)
  useModal(panel)
  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 sm:items-center">
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="tutorial-prompt-title" className="safe-bottom w-full max-w-md rounded-t-3xl bg-surface p-6 outline-none sm:rounded-3xl">
        <img src="/favicon.svg" alt="" className="mb-3 size-11 rounded-2xl" />
        <h2 id="tutorial-prompt-title" className="text-lg font-bold text-ink">{L('처음이시죠?', 'New here?')}</h2>
        <p className="mt-1 text-sm leading-relaxed text-ink-2">{L('팀에 들어가고 첫 경기를 준비하는 데 필요한 것만 차례로 안내해 드릴게요. 홈 맨 위에 할 일 목록이 생기고, 언제든 닫을 수 있어요.', "We'll walk you through only what you need to join a team and get ready for your first game. A to-do list appears at the top of Home, and you can close it anytime.")}</p>
        <div className="mt-5 space-y-2">
          <Button full loading={upd.isPending && upd.variables?.state === 'ACTIVE'} onClick={() => upd.mutate({ state: 'ACTIVE' })}>{L('안내 받기', 'Show me around')}</Button>
          <Button full variant="ghost" onClick={() => upd.mutate({ state: 'DECLINED' })}>{L('혼자 둘러볼게요', "I'll look around myself")}</Button>
        </div>
        <p className="mt-3 text-center text-[11px] text-faint">{L('도움말은 내 프로필에서 언제든 볼 수 있어요.', 'Help is always available from My profile.')}</p>
      </div>
    </div>
  )
}

/** 홈에서 이미 밝혀 준 단계 — 같은 단계는 한 번만 밝힌다 (기기에 기억, 못 읽으면 매번 밝힘) */
function useSpotSeen(userId: number) {
  const key = `hooply:tutorial-spot:${userId}`
  const [seen, setSeen] = useState<string | null>(() => { try { return localStorage.getItem(key) } catch { return null } })
  const mark = (v: string) => { setSeen(v); try { localStorage.setItem(key, v) } catch { /* ignore */ } }
  return [seen, mark] as const
}

/** 홈 맨 위 체크리스트 카드 */
export function TutorialCard({ me }: { me: UserDetail }) {
  const active = me.tutorial_state === 'ACTIVE'
  const q = useQuery({ queryKey: ['me', 'tutorial'], queryFn: tutorialApi.get, enabled: active })
  const upd = useTutorialUpdate()
  const [spotSeen, markSpot] = useSpotSeen(me.id)
  if (!active) return null
  const v = q.data
  const close = (
    <button type="button" onClick={() => upd.mutate({ state: 'CLOSED' })} aria-label={L('시작 안내 닫기', 'Close Getting started')} className="-mr-2.5 -mt-2.5 flex size-11 shrink-0 items-center justify-center rounded-full text-xl text-faint active:bg-sunken">×</button>
  )

  // 경로 선택 — 팀 코드를 받았으면 팀원, 아니면 팀 만들기
  if (!me.tutorial_path) {
    return (
      <div data-tutorial="PATH">
      {spotSeen !== 'PATH' && <Spotlight target="PATH" title={L('먼저 하나만 골라 주세요', 'First, pick one')} text={L('팀 코드를 받았다면 팀원으로, 아니면 팀을 직접 만드는 순서로 안내해요.', "If you got a team code, we'll guide you as a member; if not, through creating a team.")} onClose={() => markSpot('PATH')} />}
      <Card className="space-y-3 border-brand-line bg-brand-soft">
        <div className="flex items-start justify-between gap-2">
          <div><p className="text-xs font-bold text-brand-ink">{L('시작 안내', 'Getting started')}</p><p className="mt-0.5 font-bold text-ink">{L('팀 코드를 받으셨나요?', 'Did you get a team code?')}</p></div>
          {close}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => upd.mutate({ path: 'PLAYER' })} className="min-h-11 rounded-xl border border-line bg-surface px-3 py-3 text-left active:bg-sunken">
            <p className="text-sm font-bold text-ink">{L('네, 받았어요', 'Yes, I did')}</p><p className="text-[11px] text-muted">{L('팀원으로 가입해요', 'Join as a member')}</p>
          </button>
          <button type="button" onClick={() => upd.mutate({ path: 'MANAGER' })} className="min-h-11 rounded-xl border border-line bg-surface px-3 py-3 text-left active:bg-sunken">
            <p className="text-sm font-bold text-ink">{L('아니요', 'No')}</p><p className="text-[11px] text-muted">{L('팀을 직접 만들어요', 'Create a team myself')}</p>
          </button>
        </div>
      </Card>
      </div>
    )
  }
  if (q.isLoading) return <Card><Spinner /></Card>
  // 못 받았으면 빙글빙글을 계속 돌리지 않고 다시 시도 버튼을 (안내 없이도 홈은 쓸 수 있다)
  if (!v) return <Card><LoadError message={errorMessage(q.error, L('시작 안내를 불러오지 못했어요.', "Couldn't load Getting started."))} onRetry={() => q.refetch()} retrying={q.isFetching} /></Card>

  // 다 마침 — 앞으로의 흐름을 한 번 보여 주고 끝
  if (v.all_done) {
    return (
      <Card className="space-y-3 border-brand-line bg-brand-soft">
        <div><p className="text-xs font-bold text-brand-ink">{L('시작 안내 · 준비 끝', 'Getting started · all set')}</p><p className="mt-0.5 font-bold text-ink">{L('이제 이렇게 쓰면 돼요', "Here's how it goes from here")}</p></div>
        <ol className="space-y-1.5">
          {FLOW[me.tutorial_path].map((line, i) => (
            <li key={line} className="flex gap-2 text-sm text-ink-2"><span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-surface text-[11px] font-bold text-brand-ink">{i + 1}</span><span>{line}</span></li>
          ))}
        </ol>
        <p className="text-[11px] text-muted">{L('그 기능을 처음 열 때 짧은 안내가 한 번 더 떠요.', 'A short tip shows once more the first time you open each feature.')}</p>
        <Button full onClick={() => upd.mutate({ state: 'DONE' })}>{L('안내 마치기', 'Finish Getting started')}</Button>
      </Card>
    )
  }

  const done = v.steps.filter((s) => s.status === 'DONE').length
  const next = v.steps.find((s) => s.status === 'TODO')
  return (
    <Card className="space-y-3 border-brand-line">
      {next && spotSeen !== next.key && (
        <Spotlight target={`step-${next.key}`} title={L('다음 할 일이에요', 'Next up')} text={L(`${next.title} — 오른쪽 '${next.action ?? '하기'}' 버튼을 눌러 시작해요.`, `${next.title} — tap "${next.action ?? 'Go'}" on the right to start.`)} onClose={() => markSpot(next.key)} />
      )}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-brand-ink">{L('시작 안내', 'Getting started')} · {me.tutorial_path === 'PLAYER' ? L('팀원', 'Member') : L('매니저', 'Manager')}</p>
          <p className="mt-0.5 font-bold text-ink">{L(`${done}/${v.steps.length} 완료`, `${done}/${v.steps.length} done`)}</p>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-sunken"><div className="h-full rounded-full bg-brand transition-all" style={{ width: `${(done / v.steps.length) * 100}%` }} /></div>
        </div>
        {close}
      </div>
      <ol className="space-y-2">
        {v.steps.map((s, i) => (
          <li key={s.key} data-tutorial={`step-${s.key}`} className={`flex items-start gap-3 rounded-xl px-3 py-2.5 ${s.status === 'TODO' ? 'bg-brand-soft' : 'bg-surface-2'}`}>
            <span className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${s.status === 'DONE' ? 'bg-brand text-on-brand' : s.status === 'TODO' ? 'border-2 border-court-500 text-brand-ink' : 'border border-line-strong text-faint'}`}>
              {s.status === 'DONE' ? '✓' : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-semibold ${s.status === 'DONE' ? 'text-muted line-through decoration-faint' : s.status === 'WAITING' ? 'text-muted' : 'text-ink'}`}>
                {s.title}{s.status === 'WAITING' && <span className="ml-1.5 rounded-full bg-sunken px-1.5 py-0.5 text-[11px] font-semibold text-muted no-underline">{L('대기 중', 'Waiting')}</span>}
              </p>
              {s.status !== 'DONE' && <p className="mt-0.5 text-xs text-muted">{s.hint}</p>}
            </div>
            {s.status === 'TODO' && s.link && (
              <Link to={s.link} state={{ from: '/', tutorialFocus: s.key }} onClick={() => markSpot(s.key)} className="-my-1 flex min-h-11 shrink-0 items-center rounded-lg bg-brand px-3 text-xs font-semibold text-on-brand">{s.action ?? L('하기', 'Go')}</Link>
            )}
          </li>
        ))}
      </ol>
      <p className="text-[11px] text-faint">{L('닫으면 다시 뜨지 않아요. 도움말에서 다시 열 수 있어요.', "Once closed, it won't come back. You can reopen it from Help.")}</p>
    </Card>
  )
}

/** 기능을 처음 열었을 때 한 번 — 시작 안내를 받은 사람(ACTIVE·CLOSED·DONE)에게만 */
export function FirstTimeTip({ id }: { id: TipId }) {
  const me = useQuery({ queryKey: ['me'], queryFn: authApi.me, staleTime: ME_STALE })
  const upd = useTutorialUpdate()
  // 처음에는 제목 한 줄만 — 펼쳐 놓으면 여섯 화면에서 4분의 1을 차지했다. 궁금하면 눌러서 본다
  const [open, setOpen] = useState(false)
  const u = me.data
  if (!u || !['ACTIVE', 'CLOSED', 'DONE'].includes(u.tutorial_state) || u.tutorial_tips_seen.includes(id)) return null
  const t = TIPS[id]
  return (
    <div className="rounded-2xl border border-info-line bg-info-soft px-4" role="note" aria-label={t.title}>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 text-left text-sm font-bold text-info-ink">
          <span className="min-w-0 truncate">{t.title}</span><span aria-hidden="true" className="shrink-0 text-xs">{open ? '▴' : '▾'}</span>
        </button>
        <button type="button" onClick={() => upd.mutate({ tip_seen: id })} className="-mr-1 flex min-h-11 shrink-0 items-center"><span className="rounded-lg bg-surface px-3 py-1.5 text-xs font-semibold text-ink-2">{L('알겠어요', 'Got it')}</span></button>
      </div>
      {open && (
        <div className="pb-2">
          <ul className="space-y-1">
            {t.lines.map((l) => <li key={l} className="flex gap-1.5 text-xs leading-relaxed text-ink-2"><span className="text-info-ink" aria-hidden="true">·</span><span>{l}</span></li>)}
          </ul>
          <Link to={`/help#${t.help}`} className="flex min-h-11 items-center text-xs font-semibold text-info-ink underline underline-offset-2">{L('도움말에서 더 보기', 'Read more in Help')}</Link>
        </div>
      )}
    </div>
  )
}

/**
 * 체크리스트 단계를 눌러 들어온 화면에서 해야 할 칸을 밝혀 준다 (로그인 뒤 모든 화면에 한 번 깔림).
 * 들어올 때 넘긴 tutorialFocus 와 SPOTLIGHT 문장으로 그리고, 시작 안내가 진행 중일 때만.
 */
export function TutorialSpotlight() {
  const loc = useLocation()
  const me = useQuery({ queryKey: ['me'], queryFn: authApi.me, staleTime: ME_STALE })
  const [closedAt, setClosedAt] = useState<string | null>(null)
  const focus = (loc.state as { tutorialFocus?: string } | null)?.tutorialFocus
  const copy = focus ? SPOTLIGHT[focus] : undefined
  if (!copy || me.data?.tutorial_state !== 'ACTIVE' || closedAt === loc.key) return null
  return <Spotlight key={loc.key} target={focus!} title={copy.title} text={copy.text} onClose={() => setClosedAt(loc.key)} />
}
