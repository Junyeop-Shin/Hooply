/**
 * S-16 경기 후 투표 (F9, peer-vote-spec 3.1 · 6절, 이후 사용자 결정 반영).
 * "다음에 같이 뛰고 싶은 사람"만 받는다 — 같은 팀에서 최대 2명, 상대 팀에서 최대 2명 (배정이 없던 회차는 합계 4명).
 * 0명이어도 낼 수 있다. 한 번 내면 못 고치므로 내기 전에 고른 사람을 확인받는다. 이유 칩은 선택한 사람 아래에 인라인.
 */
import { useState } from 'react'
import { shownSquadName, squadName, squadStyle } from '../lib/squads'
import { L, count } from '../lib/i18n'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { ApiError, errorMessage } from '../api/client'
import { invalidateEvent } from '../lib/invalidate'
import { confirm, toast } from '../store/feedback'
import { eventsApi } from '../api/events'
import { peerApi } from '../api/peer'
import { REASON_TAGS, reasonLabel, type ReasonTag, type VoteCandidate, type VoteIn } from '../api/types'
import { Alert, Avatar, Badge, Button, Card, EmptyState, LoadError, Spinner } from '../components/ui'
import { BottomAction, Content, Screen, TopBar, useFinish } from '../components/layout'
import { FirstTimeTip } from '../components/tutorial'
import { fmtEvent } from '../lib/format'

const MAX_PER_SIDE = 2

