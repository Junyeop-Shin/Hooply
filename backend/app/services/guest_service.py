"""게스트 서비스 — 등록·검색·수정·권한·병합 (설계서 F13 · 게스트 기능 설계).

게스트는 `players(kind=GUEST, user_id=NULL)` 행이다. 계정이 없으므로 로그인·설문·투표는 못 하지만
배정·쿼터 기록·투표의 **대상**은 된다 (3.1절). 이 모듈은 그 행의 생애주기를 다룬다.

권한 (스펙 3절): 등록은 팀원 누구나. 수정·삭제는 **등록자 본인(`created_by`) 또는 팀 매니저**.
아니면 403 FORBIDDEN_NOT_OWNER.

실력 (9.5절): 등록자가 등급(1~5)을 주면 클럽 내 분위수로 환산해 prior_overall, confidence 0.25.
미지정이면 클럽 평균(0), confidence 0 — 배정 화면에 `?` 배지가 붙는다.

병합 (6.2절, 13.2절 3항): 게스트가 정식 가입하면 매니저가 게스트 행의 `merged_into_player_id` 에 회원 행을
적고 status=LEFT, 지난 기록은 회원 행으로 옮긴다(merge_records — 옮긴 목록이 남아 `unmerge` 로 되돌릴 수 있다). `merge_candidates()` 는 "이름이 같은
게스트–회원 쌍" 을 힌트로 찾아 주지만 자동 병합하지는 않는다 (동명이인 위험).
"""

from __future__ import annotations

import unicodedata
from datetime import UTC, date, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core import errors
from app.core.config import get_settings
from app.core.i18n import L
from app.core.permissions import (  # noqa: F401 — 재노출 (아래 "권한" 주석)
    caller_player,
    can_manage_guest,
    is_manager,
)
from app.db.session import lock_team_stats
from app.models import Event, Player, PlayerPosition, PlayerProfile, SkillRatingHistory, Team, User
from app.models.enums import (
    PlayerKind,
    PlayerStatus,
    Position,
    PriorSource,
    RatingSource,
    TeamRole,
)
from app.services import merge_records
from app.services.player_service import PLAYER_LOAD

GUEST_GRADE_CONFIDENCE = Decimal("0.25")
GUEST_DEFAULT_CONFIDENCE = Decimal(0)


# ---------------------------------------------------------------------------
# 권한 — 판단 함수는 app/core/permissions.py 에 있다. 위 import 가 같은 이름으로 재노출하므로
# `guest_service.is_manager(...)` · `caller_player(...)` · `can_manage_guest(...)` 로 계속 부를 수 있다.
# ---------------------------------------------------------------------------


def require_guest(db: Session, player_id: int) -> Player:
    p = db.get(Player, player_id, options=PLAYER_LOAD)
    if p is None:
        raise errors.NotFound(L("이 사람을 찾을 수 없어요.", "Couldn't find this person."))
    if p.kind != PlayerKind.GUEST:
        raise errors.ValidationError(L("게스트만 이렇게 고칠 수 있어요.", "Only guests can be edited this way."))
    return p


# ---------------------------------------------------------------------------
# 실력 등급 → prior
# ---------------------------------------------------------------------------


def _member_priors(db: Session, team_id: int) -> list[Decimal]:
    return sorted(
        db.scalars(
            select(PlayerProfile.prior_overall)
            .join(Player, Player.id == PlayerProfile.player_id)
            .where(
                Player.team_id == team_id, Player.kind == PlayerKind.MEMBER, Player.status == PlayerStatus.ACTIVE,
                PlayerProfile.prior_overall.is_not(None),
            )
        ).all()
    )


