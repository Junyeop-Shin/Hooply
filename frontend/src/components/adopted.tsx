/**
 * 확정된 팀 배정 표시 (S-14) — 일정 화면의 "팀 배정 결과", 팀 일정 탭의 확정 요약, 배정 결과 화면의 팀 카드.
 * 일정 · 팀 화면이 배정 실행 페이지(pages/assignment) 전체를 끌어오지 않도록 따로 둔다.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { assignmentsApi } from '../api/assignments'
import { teamsApi } from '../api/teams'
import type { AdoptedAssignment, EventView, PlayerCard, SquadView, UnassignedAttendee } from '../api/types'
import { announceShare, shareImage } from '../lib/kakao'
import { errorMessage } from '../api/client'
import { toast } from '../store/feedback'
import { fmtEvent } from '../lib/format'
import { invalidateAssignment } from '../lib/invalidate'
import { isChunkLoadError } from '../lib/stale-chunk'
import { shownSquadName, squadName, squadStyle } from '../lib/squads'
import { L, isEn, people } from '../lib/i18n'
import { AiExplainCard, AiMessageCard } from './ai-cards'
import { FirstTimeTip } from './tutorial'
import { Badge, Button, Card, GradeDot, LoadError, SectionTitle, Spinner } from './ui'

/** 명단이 바뀌면 달라지는 값 — AI 설명을 새로 부를지 가르는 데 쓴다 */
export const rosterKey = (squads: SquadView[]) => squads.map((sq) => sq.members.map((m) => m.id).sort((a, b) => a - b).join('.')).join('|')

export type Marks = { locked: Map<number, number>; lockGroups: Map<number, number[]>; pinned: Set<number>; sepGroup: Map<number, number[]> }

