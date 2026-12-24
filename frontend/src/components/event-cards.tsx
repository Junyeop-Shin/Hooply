/** 일정 상세(S-10 · S-11, pages/events)의 조각 — 경기 결과 카드 · 경기 후 투표 현황 카드 · 참석자 한 줄. */
import { useQuery } from '@tanstack/react-query'
import { errorMessage as errMsg } from '../api/client'
import { peerApi } from '../api/peer'
import { quartersApi } from '../api/quarters'
import { scoreTone } from '../lib/quarter-draft'
import { announceShare, shareText } from '../lib/kakao'
import type { AttendanceView, EventView } from '../api/types'
import { eventShareUrl, resultShareText } from '../lib/event-share'
import { shownSquadName } from '../lib/squads'
import { L, count } from '../lib/i18n'
import { fmtDeadline } from '../lib/format'
import { Avatar, Badge, Button, Card, GradeDot, LoadError, Spinner } from './ui'

/** 경기 결과 카드 — 합계 점수(3팀이면 팀별 승패 · 득실). 누르면 경기 기록 화면, 매니저는 결과를 카카오톡으로 보낸다 */
export function ResultCard({ event: e, onOpen }: { event: EventView; onOpen: () => void }) {
  const q = useQuery({ queryKey: ['events', e.id, 'quarters'], queryFn: () => quartersApi.list(e.id) })
  const s = q.data?.summary
  // 문구는 이미 받은 값으로 — 누르는 순간 공유 창이 떠야 한다 (서버를 한 번 더 부르면 브라우저가 창을 막을 수 있다)
  const send = async () => { if (s) announceShare(await shareText(resultShareText(e, s), eventShareUrl(e.id))) }
  return (
    <Card className="space-y-2">
      <button onClick={onOpen} className="-my-2 flex min-h-11 w-full items-center justify-between text-left">
        <span className="text-sm font-bold text-ink">{L('경기 결과', 'Game result')} <span className="font-normal text-muted">{L(`${e.quarter_count}쿼터`, count(e.quarter_count, 'quarter'))}</span></span>
        <span className="text-xs font-semibold text-brand-ink">{L('자세히 →', 'Details →')}</span>
      </button>
      {!s ? (q.isError ? <LoadError message={errMsg(q.error, L('경기 결과를 불러오지 못했어요.', "Couldn't load the game result."))} onRetry={() => q.refetch()} retrying={q.isFetching} /> : <Spinner />)
        : (s.team_count ?? 2) === 3 ? (
          <div className="space-y-1 text-sm">
            {s.squads.map((t) => (
              <p key={t.squad_no} className="flex items-baseline justify-between gap-2">
                <span className="font-semibold text-ink">{shownSquadName(t.squad_name)}</span>
                <span className="text-muted"><b className="font-display text-lg text-ink">{L(`${t.wins}승 ${t.losses}패`, `${t.wins}W ${t.losses}L`)}</b> · {t.points_for} : {t.points_against}</span>
              </p>
            ))}
          </div>
        ) : (
          <div className="text-center">
            <p className="text-sm font-bold"><span className={scoreTone(s.black_total, s.white_total)}>{L('블랙', 'Black')} <span className="font-display text-3xl">{s.black_total}</span></span> <span className="text-faint">:</span> <span className={scoreTone(s.white_total, s.black_total)}><span className="font-display text-3xl">{s.white_total}</span> {L('화이트', 'White')}</span></p>
            <p className="text-xs text-muted">{L(`블랙 ${s.black_wins}승 · 화이트 ${s.white_wins}승`, `Black ${s.black_wins}W · White ${s.white_wins}W`)}</p>
          </div>
        )}
      {e.my_role === 'MANAGER' && <Button variant="secondary" full className="text-sm" disabled={!s} onClick={send}>{L('결과 보내기', 'Send result')}</Button>}
    </Card>
  )
}

