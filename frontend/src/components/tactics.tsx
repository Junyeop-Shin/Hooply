/**
 * 팀 화면 "전술" 탭 (S-28) 과 확정된 일정 화면의 추천 전술 카드 (docs/07 FR-45 · FR-46).
 *
 * 전술 탭 (v1.7): 일정 추천은 없고 전술 목록만 — 맨 위 "별표 전술"(매니저가 별표, FR-61) → 우리 팀 전술(팀원 누구나
 *   "새 전술 만들기", FR-57) → 전술 목록(수비 유형 고르기 칩: 전체 · 맨투맨 · 지역) → 인바운드. 별표한 전술은 원래 묶음에서 빠지고 맨 위로 올라간다. 누르면 전술판으로.
 * 일정 화면 추천(EventTactics): 확정 배정이 있으면 팀마다 적합도 기준(서버 `fit_min`)을 넘은 전술 중 상위 3개를 자동으로
 *   보여 준다. 카드는 모두 접힌 채로 시작한다. 자리마다 가장 잘 맞는 사람과 예비, 자리별 점수·속성은 매니저에게만.
 *   팀마다 "AI 코치" 한 줄과, 카드 안에 AI 가 쓴 이유 · 핵심 자리 · 주의할 점 (체인 C, FR-52). 실패하면 규칙 정보만.
 */
import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { ApiError, errorMessage } from '../api/client'
import { tacticStarsApi, tacticsApi, teamPlaysApi } from '../api/tactics'
import type { AiTacticItem, EventView, Play, PlayLineup, SlotLineup, SquadRecommendation, TacticRole } from '../api/types'
import { DEFENSE_LABEL, ROLE_COL, ROLE_LABEL } from '../lib/tactics'
import { Thinking, TypedSections } from './ai-cards'
import { FirstTimeTip } from './tutorial'
import { shownSquadName, squadStyle } from '../lib/squads'
import { fmtDay } from '../lib/format'
import { L, people } from '../lib/i18n'
import { Badge, Button, LoadError, SectionTitle, Spinner } from './ui'

