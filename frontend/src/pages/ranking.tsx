/**
 * S-19 매니저 실력 정렬 (F14, 8.5절). 팀원을 A(가장 잘함) ~ E 다섯 칸에 나눠 담고 저장하면 새 버전이 쌓인다.
 * 칸마다 펼치고 접는다 — 사람이 많으면(COLLAPSE_FROM 명 이상) 처음엔 모두 접어 이름 한 줄만 보인다.
 * 한 줄 순서는 사람이 많아지면 매기기 어려워서 칸으로 바꿨다 — 같은 칸은 같은 점수, 칸 안의 순서는 없다.
 * ↑↓ 로 한 칸씩 옮긴다. 처음 정렬이면 지금 등급(A~E)대로 칸에 놓고 시작한다.
 * 지난 정렬 뒤에 들어온 사람은 "아직 칸 없음" 에 따로 두고, 넣은 사람만 저장한다 (8.5절 "신규 가입자는 다음 정렬 때 편입", docs/09 3-6).
 * 두 번 이상 온 단골 게스트도 아래 "단골 게스트" 에서 넣을 수 있다 — 넣은 게스트는 등급 대신 칸으로 사전값이 정해진다(서버 recompute_team_priors).
 */
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { errorMessage } from '../api/client'
import { confirm, toast } from '../store/feedback'
import { rankingsApi } from '../api/assignments'
import { teamsApi } from '../api/teams'
import { TIER_LABELS, localISODate, type PlayerCard, type RankingView } from '../api/types'
import { fmtDay } from '../lib/format'
import { L, isEn, people } from '../lib/i18n'
import { Alert, Avatar, Badge, Button, Card, GradeDot, LoadError, Spinner } from '../components/ui'
import { BottomAction, Content, Screen, TopBar, useGoBack } from '../components/layout'

const gradeTier = (p: PlayerCard) => (p.skill_grade ? 'ABCDE'.indexOf(p.skill_grade) + 1 : 3)

type Placed = { player: PlayerCard; tier: number }
const COLLAPSE_FROM = 13

/** 정렬 버전을 지금 팀원에 맞춘다: 그 버전에 있던 사람은 그 칸에, 없던 회원은 "아직 칸 없음".
 * 버전이 없으면(처음 정렬) 회원은 모두 등급대로 칸에. 게스트는 버전에 있을 때만 칸에 들어가고, 아니면 "단골 게스트" 에 */
function splitByVersion(all: PlayerCard[], version: RankingView | undefined, guests: PlayerCard[] = []) {
  const byId = new Map([...all, ...guests].map((p) => [p.id, p]))
  const placed: Placed[] = (version?.entries ?? []).flatMap((e) => { const p = byId.get(e.player.id); return p ? [{ player: p, tier: e.tier }] : [] })
  const ids = new Set(placed.map((x) => x.player.id))
  const rest = all.filter((p) => !ids.has(p.id))
  const spare = guests.filter((p) => !ids.has(p.id))
  return placed.length === 0 ? { placed: rest.map((p) => ({ player: p, tier: gradeTier(p) })), unranked: [], spare } : { placed, unranked: rest, spare }
}

