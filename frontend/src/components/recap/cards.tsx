/**
 * 연말 리캡의 장 — 한 장에 숫자 하나.
 *   CoverCard       표지 — 팀 이름 · 연도 · 누구의 한 해인지
 *   TeamCard        ① 팀의 한 해 (모두 같은 내용)
 *   HonorsCard      팀의 둘째 장 — 올해의 주인공: 올해의 콤비 세 짝 · 최다 출전 (모두 같은 내용)
 *   AttendanceCard  ② 참석 — 나온 날마다 트리에 전구가 켜진다
 *   CourtCard       ③ 출전과 득점
 *   MatesCard       ④ 같이 뛴 사람과 파트너
 *   BestCard        ⑤ 최고의 쿼터(그 쿼터에 뛴 양쪽 다섯 명) · 최고의 날
 *   QuietCard       올해 뛴 쿼터가 없는 팀원의 내 장
 * 공유 장은 share-card.tsx. 문구는 모두 lib/recap-text 에서 온다.
 *
 * 남의 실력은 어디에도 없다: 파트너 · 맞붙은 사람은 등급이나 점수가 아니라 같이(상대로) 뛴 쿼터 수와 승패로만 보여 준다.
 * 장은 밤 바탕 위에 놓이므로 색은 recap-* 토큰을 쓴다. 큰 숫자는 숫자체(font-display)에 옅은 금빛(recap-gilt).
 * 장이 열리면 큰 숫자는 0 에서 올라간다(CountUp) — 움직임을 줄이도록 설정한 기기에서는 처음부터 값이 보인다.
 */
import type { ReactNode } from 'react'
import type { RecapMe, RecapTeam } from '../../api/types'
import { count, lightingPace, RANK_MIN_QUARTERS, rankNumbers, recapText as t, splitMinutes } from '../../lib/recap-text'
import { squadName, squadStyle, squadTone, type SquadTone } from '../../lib/squads'
import { CountUp } from './count-up'
import { AttendanceTree } from './tree'
import './recap.css'

/** 장의 작은 제목 — 전구빛 금색 */
export function Kicker({ children }: { children: ReactNode }) {
  return <h2 className="text-base font-semibold text-recap-gold">{children}</h2>
}

/** 장의 한 문장 */
export function Say({ children, className = 'mt-3' }: { children: ReactNode; className?: string }) {
  return <p className={`text-2xl font-bold text-recap-ink ${className}`}>{children}</p>
}

/** 그 장의 주인공 숫자와 단위. lit 를 주면 참석 트리의 전구가 켜지는 박자에 맞춰 오른다 (전구 하나에 1씩) */
function Big({ value, unit, lit }: { value: number; unit: string; lit?: number }) {
  const pace = lit === undefined ? {} : { delay: lightingPace(lit).delay, duration: lightingPace(lit).step * lit, linear: true }
  return (
    <p className="mt-2.5 font-display text-[112px] font-bold leading-[0.95] tabular-nums">
      <CountUp value={value} className="recap-gilt" {...pace} />
      <span className="ml-1.5 font-sans text-[26px] font-bold text-recap-sub">{unit}</span>
    </p>
  )
}

function Panel({ label, title, detail, className = 'mt-4' }: { label: string; title: string; detail?: string; className?: string }) {
  return (
    <div className={`recap-panel rounded-2xl px-5 py-3.5 ${className}`}>
      <p className="text-sm text-recap-sub">{label}</p>
      <p className="text-xl font-bold text-recap-ink">{title}</p>
      {detail && <p className="text-base text-recap-sub">{detail}</p>}
    </div>
  )
}

/**
 * 큰 점수 둘 — "블랙 918 : 화이트 911" · "우리 20 : 상대 6". 좁은 화면에서도 한 줄에 들어오게 글자 크기가 화면 폭을 따르고,
 * 네 자리 점수면 한 단계 작게 쓴다
 */