def grade_to_prior(db: Session, team_id: int, grade: int, priors: list[Decimal] | None = None) -> Decimal:
    """등급 1~5 → prior_overall. 회원 prior 가 5개 이상이면 그 분포의 분위수, 아니면 선형(등급 3 = 0점, 한 칸 0.5점 —
    개인 실력 표준편차 1점(survey_service.PRIOR_SCALE)의 절반).
    여러 게스트를 한 번에 계산할 때는 회원 분포(priors)를 한 번 읽어 넘긴다."""
    if priors is None:
        priors = _member_priors(db, team_id)
    if len(priors) >= 5:
        q = (grade - 0.5) / 5.0
        idx = min(int(q * len(priors)), len(priors) - 1)
        return Decimal(priors[idx]).quantize(Decimal("0.1"))
    return Decimal(str((grade - 3) * 0.5)).quantize(Decimal("0.1"))


def apply_guest_grade(db: Session, guest: Player, grade: int | None, by_user_id: int | None) -> None:
    """게스트 등급(1~5, None = 팀 평균)을 사전값으로 바꾼다. 쿼터가 있으면 팀 전체를 다시 재생한다.

    첫 줄에서 팀 잠금을 건다 — 프로필을 먼저 쓰고 재계산에서 잠그면 교착이 났다 (quarter_service 모듈 docstring).
    """
    lock_team_stats(db, guest.team_id)
    from app.services import survey_service  # 순환 import 회피

    if guest.id in survey_service._active_ranking_z(db, guest.team_id):
        guest.guest_grade = grade  # 매니저 정렬에 든 게스트는 칸이 등급보다 앞선다 — 등급은 칸에서 빠지면 쓰인다
        return
    prof = guest.profile or PlayerProfile(player_id=guest.id)
    if guest.profile is None:
        guest.profile = prof
    before = prof.prior_overall
    if grade is None:
        priors = _member_priors(db, guest.team_id)
        after = (sum(priors) / len(priors)).quantize(Decimal("0.1")) if priors else Decimal("0.0")
        prof.prior_source = PriorSource.DEFAULT
        prof.skill_confidence = GUEST_DEFAULT_CONFIDENCE
    else:
        after = grade_to_prior(db, guest.team_id, grade)
        prof.prior_source = PriorSource.MANAGER
        prof.skill_confidence = max(prof.skill_confidence, GUEST_GRADE_CONFIDENCE)
    prof.prior_overall = after
    guest.guest_grade = grade  # 다시 초대 · 고치기 폼은 이 값으로 채운다 (0028)
    if prof.quarters_played == 0:
        prof.skill_overall = after + (prof.admin_adjust or Decimal(0))  # 쿼터가 있으면 아래 rating 재계산이 덮어쓴다
    if before != after:
        db.add(
            SkillRatingHistory(
                player_id=guest.id, source=RatingSource.MANAGER_ADJUST, before_value=before, after_value=after,
                delta=after - (before or Decimal(0)), ref_type="users", ref_id=by_user_id,
                reason=L(  # 이력에 저장하는 사유 — 고친 사람의 언어로 남는다
                    f"게스트 실력 {'미지정(팀 평균으로 계산)' if grade is None else f'등급 {grade}'}",
                    f"Guest skill: {'not set (counted at the team average)' if grade is None else f'grade {grade}'}",
                ),
            )
        )
    if prof.quarters_played:
        from app.services import rating_service

        db.flush()
        rating_service.recompute_team(db, guest.team_id)


def apply_guest_positions(db: Session, guest: Player, playable: list[Position] | None, preferred: Position | None) -> None:
    """None 이면 변경 없음. playable=[] 이면 전부 해제."""
    if playable is None and preferred is None:
        return
    current = {pp.position: pp for pp in guest.positions}
    if playable is not None:
        for pos, row in list(current.items()):
            if pos not in playable and (preferred is None or pos != preferred):
                db.delete(row)
                current.pop(pos)
        for pos in playable:
            current.setdefault(pos, PlayerPosition(player_id=guest.id, position=pos, can_play=True)).can_play = True
    if preferred is not None:
        for row in current.values():
            row.preference_rank = None
        row = current.setdefault(preferred, PlayerPosition(player_id=guest.id, position=preferred, can_play=True))
        row.can_play = True
        row.preference_rank = 1
    guest.positions = list(current.values())