export function RankingPage() {
  const { teamId } = useParams()
  const id = Number(teamId)
  const goBack = useGoBack()
  const qc = useQueryClient()
  // 정렬은 늘 서버에서 새로 받은 값으로 시작한다 — 기기에 남긴 옛 정렬로 시작해 저장하면 다른 매니저의 정렬을 덮어쓴다
  const players = useQuery({ queryKey: ['team', id, 'players', 'skill'], queryFn: () => teamsApi.players(id, 'skill'), refetchOnMount: 'always' })
  const latest = useQuery({ queryKey: ['team', id, 'ranking'], queryFn: () => rankingsApi.latest(id), retry: false, refetchOnMount: 'always' })
  const history = useQuery({ queryKey: ['team', id, 'ranking', 'history'], queryFn: () => rankingsApi.history(id), retry: false })
  const regulars = useQuery({ queryKey: ['team', id, 'guests', 'regular'], queryFn: () => teamsApi.regularGuests(id), refetchOnMount: 'always' })
  const [placed, setPlaced] = useState<Placed[] | null>(null)
  const [unranked, setUnranked] = useState<PlayerCard[]>([])  // 지난 정렬 뒤에 들어온 사람 — 넣기 전까지 저장하지 않는다
  const [spare, setSpare] = useState<PlayerCard[]>([])  // 아직 칸에 없는 단골 게스트
  const [loadedFrom, setLoadedFrom] = useState<number | null>(null)  // 불러온 지난 버전 id
  const [open, setOpen] = useState<boolean[] | null>(null)  // 칸마다 펼침 — 처음 칸을 놓을 때 인원으로 정한다
  const [dirty, setDirty] = useState(false)  // 칸을 바꿨는지 — 저장하지 않고 나갈 때 묻는다

  useEffect(() => {
    if (placed || !players.data || players.isFetching || latest.isLoading || latest.isFetching || regulars.isLoading || regulars.isFetching) return
    const split = splitByVersion(players.data.items, latest.data, regulars.data?.items)  // 단골을 못 받았으면 회원만으로
    setPlaced(split.placed); setUnranked(split.unranked); setSpare(split.spare); setOpen(Array(5).fill(split.placed.length < COLLAPSE_FROM))
  }, [players.data, players.isFetching, latest.data, latest.isLoading, latest.isFetching, regulars.data, regulars.isLoading, regulars.isFetching, placed])

  const ordered = [...(placed ?? [])].sort((x, y) => x.tier - y.tier)
  const usedTiers = new Set(ordered.map((x) => x.tier)).size
  const save = useMutation({
    mutationFn: () => rankingsApi.create(id, ordered.map((x) => x.player.id), ordered.map((x) => x.tier)),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['team', id] }); qc.invalidateQueries({ queryKey: ['profile'] }); qc.invalidateQueries({ queryKey: ['stats'] }); goBack(`/teams/${id}/members`) },
    onError: (e) => toast(errorMessage(e, L('저장하지 못했어요.', "Couldn't save.")), 'error'),
  })

  const include = (p: PlayerCard) => {
    setPlaced((o) => [...(o ?? []), { player: p, tier: gradeTier(p) }]); setUnranked((u) => u.filter((x) => x.id !== p.id)); setSpare((g) => g.filter((x) => x.id !== p.id)); setDirty(true)
  }
  /** 넣은 게스트를 다시 빼기 — 게스트는 칸에 없어도 등급으로 계산되니 언제든 뺄 수 있다 */
  const exclude = (p: PlayerCard) => {
    setPlaced((o) => (o ?? []).filter((x) => x.player.id !== p.id)); setSpare((g) => [...g, p]); setDirty(true)
  }
  const shift = (pid: number, by: number) => {
    setPlaced((o) => (o ?? []).map((x) => (x.player.id === pid ? { ...x, tier: Math.min(5, Math.max(1, x.tier + by)) } : x))); setDirty(true)
  }
  const loadVersion = async (v: RankingView) => {
    if (dirty && !(await confirm({ title: L('지난 정렬을 불러올까요?', 'Load a past ranking?'), body: L('지금 바꾼 칸은 사라져요. 저장하기 전까지는 반영되지 않아요.', 'The tier changes you just made will be lost. Nothing is applied until you save.'), confirmLabel: L('불러오기', 'Load') }))) return
    const split = splitByVersion(players.data?.items ?? [], v, regulars.data?.items)
    setPlaced(split.placed); setUnranked(split.unranked); setSpare(split.spare); setLoadedFrom(v.id); setDirty(true)
  }
  const older = (history.data?.items ?? []).filter((v) => !v.is_active).slice(0, 5)
  const fmtDate = (iso: string) => L(`${new Date(iso).getMonth() + 1}/${new Date(iso).getDate()}`, fmtDay(localISODate(new Date(iso))))

  return (
    <Screen>
      <TopBar title={L('실력 정렬', 'Skill ranking')} back={`/teams/${id}`} beforeBack={async () => !dirty || confirm({ title: L('저장하지 않고 나갈까요?', 'Leave without saving?'), body: L('바꾼 칸이 사라져요.', 'Your tier changes will be lost.'), confirmLabel: L('나가기', 'Leave'), cancelLabel: L('계속 정렬', 'Keep ranking'), danger: true })} />
      <Content>
        <Alert kind="info">
          {isEn ? <>Sort members into five tiers, <b>A (strongest) to E</b>{`. There's no order within a tier. The tiers are mixed half and half with the survey to set starting skill, and you can load a saved ranking again from "Past rankings" below.`}</> : <>팀원을 <b>A(가장 잘함) ~ E</b> 다섯 칸에 나눠 주세요. 같은 칸 안의 순서는 없어요. 설문과 반반 섞여 처음 실력이 되고, 저장한 정렬은 아래 "지난 정렬"에서 다시 불러올 수 있어요.</>}
          {latest.data && <span className="mt-1 block text-xs text-muted">{L(`지금 쓰는 정렬은 ${fmtDate(latest.data.ranked_at)}에 저장했어요.`, `The ranking in use now was saved on ${fmtDate(latest.data.ranked_at)}.`)}</span>}
        </Alert>
        {older.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 px-1 text-xs text-muted">
            <span>{L('지난 정렬', 'Past rankings')}</span>
            {older.map((v) => (
              <button key={v.id} onClick={() => loadVersion(v)} aria-pressed={loadedFrom === v.id} className={`min-h-11 rounded-full px-1 ${loadedFrom === v.id ? 'font-bold text-brand-ink' : 'font-semibold text-ink-2'}`}>
                <span className="rounded-full border border-line px-2.5 py-1">{L(`${fmtDate(v.ranked_at)} 정렬`, `${fmtDate(v.ranked_at)} ranking`)}</span>
              </button>
            ))}
          </div>
        )}
        {loadedFrom !== null && <p className="px-1 text-xs text-brand-ink">{L('지난 정렬을 불러왔어요. "이 칸으로 저장"을 눌러야 반영돼요.', 'Loaded a past ranking. It only applies once you tap "Save these tiers".')}</p>}
        {!placed && players.isError ? <LoadError message={errorMessage(players.error, L('팀원을 불러오지 못했어요.', "Couldn't load members."))} onRetry={() => players.refetch()} retrying={players.isFetching} /> : !placed ? <Spinner page /> : (
          TIER_LABELS.map((label, t) => {
            const inTier = ordered.filter((x) => x.tier === t + 1)
            return (
              <section key={label} className="space-y-1.5" aria-label={L(`${label} 칸`, `Tier ${label}`)}>
                <button
                  onClick={() => setOpen((o) => (o ?? []).map((v, i) => (i === t ? !v : v)))}
                  aria-expanded={!!open?.[t]} aria-label={L(`${label} 칸 ${open?.[t] ? '접기' : '펼치기'}`, `${open?.[t] ? 'Hide' : 'Show'} tier ${label}`)}
                  className="flex min-h-11 w-full items-center gap-2 px-1 pt-2 text-left"
                >
                  <span className="font-display text-lg font-bold text-ink">{label}</span>
                  <span className="font-display text-sm text-muted">{L(`${inTier.length}명`, people(inTier.length))}</span>
                  {!open?.[t] && <span className="min-w-0 flex-1 truncate text-xs text-muted">{inTier.map((x) => x.player.display_name).join(', ')}</span>}
                  <span className="ml-auto shrink-0 text-xs font-semibold text-ink-2">{open?.[t] ? L('접기 ▲', 'Hide ▲') : L('펼치기 ▼', 'Show ▼')}</span>
                </button>
                {open?.[t] && inTier.length === 0 && <p className="rounded-xl border border-dashed border-line px-3 py-2 text-xs text-faint">{L('비어 있어요', 'Empty')}</p>}
                {open?.[t] && inTier.map(({ player: p, tier }) => (
                  <Card key={p.id} className="flex items-center gap-2 py-2">
                    <Avatar name={p.display_name} src={p.profile_image_url} size="sm" />
                    <span className="min-w-0 flex-1 truncate font-semibold text-ink">{p.display_name}</span>
                    {p.kind === 'GUEST' && <Badge>{L('게스트', 'Guest')}</Badge>}
                    <GradeDot grade={p.skill_grade} />
                    {p.kind === 'GUEST' && <button onClick={() => exclude(p)} aria-label={L(`${p.display_name} 칸에서 빼기`, `Remove ${p.display_name} from the tiers`)} className="min-h-11 shrink-0 px-1 text-[11px] font-semibold text-muted">{L('빼기', 'Remove')}</button>}
                    <button onClick={() => shift(p.id, -1)} disabled={tier === 1} aria-label={L(`${p.display_name} 위 칸으로`, `Move ${p.display_name} up a tier`)} className="size-11 shrink-0 rounded-lg bg-sunken font-bold disabled:opacity-30">↑</button>
                    <button onClick={() => shift(p.id, 1)} disabled={tier === 5} aria-label={L(`${p.display_name} 아래 칸으로`, `Move ${p.display_name} down a tier`)} className="size-11 shrink-0 rounded-lg bg-sunken font-bold disabled:opacity-30">↓</button>
                  </Card>
                ))}
              </section>
            )
          })
        )}
        {placed && unranked.length > 0 && (
          <section className="space-y-1.5">
            <p className="px-1 pt-2 text-sm font-bold text-ink">{L('아직 칸 없음', 'No tier yet')} {unranked.length}</p>
            <p className="px-1 text-xs text-muted">{L('지난 정렬 뒤에 들어온 사람이에요. 넣으면 지금 등급의 칸으로 들어가니 맞는 칸으로 옮겨 주세요. 넣지 않으면 설문 결과만으로 실력이 정해져요.', "These people joined after the last ranking. Adding them puts them in the tier that matches their current grade, so move them to the right tier. If you don't add them, their skill is set from the survey alone.")}</p>
            {unranked.map((p) => (
              <Card key={p.id} className="flex items-center gap-2 border-dashed py-2">
                <Avatar name={p.display_name} src={p.profile_image_url} size="sm" />
                <span className="min-w-0 flex-1 truncate font-semibold text-ink">{p.display_name}</span>
                {p.kind === 'GUEST' && <Badge>{L('게스트', 'Guest')}</Badge>}
                <GradeDot grade={p.skill_grade} />
                <Button variant="secondary" className="shrink-0 px-3 text-xs" onClick={() => include(p)}>{L('칸에 넣기', 'Add to tiers')}</Button>
              </Card>
            ))}
          </section>
        )}
        {placed && spare.length > 0 && (
          <section className="space-y-1.5">
            <p className="px-1 pt-2 text-sm font-bold text-ink">{L('단골 게스트', 'Regular guests')} {spare.length}</p>
            <p className="px-1 text-xs text-muted">{L('두 번 이상 온 게스트예요(많이 온 순). 넣으면 등급 대신 이 칸으로 실력이 정해져요. 넣지 않으면 지금처럼 등급으로 계산해요.', "Guests who have come twice or more (most visits first). If you add them, their skill is set by the tier instead of their grade. If you don't, their grade is used as it is now.")}</p>
            {spare.map((p) => (
              <Card key={p.id} className="flex items-center gap-2 border-dashed py-2">
                <Avatar name={p.display_name} src={p.profile_image_url} size="sm" />
                <span className="min-w-0 flex-1 truncate font-semibold text-ink">{p.display_name}</span>
                <Badge>{L('게스트', 'Guest')}</Badge>
                <GradeDot grade={p.skill_grade} />
                <Button variant="secondary" className="shrink-0 px-3 text-xs" onClick={() => include(p)}>{L('칸에 넣기', 'Add to tiers')}</Button>
              </Card>
            ))}
          </section>
        )}
      </Content>
      <BottomAction>
        {placed && placed.length >= 2 && usedTiers < 2 && <p className="mb-2 text-center text-xs text-muted">{L('두 칸 이상에 나눠 주세요. 모두 한 칸이면 실력 차이를 알 수 없어요.', "Use at least two tiers. With everyone in one tier, there's no way to tell skill apart.")}</p>}
        <Button full loading={save.isPending} disabled={!placed || usedTiers < 2} onClick={() => save.mutate()}>
          {L('이 칸으로 저장', 'Save these tiers')}
        </Button>
      </BottomAction>
    </Screen>
  )
}