export const CIRCLED = ['①', '②', '③', '④', '⑤']
/** 역할 이름 한 줄 풀이 — 역할 이름 옆 · 아래에 작게 붙인다 */
export const ROLE_HINT: Record<TacticRole, string> = {
  ball_handler: L('공을 몰고 와서 공격을 시작해요', 'Brings the ball up and starts the offense'),
  screener_roll: L('스크린을 건 뒤 골밑으로 들어가요', 'Sets a screen, then rolls to the rim'),
  screener_pop: L('스크린을 건 뒤 바깥으로 빠져 슛을 노려요', 'Sets a screen, then pops out for a shot'),
  shooter: L('바깥에서 공을 받아 바로 던져요', 'Catches the ball outside and shoots right away'),
  cutter: L('공 없이 골밑으로 파고들어요', 'Cuts to the rim without the ball'),
  post: L('골밑에서 수비를 등지고 공을 받아요', 'Takes the ball near the rim with their back to the defender'),
  spacer: L('바깥에 서서 수비를 벌려 줘요', 'Stays outside to spread the defense'),
}
const mmdd = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`
/** play_key → 전술판 주소의 키 ("preset:high_pnr" → "high_pnr", "team:12" → "team_12") */
export const keyOf = (playKey: string) => playKey.replace(/^preset:/, '').replace(/^team:/, 'team_')
/** 전술판 주소의 키 → play_key */
const playKeyOf = (key: string) => (key.startsWith('team_') ? `team:${key.slice(5)}` : `preset:${key}`)
export const boardPath = (playKey: string, eventId: number, squadNo: number, zone = false) =>
  `/tactics/${keyOf(playKey)}?event=${eventId}&squad=${squadNo}${zone ? '&zone=1' : ''}`

/** AI 전술 추천 설명 (체인 C) — 한 팀. 추천이 있을 때만 부른다 */
export function useAiTactics(eventId: number, squadNo: number, zone: boolean, enabled: boolean) {
  return useQuery({
    queryKey: ['ai', 'tactics', eventId, squadNo, zone],
    queryFn: () => tacticsApi.aiRecommend(eventId, squadNo, zone),
    enabled, staleTime: Infinity, retry: false,
  })
}

/** 그날 추천. 참석하지 않은 팀원은 403 — 조용히 숨긴다 */
export function useRecommendation(eventId: number | null, zone: boolean) {
  return useQuery({
    queryKey: ['tactics', 'recommend', eventId, zone],
    queryFn: () => tacticsApi.recommend(eventId!, zone),
    enabled: eventId !== null,
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  })
}

export function TacticsTab({ teamId }: { teamId: number }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const presets = useQuery({ queryKey: ['tactics', 'presets'], queryFn: tacticsApi.presets, staleTime: Infinity })
  const own = useQuery({ queryKey: ['tactics', 'team-plays', teamId], queryFn: () => teamPlaysApi.list(teamId) })
  const stars = useQuery({ queryKey: ['tactics', 'stars', teamId], queryFn: () => tacticStarsApi.list(teamId) })
  const star = useMutation({
    mutationFn: ({ key, on }: { key: string; on: boolean }) => tacticStarsApi.set(teamId, playKeyOf(key), on),
    onSuccess: (v) => qc.setQueryData(['tactics', 'stars', teamId], v),
    meta: { inlineError: true },
  })
  const starred = stars.data?.play_keys.map(keyOf) ?? [] // 전술판 주소 키, 별표한 순서
  const canStar = !!stars.data?.can_edit
  const open = (k: string) => nav(`/tactics/${k}?team=${teamId}`) // team 은 댓글용
  const all: Play[] = [...(own.data?.items.map((v) => v.play) ?? []), ...(presets.data?.items ?? [])]
  const rest = (items: Play[]) => items.filter((p) => !starred.includes(p.key))
  const top = starred.map((k) => all.find((p) => p.key === k)).filter((p): p is Play => !!p)
  const row = { starred, canStar, onStar: (key: string, on: boolean) => star.mutate({ key, on }), onOpen: open }
  // 전술 목록의 수비 유형 고르기 (U-F) — 프리셋 20개가 한 줄로 이어져 길었다. "모든 수비" 전술은 어느 쪽을 골라도 보인다
  const [defense, setDefense] = useState<DefenseFilter>('all')
  const halfCourt = presets.data && rest(presets.data.items.filter((p) => p.situation === 'half_court'))
  const shown = halfCourt?.filter((p) => defense === 'all' || p.defense === 'any' || p.defense === defense)

  return (
    <div className="space-y-5">
      <FirstTimeTip id="tactics" />
      {top.length > 0 && (
        <section>
          <SectionTitle>{L('별표 전술', 'Starred plays')}</SectionTitle>
          <PresetList items={top} {...row} />
        </section>
      )}

      <section>
        <SectionTitle action={<Link to={`/teams/${teamId}/plays/new`} className="-my-2 flex min-h-11 items-center text-sm font-semibold text-brand-ink">{L('+ 새 전술 만들기', '+ Create a play')}</Link>}>{L('우리 팀 전술', "Your team's plays")}</SectionTitle>
        {own.isLoading ? <Spinner /> : own.isError && !own.data ? <LoadError message={L('우리 팀 전술을 불러오지 못했어요.', "Couldn't load your team's plays.")} onRetry={() => own.refetch()} retrying={own.isFetching} /> : own.data?.items.length ? (
          rest(own.data.items.map((v) => v.play)).length ? <PresetList items={rest(own.data.items.map((v) => v.play))} {...row} /> : <p className="px-1 text-sm text-muted">{L('모두 별표 전술에 있어요.', "They're all under Starred plays.")}</p>
        ) : (
          <p className="px-1 text-sm text-muted">{L('코트 위에 다섯 명의 움직임을 그려 우리 팀만의 전술을 만들 수 있어요. 역할은 움직임에 따라 자동으로 정해지고, AI가 자리마다 할 일을 풀어 줘요.', "Draw five players' movements on the court to make a play of your own. Roles are set automatically from the movements, and AI explains what each spot does.")}</p>
        )}
      </section>

      <PresetGroup title={L('전술 목록', 'Play library')} items={shown} loading={presets.isLoading} row={row}
        error={presets.isError && !presets.data ? <LoadError message={L('전술 목록을 불러오지 못했어요.', "Couldn't load the play library.")} onRetry={() => presets.refetch()} retrying={presets.isFetching} /> : undefined}
        // 고르기 칩은 목록이 있을 때만. 고른 수비에 맞는 전술이 없어도(모두 별표로 올라간 경우) 칩은 남겨 다시 고를 수 있게 한다
        action={halfCourt?.length ? <DefenseChips value={defense} onChange={setDefense} /> : undefined}
        emptyText={halfCourt?.length ? L('고른 수비에 맞는 전술이 여기에는 없어요.', 'No plays here match the defense you picked.') : undefined}
      />
      <PresetGroup
        title={L('인바운드', 'Inbound')} desc={L('골밑 베이스라인에서 공을 넣을 때 쓰는 전술이에요. 오늘 추천에는 들어가지 않아요.', "Plays for inbounding from the baseline under the basket. They aren't part of today's recommendations.")}
        items={presets.data && rest(presets.data.items.filter((p) => p.situation === 'inbound'))} loading={presets.isLoading} row={row}
      />
      {star.isError && <p className="px-1 text-xs text-danger-ink">{errorMessage(star.error, L('별표를 바꾸지 못했어요.', "Couldn't change the star."))}</p>}
    </div>
  )
}

type RowProps = { starred: string[]; canStar: boolean; onStar: (key: string, on: boolean) => void; onOpen: (key: string) => void }

type DefenseFilter = 'all' | 'man' | 'zone'
const DEFENSE_FILTERS: [DefenseFilter, string][] = [['all', L('전체', 'All')], ['man', L('맨투맨', 'Man-to-man')], ['zone', L('지역', 'Zone')]]

/** 수비 유형 고르기 칩 — 팀원 관리의 정렬 칩과 같은 모양 (보이는 칩은 작게, 누르는 칸은 44px) */
function DefenseChips({ value, onChange }: { value: DefenseFilter; onChange: (v: DefenseFilter) => void }) {
  return (
    <div className="-my-2 flex" role="group" aria-label={L('수비 유형 고르기', 'Filter by defense')}>
      {DEFENSE_FILTERS.map(([k, label]) => (
        <button key={k} type="button" onClick={() => onChange(k)} aria-pressed={value === k} className="flex min-h-11 items-center px-0.5">
          <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${value === k ? 'bg-inverse text-on-inverse' : 'bg-sunken text-muted'}`}>{label}</span>
        </button>
      ))}
    </div>
  )
}