function Duel({ left, right }: { left: { label: string; value: number }; right: { label: string; value: number } }) {
  const long = Math.max(count(left.value).length, count(right.value).length) > 3
  const size = long ? 'text-[clamp(48px,17vw,68px)]' : 'text-[clamp(64px,23.5vw,92px)]'
  const side = (s: { label: string; value: number }) => (
    <div className="text-center">
      <p className="text-sm font-bold tracking-[0.06em] text-recap-sub">{s.label}</p>
      <p className={`font-display font-bold leading-[0.95] tabular-nums ${size}`}><CountUp value={s.value} className="recap-gilt" /></p>
    </div>
  )
  return (
    <div className="mt-3.5 flex items-end gap-3.5">
      {side(left)}
      <span aria-hidden="true" className={`pb-1 font-display font-bold leading-[0.95] text-recap-sub ${long ? 'text-[56px]' : 'text-[clamp(54px,20vw,78px)]'}`}>:</span>
      <span className="sr-only">{t.versus}</span>
      {side(right)}
    </div>
  )
}

/** 칸의 색. 블랙(1.2:1) · 레드(2.3:1)는 밤 바탕과 잘 갈리지 않아 밝은 테두리(5:1 이상)로 칸의 끝을 보인다 */
const BAR_TONE: Record<SquadTone, string> = {
  black: 'bg-team-black text-team-black-ink ring-1 ring-inset ring-navy-300',
  white: 'bg-team-white text-team-white-ink',
  red: 'bg-team-red text-team-red-ink ring-1 ring-inset ring-team-red-sub',
}

/**
 * 승 · 무 · 승 막대. 칸마다 값을 글자로 적고(색에만 기대지 않게), 칸 사이를 2px 띄운다.
 * 칸의 폭은 값에 비례한다(basis-0 + flex-grow). 글자가 안 들어갈 만큼 좁아지는 칸만 글자 폭까지 넓어진다(min-w-max).
 * 글자 폭을 먼저 주고 남는 폭만 나누면 안 된다 — 이름이 긴 팀이 덜 이기고도 더 길게 그려진다
 */
function WinBar({ a, b, draws }: { a: RecapTeam['squads'][number]; b: RecapTeam['squads'][number]; draws: number }) {
  if (a.quarter_wins + b.quarter_wins + draws <= 0) return null  // 나눌 값이 없으면 막대도 없다
  const name = (s: typeof a) => squadName(s.squad_no)
  const seg = 'flex min-w-max basis-0 items-center justify-center whitespace-nowrap px-2.5'
  // 바깥 칸은 장의 다른 줄처럼 들어오고, 그 안의 막대는 왼쪽부터 펼쳐진다 (recap.css 의 recap-wipe)
  return (
    <div className="mt-5">
      <div
        role="img" aria-label={t.team.barLabel({ name: name(a), wins: a.quarter_wins }, draws, { name: name(b), wins: b.quarter_wins })}
        className="recap-wipe flex h-[38px] gap-0.5 overflow-hidden rounded-[10px] text-[15px] font-bold"
      >
        <div style={{ flexGrow: a.quarter_wins }} className={`${seg} rounded-l-[10px] ${BAR_TONE[squadTone(a.squad_no)]}`}>{t.team.wins(name(a), a.quarter_wins)}</div>
        {draws > 0 && <div style={{ flexGrow: draws }} className={`${seg} bg-navy-300 text-navy-900`}>{t.team.drawsShort(draws)}</div>}
        <div style={{ flexGrow: b.quarter_wins }} className={`${seg} rounded-r-[10px] ${BAR_TONE[squadTone(b.squad_no)]}`}>{t.team.wins(name(b), b.quarter_wins)}</div>
      </div>
    </div>
  )
}

/** 표지. 연도는 세는 수가 아니라 이름이라 0 에서 올리지 않고 쉼표도 넣지 않는다. 내 기록이 없으면(팀에 속하지 않은 관리자) 팀의 한 해 */
export function CoverCard({ team, year, me }: { team: RecapTeam; year: number; me: RecapMe | null }) {
  return (
    <>
      <Kicker>{team.team_name}</Kicker>
      {/* 줄이 넘어가지 않게 — 글꼴이 오기 전의 넓은 글꼴에서 숫자가 둘로 갈리면 장이 두 배로 길어진다 */}
      <p className="mt-3 whitespace-nowrap font-display text-[clamp(104px,36vw,148px)] font-bold leading-[0.86] tabular-nums"><span className="recap-gilt">{year}</span></p>
      <Say className="mt-4">{me ? t.cover.sayMine(me.name) : t.cover.sayTeam}</Say>
      <p className="mt-1.5 text-base text-recap-sub">{t.cover.detail(team.events_total, team.quarters_total)}</p>
    </>
  )
}

