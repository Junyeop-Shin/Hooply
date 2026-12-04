/** S-08 팀원 관리 (FR-05 · FR-07, 매니저). */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { errorMessage as errMsg } from '../api/client'
import { teamsApi } from '../api/teams'
import { useMe } from '../lib/me'
import { confirm, toast } from '../store/feedback'
import type { PlayerCard, PlayerCardDetailed, Position, TeamDetail } from '../api/types'
import { Alert, Avatar, Button, Card, Field, LoadError, SectionTitle, Sheet, Spinner } from '../components/ui'
import { Content, Screen, TopBar, useFinish } from '../components/layout'
import { GuestRecordsSection } from '../components/guest-records'
import { PositionPicker } from '../components/position-picker'
import { shareInvite } from '../lib/team-invite'
import { PlayerRow } from '../components/player-row'

/* ---------- S-08 팀원 관리 (MANAGER) ---------- */
export function MembersPage() {
  const { teamId } = useParams()
  const id = Number(teamId)
  const nav = useNavigate()
  const team = useQuery({ queryKey: ['team', id], queryFn: () => teamsApi.get(id) })
  const t = team.data
  if (team.isLoading) return <Screen><TopBar title="팀원 관리" back={`/teams/${id}`} /><Spinner page /></Screen>
  if (!t) {
    return (
      <Screen>
        <TopBar title="팀원 관리" back={`/teams/${id}`} />
        <Content><LoadError message={errMsg(team.error, '팀을 불러오지 못했어요.')} onRetry={() => team.refetch()} retrying={team.isFetching} /></Content>
      </Screen>
    )
  }
  // 매니저가 아니면 관리 도구를 그리지 않는다 (주소를 직접 쳐서 들어온 경우)
  if (t.my_role !== 'MANAGER') {
    return (
      <Screen>
        <TopBar title="팀원 관리" back={`/teams/${id}`} />
        <Content>
          <Alert>매니저만 볼 수 있는 화면이에요.</Alert>
          <Button variant="secondary" full onClick={() => nav(`/teams/${id}`, { replace: true })}>팀 화면으로</Button>
        </Content>
      </Screen>
    )
  }
  return <MembersManager team={t} />
}