# ---------------------------------------------------------------------------
# 등록 · 검색 · 수정
# ---------------------------------------------------------------------------


def find_similar(db: Session, team_id: int, display_name: str) -> list[Player]:
    """같은 팀에서 이름이 같은(대소문자·공백 무시) 미병합 게스트."""
    name = display_name.strip()
    return list(
        db.scalars(
            select(Player)
            .where(
                Player.team_id == team_id, Player.kind == PlayerKind.GUEST, Player.status == PlayerStatus.ACTIVE,
                Player.merged_into_player_id.is_(None), func.lower(Player.display_name) == name.lower(),
            )
            .options(*PLAYER_LOAD)
            .order_by(Player.joined_at.desc())
        ).all()
    )


def _name_key(name: str | None) -> str:
    """자동완성 비교용: 공백 제거 · 소문자 · 앞의 '게스트' 접두어 제거(`_norm_name`) 뒤 한글을 자모로 푼다(NFD).
    그래서 아직 받침을 치지 않은 "시" 도 "신준엽" 의 앞부분으로 잡힌다."""
    return unicodedata.normalize("NFD", _norm_name(unicodedata.normalize("NFC", name or "")))


def suggest_guests(db: Session, event: Event, q: str, limit: int = 8) -> list[tuple[Player, date | None, int]]:
    """이 팀에 게스트로 왔던 사람 중 이름이 `q` 로 시작하는 사람 — 최근에 온 순. 이 일정에 이미 참석인 사람은 뺀다.
    `q` 가 비면 전에 한 번이라도 온 게스트를 최근 순으로 — 게스트 시트의 "최근에 온 게스트" 체크 목록.

    반환 (게스트, 마지막으로 온 날, 온 횟수). 오늘까지의 일정만 센다 — 다음 주 일정에 미리 등록해 둔 것을 "지난번" 으로
    보이지 않게. 취소된 일정은 세지 않는다. 팀 게스트는 많아야 수백 명이라
    이름 비교는 파이썬에서 한다 (한글 자모 비교를 SQL 로 옮기지 않는다).
    """
    from app.models import EventAttendance
    from app.models.enums import AttendanceStatus, EventStatus

    key = _name_key(q)
    guests = db.scalars(
        select(Player).where(
            Player.team_id == event.team_id, Player.kind == PlayerKind.GUEST, Player.status == PlayerStatus.ACTIVE,
            Player.merged_into_player_id.is_(None),
        )
    ).all()
    hits = [g for g in guests if _name_key(g.display_name).startswith(key)]
    if not hits:
        return []
    ids = [g.id for g in hits]
    here = set(db.scalars(select(EventAttendance.player_id).where(
        EventAttendance.event_id == event.id, EventAttendance.player_id.in_(ids), EventAttendance.status == AttendanceStatus.ATTEND,
    )).all())
    stats = {pid: (last, n) for pid, last, n in db.execute(
        select(EventAttendance.player_id, func.max(Event.event_date), func.count())
        .join(Event, Event.id == EventAttendance.event_id)
        .where(
            EventAttendance.player_id.in_(ids), EventAttendance.status == AttendanceStatus.ATTEND, Event.status != EventStatus.CANCELED,
            Event.event_date <= datetime.now(ZoneInfo(get_settings().timezone)).date(),
        )
        .group_by(EventAttendance.player_id)
    ).all()}
    rows = [(g, *stats.get(g.id, (None, 0))) for g in hits if g.id not in here]
    if not key:
        rows = [r for r in rows if r[1] is not None]  # 빈 검색어는 실제로 온 적이 있는 사람만
    rows.sort(key=lambda r: (r[1] is None, -(r[1].toordinal() if r[1] else 0), r[0].display_name))
    top = rows[:limit]
    loaded = {p.id: p for p in db.scalars(select(Player).where(Player.id.in_([r[0].id for r in top])).options(*PLAYER_LOAD)).all()}
    return [(loaded[g.id], last, n) for g, last, n in top]