/** ① 팀의 한 해. 두 팀이면 큰 점수와 승 · 무 · 승 막대, 세 팀이면 팀마다 한 줄 */
export function TeamCard({ team, year }: { team: RecapTeam; year: number }) {
  const squads = [...team.squads].sort((x, y) => x.squad_no - y.squad_no)
  const two = squads.length === 2
  const chips = [
    t.team.events(team.events_total),
    t.team.players(team.players_total),
    team.guests_total > 0 && t.team.guests(team.guests_total),
    !two && team.quarter_draws > 0 && t.team.draws(team.quarter_draws),
  ].filter((c): c is string => !!c)
  return (
    <>
      <Kicker>{t.team.kicker(team.team_name, year)}</Kicker>
      {two && <Duel left={{ label: squadName(squads[0].squad_no), value: squads[0].points }} right={{ label: squadName(squads[1].squad_no), value: squads[1].points }} />}
      {squads.length > 2 && (
        <ul className="mt-4 border-b border-white/10">
          {squads.map((s) => (
            <li key={s.squad_no} className="flex items-center gap-3 border-t border-white/10 py-3">
              <span aria-hidden="true" className={`size-3 shrink-0 rounded-full ring-1 ring-white/40 ${squadStyle(s.squad_no).dot}`} />
              <span className="min-w-0 flex-1 text-xl font-bold text-recap-ink">{squadName(s.squad_no)}</span>
              <span className="font-display text-[44px] font-bold leading-none tabular-nums">
                <CountUp value={s.points} className="recap-gilt" />
                <span className="ml-0.5 font-sans text-base font-semibold text-recap-sub">{t.team.points}</span>
              </span>
              <span className="w-14 shrink-0 text-right text-base text-recap-sub">{t.team.winsOnly(s.quarter_wins)}</span>
            </li>
          ))}
        </ul>
      )}
      <Say className={two ? 'mt-3' : 'mt-4'}>
        {team.quarters_total > 0 ? t.team.say(team.quarters_total, two ? Math.abs(squads[0].points - squads[1].points) : null) : t.team.noQuarters}
      </Say>
      {two && <WinBar a={squads[0]} b={squads[1]} draws={team.quarter_draws} />}
      <ul className="mt-4 flex flex-wrap gap-2">
        {chips.map((c) => <li key={c} className="rounded-full border border-white/15 bg-recap-panel px-3.5 py-1.5 text-[15px] text-recap-ink">{c}</li>)}
      </ul>
    </>
  )
}

/** 줄 하나: 순위 숫자(있을 때만) · 이름 · 쿼터 수 */
function NameRow({ rank, name, quarters, dense = false }: { rank: number | null; name: string; quarters: number; dense?: boolean }) {
  return (
    <li className={`flex items-center border-t border-white/10 ${dense ? 'gap-3.5 py-2.5' : 'gap-4 py-3.5'}`}>
      {rank !== null && <span className={`shrink-0 font-display font-bold leading-none text-recap-gold ${dense ? 'w-5 text-[30px]' : 'w-6 text-[38px]'}`}>{rank}</span>}
      <span className={`min-w-0 flex-1 truncate font-bold text-recap-ink ${dense ? 'text-xl' : 'text-[22px]'}`}>{name}</span>
      <span className="shrink-0 text-base text-recap-sub">{t.mates.quarters(quarters)}</span>
    </li>
  )
}

/**
 * 팀의 둘째 장 — 올해의 주인공. 올해의 콤비 세 짝(같이 뛴 쿼터의 승패)과 최다 출전을 이름으로 보여 준다. 모두 같은 내용을 본다.
 * 콤비의 순위는 서버가 정한다 (비율과 함께 뛴 쿼터가 같으면 같은 순위). 없는 기록의 자리는 그리지 않는다
 * (둘 다 없으면 이 장 자체가 없다 — lib/recap-text 의 recapCardKinds)
 */