/** `action` 은 제목 오른쪽(고르기 칩). `emptyText` 를 주면 보여 줄 전술이 없어도 묶음을 숨기지 않고 그 문구를 보인다 — 칩으로 거른 결과가 비었을 때 */
function PresetGroup({ title, desc, items, loading, row, error, action, emptyText }: { title: string; desc?: string; items?: Play[]; loading: boolean; row: RowProps; error?: ReactNode; action?: ReactNode; emptyText?: string }) {
  if (error) return <section><SectionTitle>{title}</SectionTitle>{error}</section>
  if (!loading && !items?.length && !emptyText) return null
  return (
    <section>
      <SectionTitle action={action}>{title}</SectionTitle>
      {desc && <p className="-mt-1 mb-2 px-1 text-[11px] text-muted">{desc}</p>}
      {loading ? <Spinner /> : items?.length ? <PresetList items={items} {...row} /> : <p className="px-1 text-sm text-muted">{emptyText}</p>}
    </section>
  )
}

/** 전술 카드 목록. 매니저는 오른쪽 별을 눌러 별표를 달고 뗀다 (팀원에게는 별표한 것만 별이 보인다) */
function PresetList({ items, starred, canStar, onStar, onOpen }: { items: Play[] } & RowProps) {
  return (
    <div className="space-y-2">
      {items.map((p) => {
        const on = starred.includes(p.key)
        return (
          <div key={p.key} className="flex items-stretch rounded-2xl border border-line bg-surface shadow-[0_1px_2px_rgba(20,33,61,0.04)]">
            <button type="button" onClick={() => onOpen(p.key)} aria-label={L(`${p.name} 전술판 보기`, `View the play board for ${p.name}`)} className="min-w-0 flex-1 space-y-1 rounded-2xl px-4 py-3 text-left active:bg-surface-2">
              <span className="flex items-center gap-2">
                <span className="font-semibold text-ink">{p.name}</span>
                {p.situation === 'half_court' && <Badge tone={p.defense === 'zone' ? 'navy' : 'neutral'}>{DEFENSE_LABEL[p.defense]}</Badge>}
              </span>
              <span className="block text-xs text-muted">{p.summary}</span>
            </button>
            {canStar ? (
              <button
                type="button" onClick={() => onStar(p.key, !on)} aria-pressed={on} aria-label={L(`${p.name} 별표${on ? ' 떼기' : ' 달기'}`, `${on ? 'Unstar' : 'Star'} ${p.name}`)}
                className={`flex min-h-11 w-12 shrink-0 items-center justify-center text-xl ${on ? 'text-court-500' : 'text-faint'}`}
              >
                {on ? '★' : '☆'}
              </button>
            ) : on ? (
              <span className="flex w-10 shrink-0 items-center justify-center text-lg text-court-500" aria-label={L('별표 전술', 'Starred play')}>★</span>
            ) : (
              <span className="flex w-8 shrink-0 items-center justify-center text-faint" aria-hidden="true">›</span>
            )}
          </div>
        )
      })}
    </div>
  )
}