def search_guests(db: Session, team_id: int, q: str | None, min_events: int | None = None) -> list[Player]:
    """팀 게스트 — 이름순. `min_events` 를 주면 그만큼 이상 참석한 단골만, 많이 온 순 (실력 정렬에 넣을 후보)."""
    from app.models import EventAttendance
    from app.models.enums import AttendanceStatus, EventStatus

    stmt = (
        select(Player)
        .where(Player.team_id == team_id, Player.kind == PlayerKind.GUEST, Player.status == PlayerStatus.ACTIVE)
        .options(*PLAYER_LOAD)
    )
    if q:
        stmt = stmt.where(Player.display_name.ilike(f"%{q.strip()}%"))
    if min_events:
        came = (
            select(EventAttendance.player_id, func.count().label("n"))
            .join(Event, Event.id == EventAttendance.event_id)
            .where(
                EventAttendance.status == AttendanceStatus.ATTEND, Event.team_id == team_id, Event.status != EventStatus.CANCELED,
                Event.event_date <= datetime.now(ZoneInfo(get_settings().timezone)).date(),
            )
            .group_by(EventAttendance.player_id).subquery()
        )
        return list(db.scalars(stmt.join(came, came.c.player_id == Player.id).where(came.c.n >= min_events).order_by(came.c.n.desc(), Player.display_name)).all())
    return list(db.scalars(stmt.order_by(Player.display_name)).all())


def create_guest(
    db: Session, team: Team, creator: User, *, display_name: str, skill_grade: int | None,
    preferred_position: Position | None, playable_positions: list[Position], height_cm: int | None = None,
) -> Player:
    """새 게스트 행 + 프로필 + 포지션. flush 까지, commit 은 호출자."""
    lock_team_stats(db, team.id)  # 등급을 주면 팀 재계산까지 간다 — 첫 쓰기 전에 (잠금 순서)
    guest = Player(
        team_id=team.id, user_id=None, kind=PlayerKind.GUEST, display_name=display_name.strip(),
        role=TeamRole.PLAYER, status=PlayerStatus.ACTIVE, created_by=creator.id, joined_at=datetime.now(UTC), height_cm=height_cm,
    )
    guest.profile = PlayerProfile()
    db.add(guest)
    db.flush()
    apply_guest_grade(db, guest, skill_grade, creator.id)
    apply_guest_positions(db, guest, playable_positions, preferred_position)
    db.flush()
    return guest


def update_guest(
    db: Session, guest: Player, by: User, *, display_name: str | None = None, skill_grade: int | None = None,
    preferred_position: Position | None = None, playable_positions: list[Position] | None = None,
    grade_given: bool = False, height_cm: int | None = None, height_given: bool = False,
) -> Player:
    """보낸 필드만 바꾼다. `grade_given` 이 True 면 skill_grade=None 도 '미지정으로 되돌리기' 로 해석한다.
    `height_given` 도 같다 — 요청에 `height_cm: null` 을 명시하면 키를 지우고, 필드를 빼면 그대로 둔다."""
    lock_team_stats(db, guest.team_id)  # 등급을 바꾸면 팀 재계산까지 간다 — 이름 · 키를 쓰기 전에 (잠금 순서)
    if display_name is not None:
        guest.display_name = display_name.strip()
    if height_given or height_cm is not None:
        guest.height_cm = height_cm
    if grade_given:
        apply_guest_grade(db, guest, skill_grade, by.id)
    apply_guest_positions(db, guest, playable_positions, preferred_position)
    db.flush()
    return guest


