/**
 * 팀 리더보드 — 참석률 · 출전 쿼터 (전원) / 예상 대비 점수 (매니저). 팀 화면 팀원 탭에서 진입.
 * 실력 수치를 순위로 공개하는 것은 갈등을 부르므로(9.2절 표시 정책) 플레이어에게는 참여 지표만 보여준다.
 *
 * 기간은 전체 또는 한 달을 고른다. 고를 수 있는 달은 서버가 알려 주는 "기록이 있는 달" 뿐이라
 * 빈 달을 골라 놓고 아무것도 안 나오는 상황이 생기지 않는다.
 */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { teamsApi } from '../api/teams'
import type { LeaderboardMetric } from '../api/types'
import { Avatar, Card, GradeDot, LoadError, Spinner } from '../components/ui'
import { Content, Screen, TopBar } from '../components/layout'
import { CourtLines } from '../components/court-lines'
import { fmtMonth } from '../lib/format'
import { L, isEn } from '../lib/i18n'

const LABEL: Record<LeaderboardMetric, string> = { attendance: L('참석률', 'Attendance rate'), quarters: L('출전 쿼터', 'Quarters played'), residual: L('예상 대비 점수', 'Points vs expected') }
const HELP: Record<LeaderboardMetric, string> = {
  attendance: L('지난 일정 중 참석한 비율이에요. 가입 전 일정은 빼요.', "The share of past events attended. Events before joining the team don't count."),
  quarters: L('기록된 쿼터에 출전한 횟수예요.', 'The number of recorded quarters played.'),
  residual: L('예상 대비 점수(예상한 점수 차보다 더 내거나 덜 낸 만큼)를 쌓은 값이에요. 매니저에게만 보여요.', 'The running total of points vs expected (how far above or below the expected point difference). Only managers can see it.'),
}

export function LeaderboardPage() {
  const { teamId } = useParams()
  const id = Number(teamId)
  const team = useQuery({ queryKey: ['team', id], queryFn: () => teamsApi.get(id) })
  const isManager = team.data?.my_role === 'MANAGER'
  const [metric, setMetric] = useState<LeaderboardMetric>('attendance')
  const [period, setPeriod] = useState<string>('')
  // 일정에서 나오는 목록이라 'events' 아래에 둔다 — 일정을 만들거나 취소하면 함께 갱신된다
  const periods = useQuery({ queryKey: ['events', 'team', id, 'periods'], queryFn: () => teamsApi.leaderboardPeriods(id) })
  const q = useQuery({ queryKey: ['team', id, 'leaderboard', metric, period], queryFn: () => teamsApi.leaderboard(id, metric, period || undefined) })
  const metrics: LeaderboardMetric[] = isManager ? ['attendance', 'quarters', 'residual'] : ['attendance', 'quarters']
  const months = periods.data?.items ?? []
  const fmt = (v: number) => (metric === 'attendance' ? `${Math.round(v * 100)}%` : metric === 'quarters' ? `${v}` : `${v > 0 ? '+' : ''}${v.toFixed(1)}`)
  const myId = team.data?.my_player_id ?? null
  const mine = q.data?.items.find((e) => e.player.id === myId)

  return (
    <Screen>
      <TopBar tone="navy" title={L('리더보드', 'Leaderboard')} back={`/teams/${id}`} />
      {/* 머리(히어로) — 고른 지표 · 기간에서 내 순위를 숫자체로 크게 (docs/11 규칙 2 · 3) */}
      <div className="relative overflow-hidden bg-bar px-4 pb-4 text-bar-ink">
        <CourtLines className="-right-16 -top-10 w-56" />
        <div className="relative flex items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-bar-sub">{L('내 순위', 'My rank')} · {LABEL[metric]} · {period ? fmtMonth(period) : L('전체', 'All time')}</p>
            {mine ? (
              <p className="flex items-baseline gap-1 text-sm text-bar-sub">{isEn ? <><span className="font-display text-[44px] font-bold leading-none text-bar-ink">{mine.rank}</span><span className="ml-1">of {q.data!.items.length}</span></> : <><span className="font-display text-[44px] font-bold leading-none text-bar-ink">{mine.rank}</span>위 <span className="ml-1">/ {q.data!.items.length}명</span></>}</p>
            ) : (
              <p className="mt-1 text-sm font-semibold">{q.isLoading ? '…' : L('아직 순위가 없어요', 'No rank yet')}</p>
            )}
          </div>
          {mine && <p className="pb-1 font-display text-3xl font-bold leading-none text-bar-accent">{fmt(Number(mine.value))}</p>}
        </div>
      </div>
      <div role="tablist" className="grid border-b border-line bg-surface" style={{ gridTemplateColumns: `repeat(${metrics.length}, 1fr)` }}>
        {metrics.map((m) => (
          <button key={m} role="tab" aria-selected={metric === m} onClick={() => setMetric(m)} className={`min-h-11 text-sm font-semibold ${metric === m ? 'border-b-2 border-court-500 text-brand-ink' : 'text-muted'}`}>{LABEL[m]}</button>
        ))}
      </div>
      <Content>
        <div className="flex items-center gap-2 px-1">
          <label htmlFor="period" className="text-xs font-semibold text-muted">{L('기간', 'Period')}</label>
          <select
            id="period" value={period} onChange={(e) => setPeriod(e.target.value)}
            disabled={periods.isLoading}
            className="min-h-11 flex-1 rounded-xl border border-line-field bg-surface px-3 text-base font-semibold text-ink"
          >
            <option value="">{L('전체', 'All time')}</option>
            {months.map((p) => <option key={p} value={p}>{fmtMonth(p)}</option>)}
          </select>
        </div>
        {!periods.isLoading && months.length === 0 && <p className="px-1 text-xs text-muted">{L('지난 일정이 생기면 달을 고를 수 있어요.', 'You can pick a month once there are past events.')}</p>}
        <p className="px-1 text-xs text-muted">{HELP[metric]}</p>
        {q.isLoading ? <Spinner /> : q.isError ? <LoadError message={L('순위를 불러오지 못했어요.', "Couldn't load the rankings.")} onRetry={() => q.refetch()} retrying={q.isFetching} /> : (
          <Card className="divide-y divide-line p-0">
            {q.data!.items.map((e) => {
              const v = Number(e.value)
              const me = e.player.id === myId
              return (
                <div key={e.player.id} className={`flex items-center gap-3 px-4 py-2.5 ${me ? 'bg-brand-soft' : ''}`}>
                  <span className={`w-7 text-center font-display text-xl font-bold ${e.rank <= 3 ? 'text-brand-ink' : 'text-faint'}`}>{e.rank}</span>
                  <Avatar name={e.player.display_name} src={e.player.profile_image_url} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{e.player.display_name}{me && <span className="ml-1 text-xs font-bold text-brand-ink">{L('나', 'You')}</span>}</p>
                    <p className="text-[11px] text-muted">{e.detail}</p>
                  </div>
                  {isManager && metric === 'residual' && <GradeDot grade={e.player.skill_grade} />}
                  <span className={`font-display text-lg font-bold ${metric === 'residual' ? (v > 0 ? 'text-ok-ink' : v < 0 ? 'text-danger-ink' : 'text-muted') : 'text-ink'}`}>{fmt(v)}</span>
                </div>
              )
            })}
            {q.data!.items.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted">{L('지난 일정이 생기면 순위가 보여요.', 'Rankings show up once there are past events.')}</p>}
          </Card>
        )}
      </Content>
    </Screen>
  )
}