function SquadLabel({ no, name, count, mine }: { no: number; name: string; count: number; mine: boolean }) {
  return (
    <div className="flex items-center gap-2 px-1 pt-1">
      <span className={`size-3 rounded-full ${squadStyle(no).dot}`} aria-hidden="true" />
      <span className="text-sm font-bold text-ink">{L(`${name} 팀`, `${shownSquadName(name)} squad`)}</span>
      <span className="text-xs text-muted">{L(`${count}명`, people(count))}</span>
      {mine && <span className="text-xs font-semibold text-brand-ink">{L('오늘 내 팀', 'My squad today')}</span>}
    </div>
  )
}

/** 상대 수비 방식 토글 — 누를 때마다 맨투맨 ↔ 지역. 지금 켜진 쪽이 채워져 보인다 */
export function ZoneSwitch({ zone, setZone }: { zone: boolean; setZone: (z: boolean) => void }) {
  return (
    <button
      type="button" role="switch" aria-checked={zone} aria-label={L(`상대 수비: ${zone ? '지역 수비' : '맨투맨 수비'}, 누르면 바뀌어요`, `Opponent defense: ${zone ? 'zone' : 'man-to-man'}. Tap to change`)}
      onClick={() => setZone(!zone)}
      className="relative isolate inline-grid min-h-11 grid-cols-2 items-center rounded-full bg-sunken p-1 text-xs font-bold active:opacity-90"
    >
      <span
        className={`absolute inset-y-1 w-[calc(50%-4px)] rounded-full bg-inverse shadow transition-transform motion-reduce:transition-none ${zone ? 'translate-x-[calc(100%+0px)]' : 'translate-x-0'}`}
        style={{ left: 4 }} aria-hidden="true"
      />
      <span className={`relative z-10 px-3 py-1.5 transition-colors ${zone ? 'text-muted' : 'text-on-inverse'}`}>{L('맨투맨 수비', 'Man-to-man')}</span>
      <span className={`relative z-10 px-3 py-1.5 transition-colors ${zone ? 'text-on-inverse' : 'text-muted'}`}>{L('지역 수비', 'Zone')}</span>
    </button>
  )
}

function EventRecommend({ event, zone, setZone, rec, onlyMine = false, title }: {
  event: EventView; zone: boolean; setZone: (z: boolean) => void; rec: ReturnType<typeof useRecommendation>
  onlyMine?: boolean // 팀원은 내 팀 전술만 (일정 화면)
  title?: string
}) {
  const data = rec.data
  // 내 팀을 먼저. 팀원 화면에서는 내 팀만
  const squads = data
    ? [...data.squads]
      .filter((sq) => !onlyMine || data.can_edit || data.my_squad_no === null || sq.squad_no === data.my_squad_no)
      .sort((a, b) => Number(b.squad_no === data.my_squad_no) - Number(a.squad_no === data.my_squad_no))
    : []
  const single = squads.length === 1
  return (
    <section>
      <SectionTitle action={<ZoneSwitch zone={zone} setZone={setZone} />}>{title ?? L(`${mmdd(event.event_date)} 추천 전술`, `Recommended plays · ${fmtDay(event.event_date)}`)}</SectionTitle>
      {rec.isLoading ? <Spinner /> : !data ? <LoadError message={L('추천 전술을 불러오지 못했어요.', "Couldn't load the recommended plays.")} onRetry={() => rec.refetch()} retrying={rec.isFetching} /> : (
        <div className="space-y-4">
          {squads.map((sq) => (
            <SquadRecommend key={sq.squad_no} sq={sq} eventId={event.id} zone={zone} mine={sq.squad_no === data.my_squad_no} showLabel={!single} fitMin={data.fit_min} manager={data.can_edit} />
          ))}
        </div>
      )}
    </section>
  )
}