# ---------------------------------------------------------------------------
# 병합
# ---------------------------------------------------------------------------


def merge(db: Session, guest: Player, into_player_id: int) -> Player:
    if guest.merged_into_player_id is not None:
        raise errors.AlreadyMerged()
    target = db.get(Player, into_player_id)
    if target is None or target.team_id != guest.team_id or target.kind != PlayerKind.MEMBER:
        raise errors.MergeKindMismatch()
    lock_team_stats(db, guest.team_id)  # 쓰기 전에 (잠금 순서)
    guest.merged_into_player_id = target.id
    guest.status = PlayerStatus.LEFT
    merge_records.move_to_member(db, guest.id, target.id)  # 지난 기록까지 회원 것으로 (되돌리면 그대로 돌려준다)
    db.add(
        SkillRatingHistory(
            player_id=target.id, source=RatingSource.MERGE, ref_type="players", ref_id=guest.id,
            reason=L(f"게스트 '{guest.display_name}' 기록 합침", f"Merged the records of guest '{guest.display_name}'"),  # 저장하는 사유 — 합친 사람의 언어로
        )
    )
    db.flush()
    from app.services import (  # 병합 즉시 게스트의 쿼터 · 정렬 자리 · 지목이 회원 것으로 합산되도록 재계산
        peer_service,
        rating_service,
        survey_service,
    )

    survey_service.recompute_team_priors(db, guest.team_id)  # 정렬 자리가 회원 ↔ 게스트로 옮겨 간다
    rating_service.recompute_team(db, guest.team_id)
    peer_service.recompute_team_chemistry(db, guest.team_id)  # 게스트 시절 받은 지목도 회원 몫으로 (되돌리면 다시 게스트로)
    db.commit()
    return target


def unmerge(db: Session, guest: Player) -> Player:
    """잘못 이어 준 기록을 되돌린다. 되돌린 짝(게스트, 그 회원)은 "다른 사람" 으로 남겨 병합 후보 · 본인 확인에 다시 뜨지 않게 한다."""
    if guest.merged_into_player_id is None:
        raise errors.NotFound(L("기록을 합친 적이 없는 게스트예요.", "This guest's records haven't been merged."))
    lock_team_stats(db, guest.team_id)  # 쓰기 전에 (잠금 순서)
    member = db.get(Player, guest.merged_into_player_id)
    merge_records.move_back(db, guest.id, guest.merged_into_player_id)
    guest.merged_into_player_id = None
    guest.status = PlayerStatus.ACTIVE
    if member is not None and member.user_id is not None:
        _mark_not_same(db, guest, member.user_id)
    db.flush()
    from app.services import peer_service, rating_service, survey_service

    survey_service.recompute_team_priors(db, guest.team_id)  # 정렬 자리가 회원 ↔ 게스트로 옮겨 간다
    rating_service.recompute_team(db, guest.team_id)
    peer_service.recompute_team_chemistry(db, guest.team_id)  # 게스트 시절 받은 지목도 회원 몫으로 (되돌리면 다시 게스트로)
    db.commit()
    return guest


def merged_guests(db: Session, team_id: int) -> list[tuple[Player, Player]]:
    """기록을 이어 준 (게스트, 회원) 쌍 — 매니저가 잘못 이어 준 것을 되돌릴 수 있게 (docs/09 3-4)."""
    guests = db.scalars(
        select(Player)
        .where(Player.team_id == team_id, Player.kind == PlayerKind.GUEST, Player.merged_into_player_id.is_not(None))
        .options(*PLAYER_LOAD)
        .order_by(Player.display_name)
    ).all()
    if not guests:
        return []
    members = {
        p.id: p for p in db.scalars(
            select(Player).where(Player.id.in_({g.merged_into_player_id for g in guests})).options(*PLAYER_LOAD)
        ).all()
    }
    return [(g, members[g.merged_into_player_id]) for g in guests if g.merged_into_player_id in members]