export function HonorsCard({ team }: { team: RecapTeam }) {
  const duos = team.best_duos.slice(0, 3)
  const most = team.most_quarters.slice(0, 3)
  const ranks = rankNumbers(most.map((p) => p.quarters))
  return (
    <>
      <Kicker>{t.honors.kicker}</Kicker>
      {duos.length > 0 && (
        <div className="mt-4">
          <p className="text-sm text-recap-sub">{t.honors.duo}</p>
          <ol className="mt-1.5 border-b border-white/10">
            {duos.map((d) => (
              <li key={d.names.join('+')} className="flex items-center gap-3.5 border-t border-white/10 py-2.5">
                <span className="w-5 shrink-0 font-display text-[30px] font-bold leading-none text-recap-gold">{d.rank}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xl font-bold leading-tight text-recap-ink">
                    {d.names[0]}<span className="mx-1.5 text-base text-recap-gold">+</span>{d.names[1]}
                  </p>
                  <p className="mt-0.5 text-[15px] text-recap-sub">{t.mates.partnerRecord(d.together, d.wins, d.losses)}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
      {most.length > 0 && (
        <div className={duos.length > 0 ? 'mt-5' : 'mt-4'}>
          <p className="text-sm text-recap-sub">{t.honors.most}</p>
          <ol className="mt-1.5 border-b border-white/10">
            {most.map((p, i) => <NameRow key={`${i}-${p.name}`} dense rank={ranks[i]} name={p.name} quarters={p.quarters} />)}
          </ol>
        </div>
      )}
    </>
  )
}

/** ② 참석 — 숫자와 트리. 켜진 전구 하나가 나온 날 하루. 전구가 날짜순으로 켜지는 동안 숫자도 같이 오른다 */
export function AttendanceCard({ me }: { me: RecapMe }) {
  const total = me.attendance.length
  return (
    <>
      <Kicker>{t.attendance.kicker}</Kicker>
      <Big value={me.attended} unit={t.attendance.unit(total)} lit={me.attended} />
      <Say>{t.attendance.say(me.attended, total)}</Say>
      <div className="mt-2">
        <AttendanceTree attendance={me.attendance} label={t.attendance.treeLabel(total, me.attended)} />
      </div>
      <p className="mt-2.5 text-center text-[15px] text-recap-sub">{t.attendance.note}</p>
    </>
  )
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-white/10 py-4 text-[17px] text-recap-sub">
      <dt>{label}</dt>
      <dd className="font-display text-[38px] font-bold leading-none tabular-nums text-recap-ink">{children}</dd>
    </div>
  )
}
const Unit = ({ children }: { children: ReactNode }) => <span className="ml-0.5 font-sans text-base font-semibold text-recap-sub">{children}</span>

/** ③ 출전과 득점 — 점수 차 합계 대신 이긴 쿼터를 보여 준다 */
export function CourtCard({ me }: { me: RecapMe }) {
  const { hours, minutes } = splitMinutes(me.minutes)
  return (
    <>
      <Kicker>{t.court.kicker}</Kicker>
      <Big value={me.quarters} unit={t.court.unit} />
      <dl className="mt-6">
        <Stat label={t.court.time}>
          {hours > 0 && <><CountUp value={hours} /><Unit>{t.court.hours}</Unit></>}
          {hours > 0 && minutes > 0 && ' '}
          {(minutes > 0 || hours === 0) && <><CountUp value={minutes} /><Unit>{t.court.minutes}</Unit></>}
        </Stat>
        <Stat label={t.court.points}><CountUp value={me.points_for} /><Unit>{t.court.pointsUnit}</Unit></Stat>
        <Stat label={t.court.wins}><CountUp value={me.quarter_wins} /><Unit>{t.court.winsUnit}</Unit></Stat>
      </dl>
    </>
  )
}

/**
 * ④ 같이 뛴 사람(세 명까지)과 파트너. 파트너 칸은 기록이 있을 때만.
 * 순위 숫자는 올해 RANK_MIN_QUARTERS 쿼터 이상 뛴 사람에게만 붙인다 — 그보다 적게 뛰면 같이 뛴 쿼터가 한두 번씩이라
 * 순서에 뜻이 없다(제목도 "가장 많이"를 뺀다). 같이 뛴 쿼터가 같으면 같은 순위다
 */
export function MatesCard({ me }: { me: RecapMe }) {
  const mates = me.teammates.slice(0, 3)
  const ranks = me.quarters >= RANK_MIN_QUARTERS ? rankNumbers(mates.map((m) => m.quarters)) : null
  const List = ranks ? 'ol' : 'ul'
  return (
    <>
      <Kicker>{ranks ? t.mates.kicker : t.mates.kickerFew}</Kicker>
      <List className="mt-4">
        {mates.map((m, i) => <NameRow key={`${i}-${m.name}`} rank={ranks ? ranks[i] : null} name={m.name} quarters={m.quarters} />)}
      </List>
      {me.best_partner && (
        <Panel label={t.mates.partner} title={me.best_partner.name} detail={t.mates.partnerRecord(me.best_partner.together, me.best_partner.wins, me.best_partner.losses)} />
      )}
      {me.most_faced && (
        <Panel className={me.best_partner ? 'mt-2' : 'mt-4'} label={t.mates.faced} title={me.most_faced.name} detail={t.mates.facedRecord(me.most_faced.quarters)} />
      )}
    </>
  )
}

/** 최고의 쿼터에 한 편으로 뛴 사람들 — 한 줄에 한 명. 내 이름은 금빛으로 */
function Lineup({ label, names, me }: { label: string; names: string[]; me?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-sm font-bold text-recap-sub">{label}</p>
      <ul className="mt-1 space-y-0.5">
        {names.map((n, i) => (
          <li key={`${i}-${n}`} className={`truncate text-[17px] leading-snug ${n === me ? 'font-bold text-recap-gold' : 'text-recap-ink'}`}>{n}</li>
        ))}
      </ul>
    </div>
  )
}

/** ⑤ 최고의 쿼터와 그 쿼터에 뛴 양쪽 사람, 그 아래 최고의 날 */
export function BestCard({ me }: { me: RecapMe }) {
  const q = me.best_quarter
  if (!q) return null
  return (
    <>
      <Kicker>{t.best.kicker}</Kicker>
      <Duel left={{ label: t.best.us, value: q.our_score }} right={{ label: t.best.them, value: q.their_score }} />
      <Say>{t.best.when(q.date, q.quarter_no)}</Say>
      {(q.our_names.length > 0 || q.their_names.length > 0) && (
        <section aria-label={t.best.played} className="mt-3.5 grid grid-cols-2 gap-4 border-t border-white/10 pt-3">
          <Lineup label={t.best.us} names={q.our_names} me={me.name} />
          <Lineup label={t.best.them} names={q.their_names} />
        </section>
      )}
      {me.best_day && <Panel label={t.best.day} title={t.best.dayRecord(me.best_day.date, me.best_day.quarters, me.best_day.wins)} />}
    </>
  )
}

/** 올해 뛴 쿼터가 없는 팀원 — 그 사실을 한 문장으로, 나온 날이 있으면 그 수와 트리를 함께 */
export function QuietCard({ me }: { me: RecapMe }) {
  const total = me.attendance.length
  return (
    <>
      <Kicker>{t.quiet.kicker}</Kicker>
      <Say>{t.quiet.say}</Say>
      <p className="mt-2 text-[15px] text-recap-sub">{t.quiet.note}</p>
      {me.attended > 0 && (
        <>
          <p className="mt-5 text-sm text-recap-sub">{t.attendance.kicker}</p>
          <p className="font-display text-[64px] font-bold leading-none tabular-nums">
            <CountUp value={me.attended} className="recap-gilt" delay={lightingPace(me.attended).delay} duration={lightingPace(me.attended).step * me.attended} linear />
            <span className="ml-1.5 font-sans text-xl font-bold text-recap-sub">{t.attendance.unit(total)}</span>
          </p>
          <div className="mt-2">
            <AttendanceTree className="recap-tree-small" attendance={me.attendance} label={t.attendance.treeLabel(total, me.attended)} />
          </div>
        </>
      )}
    </>
  )
}
