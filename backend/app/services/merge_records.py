"""게스트 → 회원 병합 때 지난 기록을 회원에게 옮기고(`move_to_member`), 되돌릴 때 그대로 돌려준다(`move_back`).

옮기는 것: 참석 응답 · 팀 배정 칸 · 배정 조건 · 쿼터 출전 · 받은 투표 · 전술 자리 · 실력 정렬 칸.
옮긴 행은 `player_merge_moves` 에 적는다. 같은 일정 · 쿼터 · 팀 배정에 게스트와 회원이 둘 다 있으면 같은 사람이
두 번이 되므로 한쪽을 지우고(참석은 더 확실한 응답이 남는다, 나머지는 회원 쪽이 남는다) 지운 행의 원래 모습을 적어 둔다.
게스트 자기 프로필 · 포지션 · 실력 이력은 옮기지 않는다 — 실력은 병합 뒤 다시 계산한다.
"""

import enum
from datetime import date, datetime
from decimal import Decimal

from fastapi.encoders import jsonable_encoder
from sqlalchemy import Table, delete, insert, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.base import Base
from app.models import AssignmentCandidate, Event, PlayerMergeMove
from app.models.enums import AttendanceStatus

# (테이블, 열, 겹침을 보는 열) — 겹침 열이 같은 회원 행이 이미 있으면 같은 사람이 두 번이 된다
_PLAIN: list[tuple[str, str, tuple[str, ...]]] = [
    ("assignment_constraints", "player_id", ()),
    ("event_attendances", "team_lock_request_player_id", ()),
    ("quarter_lineups", "player_id", ("quarter_id",)),
    ("post_game_votes", "target_player_id", ("survey_id", "vote_type")),
    ("event_play_assignments", "player_id", ("event_id", "squad_no", "play_key")),
    ("manager_ranking_entries", "player_id", ("ranking_id",)),
]
_ANSWER = {AttendanceStatus.PENDING: 0, AttendanceStatus.ABSENT: 1, AttendanceStatus.WAITLIST: 2, AttendanceStatus.ATTEND: 3}


def _t(name: str) -> Table:
    return Base.metadata.tables[name]


def _drop(db: Session, guest_id: int, table: str, col: str, row: dict) -> None:
    db.add(PlayerMergeMove(guest_player_id=guest_id, table_name=table, column_name=col, row_id=row["id"], snapshot=jsonable_encoder(row)))
    db.execute(delete(_t(table)).where(_t(table).c.id == row["id"]))


def _move(db: Session, guest_id: int, member_id: int, table: str, col: str, row_id: int) -> None:
    db.add(PlayerMergeMove(guest_player_id=guest_id, table_name=table, column_name=col, row_id=row_id))
    db.execute(update(_t(table)).where(_t(table).c.id == row_id).values({col: member_id}))


def _remap_original(db: Session, candidate_id: int, old: int, new: int) -> None:
    """후보안의 처음 편성(`metrics.original_squads`, "처음으로 되돌리기" 가 쓴다)도 같은 사람으로."""
    cand = db.get(AssignmentCandidate, candidate_id)
    orig = (cand.metrics or {}).get("original_squads")
    if orig:
        cand.metrics = {**cand.metrics, "original_squads": {no: [new if p == old else p for p in ids] for no, ids in orig.items()}}


def _candidate_of_squad(db: Session, squad_id: int) -> int:
    sq = _t("assignment_squads")
    return db.scalar(select(sq.c.candidate_id).where(sq.c.id == squad_id))