def _mark_not_same(db: Session, guest: Player, user_id: int) -> None:
    """(게스트, 회원 계정) 짝을 "다른 사람" 으로 남긴다 — 본인 확인 거절과 같은 기록(guest_claims DECLINED)이라
    그 회원의 홈에도, 매니저의 병합 후보에도 다시 뜨지 않는다."""
    from app.models import GuestClaim
    from app.models.enums import ClaimStatus

    row = db.scalar(select(GuestClaim).where(GuestClaim.guest_player_id == guest.id, GuestClaim.user_id == user_id))
    if row is None:
        db.add(GuestClaim(guest_player_id=guest.id, user_id=user_id, status=ClaimStatus.DECLINED))
    else:
        row.status = ClaimStatus.DECLINED


def dismiss_candidate(db: Session, guest: Player, member: Player) -> None:
    """매니저가 병합 후보 짝을 "다른 사람이에요" 로 숨긴다 (docs/09 3-5)."""
    if guest.kind != PlayerKind.GUEST or member.kind != PlayerKind.MEMBER or member.team_id != guest.team_id or member.user_id is None:
        raise errors.MergeKindMismatch()
    _mark_not_same(db, guest, member.user_id)
    db.commit()


def merge_candidates(db: Session, team_id: int) -> list[tuple[Player, Player, bool]]:
    """이름이 같은 (게스트, 회원, 본인 요청 여부) 쌍. 게스트가 회원가입 후 팀에 들어온 경우를 찾는 힌트.
    "다른 사람" 으로 남긴 짝(회원이 본인 확인을 거절했거나, 매니저가 숨겼거나, 이어 준 뒤 되돌린 짝)은 뺀다.
    회원이 "내 기록이 맞아요" 라고 한 짝(CONFIRMED)은 맨 앞에 둔다 — 합치는 것은 매니저가 한다."""
    from app.models import GuestClaim
    from app.models.enums import ClaimStatus

    guests = search_guests(db, team_id, None)
    if not guests:
        return []
    members = db.scalars(
        select(Player)
        .where(Player.team_id == team_id, Player.kind == PlayerKind.MEMBER, Player.status == PlayerStatus.ACTIVE)
        .options(*PLAYER_LOAD)
    ).all()
    # 회원 본인 확인(pending_claims)과 같은 정규화를 쓴다 — "게스트 허웅" 으로 등록된 게스트도 "허웅" 회원과 짝지어진다
    by_name: dict[str, list[Player]] = {}
    for m in members:
        for key in {_norm_name(m.display_name), _norm_name(m.user.name if m.user else None), _norm_name(m.user.nickname if m.user else None)} - {""}:
            by_name.setdefault(key, []).append(m)
    claims = {(gid, uid): st for gid, uid, st in db.execute(
        select(GuestClaim.guest_player_id, GuestClaim.user_id, GuestClaim.status).where(GuestClaim.guest_player_id.in_([g.id for g in guests]))
    ).tuples().all()}
    pairs = []
    for g in guests:
        for m in by_name.get(_norm_name(g.display_name), []):
            st = claims.get((g.id, m.user_id))
            if st != ClaimStatus.DECLINED:
                pairs.append((g, m, st == ClaimStatus.CONFIRMED))
    pairs.sort(key=lambda t: not t[2])  # 안정 정렬 — 본인 요청만 앞으로
    return pairs


# ---------------------------------------------------------------------------
# 본인 확인 병합 (사용자 요청 기능) — 가입한 회원이 같은 이름의 게스트 기록을 직접 가져간다
# ---------------------------------------------------------------------------


def _norm_name(name: str | None) -> str:
    """이름 비교용 정규화: 공백 제거, 소문자, 앞의 '게스트' 접두어 제거 ("게스트 허웅" ≒ "허웅")."""
    if not name:
        return ""
    n = "".join(name.split()).lower()
    return n.removeprefix("게스트")  # i18n-ok — 한국어로 적힌 이름의 접두어를 알아보는 비교 (입력 정규화)