function SquadRecommend({ sq, eventId, zone, mine, showLabel, fitMin, manager }: {
  sq: SquadRecommendation; eventId: number; zone: boolean; mine: boolean; showLabel: boolean; fitMin: number; manager: boolean
}) {
  const ai = useAiTactics(eventId, sq.squad_no, zone, sq.items.length > 0)
  const aiOk = ai.data && !ai.data.fallback ? ai.data : null
  return (
    <div className="space-y-2">
      {showLabel && <SquadLabel no={sq.squad_no} name={sq.squad_name} count={sq.member_count} mine={mine} />}
      {sq.member_count < 5 ? (
        <p className="px-1 text-sm text-muted">{L('5명 이상이어야 추천할 수 있어요.', 'Recommendations need at least 5 players.')}</p>
      ) : sq.items.length === 0 ? (
        <p className="rounded-2xl bg-surface px-4 py-3 text-sm text-muted">{L(`오늘 팀 구성으로는 잘 맞는 정도가 ${fitMin}점을 넘는 전술이 없어요. 팀 화면의 전술 탭에서 직접 골라 볼 수 있어요.`, `With today's squad, no play has a fit above ${fitMin}. You can pick one yourself in the Plays tab on the team screen.`)}</p>
      ) : (
        <>
          {ai.isLoading ? (
            <div className="px-1"><Thinking label={L('AI 코치가 전술을 살펴보고 있어요…', 'The AI coach is looking over the plays…')} /></div>
          ) : aiOk?.one_liner && (
            <div className="border-l-2 border-brand pl-3">
              <p className="text-[11px] font-bold text-brand-ink">{L('AI 코치', 'AI coach')}</p>
              <TypedSections note={false} sections={[{ items: [aiOk.one_liner] }]} />
            </div>
          )}
          {sq.items.map((it, i) => (
            <LineupCard
              key={it.play_key} it={it} rank={i + 1} open={false} manager={manager}
              to={boardPath(it.play_key, eventId, sq.squad_no, zone)} ai={aiOk?.items.find((x) => x.play_key === it.play_key)}
            />
          ))}
        </>
      )}
    </div>
  )
}

/**
 * 전술 설명 한 덩어리 — 추천 카드와 전술판이 같이 쓴다.
 * AI 이유 · 핵심 자리 · 주의할 점(AI, 타자 효과) 과 막혔을 때의 대안(규칙, 그날 참석자 이름) 을 한 섹션에.
 * AI 설명이 없으면(추천 밖 전술 · AI 실패) 전술 소개와 대안만.
 */
export function TacticExplain({ summary, ai, counter }: { summary: string; ai?: AiTacticItem; counter: string }) {
  return (
    <div className="space-y-2.5 rounded-2xl bg-surface-2 px-4 py-3">
      {ai ? (
        <TypedSections note={false} sections={[
          { items: [ai.reason], tone: 'lead' },
          { title: L('핵심 자리', 'Key spots'), items: ai.key_roles },
          { title: L('주의할 점', 'Watch out for'), items: ai.caution ? [ai.caution] : [], tone: 'caution' },
        ]} />
      ) : (
        <p className="text-[15px] font-semibold leading-snug text-ink">{summary}</p>
      )}
      {counter && (
        <div>
          <p className="mb-1 text-xs font-bold text-muted">{L('막히면', 'If covered')}</p>
          <p className="text-sm leading-relaxed text-ink-2">{counter}</p>
        </div>
      )}
      {ai && <p className="text-[11px] text-faint">{L('이유와 핵심 자리는 AI가 썼어요 · 전술과 자리는 앱이 골랐어요', 'The reason and key spots were written by AI · the play and spots were picked by the app')}</p>}
    </div>
  )
}

