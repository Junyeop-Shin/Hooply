/**
 * 매니저용 선수 실력 지표 화면 (S-08 → 지표 보기) + S-17 기록 조각(MarginTrend · QuarterList 는 프로필에서도 재사용).
 * 설문 사전값 · 매니저 정렬 순위 · 코트 마진(잔차) 이력 · 피어 투표 지목 수를 한 화면에서 보여 "왜 이 등급인가"를 설명한다.
 * 실력 수치는 매니저/ADMIN 에게만 내려온다 (13.1절 Q3). 원시 마진은 실력이 아니라 결과다 (9.1절) — 그렇게 표기한다.
 */
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { peerApi } from '../api/peer'
import { errorMessage } from '../api/client'
import { TIER_LABELS, localISODate } from '../api/types'
import { fmtDay } from '../lib/format'
import { L, count, people } from '../lib/i18n'
import { Avatar, Badge, Card, GradeDot, LoadError, SectionTitle, Spinner } from '../components/ui'
import { MarginTrend, Paged, QuarterList } from '../components/stats'
import { Content, Screen, TopBar } from '../components/layout'

const SOURCE_LABEL: Record<string, string> = {
  SURVEY: L('가입 설문', 'Sign-up survey'), MANAGER_SORT: L('매니저가 나눈 칸', "Manager's tier"), RESIDUAL: L('경기 기록', 'Game record'), PEER_VOTE: L('경기 후 투표', 'Post-game vote'),
  MANAGER_ADJUST: L('매니저가 직접 조정', 'Adjusted by a manager'), ADMIN_ADJUST: L('관리자가 직접 조정', 'Adjusted by an admin'), MERGE: L('게스트 기록 합침', 'Guest records merged'),
}
const PRIOR_LABEL: Record<string, string> = { SURVEY: L('설문으로 정함', 'From the survey'), MANAGER: L('매니저가 정함', 'Set by a manager'), DEFAULT: L('팀 평균 (아직 정보 없음)', 'Team average (no data yet)') }
// 영어 라벨은 좁은 칸(w-9)에 들어가게 짧은 낱말로 — docs/12 4-1 의 슛 · 드리블 · 패스와 같은 말
const AXIS_LABEL: Record<string, string> = { shooting: L('슛', 'Shot'), ball_handling: L('드리블', 'Dribble'), passing: L('패스', 'Pass'), defense: L('수비', 'Defense'), rebound_post: L('골밑', 'Inside'), stamina: L('체력', 'Stamina') }
const AXIS_LEVEL: Record<'HIGH' | 'MID' | 'LOW', string> = { HIGH: L('팀 상위', 'Top'), MID: L('팀 중간', 'Middle'), LOW: L('팀 하위', 'Bottom') }
/** 시각 → "9/20" (이 기기 시간대). 영어는 "Sep 20" */
const mmdd = (iso: string) => { const d = new Date(iso); return L(`${d.getMonth() + 1}/${d.getDate()}`, fmtDay(localISODate(d))) }