def pending_claims(db: Session, user: User) -> list[tuple[Player, Player, dict]]:
    """이 사용자가 속한 팀마다, 이름이 같은 미병합 게스트 중 아직 확인/거절하지 않은 것. 반환 (게스트, 내 player, 요약)."""
    from app.models import Event, EventAttendance, GuestClaim, QuarterLineup
    from app.models.enums import AttendanceStatus, EventStatus

    my_names = {_norm_name(user.name), _norm_name(user.nickname)} - {""}
    if not my_names:
        return []
    mine = db.scalars(
        select(Player).where(Player.user_id == user.id, Player.kind == PlayerKind.MEMBER, Player.status == PlayerStatus.ACTIVE)
    ).all()
    decided = {gid for (gid,) in db.execute(select(GuestClaim.guest_player_id).where(GuestClaim.user_id == user.id)).all()}
    out = []
    for me in mine:
        guests = db.scalars(
            select(Player).where(
                Player.team_id == me.team_id, Player.kind == PlayerKind.GUEST, Player.status == PlayerStatus.ACTIVE,
                Player.merged_into_player_id.is_(None),
            ).options(*PLAYER_LOAD)
        ).all()
        for g in guests:
            if g.id in decided or _norm_name(g.display_name) not in my_names:
                continue
            rows = db.execute(
                select(Event.event_date).join(EventAttendance, EventAttendance.event_id == Event.id)
                .where(EventAttendance.player_id == g.id, EventAttendance.status == AttendanceStatus.ATTEND, Event.status != EventStatus.CANCELED)
                .order_by(Event.event_date.desc())
            ).all()
            quarters = db.scalar(select(func.count()).select_from(QuarterLineup).where(QuarterLineup.player_id == g.id)) or 0
            out.append((g, me, {"events_attended": len(rows), "quarters_played": quarters, "last_event_date": rows[0][0] if rows else None}))
    return out


def claim(db: Session, user: User, guest: Player, accept: bool) -> None:
    """확인이면 매니저에게 합쳐 달라는 요청(CONFIRMED)만 남기고, 거절이면 다시 묻지 않는다.
    바로 합치지 않는다 — 이름(닉네임)은 본인이 바꿀 수 있어 남의 게스트 기록을 가져갈 수 있기 때문이다. 합치기는 매니저가 한다."""
    from app.models import GuestClaim
    from app.models.enums import ClaimStatus

    if guest.kind != PlayerKind.GUEST or guest.merged_into_player_id is not None:
        raise errors.AlreadyMerged()
    me = db.scalar(
        select(Player).where(Player.user_id == user.id, Player.team_id == guest.team_id, Player.kind == PlayerKind.MEMBER, Player.status == PlayerStatus.ACTIVE)
    )
    if me is None:
        raise errors.NotAMember(L("이 팀에 속해 있어야 기록을 가져올 수 있어요.", "You have to be in this team to claim the records."))
    if _norm_name(guest.display_name) not in {_norm_name(user.name), _norm_name(user.nickname)}:
        raise errors.ForbiddenRole(L("이름이 같은 게스트 기록만 가져올 수 있어요. 다른 이름이면 매니저에게 기록을 합쳐 달라고 말해 주세요.", "You can only claim guest records with the same name as yours. If the name is different, ask a manager to merge the records."))
    existing = db.scalar(select(GuestClaim).where(GuestClaim.guest_player_id == guest.id, GuestClaim.user_id == user.id))
    if existing is None:
        existing = GuestClaim(guest_player_id=guest.id, user_id=user.id, status=ClaimStatus.DECLINED)
        db.add(existing)
    existing.status = ClaimStatus.CONFIRMED if accept else ClaimStatus.DECLINED
    db.commit()
