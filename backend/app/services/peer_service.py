"""피어 투표 서비스 (설계서 F9 · F10 · 9.4절 · 피어 투표 설계).

원칙 (9.4절): 케미는 코트 마진으로 *측정* 하지 않고 경기 후 투표로 *선언* 받는다.
스펙(재설계)에서 바뀐 것
  - 카테고리당 0~2명 (상한만, 하한 없음). 억지 2번째 선택의 잡음을 없앤다.
  - 후보는 그날 참석자 전원(본인 제외, 게스트 포함) 한 리스트. 같은 팀/상대 팀은 배지로만 구분.
  - "또 뛰고 싶은 사람" 에는 이유 태그 1개(선택). "잘한 사람" 은 **표시 전용** — 실력 산출에 넣지 않는다.
  - 오픈 시점: 일정 종료 시각(event_date + end_time)이 지나면 자동. 쿼터 기록 여부와 무관.
  - 독려: 시스템 자동 발송 없음. 매니저가 카카오톡 단체방에 공유할 메시지만 만들어 준다.
  - pref_score: 함께 참석한 회차 수 대비 지목 비율 + 최근 회차 가중 (0.9^k), 0~1 클립. 투표 제출마다 팀 단위로 재계산.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import UTC, date, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.core import errors
from app.core.config import get_settings
from app.core.i18n import L
from app.db.session import lock_team_stats
from app.models import (
    AssignmentCandidate,
    AssignmentRun,
    AssignmentSlot,
    AssignmentSquad,
    ChemistryScore,
    Event,
    EventAttendance,
    Player,
    PlayerProfile,
    PostGameSurvey,
    PostGameVote,
    QuarterLineup,
)
from app.models.enums import (
    AttendanceStatus,
    EventStatus,
    PlayerKind,
    PlayerStatus,
    TargetSide,
    VoteType,
    squad_name_en,
)
from app.schemas.peer import (
    CompatiblePlayer,
    PlayerStats,
    PostGameSurveyIn,
    ShareMessage,
    VoteCandidate,
    VoteTargets,
    VoteView,
)
from app.services.player_service import PLAYER_LOAD, to_card

MAX_PER_SIDE = 2  # 같은 팀 최대 2명 + 상대 팀 최대 2명 (사용자 결정). 확정 배정이 없던 회차는 합계 4명까지
DECAY = 0.9  # 최근 가중 감쇠율 — 약 7회 전 투표는 절반 가중치 (스펙 4.1절)
BEST_WINDOW_DAYS = 90  # peer_vote_score(표시 전용) 집계 기간


# ---------------------------------------------------------------------------
# 오픈 여부 · 진행 현황
# ---------------------------------------------------------------------------


def opens_at(event: Event) -> datetime:
    """투표가 늦어도 열리는 시각 = 일정 종료 시각 (event_service.ends_at — end_time 없으면 그날 23:59, 자정을 넘기면 다음 날).
    경기 기록을 먼저 저장하면 그때 열린다 (`is_open`)."""
    from app.services import (
        event_service,  # 순환 import 회피 (event_service 가 이 모듈을 함수 안에서 부른다)
    )

    return event_service.ends_at(event)


def is_open(event: Event) -> bool:
    """종료 시각이 지났거나, 그 전이라도 경기 기록을 저장했으면(DONE) 연다 — 일찍 끝나 기록부터 넣은 날
    체육관을 떠나기 전에 투표할 수 있게 (docs/09 2-12)."""
    if event.status == EventStatus.CANCELED:
        return False
    return event.status == EventStatus.DONE or datetime.now(UTC) >= opens_at(event)


def _attending_players(db: Session, event: Event) -> list[Player]:
    return list(
        db.scalars(
            select(Player)
            .join(EventAttendance, EventAttendance.player_id == Player.id)
            .where(EventAttendance.event_id == event.id, EventAttendance.status == AttendanceStatus.ATTEND)
            .options(*PLAYER_LOAD)
            .order_by(Player.display_name)
        ).all()
    )


def progress(db: Session, event: Event) -> tuple[int, int]:
    """(제출 수, 대상 인원). 대상 = 참석한 회원(게스트 제외)."""
    total = db.scalar(
        select(func.count()).select_from(EventAttendance).join(Player, Player.id == EventAttendance.player_id)
        .where(EventAttendance.event_id == event.id, EventAttendance.status == AttendanceStatus.ATTEND, Player.kind == PlayerKind.MEMBER)
    ) or 0
    responded = db.scalar(select(func.count()).select_from(PostGameSurvey).where(PostGameSurvey.event_id == event.id)) or 0
    return responded, total


def my_survey(db: Session, event: Event, player_id: int) -> PostGameSurvey | None:
    return db.scalar(
        select(PostGameSurvey).where(PostGameSurvey.event_id == event.id, PostGameSurvey.respondent_player_id == player_id)
        .options(selectinload(PostGameSurvey.votes))
    )


def _squad_of(db: Session, event: Event) -> dict[int, tuple[int, str]]:
    """확정 배정의 player_id → (squad_no, squad_name). 없으면 빈 dict."""
    rows = db.execute(
        select(AssignmentSlot.player_id, AssignmentSquad.squad_no, AssignmentSquad.squad_name)
        .join(AssignmentSquad, AssignmentSquad.id == AssignmentSlot.squad_id)
        .join(AssignmentCandidate, AssignmentCandidate.id == AssignmentSquad.candidate_id)
        .join(AssignmentRun, AssignmentRun.id == AssignmentCandidate.run_id)
        .where(AssignmentRun.event_id == event.id, AssignmentCandidate.is_adopted.is_(True))
    ).all()
    return {pid: (no, name) for pid, no, name in rows}


# ---------------------------------------------------------------------------
# 후보 · 제출
# ---------------------------------------------------------------------------


def _require_respondent(db: Session, event: Event, me: Player) -> Player:
    """응답자는 그 회차 참석(ATTEND)한 회원이어야 한다."""
    row = db.scalar(
        select(EventAttendance).where(EventAttendance.event_id == event.id, EventAttendance.player_id == me.id, EventAttendance.status == AttendanceStatus.ATTEND)
    )
    player = db.get(Player, me.id) if me.id else None
    if row is None or player is None or player.kind != PlayerKind.MEMBER:
        raise errors.NotAttendee()
    return player


def targets(db: Session, event: Event, me: Player) -> VoteTargets:
    """후보 명단 + 내 상태. 종료 전이면 403 SURVEY_NOT_OPEN (프론트는 안내 문구만 보여준다)."""
    respondent = _require_respondent(db, event, me)
    if not is_open(event):
        raise errors.SurveyNotOpen(details=[])
    squads = _squad_of(db, event)
    my_squad = squads.get(respondent.id)
    candidates = []
    for p in _attending_players(db, event):
        if p.id == respondent.id:
            continue
        sq = squads.get(p.id)
        candidates.append(
            VoteCandidate(
                player=to_card(p), squad_no=sq[0] if sq else None, squad_name=sq[1] if sq else None,
                is_same_team=(sq is not None and my_squad is not None and sq[0] == my_squad[0]) if sq and my_squad else None,
            )
        )
    mine = my_survey(db, event, respondent.id)
    return VoteTargets(
        open=True, opens_at=opens_at(event), already_submitted=mine is not None,
        my_votes=[VoteView(target_player_id=v.target_player_id, vote_type=v.vote_type, reason_tag=v.reason_tag) for v in (mine.votes if mine else [])],
        candidates=candidates,
    )


def submit(db: Session, event: Event, me: Player, body: PostGameSurveyIn) -> PostGameSurvey:
    respondent = _require_respondent(db, event, me)
    if not is_open(event):
        raise errors.SurveyNotOpen()
    if my_survey(db, event, respondent.id) is not None:
        raise errors.AlreadySubmitted(L("이 일정 투표는 이미 했어요.", "You've already voted for this event."))
    attendee_ids = {p.id for p in _attending_players(db, event)}
    squads = _squad_of(db, event)
    my_squad = squads.get(respondent.id)

    def side_of(pid: int) -> TargetSide | None:
        sq = squads.get(pid)
        if sq and my_squad:
            return TargetSide.SAME_TEAM if sq[0] == my_squad[0] else TargetSide.OPPONENT
        return None  # 확정 배정이 없던 회차

    seen: set[int] = set()
    per_side: dict[TargetSide | None, int] = defaultdict(int)
    for v in body.votes:
        if v.vote_type != VoteType.PLAY_AGAIN:
            raise errors.ValidationError(L("'다음에 같이 뛰고 싶은 사람' 투표만 받아요.", "Only \"Who you'd like to play with\" votes are accepted."))
        if v.target_player_id == respondent.id:
            raise errors.SelfVoteNotAllowed()
        if v.target_player_id not in attendee_ids:
            raise errors.ValidationError(L("그날 참석자만 고를 수 있어요.", "You can only pick people who went that day."))
        if v.target_player_id in seen:
            raise errors.ValidationError(L("같은 사람을 두 번 고를 수 없어요.", "You can't pick the same person twice."))
        seen.add(v.target_player_id)
        per_side[side_of(v.target_player_id)] += 1
    for side, n in per_side.items():
        if side is None and n > 2 * MAX_PER_SIDE:
            raise errors.ValidationError(L(f"최대 {2 * MAX_PER_SIDE}명까지 고를 수 있어요.", f"You can pick up to {2 * MAX_PER_SIDE} people."))
        if side is not None and n > MAX_PER_SIDE:
            raise errors.ValidationError(L(
                f"{'같은 팀' if side == TargetSide.SAME_TEAM else '상대 팀'}에서는 최대 {MAX_PER_SIDE}명까지 고를 수 있어요.",
                f"You can pick up to {MAX_PER_SIDE} people from {'your squad' if side == TargetSide.SAME_TEAM else 'the other squad'}.",
            ))
    lock_team_stats(db, event.team_id)  # 투표 행을 쓰기 전에 (잠금 순서 — recompute_team_chemistry 가 다시 걸어도 재진입)
    survey = PostGameSurvey(event_id=event.id, respondent_player_id=respondent.id, submitted_at=datetime.now(UTC))
    for v in body.votes:
        survey.votes.append(PostGameVote(target_player_id=v.target_player_id, vote_type=v.vote_type, target_side=side_of(v.target_player_id), reason_tag=v.reason_tag))
    db.add(survey)
    try:
        db.flush()
    except IntegrityError:  # 같은 사람이 두 기기에서 동시에 제출 — 먼저 온 쪽만 남는다
        db.rollback()
        raise errors.AlreadySubmitted(L("이 일정 투표는 이미 했어요.", "You've already voted for this event.")) from None
    recompute_team_chemistry(db, event.team_id)
    db.commit()
    return survey


def share_message(db: Session, event: Event) -> ShareMessage:
    responded, total = progress(db, event)
    link = f"{get_settings().frontend_base_url.rstrip('/')}/events/{event.id}/vote"
    result = _result_line(db, event)
    # 보내는 사람(매니저)의 언어로 만든다. 영어 날짜는 "Dec 27" (docs/12 문체)
    text = L(
        f"[HOOPLY] {event.event_date.month}/{event.event_date.day} 경기 어땠어요?\n"
        + (f"결과: {result}\n" if result else "")
        + f"다음에 같이 뛰고 싶은 사람에게 투표해 주세요 (30초)\n{link}",
        f"[HOOPLY] How was the game on {event.event_date:%b} {event.event_date.day}?\n"
        + (f"Result: {result}\n" if result else "")
        + f"Vote for who you'd like to play with next time (30 seconds)\n{link}",
    )
    return ShareMessage(text=text, link=link, responded=responded, total=total, open=is_open(event), opens_at=opens_at(event))


def _result_line(db: Session, event: Event) -> str | None:
    """경기 기록이 있으면 결과 한 줄 — 팀원이 들어와 볼 이유가 된다 (docs/10 F-8). 2팀은 합계 점수, 3팀은 팀별 승수."""
    from app.services import (
        quarter_service,  # quarter_service 가 이 모듈을 불러온다 — 순환을 피해 여기서
    )

    s = quarter_service.list_quarters(db, event).summary
    if not s.quarter_count:
        return None
    quarters_en = f"{s.quarter_count} quarter{'' if s.quarter_count == 1 else 's'}"
    if len(s.squads) == 2:
        a, b = s.squads
        return L(
            f"{a.squad_name} {a.points_for} : {b.points_for} {b.squad_name} · {s.quarter_count}쿼터",
            f"{squad_name_en(a.squad_name)} {a.points_for} : {b.points_for} {squad_name_en(b.squad_name)} · {quarters_en}",
        )
    return L(
        " · ".join(f"{t.squad_name} {t.wins}승" for t in s.squads) + f" · {s.quarter_count}쿼터",
        " · ".join(f"{squad_name_en(t.squad_name)} {t.wins}W" for t in s.squads) + f" · {quarters_en}",
    )


# ---------------------------------------------------------------------------
# 집계: chemistry_scores (pref_*) · peer_vote_score (표시 전용)
# ---------------------------------------------------------------------------


def recompute_team_chemistry(db: Session, team_id: int) -> int:
    """팀의 PLAY_AGAIN 투표를 페어 단위로 집계해 chemistry_scores.pref_* 와 together_events 를 다시 쓴다.

    스펙 4.1절: 두 사람이 함께 참석한 회차를 최신순으로 나열해 k번째(0부터) 회차에서 지목했으면 0.9^k 를 더하고,
    함께 참석한 회차 수로 나눠 0~1 로 클립. 양방향(a→b, b→a) 평균이 pref_score, 둘 다 한 번이라도 지목했으면 mutual.
    BEST_PERFORMER 는 여기에 들어가지 않는다 (표시 전용, 4.2절). flush 까지.

    같은 팀의 두 투표가 동시에 들어와도 새 페어 행을 둘 다 INSERT 하지 않게 팀 잠금(lock_team_stats)을 먼저 걸고,
    새 행은 `INSERT … ON CONFLICT DO UPDATE` 로 넣는다.
    """
    lock_team_stats(db, team_id)
    merged_into = dict(db.execute(
        select(Player.id, Player.merged_into_player_id).where(Player.team_id == team_id, Player.merged_into_player_id.is_not(None))
    ).tuples().all())

    def canonical(pid: int) -> int:
        """병합된 게스트는 회원으로 — 게스트 시절 받은 지목 · 함께 참석도 회원 몫이다 (rating_service 와 같은 규칙)."""
        seen = set()
        while pid in merged_into and pid not in seen:
            seen.add(pid)
            pid = merged_into[pid]
        return pid

    events = db.execute(
        select(Event.id, Event.event_date).where(Event.team_id == team_id, Event.status != EventStatus.CANCELED).order_by(Event.event_date.desc(), Event.id.desc())
    ).all()
    event_ids = [eid for eid, _ in events]  # 비어 있어도 끝까지 간다 — 남은 투표가 없으면 기존 선호를 비워야 한다
    att_rows = db.execute(
        select(EventAttendance.event_id, EventAttendance.player_id).where(EventAttendance.event_id.in_(event_ids), EventAttendance.status == AttendanceStatus.ATTEND)
    ).all()
    attend: dict[int, set[int]] = defaultdict(set)  # event_id → player_ids
    for eid, pid in att_rows:
        attend[eid].add(canonical(pid))
    vote_rows = db.execute(
        select(PostGameSurvey.event_id, PostGameSurvey.respondent_player_id, PostGameVote.target_player_id)
        .join(PostGameVote, PostGameVote.survey_id == PostGameSurvey.id)
        .where(PostGameSurvey.event_id.in_(event_ids), PostGameVote.vote_type == VoteType.PLAY_AGAIN)
    ).all()
    voted: dict[tuple[int, int], set[int]] = defaultdict(set)  # (from, to) → event_ids
    for eid, frm, to in vote_rows:
        frm, to = canonical(frm), canonical(to)
        if frm != to:  # 내 게스트 기록을 내가 지목한 것은 합친 뒤 자기 지목이 된다
            voted[(frm, to)].add(eid)

    # 지목이 한 번이라도 있는 방향 쌍만 계산 (그 외 페어는 행을 만들지 않는다 — "케미 0점" 오독 방지)
    pairs = {tuple(sorted(k)) for k in voted}
    # 이 팀 선수의 기존 행 전부 — 지금 투표가 남은 쌍만 읽으면, 투표가 모두 사라진 쌍(일정 삭제 등)의 선호가 초기화되지 않는다
    team_players = select(Player.id).where(Player.team_id == team_id)
    existing = {(c.player_a_id, c.player_b_id): c for c in db.scalars(
        select(ChemistryScore).where(ChemistryScore.player_a_id.in_(team_players), ChemistryScore.player_b_id.in_(team_players))
    ).all()}
    kept = set()
    new_rows: list[dict] = []
    for a, b in pairs:
        common = [eid for eid in event_ids if a in attend[eid] and b in attend[eid]]  # 최신순
        together = len(common)
        p_ab = _directional_pref(common, voted.get((a, b), set()))
        p_ba = _directional_pref(common, voted.get((b, a), set()))
        values = {
            "together_events": together, "pref_score": Decimal(str(round((p_ab + p_ba) / 2, 2))),
            "pref_mutual": bool(voted.get((a, b))) and bool(voted.get((b, a))),
        }
        row = existing.get((a, b))
        if row is None:
            new_rows.append({"player_a_id": a, "player_b_id": b, **values})
        else:
            for k, v in values.items():
                setattr(row, k, v)
        kept.add((a, b))
    if new_rows:
        stmt = pg_insert(ChemistryScore).values(new_rows)
        db.execute(stmt.on_conflict_do_update(
            constraint="uq_chemistry_scores_pair",
            set_={k: stmt.excluded[k] for k in ("together_events", "pref_score", "pref_mutual")},
        ))
    # 투표가 모두 사라진 페어의 pref 는 비운다 (synergy 필드는 그대로)
    for key, row in existing.items():
        if key not in kept and (row.pref_score is not None or row.pref_mutual):
            row.pref_score = None
            row.pref_mutual = False
    _recompute_best_scores(db, team_id, [(eid, d) for eid, d in events])
    db.flush()
    return len(pairs)


def _directional_pref(common_events_desc: list[int], voted_events: set[int]) -> float:
    """한 방향(from→to) 선호 비율. 최신순 k번째 회차 지목에 0.9^k 가중, 함께 참석 회차 수로 나눠 0~1 클립 (스펙 4.1절)."""
    s = sum(DECAY**k for k, eid in enumerate(common_events_desc) if eid in voted_events)
    return min(1.0, s / max(len(common_events_desc), 1))


def _recompute_best_scores(db: Session, team_id: int, events: list[tuple[int, date]]) -> None:
    """player_profiles.peer_vote_score = 최근 90일 BEST_PERFORMER 지목 수. **표시 전용** — 실력 산출에 쓰지 않는다.
    `events` 는 (id, 날짜) 목록 — 호출자가 이미 읽은 것을 다시 조회하지 않는다."""
    since = datetime.now(ZoneInfo(get_settings().timezone)).date().toordinal() - BEST_WINDOW_DAYS
    recent = [eid for eid, d in events if d.toordinal() >= since]
    counts: dict[int, int] = defaultdict(int)
    if recent:
        for pid, n in db.execute(
            select(PostGameVote.target_player_id, func.count()).join(PostGameSurvey, PostGameSurvey.id == PostGameVote.survey_id)
            .where(PostGameSurvey.event_id.in_(recent), PostGameVote.vote_type == VoteType.BEST_PERFORMER)
            .group_by(PostGameVote.target_player_id)
        ).all():
            counts[pid] = n
    for prof in db.scalars(select(PlayerProfile).join(Player, Player.id == PlayerProfile.player_id).where(Player.team_id == team_id)).all():
        prof.peer_vote_score = Decimal(counts.get(prof.player_id, 0))


# ---------------------------------------------------------------------------
# F11: 나와 잘 맞는 참여자 (투표 데이터만)
# ---------------------------------------------------------------------------


def compatible(db: Session, player: Player) -> list[CompatiblePlayer]:
    """상호 지목 / 나를 뽑아준 횟수 / 내가 뽑은 횟수 / 함께 뛴 쿼터. 성과 지표는 넣지 않는다 (9.4절 F11)."""
    team_events = [e.id for e in db.scalars(select(Event).where(Event.team_id == player.team_id)).all()]
    if not team_events:
        return []
    rows = db.execute(
        select(PostGameSurvey.respondent_player_id, PostGameVote.target_player_id, PostGameVote.vote_type)
        .join(PostGameVote, PostGameVote.survey_id == PostGameSurvey.id)
        .where(PostGameSurvey.event_id.in_(team_events))
    ).all()
    play_again_from_me, play_again_to_me = set(), set()
    best_from_me: dict[int, int] = defaultdict(int)
    best_to_me: dict[int, int] = defaultdict(int)
    for frm, to, vt in rows:
        if vt == VoteType.PLAY_AGAIN:
            if frm == player.id:
                play_again_from_me.add(to)
            if to == player.id:
                play_again_to_me.add(frm)
        else:
            if frm == player.id:
                best_from_me[to] += 1
            if to == player.id:
                best_to_me[frm] += 1
    others = play_again_from_me | play_again_to_me | set(best_from_me) | set(best_to_me)
    if not others:
        return []
    # 같은 팀(사이드)으로 함께 출전한 쿼터 수
    my_q = db.execute(select(QuarterLineup.quarter_id, QuarterLineup.side).where(QuarterLineup.player_id == player.id)).all()
    my_sides = dict(my_q)
    together: dict[int, int] = defaultdict(int)
    if my_sides:
        for pid, qid, side in db.execute(
            select(QuarterLineup.player_id, QuarterLineup.quarter_id, QuarterLineup.side)
            .where(QuarterLineup.quarter_id.in_(list(my_sides)), QuarterLineup.player_id.in_(others))
        ).all():
            if my_sides.get(qid) == side:
                together[pid] += 1
    players = {p.id: p for p in db.scalars(select(Player).where(Player.id.in_(others)).options(*PLAYER_LOAD)).all()}
    out = [
        CompatiblePlayer(
            player=to_card(players[pid]), mutual_play_again=pid in play_again_from_me and pid in play_again_to_me,
            voted_me_best=best_to_me.get(pid, 0), i_voted_best=best_from_me.get(pid, 0), together_quarters=together.get(pid, 0),
        )
        for pid in others if pid in players
    ]
    out.sort(key=lambda c: (not c.mutual_play_again, -(c.voted_me_best + c.i_voted_best), -c.together_quarters, c.player.display_name))
    return out


# ---------------------------------------------------------------------------
# 선수 통계 (F11 · S-17 기록 · 매니저 실력 지표 화면)
# ---------------------------------------------------------------------------


AXIS_RANK_MIN_SAMPLE = 4  # 이보다 적으면 "상위/하위" 를 말하지 않는다 — 3명 중 2등은 정보가 아니다
_AXIS_COLUMNS = ("shooting", "ball_handling", "passing", "defense", "rebound_post", "stamina")


def _axis_ranks(db: Session, player: Player, mine: dict[str, Decimal | None]) -> dict:
    """세부 능력 6축의 팀 내 상대 위치. 축마다 값의 분포가 달라(골밑은 키 때문에 0·10 이 거의 안 나온다)
    절대 점수는 오독되므로, 같은 팀 활동 참가자 중 나보다 낮은 비율(백분위)과 3단계 위치로 바꿔 준다."""
    from app.models import PlayerProfile
    from app.schemas.peer import AxisRank

    rows = db.execute(
        select(*[getattr(PlayerProfile, f"skill_{c}") for c in _AXIS_COLUMNS])
        .join(Player, Player.id == PlayerProfile.player_id)
        .where(Player.team_id == player.team_id, Player.status == PlayerStatus.ACTIVE, Player.merged_into_player_id.is_(None))
    ).all()
    out: dict[str, AxisRank] = {}
    for i, axis in enumerate(_AXIS_COLUMNS):
        me = mine.get(axis)
        values = [float(r[i]) for r in rows if r[i] is not None]
        if me is None or len(values) < AXIS_RANK_MIN_SAMPLE:
            out[axis] = AxisRank(level=None, percentile=None, sample=len(values))
            continue
        v = float(me)
        below = sum(1 for x in values if x < v)
        ties = sum(1 for x in values if x == v) - 1  # 본인 제외
        pct = round(100 * (below + 0.5 * max(ties, 0)) / max(len(values) - 1, 1))
        level = "HIGH" if pct >= 67 else "LOW" if pct <= 33 else "MID"
        out[axis] = AxisRank(level=level, percentile=pct, sample=len(values))
    return out


def player_stats(db: Session, player: Player, *, detailed: bool) -> PlayerStats:
    """참여 이력·쿼터 기록·마진 추이. `detailed`(매니저/ADMIN)면 실력 수치·사전값·정렬 순위·투표 수·변동 이력까지.

    플레이어 본인에게는 수치를 주지 않는다 (FR-28 · 9.2절 표시 정책). 마진은 원시 코트 마진의 시간 정규화 값이라
    "실력"이 아니라 "그 쿼터의 결과"다 — 화면에서도 그렇게만 설명한다.
    """
    from app.models import ManagerRanking, ManagerRankingEntry, Quarter, SkillRatingHistory
    from app.models.enums import Side
    from app.schemas.peer import MarginPoint, QuarterRecord, RankInfo, RatingChange
    from app.services import ranking_service
    from app.services.player_service import grade_of, to_card

    prof = player.profile
    # 병합된 게스트 행까지 포함 (기록은 회원 쪽으로 합산)
    ids = [player.id] + [pid for (pid,) in db.execute(select(Player.id).where(Player.merged_into_player_id == player.id)).all()]

    rows = db.execute(
        select(QuarterLineup, Quarter, Event)
        .join(Quarter, Quarter.id == QuarterLineup.quarter_id)
        .join(Event, Event.id == Quarter.event_id)
        .where(QuarterLineup.player_id.in_(ids), Event.status != EventStatus.CANCELED)
        .order_by(Event.event_date.desc(), Quarter.quarter_no.desc())
    ).all()
    records: list[QuarterRecord] = []
    by_event: dict[int, list[QuarterLineup]] = defaultdict(list)
    ev_meta: dict[int, Event] = {}
    positions: dict[str, int] = defaultdict(int)
    for lu, q, ev in rows:
        by_event[ev.id].append(lu)
        ev_meta[ev.id] = ev
        if lu.position:
            positions[str(lu.position)] += 1
        my = q.black_score if lu.side == Side.BLACK else q.white_score
        their = q.white_score if lu.side == Side.BLACK else q.black_score
        records.append(
            QuarterRecord(
                event_id=ev.id, event_date=ev.event_date.isoformat(), quarter_no=q.quarter_no, side=str(lu.side),
                squad_no=q.home_squad_no if lu.side == Side.BLACK else q.away_squad_no,
                my_score=my, their_score=their, black_score=q.black_score, white_score=q.white_score,
                raw_margin=lu.raw_margin, normalized_margin=lu.normalized_margin, position=str(lu.position) if lu.position else None,
            )
        )
    trend = []
    for eid, lus in sorted(by_event.items(), key=lambda kv: (ev_meta[kv[0]].event_date, kv[0])):
        ms = [float(l.normalized_margin) for l in lus]
        trend.append(
            MarginPoint(
                event_id=eid, event_date=ev_meta[eid].event_date.isoformat(), title=ev_meta[eid].title, quarters=len(lus),
                avg_normalized_margin=Decimal(str(round(sum(ms) / len(ms), 2))), wins=sum(1 for l in lus if l.raw_margin > 0),
                losses=sum(1 for l in lus if l.raw_margin < 0),
            )
        )
    # 참석 회차 · 받은 지목 수 · 상호 지목 수를 스칼라 서브쿼리 세 개로 한 번에 읽는다 (왕복 1번)
    attended_q = (
        select(func.count()).select_from(EventAttendance).join(Event, Event.id == EventAttendance.event_id)
        .where(EventAttendance.player_id.in_(ids), EventAttendance.status == AttendanceStatus.ATTEND, Event.status != EventStatus.CANCELED,
               Event.event_date <= datetime.now(ZoneInfo(get_settings().timezone)).date())
    ).scalar_subquery()
    received_q = select(func.count()).select_from(PostGameVote).where(PostGameVote.target_player_id.in_(ids), PostGameVote.vote_type == VoteType.PLAY_AGAIN).scalar_subquery()
    mutual_q = (
        select(func.count()).select_from(ChemistryScore)
        .where(((ChemistryScore.player_a_id == player.id) | (ChemistryScore.player_b_id == player.id)), ChemistryScore.pref_mutual.is_(True))
    ).scalar_subquery()
    attended, received, mutual = db.execute(select(attended_q, received_q, mutual_q)).one()
    attended = attended or 0
    stats = PlayerStats(
        # 이 API 는 본인 또는 매니저만 부를 수 있으므로 등급은 항상 보여 준다. 수치·근거는 아래에서 매니저에게만 붙인다
        player=to_card(player, include_grade=True), events_attended=attended, quarters_played=len(records),
        position_distribution=dict(positions), margin_trend=trend, recent_quarters=records[:200],
    )
    stats.skill_grade = grade_of(player)  # 등급은 본인에게도 보여 준다
    if not detailed:
        return stats

    stats.skill_overall = prof.skill_overall if prof else None
    stats.prior_overall = prof.prior_overall if prof else None
    stats.prior_source = str(prof.prior_source) if prof and prof.prior_source else None
    stats.skill_confidence = prof.skill_confidence if prof else None
    stats.cumulative_residual = prof.cumulative_residual if prof else None
    if prof:
        stats.skill_axes = {
            "shooting": prof.skill_shooting, "ball_handling": prof.skill_ball_handling, "passing": prof.skill_passing,
            "defense": prof.skill_defense, "rebound_post": prof.skill_rebound_post, "stamina": prof.skill_stamina,
        }
        stats.skill_axes_rank = _axis_ranks(db, player, stats.skill_axes)
    active = db.scalar(
        select(ManagerRanking).where(ManagerRanking.team_id == player.team_id, ManagerRanking.is_active.is_(True))
        .order_by(ManagerRanking.created_at.desc(), ManagerRanking.id.desc()).limit(1)
    )
    if active:
        rows = db.execute(
            select(ManagerRankingEntry, Player.merged_into_player_id).join(Player, Player.id == ManagerRankingEntry.player_id)
            .where(ManagerRankingEntry.ranking_id == active.id)
        ).all()  # 병합 포인터를 같은 쿼리로 (선수 기록 화면 쿼리 예산)
        entries = ranking_service.effective_entries(db, [e for e, _ in rows], {e.player_id: t for e, t in rows if t is not None})
        mine = next((e for e in entries if e.player_id == player.id), None)
        if mine:
            stats.manager_rank = RankInfo(rank_no=mine.rank_no, tier=ranking_service.tiers_of(entries)[player.id], total=len(entries), ranked_at=active.created_at)
    stats.play_again_received = received or 0
    stats.play_again_mutual = mutual or 0
    hist = db.scalars(
        select(SkillRatingHistory).where(SkillRatingHistory.player_id.in_(ids)).order_by(SkillRatingHistory.created_at.desc(), SkillRatingHistory.id.desc()).limit(200)
    ).all()
    stats.history = [
        RatingChange(source=str(h.source), before_value=h.before_value, after_value=h.after_value, delta=h.delta, reason=h.reason, created_at=h.created_at)
        for h in hist
    ]
    return stats


def _period_range(period: str) -> tuple[date, date]:
    """"2026-09"(월) 또는 "2026-Q3"(분기) 를 [시작일, 끝일) 로. 형식이 아니면 400."""
    try:
        if "-Q" in period:
            y, q = period.split("-Q")
            if not 1 <= int(q) <= 4:
                raise ValueError(period)
            lo = date(int(y), (int(q) - 1) * 3 + 1, 1)
            hi = date(int(y) + (int(q) == 4), 1 if int(q) == 4 else int(q) * 3 + 1, 1)
        elif len(period) == 7 and period[4] == "-":
            y, mth = period.split("-")
            if not 1 <= int(mth) <= 12:
                raise ValueError(period)
            lo = date(int(y), int(mth), 1)
            hi = date(int(y) + (int(mth) == 12), 1 if int(mth) == 12 else int(mth) + 1, 1)
        else:
            raise ValueError(period)
    except ValueError:
        raise errors.ValidationError(L("기간을 다시 골라 주세요.", "Pick the period again.")) from None
    return lo, hi


def leaderboard_periods(db: Session, team_id: int) -> list[str]:
    """기록이 있는 달만 최신순으로 ("2026-09"). 화면의 월 선택 목록이 이 값을 그대로 쓴다.

    "기록이 있다" = 취소되지 않은 지난 일정이 그 달에 하나라도 있다. 참석 응답만 있고 쿼터가 없는
    달도 참여율은 볼 수 있으므로 일정 기준으로 잡는다.
    """
    today = datetime.now(ZoneInfo(get_settings().timezone)).date()
    # to_char 를 두 번 쓰면 바인드 파라미터가 달라져 GROUP BY 가 같은 식으로 인식되지 않는다. 서브쿼리로 한 번만 만든다
    sub = (
        select(func.to_char(Event.event_date, "YYYY-MM").label("ym"))
        .where(Event.team_id == team_id, Event.status != EventStatus.CANCELED, Event.event_date <= today)
        .subquery()
    )
    return list(db.scalars(select(sub.c.ym).group_by(sub.c.ym).order_by(sub.c.ym.desc())).all())


def monthly_margin(db: Session, team_id: int, period: str):
    """월간 코트 마진 랭킹 (기록 탭). 순위 값은 출전 쿼터의 10분 환산 마진 **평균** — 합계는 많이 뛴 사람이 무조건 위로 간다.

    실력 지표가 아니라 그 달의 결과다 (9.1절: 팀이 하루 고정이라 이긴 팀 6~7명이 비슷한 값을 받는다). 그래서 잔차가
    아닌 원시 마진을 그대로 쓰고, 화면도 "코트 마진" 이라 부른다. 출전이 그 달 팀 전체 쿼터의 `margin_rank_min_share`
    미만이면 순위 없이 아래에 둔다 — 두 쿼터 뛰고 +12 인 사람이 1등이 되는 것을 막는다.
    병합된 게스트 기록은 회원 쪽으로 합산한다 (리더보드와 같은 규칙).
    """
    import math

    from app.models import Quarter
    from app.schemas.peer import MonthlyMarginEntry, MonthlyMarginView

    today = datetime.now(ZoneInfo(get_settings().timezone)).date()
    lo, hi = _period_range(period)
    event_ids = list(db.scalars(
        select(Event.id).where(Event.team_id == team_id, Event.status != EventStatus.CANCELED, Event.event_date <= today, Event.event_date >= lo, Event.event_date < hi)
    ).all())
    total = db.scalar(select(func.count()).select_from(Quarter).where(Quarter.event_id.in_(event_ids))) if event_ids else 0
    total = total or 0
    share = get_settings().margin_rank_min_share
    threshold = max(1, math.ceil(total * share)) if total else 0

    all_rows = db.execute(select(Player.id, Player.merged_into_player_id).where(Player.team_id == team_id)).all()
    merged_into = {pid: into for pid, into in all_rows if into is not None}

    def canonical(pid: int) -> int:
        seen: set[int] = set()
        while pid in merged_into and pid not in seen:
            seen.add(pid)
            pid = merged_into[pid]
        return pid

    players = db.scalars(
        select(Player).where(Player.team_id == team_id, Player.kind == PlayerKind.MEMBER, Player.status == PlayerStatus.ACTIVE, Player.merged_into_player_id.is_(None))
        .options(*PLAYER_LOAD)
    ).all()
    quarters: dict[int, int] = defaultdict(int)
    margin: dict[int, Decimal] = defaultdict(Decimal)
    wins: dict[int, int] = defaultdict(int)
    if event_ids:
        for pid, n, total_margin, n_wins in db.execute(
            select(
                QuarterLineup.player_id, func.count(), func.coalesce(func.sum(QuarterLineup.normalized_margin), 0),
                func.count().filter(QuarterLineup.normalized_margin > 0),
            )
            .join(Quarter, Quarter.id == QuarterLineup.quarter_id).where(Quarter.event_id.in_(event_ids)).group_by(QuarterLineup.player_id)
        ).all():
            quarters[canonical(pid)] += n
            margin[canonical(pid)] += Decimal(total_margin)
            wins[canonical(pid)] += n_wins
    entries = []
    for p in players:
        q = quarters[p.id]
        if q == 0:
            continue  # 그 달 출전이 없는 사람은 목록에 아예 넣지 않는다 (미달 목록이 팀원 전체가 되지 않게)
        avg = Decimal(str(round(float(margin[p.id]) / q, 1)))
        entries.append(MonthlyMarginEntry(
            rank=None, player=to_card(p, include_grade=False), avg_margin=avg, total_margin=Decimal(str(round(float(margin[p.id]), 1))),
            quarters=q, wins=wins[p.id], eligible=q >= threshold,
        ))
    entries.sort(key=lambda e: (not e.eligible, -float(e.avg_margin) if e.eligible else -e.quarters, e.player.display_name))
    # 같은 값이면 같은 순위 (1 · 1 · 3) — 이름순으로 한 명만 위에 올리지 않는다
    prev = None
    for i, e in enumerate(x for x in entries if x.eligible):
        if e.avg_margin != prev:
            rank, prev = i + 1, e.avg_margin
        e.rank = rank
    return MonthlyMarginView(period=period, total_quarters=total, threshold_quarters=threshold, min_share=share, items=entries)


def leaderboard(db: Session, team_id: int, *, metric: str, period: str | None, include_grade: bool) -> list:
    """팀 리더보드. metric: attendance(참여율) / quarters(출전 쿼터) / residual(기여 점수, 매니저).

    셋 다 `period` 로 좁힌다. 기여 점수는 프로필의 누적 총합이 아니라 그 기간 쿼터에 남긴 몫을 더한다
    (`quarter_lineups.residual`) — 총합만 쓰면 어느 달을 골라도 같은 값이 나온다.
    병합된 게스트의 기록은 회원 쪽으로 합산한다 (선수 상세 화면과 같은 규칙).
    """
    from app.models import Quarter
    from app.schemas.peer import LeaderboardEntry

    today = datetime.now(ZoneInfo(get_settings().timezone)).date()
    ev_stmt = select(Event.id).where(Event.team_id == team_id, Event.status != EventStatus.CANCELED, Event.event_date <= today)
    if period:
        lo, hi = _period_range(period)
        ev_stmt = ev_stmt.where(Event.event_date >= lo, Event.event_date < hi)
    event_ids = list(db.scalars(ev_stmt).all())

    # 병합 관계까지 알아야 게스트 시절 기록을 회원 쪽으로 합칠 수 있으므로 팀의 모든 참가자를 읽는다
    all_rows = db.execute(select(Player.id, Player.merged_into_player_id).where(Player.team_id == team_id)).all()
    merged_into = {pid: into for pid, into in all_rows if into is not None}

    def canonical(pid: int) -> int:
        seen: set[int] = set()
        while pid in merged_into and pid not in seen:
            seen.add(pid)
            pid = merged_into[pid]
        return pid

    players = db.scalars(
        select(Player).where(Player.team_id == team_id, Player.kind == PlayerKind.MEMBER, Player.status == PlayerStatus.ACTIVE, Player.merged_into_player_id.is_(None))
        .options(*PLAYER_LOAD)
    ).all()
    attended: dict[int, int] = defaultdict(int)
    eligible: dict[int, int] = defaultdict(int)  # 응답 행이 있는 회차 수 = 가입 이후 회차 (행은 일정 생성 시 활성 회원에게만 만들어진다)
    quarters: dict[int, int] = defaultdict(int)
    residuals: dict[int, Decimal] = defaultdict(Decimal)
    if event_ids:
        for pid, st, n in db.execute(
            select(EventAttendance.player_id, EventAttendance.status, func.count()).where(EventAttendance.event_id.in_(event_ids)).group_by(EventAttendance.player_id, EventAttendance.status)
        ).all():
            eligible[canonical(pid)] += n
            if st == AttendanceStatus.ATTEND:
                attended[canonical(pid)] += n
        for pid, n, res in db.execute(
            select(QuarterLineup.player_id, func.count(), func.coalesce(func.sum(QuarterLineup.residual), 0))
            .join(Quarter, Quarter.id == QuarterLineup.quarter_id)
            .where(Quarter.event_id.in_(event_ids))
            .group_by(QuarterLineup.player_id)
        ).all():
            quarters[canonical(pid)] += n
            residuals[canonical(pid)] += Decimal(res)
    out: list[tuple[bool, LeaderboardEntry]] = []
    for p in players:
        if metric == "attendance":
            n_el = eligible[p.id]
            value = Decimal(str(round(attended[p.id] / n_el, 2))) if n_el else Decimal(0)
            detail = L(f"{attended[p.id]}/{n_el}회", f"{attended[p.id]}/{n_el} events") if n_el else L("해당 없음", "No events")
            has_data = n_el > 0
        elif metric == "quarters":
            value, detail = Decimal(quarters[p.id]), L(f"{quarters[p.id]}쿼터", f"{quarters[p.id]} quarter{'' if quarters[p.id] == 1 else 's'}")
            has_data = quarters[p.id] > 0
        else:
            value = Decimal(str(round(float(residuals[p.id]), 1)))
            detail = L(f"출전 {quarters[p.id]}쿼터", f"Played {quarters[p.id]} quarter{'' if quarters[p.id] == 1 else 's'}") if quarters[p.id] else L("출전 없음", "Didn't play")
            has_data = quarters[p.id] > 0
        out.append((has_data, LeaderboardEntry(player=to_card(p, include_grade=include_grade), value=value, detail=detail)))
    # 그 기간에 기록이 아예 없는 사람은 맨 아래로. 0 을 성적으로 치면 못한 사람이 안 나온 사람보다 아래로 간다
    out.sort(key=lambda x: (not x[0], -float(x[1].value), x[1].player.display_name))
    # 같은 값이면 같은 순위 (1 · 1 · 3). 표시하는 값이 반올림한 값이라 화면에서 같아 보이면 같은 순위다
    prev = None
    for i, (has, e) in enumerate(out):
        if (has, e.value) != prev:
            rank, prev = i + 1, (has, e.value)
        e.rank = rank
    return [e for _, e in out]