function MembersManager({ team: t }: { team: TeamDetail }) {
  const id = t.id
  const nav = useNavigate()
  const finish = useFinish()
  const qc = useQueryClient()
  const players = useQuery({ queryKey: ['team', id, 'players', 'skill'], queryFn: () => teamsApi.players(id, 'skill') })
  const refresh = () => { qc.invalidateQueries({ queryKey: ['team', id] }); qc.invalidateQueries({ queryKey: ['me', 'teams'] }) }  // 'team', id 프리픽스로 players·merge-candidates 도 함께 갱신

  const me = useMe()
  const [open, setOpen] = useState<number | null>(null)  // 관리 메뉴가 펼쳐진 회원
  // 결과 알림은 모두 토스트로 — 목록 아래쪽에서 누르면 화면 위 Alert 는 보이지 않는다
  const setRole = useMutation({
    mutationFn: ({ pid, role }: { pid: number; role: 'MANAGER' | 'PLAYER' }) => teamsApi.setRole(id, pid, role),
    onSuccess: (_, v) => {
      refresh(); setOpen(null)
      toast(v.role === 'MANAGER' ? '매니저로 지정했어요.' : '매니저 권한을 해제했어요.')
      if (v.pid === t.my_player_id && v.role === 'PLAYER') finish(`/teams/${id}`, 1)  // 본인 해제 → 이 화면을 볼 수 없다. 들어온 팀 화면으로 되감는다
    },
    onError: (e) => toast(errMsg(e, '권한을 바꾸지 못했어요.'), 'error'),
  })
  const isOwner = !!me.data && t.owner.id === me.data.id  // 팀장 = 팀을 만든 사람. 권한 부여·회수 · 매니저 제외는 팀장만
  const changeRole = async (p: PlayerCard, isMe: boolean, managers: PlayerCard[]) => {
    const demote = p.role === 'MANAGER'
    if (demote) {
      const others = managers.filter((m) => m.id !== p.id)
      if (others.length === 0) { toast('매니저가 1명뿐이라 해제할 수 없어요. 먼저 다른 팀원을 매니저로 지정해 주세요.', 'error'); return }
      if (isMe) {
        const next = [...others].sort((a, b) => a.id - b.id)[0]  // 서버와 같은 규칙: 가장 먼저 매니저가 된 사람
        const ok = await confirm(isOwner ? {
          title: '내 매니저 권한을 해제할까요?',
          body: `팀장 권한이 ${next.display_name}님에게 넘어가고, 이 팀 관리 화면에 더 이상 들어올 수 없어요. 다른 사람에게 넘기려면 그 사람 메뉴의 "팀장 넘기기"를 먼저 써 주세요.`,
          confirmLabel: '해제하기', danger: true,
        } : {
          title: '매니저를 그만둘까요?',
          body: '이 팀 관리 화면에 더 이상 들어올 수 없어요. 다시 매니저가 되려면 팀장이 지정해 줘야 해요.',
          confirmLabel: '그만두기', danger: true,
        })
        if (!ok) return
      }
    }
    setRole.mutate({ pid: p.id, role: demote ? 'PLAYER' : 'MANAGER' })
  }
  const transfer = useMutation({
    mutationFn: (pid: number) => teamsApi.transferOwner(id, pid),
    onSuccess: () => { toast('팀장을 넘겼어요. 나는 매니저로 남아요.'); setOpen(null); refresh() },
    onError: (e) => toast(errMsg(e, '팀장을 넘기지 못했어요.'), 'error'),
  })
  // 실수로 제외한 사람을 한 명씩 푼다 — 코드 재발급은 모두를 풀고 초대 링크까지 바꾼다 (docs/09 3-7)
  const removed = useQuery({ queryKey: ['team', id, 'removed'], queryFn: () => teamsApi.removedPlayers(id) })
  const unremove = useMutation({
    mutationFn: (pid: number) => teamsApi.unremove(id, pid),
    onSuccess: (p) => { toast(`${p.display_name}님의 제외를 풀었어요. 지금 팀 코드로 다시 들어올 수 있어요.`); refresh() },
    onError: (e) => toast(errMsg(e, '제외를 풀지 못했어요.'), 'error'),
  })
  const [posFor, setPosFor] = useState<PlayerCard | null>(null)  // 포지션을 고치는 회원
  const [posOrder, setPosOrder] = useState<Position[]>([])
  const savePos = useMutation({
    mutationFn: () => teamsApi.setMemberPositions(id, posFor!.id, posOrder),
    onSuccess: () => { toast(`${posFor!.display_name}님의 포지션을 고쳤어요.`); setPosFor(null); setOpen(null); refresh() },
    onError: (e) => toast(errMsg(e, '포지션을 저장하지 못했어요.'), 'error'),
  })
  const [editTeam, setEditTeam] = useState(false)
  const [tf, setTf] = useState({ name: '', description: '', home_court: '' })
  const saveTeam = useMutation({
    // 비운 소개 · 홈 코트는 null 로 보내 지운다 (undefined 는 '변경 없음' — docs/09 2-8)
    mutationFn: () => teamsApi.update(id, { name: tf.name.trim(), description: tf.description.trim() || null, home_court: tf.home_court.trim() || null }),
    onSuccess: () => { toast('팀 정보를 저장했어요.'); setEditTeam(false); refresh() },
    meta: { inlineError: true },
  })
  const remove = useMutation({
    mutationFn: (pid: number) => teamsApi.remove(id, pid),
    onSuccess: () => { toast('팀에서 제외했어요.'); setOpen(null); refresh() },
    onError: (e) => toast(errMsg(e, '제외하지 못했어요.'), 'error'),
  })
  const regen = useMutation({
    mutationFn: () => teamsApi.regenerateCode(id),
    onSuccess: (r) => { toast(`새 팀 코드는 ${r.team_code}예요. 팀원에게 다시 보내 주세요.`); refresh() },
    onError: (e) => toast(errMsg(e, '새 코드를 받지 못했어요.'), 'error'),
  })

  type SortKey = 'position' | 'skill' | 'attendance'
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'skill', desc: true })
  const clickSort = (key: SortKey) => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: true }))  // 같은 버튼 다시 누르면 방향 반전
  const POS_ORDER: Record<string, number> = { PG: 0, SG: 1, SF: 2, PF: 3, C: 4 }
  const members = [...(players.data?.items.filter((p) => p.kind === 'MEMBER') ?? [])].sort((a, b) => {
    const da = a as PlayerCardDetailed, db = b as PlayerCardDetailed
    let cmp = 0
    if (sort.key === 'position') {
      const pa = a.primary_position ? POS_ORDER[a.primary_position] : 9, pb = b.primary_position ? POS_ORDER[b.primary_position] : 9
      cmp = pb - pa  // 내림차순 = C → PG. 뒤집으면 PG → C
    } else if (sort.key === 'attendance') {
      cmp = (da.attended_events ?? 0) - (db.attended_events ?? 0)
    } else {
      const sa = da.skill_overall ?? da.prior_overall, sb = db.skill_overall ?? db.prior_overall
      cmp = (sa === null ? -1e9 : Number(sa)) - (sb === null ? -1e9 : Number(sb))
    }
    if (sort.desc) cmp = -cmp
    return cmp || a.display_name.localeCompare(b.display_name)
  })

  return (
    <Screen>
      <TopBar title="팀원 관리" back={`/teams/${id}`} />
      <Content>
        {/* 매니저 도구 바로가기 — 팀원 · 게스트 목록 맨 아래까지 내려가지 않게 (docs/10 X-3). 설명이 있는 카드는 아래에 그대로 */}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" className="text-sm" onClick={() => nav(`/teams/${id}/ranking`)}>실력 정렬</Button>
          <Button variant="secondary" className="text-sm" onClick={() => nav(`/teams/${id}/records/new`)}>지난 기록 추가</Button>
        </div>
        <section>
          <SectionTitle action={
            <div className="-my-2 flex">
              {([['skill', '실력'], ['position', '포지션'], ['attendance', '참석']] as const).map(([k, l]) => {
                const on = sort.key === k
                const hint = !on ? '' : k === 'position' ? (sort.desc ? ' C→PG' : ' PG→C') : sort.desc ? ' 높은순' : ' 낮은순'
                return (
                  // 보이는 칩은 작게, 누르는 칸은 44px
                  <button key={k} onClick={() => clickSort(k)} aria-pressed={on} className="flex min-h-11 items-center px-0.5">
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${on ? 'bg-inverse text-on-inverse' : 'bg-sunken text-muted'}`}>
                      {l}{hint}{on ? (sort.desc ? ' ▼' : ' ▲') : ''}
                    </span>
                  </button>
                )
              })}
            </div>
          }>팀원 {members.length}</SectionTitle>
          {players.isError && !players.data ? (
            <LoadError message={errMsg(players.error, '팀원을 불러오지 못했어요.')} onRetry={() => players.refetch()} retrying={players.isFetching} />
          ) : players.isLoading ? <Spinner /> : (
            <div className="space-y-2">
              {members.map((p) => {
                const isMe = p.id === t.my_player_id
                const menu = open === p.id
                const ownerRow = p.user_id === t.owner.id
                const managers = members.filter((m) => m.role === 'MANAGER')
                // 팀장은 아무도 제외할 수 없고, 매니저는 팀장만 제외할 수 있다 (서버도 403 으로 막는다)
                const removeBlock = isMe ? '나는 제외할 수 없어요' : ownerRow ? '팀장은 제외할 수 없어요' : p.role === 'MANAGER' && !isOwner ? '매니저는 팀장만 제외할 수 있어요' : null
                return (
                  <div key={p.id}>
                    <PlayerRow
                      p={p}
                      isMe={isMe}
                      ownerRow={ownerRow}
                      right={
                        <button aria-label={`${p.display_name} 관리`} aria-expanded={menu} className={`-my-1 flex size-11 items-center justify-center rounded-lg text-lg font-bold ${menu ? 'bg-inverse text-on-inverse' : 'bg-sunken text-ink-2'}`} onClick={() => setOpen(menu ? null : p.id)}>⋯</button>
                      }
                    />
                    {menu && (
                      <div className="-mt-1 grid grid-cols-3 gap-2 rounded-b-2xl border border-t-0 border-line bg-surface-2 px-3 py-2">
                        <button className="min-h-11 rounded-xl bg-surface text-xs font-semibold text-ink shadow-sm active:bg-sunken" onClick={() => nav(`/teams/${id}/players/${p.id}`)}>실력 보기</button>
                        {isOwner ? (
                          <button className="min-h-11 rounded-xl bg-surface text-xs font-semibold text-ink shadow-sm active:bg-sunken disabled:opacity-50" disabled={setRole.isPending} onClick={() => changeRole(p, isMe, managers)}>{p.role === 'MANAGER' ? '매니저 해제' : '매니저 지정'}</button>
                        ) : isMe && p.role === 'MANAGER' ? (
                          // 위임받은 매니저도 스스로 그만둘 수 있다 (docs/09 3-14)
                          <button className="min-h-11 rounded-xl bg-surface text-xs font-semibold text-ink shadow-sm active:bg-sunken disabled:opacity-50" disabled={setRole.isPending} onClick={() => changeRole(p, isMe, managers)}>매니저 그만두기</button>
                        ) : (
                          <button className="min-h-11 rounded-xl bg-surface px-1 text-xs font-semibold leading-tight text-muted shadow-sm" onClick={() => toast('매니저 지정 · 해제는 팀장(팀을 만든 사람)만 할 수 있어요.')}>팀장만 바꿀 수 있어요</button>
                        )}
                        <button
                          className="min-h-11 rounded-xl bg-surface px-1 text-xs font-semibold text-danger-ink shadow-sm active:bg-danger-soft disabled:text-faint disabled:opacity-60"
                          disabled={!!removeBlock || remove.isPending}
                          onClick={async () => { if (await confirm({ title: `${p.display_name}님을 팀에서 제외할까요?`, body: '경기 기록은 남아요. 지금 팀 코드로는 다시 들어올 수 없어요. 실수였다면 아래 "제외한 사람"에서 풀 수 있어요.', confirmLabel: '제외하기', danger: true })) remove.mutate(p.id) }}
                        >
                          팀에서 제외
                        </button>
                        {removeBlock && <p className="col-span-3 text-right text-xs text-muted">{removeBlock}</p>}
                        <button className="col-span-3 min-h-11 rounded-xl bg-surface text-xs font-semibold text-ink shadow-sm active:bg-sunken" onClick={() => { setPosOrder(p.playable_positions); setPosFor(p) }}>
                          포지션 고치기{p.playable_positions.length === 0 ? ' (아직 없음)' : ''}
                        </button>
                        {isOwner && !isMe && (
                          <button
                            className="col-span-3 min-h-11 rounded-xl bg-surface text-xs font-semibold text-ink shadow-sm active:bg-sunken disabled:opacity-50" disabled={transfer.isPending}
                            onClick={async () => { if (await confirm({ title: `${p.display_name}님에게 팀장을 넘길까요?`, body: `${p.display_name}님이 팀장이 되어 매니저를 지정 · 해제할 수 있어요. 나는 매니저로 남아요. 되돌리려면 ${p.display_name}님이 다시 넘겨 줘야 해요.`, confirmLabel: '팀장 넘기기' })) transfer.mutate(p.id) }}
                          >
                            팀장 넘기기
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {posFor && (
          <Sheet label={`${posFor.display_name} 포지션 고치기`} title={`${posFor.display_name}님의 포지션`} onClose={() => setPosFor(null)} tall={false}>
            <div className="space-y-3">
              <p className="text-sm text-muted">할 수 있는 포지션을 <b>선호하는 순서대로</b> 눌러 주세요. 이 팀에만 적용되고, 본인이 프로필에서 고치면 그 값으로 바뀌어요.</p>
              <PositionPicker value={posOrder} onChange={setPosOrder} />
              <Button full loading={savePos.isPending} disabled={posOrder.length === 0} onClick={() => savePos.mutate()}>저장</Button>
            </div>
          </Sheet>
        )}

        <GuestRecordsSection teamId={id} members={members} />

        {(removed.data?.items.length ?? 0) > 0 && (
          <section>
            <SectionTitle>제외한 사람 {removed.data!.items.length}</SectionTitle>
            <p className="mb-2 px-1 text-xs text-muted">지금 팀 코드로 다시 들어올 수 없는 사람이에요. 풀면 지금 코드로 돌아올 수 있어요(팀원으로 바로 넣지는 않아요).</p>
            <div className="space-y-2">
              {removed.data!.items.map((p) => (
                <Card key={p.id} className="flex items-center gap-3 py-3">
                  <Avatar name={p.display_name} src={p.profile_image_url} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{p.display_name}</span>
                  <Button variant="ghost" className="shrink-0 text-sm" disabled={unremove.isPending} loading={unremove.isPending && unremove.variables === p.id} onClick={() => unremove.mutate(p.id)}>제외 풀기</Button>
                </Card>
              ))}
            </div>
          </section>
        )}

        {/* 팀원 목록이 먼저 — 설정 카드는 가끔만 쓴다 */}
        <section>
          <SectionTitle>팀 설정</SectionTitle>
          <div className="space-y-4">
        {editTeam ? (
          <Card className="space-y-3">
            <Field label="팀 이름" value={tf.name} onChange={(e) => setTf({ ...tf, name: e.target.value })} maxLength={50} required />
            <Field label="팀 소개 (선택)" value={tf.description} onChange={(e) => setTf({ ...tf, description: e.target.value })} placeholder="매주 일요일 오전, 게스트 환영" />
            <Field label="홈 코트 (선택)" value={tf.home_court} onChange={(e) => setTf({ ...tf, home_court: e.target.value })} maxLength={100} />
            {saveTeam.isError && <Alert>{errMsg(saveTeam.error, '저장하지 못했어요.')}</Alert>}
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setEditTeam(false)}>취소</Button>
              <Button full loading={saveTeam.isPending} disabled={!tf.name.trim()} onClick={() => saveTeam.mutate()}>저장</Button>
            </div>
          </Card>
        ) : (
          <Card className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-bold text-ink">{t.name}</p>
              <p className="truncate text-xs text-muted">{t.description || '팀 소개가 없어요'}{t.home_court ? ` · ${t.home_court}` : ''}</p>
            </div>
            <Button variant="ghost" className="text-sm" onClick={() => { setTf({ name: t.name, description: t.description ?? '', home_court: t.home_court ?? '' }); saveTeam.reset(); setEditTeam(true) }}>고치기</Button>
          </Card>
        )}
        <Card className="flex items-center justify-between">
          <div>
            <p className="text-xs text-muted">팀 코드</p>
            <p className="font-mono text-xl font-black tracking-[0.25em] text-ink">{t.team_code}</p>
          </div>
          <Button
            variant="ghost" className="shrink-0 text-sm" loading={regen.isPending}
            onClick={async () => { if (await confirm({ title: '팀 코드를 새로 받을까요?', body: '지금 코드와 이미 보낸 초대 링크는 못 쓰게 돼요. 제외했던 사람도 새 코드를 받으면 다시 들어올 수 있어요.', confirmLabel: '새 코드 받기' })) regen.mutate() }}
          >
            새 코드 받기
          </Button>
        </Card>
        <Card className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">팀원 초대하기</p>
            <p className="text-xs text-muted">링크를 받은 사람은 코드 입력 없이 바로 가입해요.</p>
          </div>
          <button
            className="min-h-11 shrink-0 whitespace-nowrap rounded-xl bg-[#FEE500] px-3 text-sm font-semibold text-[#191919] active:brightness-95"
            onClick={() => shareInvite(t.name, t.team_code)}
          >
            카카오톡 초대
          </button>
        </Card>
        <Card className="flex items-center justify-between">
          <div>
            <p className="text-xs text-muted">실력 정렬</p>
            <p className="text-sm font-semibold text-ink">팀원 순서를 매기면 처음 실력에 반영돼요</p>
          </div>
          <Button variant="ghost" className="shrink-0 whitespace-nowrap text-sm" onClick={() => nav(`/teams/${id}/ranking`)}>정렬하기</Button>
        </Card>
        <Card className="flex items-center justify-between">
          <div>
            <p className="text-xs text-muted">지난 기록 추가</p>
            <p className="text-sm font-semibold text-ink">앱을 쓰기 전 경기 기록 남기기</p>
          </div>
          <Button variant="ghost" className="shrink-0 whitespace-nowrap text-sm" onClick={() => nav(`/teams/${id}/records/new`)}>추가하기</Button>
        </Card>
          </div>
        </section>

      </Content>
    </Screen>
  )
}