export function PlayerDetailPage() {
  const { teamId, playerId } = useParams()
  const pid = Number(playerId)
  const q = useQuery({ queryKey: ['stats', pid], queryFn: () => peerApi.stats(pid), retry: false })
  if (q.isLoading) return <Screen><TopBar title={L('실력 자세히 보기', 'Skill details')} back={`/teams/${teamId}/members`} /><Spinner page /></Screen>
  if (!q.data) return <Screen><TopBar title={L('실력 자세히 보기', 'Skill details')} back={`/teams/${teamId}/members`} /><Content><LoadError message={errorMessage(q.error, L('실력 정보를 불러오지 못했어요.', "Couldn't load skill details."))} onRetry={() => q.refetch()} retrying={q.isFetching} /></Content></Screen>
  const s = q.data
  const p = s.player
  const signed = (v: string | number | null | undefined) => (v === null || v === undefined ? '—' : `${Number(v) > 0 ? '+' : ''}${Number(v).toFixed(1)}`)
  const conf = s.skill_confidence === null ? 0 : Number(s.skill_confidence)
  const wins = s.margin_trend.reduce((a, m) => a + m.wins, 0)

  return (
    <Screen>
      <TopBar tone="navy" title={L('실력 자세히 보기', 'Skill details')} back={`/teams/${teamId}/members`} />
      <div className="bg-bar px-4 pb-4 text-bar-ink">
        <div className="flex items-center gap-3">
          <Avatar name={p.display_name} src={p.profile_image_url} size="lg" />
          <div className="min-w-0 flex-1">
            <p className="text-lg font-bold">{p.display_name} {p.kind === 'GUEST' && <Badge>{L('게스트', 'Guest')}</Badge>}</p>
            <p className="text-xs text-bar-sub">{p.playable_positions.length ? p.playable_positions.join(' · ') : L('포지션 미입력', 'No position set')}{L(` · 참석 ${s.events_attended}회 · 출전 ${s.quarters_played}쿼터`, ` · attended ${count(s.events_attended, 'time')} · played ${count(s.quarters_played, 'quarter')}`)}</p>
          </div>
          <GradeDot grade={s.skill_grade} />
        </div>
      </div>
      <Content>
        {/* 종합 */}
        <Card>
          <div className="flex items-baseline justify-between">
            <p className="text-sm font-bold text-ink">{L('실력 점수', 'Skill score')}</p>
            <p className="font-display text-4xl font-bold leading-none text-ink">{signed(s.skill_overall ?? s.prior_overall)}<span className="ml-1 font-sans text-xs font-normal text-muted">{L('점', 'points')}</span></p>
          </div>
          <p className="mt-1 text-xs text-muted">{L('이 선수가 뛰면 팀이 쿼터당 이만큼 유리해요. 0점이 팀 평균이에요.', 'How many points per quarter a squad gains when this player is on the court. 0 is the team average.')}</p>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-lg bg-surface-2 py-2"><p className="text-[11px] text-muted">{L('시작 점수', 'Starting score')}</p><p className="font-display text-lg font-bold text-ink">{signed(s.prior_overall)}</p><p className="text-[11px] text-faint">{s.prior_source ? PRIOR_LABEL[s.prior_source] ?? s.prior_source : '—'}</p></div>
            <div className="rounded-lg bg-surface-2 py-2"><p className="text-[11px] text-muted">{L('경기 반영 후', 'After games')}</p><p className="font-display text-lg font-bold text-ink">{signed(s.skill_overall)}</p><p className="text-[11px] text-faint">{s.skill_overall === null ? L('아직 반영 전', 'Not applied yet') : L(`시작보다 ${signed(Number(s.skill_overall) - Number(s.prior_overall ?? 0))}`, `${signed(Number(s.skill_overall) - Number(s.prior_overall ?? 0))} from start`)}</p></div>
            <div className="rounded-lg bg-surface-2 py-2"><p className="text-[11px] text-muted">{L('신뢰도', 'Confidence')}</p><p className="font-display text-lg font-bold text-ink">{Math.round(conf * 100)}%</p><p className="text-[11px] text-faint">{conf < 0.3 ? L('아직 부족', 'Not enough yet') : conf < 0.6 ? L('보통', 'Moderate') : L('충분', 'Enough')}</p></div>
          </div>
        </Card>

        {/* 근거 3가지 */}
        <section>
          <SectionTitle>{L('이 점수가 나온 이유', 'Where this score comes from')}</SectionTitle>
          <div className="space-y-2">
            <Card className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{L('가입 설문', 'Sign-up survey')}</p>
                <p className="text-xs text-muted">{s.prior_source === 'SURVEY' ? L('구력 · 슛 거리 · 드리블 · 수비 이해도와 이 팀에서 본인이 고른 실력 위치를 합쳐 정했어요', 'Set from years played, shooting range, dribbling and defensive awareness, combined with the skill level they picked for this team') : s.prior_source === 'MANAGER' ? L('데려온 사람이 고른 실력 단계를 팀 안 순위로 바꿔 정했어요', 'Set by turning the skill level picked by the person who brought them into a standing within the team') : L('설문 응답이 없어 팀 평균에서 시작했어요', 'No survey answers, so it started from the team average')}</p>
              </div>
              <span className="font-display text-lg font-bold text-ink">{signed(s.prior_overall)}</span>
            </Card>
            <Card className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{L('매니저가 나눈 칸', "Manager's tier")}</p>
                <p className="text-xs text-muted">{s.manager_rank ? L(`${s.manager_rank.total}명을 다섯 칸에 나눈 중 ${TIER_LABELS[s.manager_rank.tier - 1]} 칸 (A가 가장 잘함) · 설문과 반반으로 섞어 시작 점수를 정해요`, `Tier ${TIER_LABELS[s.manager_rank.tier - 1]} of five, with ${people(s.manager_rank.total)} sorted (A is the strongest) · mixed half and half with the survey to set the starting score`) : L('아직 칸에 들어가지 않았어요 (설문만 반영)', 'Not in a tier yet (survey only)')}</p>
              </div>
              {s.manager_rank && <span className="shrink-0 text-lg font-bold text-ink">{TIER_LABELS[s.manager_rank.tier - 1]}</span>}
            </Card>
            <Card className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{L('경기 기록', 'Game record')}</p>
                <p className="text-xs text-muted">{s.quarters_played === 0 ? L('출전 기록이 없어요', 'No quarters played yet') : L(`출전 ${s.quarters_played}쿼터 · 이긴 쿼터 ${wins}개 · 예상 대비 점수를 쌓아 반영해요 (처음 두 일정은 빼요)`, `Played ${count(s.quarters_played, 'quarter')} · quarters won ${wins} · adds up points vs expected (the first two events are left out)`)}</p>
              </div>
              <span className="shrink-0 text-right"><span className="block text-[11px] text-faint">{L('예상 대비 점수 합계', 'Total vs expected')}</span><span className={`font-display text-lg font-bold ${Number(s.cumulative_residual ?? 0) < 0 ? 'text-danger-ink' : 'text-ink'}`}>{signed(s.cumulative_residual)}</span></span>
            </Card>
            <Card className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{L('경기 후 투표', 'Post-game vote')}</p>
                <p className="text-xs text-muted">{L(`"다음에 같이 뛰고 싶은 사람"으로 지목 ${s.play_again_received ?? 0}회 · 상호 지목 ${s.play_again_mutual ?? 0}쌍. 실력 점수에는 넣지 않고, 친화도 우선으로 팀을 나눌 때만 써요.`, `Picked under "Who you'd like to play with next time" ${count(s.play_again_received ?? 0, 'time')} · ${count(s.play_again_mutual ?? 0, 'mutual pick')}. Not part of the skill score; only used when squads are split with Chemistry first.`)}</p>
              </div>
            </Card>
          </div>
        </section>

        {Object.keys(s.skill_axes).length > 0 && (
          <section>
            <SectionTitle>{L('세부 능력 · 팀 내 위치 (설문 기준)', 'Skills · standing in the team (survey)')}</SectionTitle>
            <Card className="space-y-2">
              {Object.keys(s.skill_axes).map((k) => {
                const r = s.skill_axes_rank?.[k]
                const pct = r?.percentile ?? null
                const tone = r?.level === 'HIGH' ? 'bg-brand' : r?.level === 'LOW' ? 'bg-faint' : 'bg-inverse'
                return (
                  <div key={k} className="flex items-center gap-3">
                    <span className="w-9 shrink-0 text-xs font-semibold text-ink">{AXIS_LABEL[k] ?? k}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-sunken">
                      {pct !== null && <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.max(pct, 4)}%` }} />}
                    </div>
                    <span className={`w-16 shrink-0 text-right text-[11px] font-semibold ${r?.level === 'HIGH' ? 'text-brand-ink' : 'text-muted'}`}>
                      {r?.level ? AXIS_LEVEL[r.level] : L('정보 없음', 'No data')}
                    </span>
                  </div>
                )
              })}
              <p className="pt-1 text-[11px] text-muted">
                {Object.values(s.skill_axes_rank ?? {}).some((r) => r.level)
                  ? L(`같은 팀 ${Object.values(s.skill_axes_rank)[0]?.sample ?? 0}명의 설문과 비교한 위치예요. 막대가 길수록 팀에서 앞쪽이에요.`, `Standing compared with the survey answers of ${people(Object.values(s.skill_axes_rank)[0]?.sample ?? 0)} on the team. A longer bar means higher up in the team.`)
                  : L('설문에 답한 팀원이 4명 이상이면 팀 내 위치가 보여요.', 'Standing in the team shows once 4 or more members have answered the survey.')}
              </p>
            </Card>
          </section>
        )}

        <section>
          <SectionTitle>{L('일정별 점수 차', 'Point difference by event')}</SectionTitle>
          <MarginTrend points={s.margin_trend} />
        </section>
        <section>
          <SectionTitle>{L('최근 쿼터', 'Recent quarters')}</SectionTitle>
          <QuarterList records={s.recent_quarters} />
        </section>

        {s.history.length > 0 && (
          <section>
            <SectionTitle>{L('점수가 바뀐 기록', 'Score history')}</SectionTitle>
            <Paged items={s.history} render={(h, i) => (
                <div key={i} className="flex items-center gap-3 px-4 py-2.5 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink">{SOURCE_LABEL[h.source] ?? h.source}</p>
                    <p className="truncate text-muted">{h.reason ?? ''} · {mmdd(h.created_at)}</p>
                  </div>
                  <span className="text-muted">{signed(h.before_value)} → <b className={Number(h.delta ?? 0) < 0 ? 'text-danger-ink' : 'text-ink'}>{signed(h.after_value)}</b></span>
                </div>
              )} />
          </section>
        )}
      </Content>
    </Screen>
  )
}