def move_to_member(db: Session, guest_id: int, member_id: int) -> None:
    """게스트 행을 가리키는 기록을 회원 행으로 옮긴다. flush 까지 — 재계산 · commit 은 호출자(guest_service.merge)."""
    db.flush()
    # 팀 배정 칸 — 같은 후보안에 회원이 이미 있으면 게스트 칸을 지운다
    sl, sq = _t("assignment_slots"), _t("assignment_squads")
    for row in db.execute(select(sl).where(sl.c.player_id == guest_id)).mappings().all():
        cand_id = _candidate_of_squad(db, row["squad_id"])
        member_in = db.scalar(
            select(sl.c.id).join(sq, sq.c.id == sl.c.squad_id).where(sq.c.candidate_id == cand_id, sl.c.player_id == member_id)
        )
        if member_in is not None:
            _drop(db, guest_id, "assignment_slots", "player_id", dict(row))
        else:
            _move(db, guest_id, member_id, "assignment_slots", "player_id", row["id"])
            _remap_original(db, cand_id, guest_id, member_id)
    # 참석 응답 — 같은 일정에 둘 다 있으면 더 확실한 응답(참석 > 대기 > 불참 > 미응답)을 남긴다. 같으면 회원 것
    at = _t("event_attendances")
    for g in db.execute(select(at).where(at.c.player_id == guest_id)).mappings().all():
        m = db.execute(select(at).where(at.c.event_id == g["event_id"], at.c.player_id == member_id)).mappings().first()
        if m is None:
            _move(db, guest_id, member_id, "event_attendances", "player_id", g["id"])
        elif _ANSWER[g["status"]] > _ANSWER[m["status"]]:
            _drop(db, guest_id, "event_attendances", "player_id", dict(m))
            _move(db, guest_id, member_id, "event_attendances", "player_id", g["id"])
        else:
            _drop(db, guest_id, "event_attendances", "player_id", dict(g))
            if g["status"] in (AttendanceStatus.ATTEND, AttendanceStatus.WAITLIST):
                from app.services import event_service  # 순환 import 방지

                event_service.promote_waitlist(db, db.get(Event, g["event_id"]))  # 다가오는 일정이면 빈자리를 대기자에게
    for table, col, keys in _PLAIN:
        t = _t(table)
        for row in db.execute(select(t).where(t.c[col] == guest_id)).mappings().all():
            dup = keys and db.scalar(select(t.c.id).where(t.c[col] == member_id, *(t.c[k] == row[k] for k in keys)))
            if dup:
                _drop(db, guest_id, table, col, dict(row))
            else:
                _move(db, guest_id, member_id, table, col, row["id"])
    db.flush()
    db.expire_all()  # 위는 Core 로 바꿨다 — 세션에 남은 객체가 옛 player_id 를 들고 있지 않게


def _restore(t: Table, snap: dict) -> dict:
    out = {}
    for k, v in snap.items():
        if v is not None:
            try:
                py = t.c[k].type.python_type
            except NotImplementedError:
                py = None
            if py is datetime:
                v = datetime.fromisoformat(v)
            elif py is date:
                v = date.fromisoformat(v)
            elif py is Decimal:
                v = Decimal(str(v))
            elif isinstance(py, type) and issubclass(py, enum.Enum):
                v = py(v)
        out[k] = v
    return out


def move_back(db: Session, guest_id: int, member_id: int) -> None:
    """`move_to_member` 를 되돌린다 — 옮긴 행은 게스트에게, 지운 행은 다시 넣는다. 그 뒤 회원에게 생긴 기록은 회원에게 남는다.
    flush 까지."""
    db.flush()
    logs = db.scalars(select(PlayerMergeMove).where(PlayerMergeMove.guest_player_id == guest_id).order_by(PlayerMergeMove.id)).all()
    for log in logs:
        if log.snapshot is None:
            t = _t(log.table_name)
            done = db.execute(
                update(t).where(t.c.id == log.row_id, t.c[log.column_name] == member_id).values({log.column_name: guest_id})
            ).rowcount
            if done and log.table_name == "assignment_slots":
                squad_id = db.scalar(select(t.c.squad_id).where(t.c.id == log.row_id))
                _remap_original(db, _candidate_of_squad(db, squad_id), member_id, guest_id)
    for log in logs:  # 옮긴 행을 먼저 돌려줘야 자리가 빈다 (예: 같은 일정의 회원 미응답 행)
        if log.snapshot is not None:
            t = _t(log.table_name)
            try:
                with db.begin_nested():
                    db.execute(insert(t).values(**_restore(t, log.snapshot)))
            except IntegrityError:
                pass  # 그사이 그 일정 · 쿼터가 지워졌거나 같은 자리가 다시 채워졌다 — 지금 상태를 둔다
        db.delete(log)
    db.flush()
    db.expire_all()