/** "허재" + 아래 줄에 "예비 양동근 · 김승현" */
export function SlotPeople({ s }: { s: SlotLineup }) {
  return (
    <span className="block min-w-0">
      <span className="block truncate font-semibold text-ink">{s.display_name}</span>
      {s.backups.length > 0 && <span className="block truncate text-xs text-muted">{L('예비', s.backups.length === 1 ? 'Backup:' : 'Backups:')} {s.backups.map((b) => b.display_name).join(' · ')}</span>}
    </span>
  )
}

function LineupCard({ it, rank, open: initial, to, manager, ai }: { it: PlayLineup; rank: number; open: boolean; to: string; manager: boolean; ai?: AiTacticItem }) {
  const nav = useNavigate()
  const [open, setOpen] = useState(initial)
  const [why, setWhy] = useState(false)
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-surface">
      <button type="button" onClick={() => setOpen(!open)} className="flex min-h-14 w-full items-center gap-3 px-4 text-left" aria-expanded={open}>
        <span className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-black ${rank === 1 ? 'bg-brand text-on-brand' : 'bg-sunken text-muted'}`}>{rank}</span>
        <span className="min-w-0 flex-1 truncate font-bold text-ink">{it.name}</span>
        {it.manual && <Badge tone="navy">{L('매니저 배치', 'Manager lineup')}</Badge>}
        <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-bold text-brand-ink">{L(`잘 맞는 정도 ${Math.round(it.fit)}점`, `Fit ${Math.round(it.fit)}`)}</span>
        <span className="text-faint" aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-line px-4 pb-4 pt-3">
          <TacticExplain summary={it.summary} ai={ai} counter={it.counter} />
          <ul className="divide-y divide-line">
            {it.slots.map((s) => (
              <li key={s.slot} className="flex items-center gap-3 py-2">
                <span className="w-5 shrink-0 text-center text-sm font-bold text-brand-ink">{CIRCLED[s.slot - 1]}</span>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="flex items-center gap-3"><span className={`${ROLE_COL} shrink-0 text-ink-2`}>{ROLE_LABEL[s.role]}</span><span className="min-w-0 flex-1"><SlotPeople s={s} /></span></span>
                  <span className="block text-xs text-muted">{ROLE_HINT[s.role]}</span>
                </span>
                {manager && s.score !== null && <span className="shrink-0 text-xs tabular-nums text-muted">{s.score}</span>}
              </li>
            ))}
          </ul>
          {manager && (
            <div>
              <button type="button" onClick={() => setWhy(!why)} aria-expanded={why} className="-my-1 min-h-11 text-xs font-semibold text-muted underline-offset-2 active:underline">
                {why ? L('사람별 근거 접기', 'Hide reasons by player') : L('사람별 근거 보기 (매니저만)', 'Show reasons by player (managers only)')}
              </button>
              {why && (
                <ul className="mt-1.5 space-y-1">
                  {it.slots.map((s) => (
                    <li key={s.slot} className="text-[11px] leading-relaxed text-muted">
                      <b className="text-ink-2">{s.display_name}</b>
                      {s.matched_attrs.length > 0 && <> · {s.matched_attrs.slice(0, 3).join(' · ')}</>}
                      {s.missing_attrs.length > 0 && <span className="text-warn-ink">{L(' · 부족한 역할: ', ' · Short on: ')}{s.missing_attrs.join(' · ')}</span>}
                      {s.alt_display_name && <>{L(' · 바꿔 뛸 수 있는 사람 ', ' · Possible sub: ')}{s.alt_display_name}</>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <Button full variant="secondary" onClick={() => nav(to)}>
            {L('전술판에서 보기', 'View on play board')}{manager ? L(' · 자리 바꾸기', ' · change spots') : ''} <span aria-hidden="true">→</span>
          </Button>
        </div>
      )}
    </div>
  )
}

/** 일정 화면(배정 확정 뒤)의 추천 전술 — 팀 배정 결과 바로 아래. 팀원은 내 팀 것만, 매니저는 모든 팀 (2팀 · 3팀) */
export function EventTactics({ event }: { event: EventView }) {
  const [zone, setZone] = useState(false)
  const rec = useRecommendation(event.id, zone)
  if (rec.error instanceof ApiError && rec.error.status === 403) return null
  return <EventRecommend event={event} zone={zone} setZone={setZone} rec={rec} onlyMine title={L('이 팀에 맞는 전술', 'Plays for this squad')} />
}