/** 매니저 뷰 — "경기 후 투표 현황 N/M명 응답" + 독려 메시지 공유. 자동 발송은 없다 (스펙 3.3절) */
export function SurveyProgressCard({ eventId, responded, total, onMsg }: { eventId: number; responded: number; total: number; onMsg: (m: string | null) => void }) {
  // 문구를 미리 받아 둔다 — 누른 뒤 서버를 기다리면 브라우저가 "사용자가 누른 것"으로 치지 않아 공유 창이 조용히 막혔다
  const msg = useQuery({ queryKey: ['events', eventId, 'vote-share'], queryFn: () => peerApi.shareMessage(eventId) })
  const share = async () => {
    if (!msg.data) { onMsg(msg.isError ? errMsg(msg.error, L('메시지를 만들지 못했어요.', "Couldn't create the message.")) : null); if (msg.isError) msg.refetch(); return }
    // 카카오톡 → OS 공유 시트 → 클립보드 순 (lib/kakao). 링크는 서버가 준 투표 주소. 결과는 다른 공유와 같이 토스트로
    announceShare(await shareText(msg.data.text.replace(msg.data.link, '').trim(), msg.data.link))
  }
  const pct = total ? Math.round((responded / total) * 100) : 0
  return (
    <Card>
      {/* 좁은 화면에서 글자가 버튼 밑으로 들어가지 않게: 글자는 줄어들고(낱말 묶음 단위로 줄바꿈) 버튼은 줄어들지 않는다 (docs/10 U-3) */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-ink">{L('경기 후 투표 현황', 'Post-game vote progress')}</p>
          <p className="text-xs text-muted"><span className="inline-block">{L(`${responded}/${total}명 응답`, `${responded}/${total} voted`)}</span> <span className="inline-block">{L('(팀원 참석자 기준)', '(members who attended)')}</span></p>
        </div>
        <Button variant="secondary" className="shrink-0 px-3 text-sm" loading={msg.isLoading} onClick={share}>{L('독려 메시지 공유', 'Share a reminder')}</Button>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken"><div className="h-full rounded-full bg-brand transition-all" style={{ width: `${pct}%` }} /></div>
    </Card>
  )
}

/**
 * 참석자 한 줄 — 묶음(참석 · 대기 · 미응답 · 불참) 카드 안의 줄 (U-E). 아바타를 한 단계 줄이고 위아래를 좁혀 줄 높이 52px,
 * 오른쪽 버튼의 누르는 칸은 그대로 44px. 팀원 탭 · 팀원 관리의 줄(components/player-row)은 사람마다 카드 그대로다
 */
export function AttendeeRow({ a, isMe, onEdit, onRemove, onSetStatus, showGrade, flash, onFlashEnd, pressedNo }: {
  a: AttendanceView; isMe: boolean; onEdit: () => void; onRemove?: () => void; onSetStatus?: (s: 'ATTEND' | 'ABSENT') => void; showGrade: boolean
  /** 방금 참석이 바뀌어 이 묶음으로 옮겨 온 줄 — 잠깐 밝아져 어디로 갔는지 보인다 (docs/11 규칙 11) */
  flash?: boolean; onFlashEnd?: () => void
  /** 매니저의 "누른 순" — 이 묶음에서 몇 번째로 눌렀는지. 주면 순번과 누른 시각을 같이 보여 준다 */
  pressedNo?: number
}) {
  const p = a.player
  const guest = p.kind === 'GUEST'
  return (
    // 안쪽 요소의 움직임이 끝난 것과 헷갈리지 않게, 이 줄 자신의 움직임이 끝났을 때만 알린다
    <li onAnimationEnd={(ev) => { if (ev.target === ev.currentTarget) onFlashEnd?.() }} className={`flex min-h-[52px] items-center gap-3 px-4 py-2${flash ? ' row-flash' : ''}`}>
      {pressedNo !== undefined && (
        <span className="-mr-1 w-5 shrink-0 text-center font-display text-lg font-bold leading-none text-muted">
          <span aria-hidden>{pressedNo}</span>
          <span className="sr-only">{L(`${pressedNo}번째로 누름`, `Replied #${pressedNo}`)}</span>
        </span>
      )}
      <Avatar name={p.display_name} src={p.profile_image_url} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate text-[15px] font-semibold leading-5 text-ink">
          {p.display_name}
          {isMe && <span className="text-[11px] text-brand-ink">{L('(나)', '(you)')}</span>}
          {guest && <Badge>{L('게스트', 'Guest')}</Badge>}
          {guest && p.skill_confidence !== null && Number(p.skill_confidence) === 0 && <Badge tone="warn">?</Badge>}
        </p>
        <p className="truncate text-xs text-muted">
          {pressedNo !== undefined && a.responded_at && <><span className="text-ink-2">{fmtDeadline(a.responded_at)}</span> · </>}
          {p.primary_position ?? (p.playable_positions[0] ?? L('포지션 미입력', 'No position set'))}
          {guest && a.registered_by_name && <span>{L(` · ${a.registered_by_name} 초대`, ` · invited by ${a.registered_by_name}`)}</span>}
          {a.team_lock_request_player_name && <span className="text-brand-ink">{L(' · 같은 팀 희망', ' · wants same squad')}</span>}
          {a.note && <span> · {a.note}</span>}
        </p>
      </div>
      {showGrade && <GradeDot grade={p.skill_grade} />}
      {guest && a.can_edit ? (
        <div className="-my-1 -mr-1 flex shrink-0 items-center">
          <button onClick={onEdit} aria-label={L(`${p.display_name} 수정`, `Edit ${p.display_name}`)} className="flex min-h-11 min-w-11 items-center justify-center px-1">
            <span className="rounded-lg border border-line px-2 py-1 text-[11px] font-semibold text-ink-2">{L('수정', 'Edit')}</span>
          </button>
          {onRemove && <button onClick={onRemove} aria-label={L(`${p.display_name} 참석 취소`, `Remove ${p.display_name}`)} className="flex min-h-11 min-w-11 items-center justify-center px-1 text-[11px] font-semibold text-danger-ink">{L('참석 취소', 'Remove')}</button>}
        </div>
      ) : onSetStatus ? (
        <button onClick={() => onSetStatus(a.status === 'ATTEND' ? 'ABSENT' : 'ATTEND')} className="-my-1 -mr-1 flex min-h-11 shrink-0 items-center px-1">
          <span className="rounded-lg border border-line px-2 py-1 text-[11px] font-semibold text-ink-2">{a.status === 'ATTEND' ? L('불참 처리', 'Mark as not going') : L('참석 처리', 'Mark as going')}</span>
        </button>
      ) : null}
    </li>
  )
}