/** 팀 카드. narrow = 3팀을 한 줄에 셋 놓을 때 — 글자를 줄이고 표시를 한 글자로 */
export function SquadCard({ squad, picked, onPick, showSkill, highlightId, marks, title, compact, narrow }: { squad: SquadView; picked?: number[]; onPick?: (pid: number) => void; showSkill?: boolean; highlightId?: number; marks?: Marks; title?: string; compact?: boolean; narrow?: boolean }) {
  const st = squadStyle(squad.squad_no)
  const dark = squad.squad_no !== 2
  const tag = (full: string, short: string) => (narrow ? short : full)
  // 칩은 바탕과 글자를 함께 정해 팀 색 위에서도 4.5:1 — 짙은 팀은 반투명 흰 바탕 + 팀 보조색
  const chip = (light: string) => `shrink-0 rounded px-1 text-[9px] font-semibold ${dark ? `bg-white/15 ${st.sub}` : light}`
  return (
    <div className={`min-w-0 rounded-2xl border-2 ${narrow ? 'p-2' : 'p-3'} ${st.card}`}>
      <div className={`flex flex-wrap items-center justify-between gap-1 font-bold ${narrow ? 'text-xs' : 'text-sm'}`}>
        <span>{title ?? shownSquadName(squad.squad_name)} ({squad.members.length})</span>
        {!compact && showSkill && squad.avg_skill !== null && <Badge tone="navy">{narrow ? '' : L('평균 ', 'Average ')}{Number(squad.avg_skill) > 0 ? '+' : ''}{squad.avg_skill}</Badge>}
      </div>
      {!compact && squad.avg_height_cm !== null && <p className={`text-[11px] ${st.sub}`}>{narrow ? '' : L('평균 키 ', 'Average height ')}{squad.avg_height_cm}cm</p>}
      <ul className="mt-2 space-y-1">
        {squad.members.map((m) => {
          const pos = squad.assigned_positions[m.id]
          const on = picked?.includes(m.id) ?? false
          const me = highlightId === m.id
          const Row = onPick ? 'button' : 'div'  // 고를 수 없는 결과 화면에서는 누를 수 없는 줄 (쓸데없는 탭 이동을 만들지 않게)
          return (
            <li key={m.id}>
              <Row
                {...(onPick && { type: 'button' as const, onClick: () => onPick(m.id), 'aria-pressed': on })}
                className={`flex w-full items-center gap-1 rounded-lg ${onPick ? 'min-h-11' : ''} ${narrow ? 'px-1 py-0.5 text-xs' : 'gap-1.5 px-1.5 py-1 text-sm'} text-left ${on ? st.picked : me ? st.soft : ''}`}
              >
                <span className={`${narrow ? 'w-4 text-[9px]' : 'w-6 text-[11px]'} shrink-0 font-bold ${st.sub}`}>{pos ?? '—'}</span>
                {/* 이름이 한 줄을 다 쓰고(길면 줄바꿈), 표시는 이름 아래 작은 줄로 — 옆에 두면 이름이 한두 글자로 잘렸다 */}
                <span className="min-w-0 flex-1">
                  <span className="block break-all font-medium leading-tight">{m.display_name}{me ? L(' (나)', ' (you)') : ''}</span>
                  {(m.kind === 'GUEST' || squad.manual_override_ids.includes(m.id) || marks?.locked.has(m.id) || marks?.pinned.has(m.id) || marks?.sepGroup.has(m.id)) && (
                    <span className="mt-0.5 flex flex-wrap gap-0.5">
                      {m.kind === 'GUEST' && <span className={chip('bg-sunken text-ink-2')}>{tag(L('게스트', 'Guest'), 'G')}</span>}
                      {squad.manual_override_ids.includes(m.id) && <span role="img" aria-label={L('직접 옮김', 'Moved by hand')} className={chip('bg-warn-soft text-warn-ink')}>↔</span>}
                      {marks?.locked.has(m.id) && <span className={chip('bg-info-soft text-info-ink')}>{tag(L('묶음', 'Together '), L('묶', 'T'))}{marks.locked.get(m.id)}</span>}
                      {marks?.pinned.has(m.id) && <span className={chip('bg-info-soft text-info-ink')}>{tag(L('미리', 'Pre-assigned'), L('미', 'P'))}</span>}
                      {marks?.sepGroup.has(m.id) && <span className={chip('bg-danger-soft text-danger-ink')}>{tag(L('갈라', 'Apart'), L('갈', 'A'))}</span>}
                    </span>
                  )}
                </span>
                {showSkill && <span className="shrink-0"><GradeDot grade={m.skill_grade} small={narrow} /></span>}
              </Row>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** 팀 카드 표시의 범례 — 카드 묶음 아래 한 줄. 표시가 하나도 없으면 그리지 않는다 */
export function MarkLegend({ squads, marks }: { squads: SquadView[]; marks?: Marks }) {
  const has = (set?: { has: (id: number) => boolean }) => !!set && squads.some((s) => s.members.some((m) => set.has(m.id)))
  const items = [
    has(marks?.locked) && L('묶 같은 팀으로 묶음', 'T Kept together'), has(marks?.pinned) && L('미 미리 배치', 'P Pre-assigned'), has(marks?.sepGroup) && L('갈 갈라놓기', 'A Kept apart'),
    squads.some((s) => s.manual_override_ids.length > 0) && L('↔ 직접 옮김', '↔ Moved by hand'),
  ].filter(Boolean)
  return items.length ? <p className="px-1 text-[11px] text-muted">{items.join(' · ')}</p> : null
}

/**
 * 내 팀 카드 — 확정된 일정 화면에서 머리 바로 아래, "팀 배정 결과" 위 (docs/11 규칙 2 · 3).
 * 남색 머리와 같은 모양이 되지 않게 카드를 내 팀 유니폼 색으로 칠한다(블랙 · 화이트 · 레드).
 * AdoptedSection 과 같은 쿼리를 써서 요청은 한 번이다
 */
export function MyTeamCard({ eventId }: { eventId: number }) {
  const view = useQuery({ queryKey: ['events', eventId, 'adopted'], queryFn: () => assignmentsApi.adopted(eventId), retry: false })
  const v = view.data
  const mine = v?.squads.find((s) => s.squad_no === v.my_squad_no)
  if (!v || !mine) return null
  const st = squadStyle(mine.squad_no)
  const pos = v.my_assigned_position && <span className="rounded-md bg-bar-accent px-2 py-0.5 font-display text-lg font-bold leading-tight text-on-bar-accent">{v.my_assigned_position}</span>
  const label = (cls: string) => <p className={`font-display text-[13px] font-semibold tracking-[0.2em] ${cls}`}><span aria-hidden>{isEn ? 'MY SQUAD' : 'MY TEAM'}</span><span className="sr-only">{L('내 팀', 'My squad')}</span></p>
  const count = (sub: string, ink: string) => <span className={`ml-auto flex items-baseline gap-1 text-sm ${sub}`}><span className={`font-display text-[28px] font-bold leading-none ${ink}`}>{mine.members.length}</span>{L('명', mine.members.length === 1 ? 'player' : 'players')}</span>
  return (
    // 화이트 카드는 어두운 화면에서도 밝아서 라벨 오렌지를 밝은 화면 값(#b3430c)으로 고정, 짙은 팀은 어두운 바탕과 갈리게 옅은 테두리
    <div className={`rounded-2xl border-2 px-4 py-4 ${st.card} ${mine.squad_no === 2 ? '' : 'ring-1 ring-inset ring-white/10'}`}>
      {label(mine.squad_no === 2 ? 'text-[#b3430c]' : 'text-bar-accent')}
      <div className="mt-1 flex items-center gap-3">
        <span className="text-[28px] font-black leading-none">{L(`${mine.squad_name} 팀`, `${shownSquadName(mine.squad_name)} squad`)}</span>
        {pos}
        {count(st.sub, '')}
      </div>
    </div>
  )
}

/**
 * 경기 전에 보는 것 — 배정 설명(AI)과, 매니저에게는 단체방에 팀 구성 보내기. 평소에는 배정 결과(AdoptedSection) 안에 있고,
 * 끝난 일정에서는 일정 화면이 "경기 전 안내"로 접어 두었다가 펼칠 때만 그린다 (AI 호출도 그때 나간다).
 * AdoptedSection 과 같은 쿼리를 써서 배정 결과는 다시 받지 않는다
 */
export function AdoptedNotes({ event: e }: { event: EventView }) {
  const id = e.id
  const view = useQuery({ queryKey: ['events', id, 'adopted'], queryFn: () => assignmentsApi.adopted(id), retry: false })
  const isManager = e.my_role === 'MANAGER'
  const team = useQuery({ queryKey: ['team', e.team_id], queryFn: () => teamsApi.get(e.team_id), enabled: isManager })
  // 구성표 이미지 → 카카오톡. 실력 정보는 이미지에 넣지 않는다
  const share = useMutation({
    mutationFn: async () => {
      const v = view.data!
      const eventLine = `${fmtEvent(e)}${e.venue ? ` · ${e.venue}` : ''}`
      const { renderSquadImage } = await import('../lib/squad-image')  // 공유를 누를 때만 캔버스 코드를 불러온다
      const img = await renderSquadImage({ teamName: team.data?.name ?? L('팀 배정', 'Squad split'), eventLine, squads: v.squads }, L(`팀배정-${e.event_date}.png`, `squads-${e.event_date}.png`))
      return shareImage(img.file, { title: `${team.data?.name ?? L('팀 배정', 'Squad split')} · ${fmtEvent(e)}`, description: L(`배정 결과예요. ${v.squads.map((s) => `${s.squad_name} ${s.members.length}명`).join(' · ')}`, `Here are the squads. ${v.squads.map((s) => `${shownSquadName(s.squad_name)} ${s.members.length}`).join(' · ')}`), url: `${location.origin}/events/${id}`, width: img.width, height: img.height })
    },
    onSuccess: announceShare,  // 다른 공유와 같이 토스트로
    onError: (err) => toast(isChunkLoadError(err) ? L('새 버전이 나왔어요. 새로고침한 뒤 다시 눌러 주세요.', 'A new version is available. Refresh, then try again.') : err instanceof Error ? err.message : L('공유하지 못했어요.', "Couldn't share."), 'error'),
  })
  const v = view.data
  if (!v) return view.isLoading ? <Spinner /> : null  // 못 받았을 때의 오류 · 다시 시도는 배정 결과(AdoptedSection)가 보여 준다
  return (
    <>
      {isManager
        ? <AiExplainCard candidateId={v.candidate_id} rosterKey={rosterKey(v.squads)} fallbackText={v.explanation} />
        : v.my_squad_no !== null ? <AiMessageCard eventId={id} fallbackText={v.explanation} /> : <Card><p className="whitespace-pre-line text-sm text-ink-2">{v.explanation}</p></Card>}
      {isManager && (
        <Card className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">{L('단체방에 팀 구성 보내기', 'Send the squads to your group chat')}</p>
            <p className="text-xs text-muted">{L(`${v.squads.length === 3 ? '세' : '두'} 팀 명단을 이미지 한 장으로 보내요.`, `Sends the ${v.squads.length === 3 ? 'three' : 'two'} squad lists as one image.`)}</p>
          </div>
          <Button variant="secondary" className="shrink-0 px-3 text-sm" onClick={() => share.mutate()} disabled={share.isPending}>
            {share.isPending ? L('만드는 중…', 'Creating…') : L('카카오톡 공유', 'Share via KakaoTalk')}
          </Button>
        </Card>
      )}
    </>
  )
}

/**
 * 일정 화면의 팀 배정 결과 (S-14, 배정이 확정된 일정). 순서: (내 팀 카드는 일정 화면이 위에 따로) → 배정 설명(AI) → 두 팀 명단.
 * 카카오톡 공유는 매니저만 — 팀원은 결과만 보면 된다. 추천 전술은 일정 화면이 이 아래에 붙인다.
 * `notes={false}` 면 배정 설명 · 팀 구성 보내기를 빼고 명단만 — 끝난 일정에서 일정 화면이 그것들을 따로 접어 둘 때
 */
export function AdoptedSection({ event: e, notes = true }: { event: EventView; notes?: boolean }) {
  const id = e.id
  const view = useQuery({ queryKey: ['events', id, 'adopted'], queryFn: () => assignmentsApi.adopted(id), retry: false })
  const isManager = e.my_role === 'MANAGER'
  const nav = useNavigate()
  const qc = useQueryClient()
  // 확정 뒤 참석으로 바뀐 사람을 확정한 팀에 넣는다 (매니저). 응답이 곧 새 확정 결과라 캐시를 바로 바꾸고 전술 · AI 는 다시 받는다
  const add = useMutation({
    mutationFn: ({ pid, squad }: { pid: number; squad: number }) => assignmentsApi.addToAdopted(id, pid, squad),
    onSuccess: (next: AdoptedAssignment, { pid, squad }) => {
      const who = view.data?.unassigned?.find((u) => u.player.id === pid)?.player.display_name
      qc.setQueryData(['events', id, 'adopted'], next)
      invalidateAssignment(qc, id, e.team_id)
      toast(L(`${who ?? '선택한 사람'}님을 ${squadName(squad)} 팀에 넣었어요.`, `Added ${who ?? 'the selected person'} to ${squadName(squad)} squad.`))
    },
    onError: (err) => toast(errorMessage(err, L('팀에 넣지 못했어요.', "Couldn't add them to the squad.")), 'error'),
  })
  if (view.isLoading) return <Spinner />
  // 확정된 일정에서만 그리므로 못 받은 것은 오류다 — 비워 두면 배정이 사라진 줄 안다
  if (!view.data) return <LoadError message={errorMessage(view.error, L('배정 결과를 불러오지 못했어요.', "Couldn't load the split results."))} onRetry={() => view.refetch()} retrying={view.isFetching} />
  const v = view.data
  const mine = v.squads.find((s) => s.squad_no === v.my_squad_no)
  const others = v.squads.filter((s) => s.squad_no !== v.my_squad_no)
  const me: PlayerCard | undefined = mine?.members.find((m) => m.id === (v.my_player_id ?? undefined))

  return (
    <section className="space-y-3">
      <SectionTitle>{L('배정 결과', 'Split results')}</SectionTitle>
      <FirstTimeTip id="adopted" />  {/* 안내는 내 팀(일정 화면 맨 위 MyTeamCard) 아래 — 가끔 오는 팀원에게는 늘 처음이라 핵심을 가리지 않게 (docs/10 U-6) */}
      {notes && <AdoptedNotes event={e} />}
      {mine ? (
        <>
          <SquadCard squad={mine} showSkill={isManager} highlightId={me?.id} title={L(`내 팀 · ${mine.squad_name} 팀`, `My squad · ${shownSquadName(mine.squad_name)}`)} />
          {others.map((s) => <SquadCard key={s.squad_no} squad={s} showSkill={isManager} title={L(`상대 · ${s.squad_name} 팀`, `Opponent · ${shownSquadName(s.squad_name)}`)} />)}
        </>
      ) : (
        <div className={`grid gap-2 ${v.squads.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {v.squads.map((s) => <SquadCard key={s.squad_no} squad={s} showSkill={isManager} title={L(`${s.squad_name} 팀`, `${shownSquadName(s.squad_name)} squad`)} narrow={v.squads.length === 3} />)}
        </div>
      )}
      <MarkLegend squads={v.squads} />
      {isManager && v.editable && (
        <>
          {v.squads.filter((s) => s.members.length < 5).map((s) => (
            <p key={s.squad_no} className="rounded-xl bg-warn-soft px-3 py-2 text-xs text-warn-ink">{L(`${s.squad_name} 팀이 ${s.members.length}명이에요. 다른 팀에서 옮기거나, 사람을 더 넣거나, 팀을 다시 배정해 주세요.`, `${shownSquadName(s.squad_name)} squad has only ${people(s.members.length)}. Move someone over from another squad, add more people, or redo the squad split.`)}</p>
          ))}
          {(v.unassigned ?? []).length > 0 && (
            <Card className="space-y-3 border-brand-line">
              <div>
                <p className="text-sm font-bold text-ink">{L(`아직 팀이 없는 사람 ${v.unassigned!.length}명`, `Not in a squad yet (${v.unassigned!.length})`)}</p>
                <p className="text-xs text-muted">{L('확정한 뒤 참석으로 바뀐 사람이에요. 팀을 고르면 이 사람만 들어가고, 다른 사람의 팀은 바뀌지 않아요.', 'These people were marked as going after the squads were confirmed. Pick a squad and only that person is added; no one else moves.')}</p>
              </div>
              {v.unassigned!.map((u) => <UnassignedRow key={u.player.id} u={u} squads={v.squads} busy={add.isPending} onAdd={(squad) => add.mutate({ pid: u.player.id, squad })} />)}
            </Card>
          )}
          <button
            onClick={() => nav(`/assignments/runs/${v.run_id}`, { state: { fromEvent: true } })}
            className="flex min-h-11 w-full items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 text-left text-sm font-semibold text-ink"
          >
            <span>{L('팀 수정', 'Edit squads')} <span className="font-normal text-muted">{L('· 옮기기 · 맞바꾸기', '· move · swap')}</span></span><span aria-hidden>→</span>
          </button>
        </>
      )}
      {!isManager && <p className="px-1 text-center text-xs text-faint">{L('실력 수치는 표시하지 않아요. 등급은 경기 기록이 저장될 때마다 갱신돼요. 참석이 바뀌면 매니저에게 알려 주세요.', "Skill numbers aren't shown. Grades update each time a game record is saved. If your attendance changes, tell a manager.")}</p>}
    </section>
  )
}



/** 팀이 없는 참석자 한 줄 — 팀마다 넣기 버튼, 앱이 추천한 팀은 진하게. 넣을 수 없는 팀(묶기 · 갈라놓기 · 미리 배치)은 빠진다 */
function UnassignedRow({ u, squads, busy, onAdd }: { u: UnassignedAttendee; squads: SquadView[]; busy: boolean; onAdd: (squad: number) => void }) {
  const p = u.player
  const allowed = squads.filter((s) => u.allowed_squad_nos.includes(s.squad_no))
  return (
    <div className="space-y-1.5">
      <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
        <GradeDot grade={p.skill_grade} />{p.display_name}
        {p.kind === 'GUEST' && <Badge>{L('게스트', 'Guest')}</Badge>}
        <span className="text-xs font-normal text-muted">{p.primary_position ?? p.playable_positions[0] ?? L('포지션 미입력', 'No position set')}</span>
      </p>
      {allowed.length === 0 ? (
        <p className="text-xs text-muted">{L('조건 때문에 넣을 수 있는 팀이 없어요. 팀을 다시 배정해 주세요.', 'The rules leave no squad this person can join. Redo the squad split.')}</p>
      ) : (
        <div className={`grid gap-1.5 ${allowed.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {allowed.map((s) => {
            const rec = s.squad_no === u.recommended_squad_no
            return (
              <button
                key={s.squad_no} type="button" disabled={busy} onClick={() => onAdd(s.squad_no)}
                className={`min-h-11 rounded-xl border px-2 py-1 text-sm font-semibold disabled:opacity-50 ${rec ? `${squadStyle(s.squad_no).card} ring-2 ring-brand-line` : 'border-line bg-surface text-ink'}`}
              >
                {L(`${s.squad_name} 팀에 넣기`, `Add to ${shownSquadName(s.squad_name)}`)}
                <span className={`block text-[11px] font-normal ${rec ? '' : 'text-muted'}`}>{rec ? L('추천 · ', 'Recommended · ') : ''}{L(`지금 ${s.members.length}명`, `${s.members.length} now`)}</span>
              </button>
            )
          })}
        </div>
      )}
      {u.note && <p className="text-[11px] text-muted">{u.note}</p>}
    </div>
  )
}


/** 팀 상세 일정 탭에서 확정된 배정을 대시보드처럼 보여준다: 내 팀(왼쪽) / 상대 팀(오른쪽) / 균형 점수 */
export function AdoptedSummary({ eventId, isManager }: { eventId: number; isManager: boolean }) {
  const nav = useNavigate()
  const view = useQuery({ queryKey: ['events', eventId, 'adopted'], queryFn: () => assignmentsApi.adopted(eventId), retry: false })
  if (!view.data) return null
  const v = view.data
  const mine = v.squads.find((s) => s.squad_no === v.my_squad_no)
  const others = v.squads.filter((s) => s.squad_no !== v.my_squad_no)
  const ordered = mine ? [mine, ...others] : v.squads  // 좌측 우리 팀, 우측 상대 팀
  const myId = v.my_player_id ?? undefined
  return (
    <div className="-mt-1 space-y-2 rounded-b-2xl border border-t-0 border-line bg-surface-2 px-3 py-3">
      <div className="flex items-center justify-between px-1">
        <p className="text-sm font-bold text-ink">{L('팀 배정 확정', 'Squads confirmed')}</p>
        <button onClick={() => nav(`/events/${eventId}`)} className="-my-2 -mr-1 min-h-11 px-1 text-xs font-semibold text-brand-ink">{L('자세히 →', 'Details →')}</button>
      </div>
      <div className={`grid gap-2 ${ordered.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {ordered.map((s) => (
          <SquadCard key={s.squad_no} squad={s} showSkill={isManager} highlightId={myId} title={L(`${s.squad_name} 팀`, `${shownSquadName(s.squad_name)} squad`)} compact narrow={ordered.length === 3} />
        ))}
      </div>
      <MarkLegend squads={ordered} />
      {isManager && v.total_score !== null && v.total_score !== undefined && (
        <div className="flex items-center justify-between rounded-lg bg-surface px-3 py-1.5 text-xs">
          <span className="text-muted">{L('균형 점수', 'Balance score')}</span>
          <span className="font-bold text-ink">{v.total_score} <span className="text-[11px] font-normal text-faint">{L('낮을수록 고르게 나뉜 거예요', 'Lower means a more even split')}</span></span>
        </div>
      )}
    </div>
  )
}