export function VotePage() {
  const { eventId } = useParams()
  const id = Number(eventId)
  const nav = useNavigate()
  const qc = useQueryClient()
  const finish = useFinish()
  const ev = useQuery({ queryKey: ['events', id], queryFn: () => eventsApi.get(id) })
  const t = useQuery({ queryKey: ['events', id, 'vote'], queryFn: () => peerApi.targets(id), retry: false })

  const [picked, setPicked] = useState<number[]>([])
  const [reasons, setReasons] = useState<Record<number, ReasonTag | null>>({})
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})  // 한도까지 고르면 그 팀 목록은 자동으로 접힌다
  const [msg, setMsg] = useState<string | null>(null)

  const submit = useMutation({
    mutationFn: (votes: VoteIn[]) => peerApi.submit(id, votes),
    // 이 일정(내 제출 여부 · 응답 수) · 팀 일정 목록(투표 배너) · 받은 표가 들어가는 기록
    // 내면 온 곳(일정 · 홈)으로 되돌아간다 — 완료 화면에 남겨 두면 뒤로 가기를 한 번 더 눌러야 했다
    onSuccess: () => {
      invalidateEvent(qc, id, ev.data?.team_id); qc.invalidateQueries({ queryKey: ['stats'] }); qc.invalidateQueries({ queryKey: ['me', 'badges'] })
      toast(L('투표했어요. 다음 팀을 나눌 때 반영돼요.', 'Vote submitted. It counts the next time squads are split.'))
      finish(`/events/${id}`, 1)
    },
    onError: (e) => setMsg(errorMessage(e, L('투표하지 못했어요. 다시 시도해 주세요.', "Couldn't submit your vote. Try again."))),
  })

  const back = `/events/${id}`
  if (ev.isLoading || t.isLoading) return <Screen><TopBar title={L('경기 후 투표', 'Post-game vote')} back={back} /><Spinner page /></Screen>

  // 종료 전 / 비참석자 — 폼을 노출하지 않고 안내만 (스펙 6절)
  if (t.isError) {
    const err = t.error
    const notOpen = err instanceof ApiError && err.code === 'SURVEY_NOT_OPEN'
    return (
      <Screen>
        <TopBar title={L('경기 후 투표', 'Post-game vote')} back={back} />
        <Content>
          {notOpen ? (
            <EmptyState
              title={L('일정이 끝나면 투표할 수 있어요', 'You can vote once the event ends')}
              desc={ev.data ? L(`${fmtEvent(ev.data)} 일정이 끝나거나, 매니저가 경기 기록을 저장하면 열려요.`, `Voting opens when this event (${fmtEvent(ev.data)}) ends, or when a manager saves the game record.`) : undefined}
              action={<Button variant="ghost" onClick={() => nav(back, { replace: true })}>{L('일정으로 돌아가기', 'Back to event')}</Button>}
            />
          ) : (
            <LoadError message={errorMessage(err, L('투표 명단을 불러오지 못했어요.', "Couldn't load the vote list."))} onRetry={() => t.refetch()} retrying={t.isFetching} />
          )}
        </Content>
      </Screen>
    )
  }
  const data = t.data!
  const byId = new Map(data.candidates.map((c) => [c.player.id, c]))
  const hasTeams = data.candidates.some((c) => c.is_same_team !== null)
  const groups: { key: string; title: string; items: VoteCandidate[] }[] = hasTeams
    ? [
        { key: 'same', title: L('우리 팀에서', 'From my squad'), items: data.candidates.filter((c) => c.is_same_team) },
        { key: 'opp', title: L('상대 팀에서', 'From the opponents'), items: data.candidates.filter((c) => c.is_same_team === false) },
        ...(data.candidates.some((c) => c.is_same_team === null) ? [{ key: 'etc', title: L('팀 배정 없이 온 사람', 'Came without a squad'), items: data.candidates.filter((c) => c.is_same_team === null) }] : []),
      ]
    : [{ key: 'all', title: L('그날 참석한 사람', 'Who attended that day'), items: data.candidates }]
  const limitOf = (key: string) => (key === 'all' || key === 'etc' ? MAX_PER_SIDE * 2 : MAX_PER_SIDE)
  const countIn = (g: { items: VoteCandidate[] }) => g.items.filter((c) => picked.includes(c.player.id)).length

  // 이미 제출 → 완료 화면
  if (data.already_submitted) {
    return (
      <Screen>
        <TopBar title={L('경기 후 투표', 'Post-game vote')} back={back} />
        <Content>
          <Card className="text-center">
            <p className="font-bold text-ink">{L('투표를 마쳤어요', "You've voted")}</p>
            <p className="text-xs text-muted">{L('투표는 일정마다 한 번만 할 수 있어요.', 'You can vote only once per event.')}</p>
          </Card>
          <section>
            <p className="mb-2 px-1 text-sm font-bold tracking-wide text-muted">{L('다음에 같이 뛰고 싶은 사람', "Who you'd like to play with next time")}</p>
            {data.my_votes.length === 0 ? <p className="px-1 text-sm text-faint">{L('아무도 뽑지 않았어요.', "You didn't pick anyone.")}</p> : (
              <div className="space-y-2">
                {data.my_votes.map((v) => {
                  const c = byId.get(v.target_player_id)
                  return (
                    <Card key={v.target_player_id} className="flex items-center gap-3 py-3">
                      <Avatar name={c?.player.display_name ?? '?'} src={c?.player.profile_image_url} />
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-ink">{c?.player.display_name ?? L('참석자', 'Attendee')}</p>
                        {v.reason_tag && <p className="text-xs text-brand-ink">{reasonLabel(v.reason_tag, c?.is_same_team ?? null)}</p>}
                      </div>
                      {c && <SquadBadge c={c} />}
                    </Card>
                  )
                })}
              </div>
            )}
          </section>
        </Content>
        <BottomAction><Button variant="secondary" full onClick={() => nav(back, { replace: true })}>{L('일정으로 돌아가기', 'Back to event')}</Button></BottomAction>
      </Screen>
    )
  }

  // 한도까지 고르고 선택한 사람마다 이유까지 정했을 때만 자동으로 접는다 (이유를 고르기 전에 접히지 않게)
  const maybeCollapse = (g: { key: string; items: VoteCandidate[] }, nextPicked: number[], nextReasons: Record<number, ReasonTag | null>) => {
    const mine = g.items.filter((c) => nextPicked.includes(c.player.id)).map((c) => c.player.id)
    if (mine.length >= limitOf(g.key) && mine.every((pid) => nextReasons[pid])) setCollapsed((c) => ({ ...c, [g.key]: true }))
  }
  const toggle = (g: { key: string; items: VoteCandidate[] }, pid: number) => {
    if (picked.includes(pid)) setPicked(picked.filter((x) => x !== pid))
    else if (countIn(g) < limitOf(g.key)) setPicked([...picked, pid])
  }
  const pickReason = (g: { key: string; items: VoteCandidate[] }, pid: number, tag: ReasonTag | null) => {
    const next = { ...reasons, [pid]: tag }
    setReasons(next)
    maybeCollapse(g, picked, next)
  }
  const votes: VoteIn[] = picked.map((pid) => ({ target_player_id: pid, vote_type: 'PLAY_AGAIN' as const, reason_tag: reasons[pid] ?? null }))

  return (
    <Screen>
      <TopBar title={L('경기 후 투표', 'Post-game vote')} back={back} />
      <Content>
        <FirstTimeTip id="vote" />
        <div className="px-1">
          {ev.data && <p className="text-xs font-semibold text-muted">{fmtEvent(ev.data)}</p>}
          <p className="mt-2 text-sm leading-relaxed text-ink">{L(`다음에 또 같은 팀으로 뛰고 싶은 사람을 골라 주세요. ${hasTeams ? '우리 팀 · 상대 팀에서 2명씩' : `최대 ${MAX_PER_SIDE * 2}명`} 고를 수 있고, 다음에 팀을 나눌 때 반영해요.`, `Pick the people you'd like to be on the same squad with again. You can pick ${hasTeams ? '2 each from your squad and the opponents' : `up to ${MAX_PER_SIDE * 2}`}, and it counts the next time squads are split.`)}</p>
        </div>
        {msg && <Alert>{msg}</Alert>}

        {groups.map((g) => (
          <section key={g.key}>
            <div className="mb-2 flex items-center justify-between px-1">
              <h3 className="text-sm font-bold tracking-wide text-muted">{g.title}</h3>
              <span className="flex items-center gap-2">
                <span className={`text-xs font-semibold ${countIn(g) ? 'text-brand-ink' : 'text-faint'}`}>{L(`${countIn(g)}/${limitOf(g.key)}명 골랐어요`, `${countIn(g)}/${limitOf(g.key)} picked`)}</span>
                {!collapsed[g.key] && countIn(g) > 0 && <button className="-my-3 -mr-1 flex min-h-11 items-center px-1 text-xs font-semibold text-ink-2" onClick={() => setCollapsed((c) => ({ ...c, [g.key]: true }))}>{L('접기', 'Hide')}</button>}
              </span>
            </div>
            {collapsed[g.key] ? (
              <Card className="flex items-center gap-3 py-3">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  {g.items.filter((c) => picked.includes(c.player.id)).map((c) => (
                    <span key={c.player.id} className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-xs font-semibold text-brand-ink">
                      {c.player.display_name}{reasons[c.player.id] && <span className="font-normal">· {reasonLabel(reasons[c.player.id]!, c.is_same_team)}</span>}
                    </span>
                  ))}
                </div>
                <Button variant="link" className="shrink-0 whitespace-nowrap text-sm" onClick={() => setCollapsed((c) => ({ ...c, [g.key]: false }))}>{L('수정하기', 'Edit')}</Button>
              </Card>
            ) : (
            <div className="space-y-2">
              {g.items.map((c) => {
                const on = picked.includes(c.player.id)
                return (
                  <div key={c.player.id}>
                    <CandidateRow c={c} on={on} disabled={!on && countIn(g) >= limitOf(g.key)} onClick={() => toggle(g, c.player.id)} />
                    {on && (
                      <div className="flex flex-wrap gap-x-1.5 px-2">
                        {REASON_TAGS.map((r) => {
                          const sel = reasons[c.player.id] === r.tag
                          return (
                            // 보이는 칩은 작게 두고 누르는 영역만 44px 로
                            <button key={r.tag} aria-pressed={sel} onClick={() => pickReason(g, c.player.id, sel ? null : r.tag)} className="flex min-h-11 items-center">
                              <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${sel ? 'border-inverse bg-inverse text-on-inverse' : 'border-line bg-surface text-muted'}`}>{reasonLabel(r.tag, c.is_same_team)}</span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            )}
          </section>
        ))}
      </Content>
      {/* 주 버튼은 고른 사람을 내는 것 하나 — 아무도 안 뽑고 마치기는 작은 링크로. 한 번 내면 못 고치므로 고른 이름을 확인받는다 */}
      <BottomAction>
        <Button full disabled={votes.length === 0} loading={submit.isPending} onClick={async () => {
          const names = picked.map((pid) => byId.get(pid)?.player.display_name).filter(Boolean).join(', ')
          if (await confirm({ title: L('이대로 투표를 마칠까요?', 'Submit your vote as it is?'), body: L(`${names}\n한 번 제출하면 수정할 수 없어요.`, `${names}\nOnce submitted, it can't be changed.`), confirmLabel: L('투표 마치기', 'Submit vote'), cancelLabel: L('다시 고르기', 'Pick again') })) submit.mutate(votes)
        }}>
          {votes.length === 0 ? L('같이 뛰고 싶은 사람을 골라 주세요', "Pick who you'd like to play with") : L(`${votes.length}명 뽑고 투표 마치기`, `Submit vote with ${count(votes.length, 'pick')}`)}
        </Button>
        {votes.length === 0 && (
          <button
            type="button" disabled={submit.isPending}
            onClick={async () => { if (await confirm({ title: L('아무도 뽑지 않고 투표를 마칠까요?', 'Submit your vote without picking anyone?'), body: L('한 번 제출하면 수정할 수 없어요.', "Once submitted, it can't be changed."), confirmLabel: L('투표 마치기', 'Submit vote'), cancelLabel: L('다시 고르기', 'Pick again') })) submit.mutate([]) }}
            className="mt-1 min-h-11 w-full text-sm font-semibold text-muted underline underline-offset-2"
          >
            {L('아무도 안 뽑고 마치기', 'Finish without picking anyone')}
          </button>
        )}
      </BottomAction>
    </Screen>
  )
}

function SquadBadge({ c }: { c: VoteCandidate }) {
  if (c.squad_no === null) return c.player.kind === 'GUEST' ? <Badge>{L('게스트', 'Guest')}</Badge> : null
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${squadStyle(c.squad_no).card}`}>
      {shownSquadName(c.squad_name ?? squadName(c.squad_no))}
    </span>
  )
}

function CandidateRow({ c, on, disabled, onClick }: { c: VoteCandidate; on: boolean; disabled: boolean; onClick: () => void }) {
  const p = c.player
  return (
    <button onClick={onClick} disabled={disabled} aria-pressed={on} className={`flex min-h-14 w-full items-center gap-3 rounded-2xl border-2 bg-surface px-3 py-2 text-left transition disabled:opacity-40 ${on ? 'border-court-500 bg-brand-soft' : 'border-line'}`}>
      <Avatar name={p.display_name} src={p.profile_image_url} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-ink">{p.display_name}{p.kind === 'GUEST' && <span className="ml-1.5 text-[11px] text-muted">{L('게스트', 'Guest')}</span>}</p>
        <p className="truncate text-xs text-muted">{p.primary_position ?? p.playable_positions[0] ?? L('포지션 미입력', 'No position set')}</p>
      </div>
      <SquadBadge c={c} />
      <span className={`flex size-6 items-center justify-center rounded-full text-xs font-bold ${on ? 'bg-brand text-on-brand' : 'border border-line-strong text-transparent'}`}>✓</span>
    </button>
  )
}
