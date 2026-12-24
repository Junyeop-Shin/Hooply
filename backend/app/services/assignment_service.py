"""팀 배정 실행 · 저장 · 고치기 · 확정 (설계서 9.5 ~ 9.6절 · F5 · F7 · F15 · F16).

탐색(검사 · 슈퍼노드 · 완전 탐색 · 지역 탐색 · 채점)은 `assignment_search`, 포지션 · 지표 · 설명 문구는
`assignment_explain` 에 있다. 이 모듈은 DB 를 읽고 쓰는 쪽 — 실행 저장, 수정 · 맞교체, 초기화, 확정, 확정 뒤 넣고 빼기, 조회.
"""

from __future__ import annotations

import itertools
from collections import defaultdict
from datetime import datetime
from decimal import Decimal
from statistics import mean

from sqlalchemy import func, select
from sqlalchemy.orm import Session, contains_eager, selectinload

from app.core import errors
from app.core.i18n import L, pick
from app.models import (
    AssignmentCandidate,
    AssignmentConstraint,
    AssignmentRun,
    AssignmentSlot,
    AssignmentSquad,
    ChemistryScore,
    Event,
    EventAttendance,
    Player,
    Quarter,
    User,
)
from app.models.enums import (
    AttendanceStatus,
    ConstraintType,
    EventStatus,
    PlayerStatus,
    Position,
    Strategy,
    TeamRole,
    squad_name_en,
)
from app.schemas.assignment import (
    AdoptedAssignment,
    AssignmentRunRequest,
    AssignmentRunView,
    CandidateView,
    ConstraintSet,
    ConstraintViolation,
    Exchange,
    MovePlayer,
    PinConstraint,
    SwapPair,
    UnassignedAttendee,
    ValidateResult,
)
from app.schemas.common import SquadView
from app.services.assignment_explain import (
    EN_COPY,
    assign_positions,
    explain_manager,
    explain_player,
    explanation_of,
    in_both,
    metrics_of,
    public_metrics,
)
from app.services.assignment_search import (
    MAX_SUPERNODES,
    MIN_SQUAD,
    SQUAD_NAMES,
    STRATEGY_WEIGHTS,
    W_FAIR,
    W_GUEST,
    Prepared,
    RosterPlayer,
    Scored,
    _partition_msg,
    _raise_violations,
    _roster_from,
    _squad_sizes,
    _validate_prepared,
    _warn_uneven,
    enumerate_partitions,
    prepare,
    score_partition,
    score_partitions,
    search_partitions,
)
from app.services.player_service import PLAYER_LOAD, to_card

# ---------------------------------------------------------------------------
# 입력 읽기 — 참석자 · 선호 조합 · 최근 같은 팀
# ---------------------------------------------------------------------------


def build_roster(db: Session, event: Event) -> list[RosterPlayer]:
    """이 회차 ATTEND 참가자를 배정 입력으로 변환한다."""
    rows = db.execute(
        select(Player)
        .join(EventAttendance, EventAttendance.player_id == Player.id)
        .where(EventAttendance.event_id == event.id, EventAttendance.status == AttendanceStatus.ATTEND)
        .options(*PLAYER_LOAD)
        .order_by(Player.display_name)
    ).scalars().all()
    return _roster_from(rows)


def _load_pref_pairs(db: Session, player_ids: list[int]) -> dict[tuple[int, int], float]:
    """선호 조합 (9.4절 1차 층): chemistry_scores.pref_score, 상호 지목이면 가중."""
    rows = db.scalars(
        select(ChemistryScore).where(ChemistryScore.player_a_id.in_(player_ids), ChemistryScore.player_b_id.in_(player_ids))
    ).all()
    out = {}
    for r in rows:
        if r.pref_score is None:
            continue
        out[(r.player_a_id, r.player_b_id)] = float(r.pref_score) * (1.5 if r.pref_mutual else 1.0)
    return out


def _load_recent_pairs(db: Session, event: Event, limit_events: int = 3) -> set[tuple[int, int]]:
    """최근 회차에서 같은 팀이었던 쌍 (w_fair). 회차 수와 무관하게 쿼리 두 번."""
    prev_ids = list(db.scalars(
        select(Event.id).where(Event.team_id == event.team_id, Event.id != event.id, Event.event_date <= event.event_date)
        .order_by(Event.event_date.desc(), Event.id.desc()).limit(limit_events)
    ).all())
    if not prev_ids:
        return set()
    rows = db.execute(
        select(AssignmentSquad.id, AssignmentSlot.player_id)
        .join(AssignmentSlot, AssignmentSlot.squad_id == AssignmentSquad.id)
        .join(AssignmentCandidate, AssignmentCandidate.id == AssignmentSquad.candidate_id)
        .join(AssignmentRun, AssignmentRun.id == AssignmentCandidate.run_id)
        .where(AssignmentRun.event_id.in_(prev_ids), AssignmentCandidate.is_adopted.is_(True))
    ).all()
    by_squad: dict[int, list[int]] = defaultdict(list)
    for squad_id, pid in rows:
        by_squad[squad_id].append(pid)
    pairs: set[tuple[int, int]] = set()
    for ids in by_squad.values():
        pairs.update(itertools.combinations(sorted(ids), 2))
    return pairs


# ---------------------------------------------------------------------------
# 실행 · 저장
# ---------------------------------------------------------------------------


def validate(db: Session, event: Event, body: AssignmentRunRequest) -> ValidateResult:
    """실행 전 프리플라이트 (아무것도 쓰지 않는다). 쿼터 기록이 있는 일정은 `run()` 이 422 ASSIGNMENT_LOCKED 로 막으므로
    여기서도 같은 코드를 violations 에 담아 실행 버튼을 미리 끈다 — 예외는 던지지 않는다 (검사 결과를 돌려주는 API)."""
    if is_locked(db, event.id):
        return ValidateResult(
            feasible=False,
            violations=[ConstraintViolation(code="ASSIGNMENT_LOCKED", message=pick(errors.AssignmentLocked.message))],
        )
    return _validate_prepared(prepare(build_roster(db, event), body))


def run(db: Session, event: Event, by: User, body: AssignmentRunRequest) -> tuple[AssignmentRun, list[str]]:
    """배정 실행: 검증 → 완전 탐색 → 전략별 후보안 저장. 반환: (저장된 실행, 경고 문구).

    실행 기록을 쌓아 두지 않는다. 확정하지 않고 흘려보낸 지난 실행은 여기서 지우고, 확정한 편성만
    `adopt()` 때까지 남긴다 — 그래야 새 안을 짜 보는 동안에도 플레이어에게 직전 배정이 계속 보인다.
    돌려주는 실행은 후보안·팀·슬롯·제약까지 다 읽어 둔 상태라, 응답을 만들 때 관계를 하나씩 다시 읽지 않는다.
    """
    if event.status == EventStatus.CANCELED:
        raise errors.ValidationError(L("취소된 일정은 배정할 수 없어요.", "You can't split squads for a canceled event."))
    _lock_event(db, event.id)  # 같은 일정의 실행 · 확정이 겹치지 않게 (지난 실행 정리와 확정이 서로를 지우지 않게)
    ensure_unlocked(db, event.id)
    roster = build_roster(db, event)
    prep = prepare(roster, body)
    vr = _validate_prepared(prep)
    if not vr.feasible:
        _raise_violations(vr)
    ids = [r.id for r in roster]
    pref_pairs = _load_pref_pairs(db, ids)
    recent = _load_recent_pairs(db, event)
    if body.team_count == 2 and len(prep.supernodes) <= MAX_SUPERNODES:
        scored = score_partitions(prep, list(enumerate_partitions(prep)), pref_pairs, recent)
        search, evaluated = "exhaustive", len(scored)
    else:  # 3팀, 또는 18명(묶음 뒤)이 넘는 2팀 — 완전 탐색은 너무 오래 걸린다
        scored, evaluated = search_partitions(prep, pref_pairs, recent, body.strategies)
        search = "local_search"
    if not scored:  # 검사는 통과했는데 탐색이 편성을 못 찾았다 — 500 대신 조건 오류로
        raise errors.LockPartitionInfeasible(_partition_msg(prep))
    if any(s.hard_ok for s in scored):
        pool = [s for s in scored if s.hard_ok]
    else:
        pool = scored
        prep.warnings.append(L(
            f"{'양 팀' if body.team_count == 2 else '모든 팀'}에 볼 운반·골밑을 맡을 사람을 모두 둘 수 없어, 이 조건은 빼고 나눴어요",
            "Not every squad can have someone to bring the ball up and someone to play inside, so the squads were split without that condition",
        ))

    used: set[tuple[int, ...]] = set()
    picks: list[tuple[Strategy, Scored]] = []
    for strategy in body.strategies:
        w = STRATEGY_WEIGHTS[strategy]
        ordered = sorted(pool, key=lambda s: s.total(w))
        pick = next((s for s in ordered if s.partition not in used), ordered[0])  # 후보안끼리 편성이 달라야 고를 이유가 생긴다
        used.add(pick.partition)
        picks.append((strategy, pick))
    if search == "local_search":  # 인원 경고는 실제로 고른 후보안 기준 (벌어진 안이 하나라도 있으면 그 인원으로)
        ideal = _squad_sizes(len(roster), body.team_count)
        uneven = next((s for _st, s in picks if sorted(len(x) for x in s.squads) != sorted(ideal)), None)
        if uneven is not None:
            prep.sizes = [len(x) for x in uneven.squads]
            _warn_uneven(prep, ideal)

    _drop_unadopted_runs(db, event)  # 검증을 통과한 뒤에 정리한다 — 실패한 실행 때문에 지난 안을 잃지 않도록
    run_row = AssignmentRun(
        event_id=event.id, executed_by=by.id, team_count=body.team_count,
        params={"strategies": [s.value for s in body.strategies], "weights": {k.value: v for k, v in STRATEGY_WEIGHTS.items()}, "w_fair": W_FAIR, "w_guest": W_GUEST, "search": search, "partitions_evaluated": evaluated,
                "warnings": list(prep.warnings)},  # 실행 응답에만 있으면 결과를 다시 열 때(GET) 사라진다 (docs/09 2-3). 후보안을 고른 뒤라 인원 경고까지 담긴다
        roster_snapshot=[
            {"player_id": r.id, "name": r.player.display_name, "kind": r.player.kind, "skill": round(r.skill, 2), "known": r.known,
             "playable": sorted(p.value for p in r.playable), "primary": r.primary.value if r.primary else None}
            for r in roster
        ],
    )
    db.add(run_row)
    db.flush()
    for gi, g in enumerate(prep.lock_groups):
        for pid in g:
            db.add(AssignmentConstraint(run_id=run_row.id, type=ConstraintType.LOCK, group_no=gi + 1, player_id=pid))
    for gi, g in enumerate(prep.separate_groups):
        for pid in g:
            db.add(AssignmentConstraint(run_id=run_row.id, type=ConstraintType.SEPARATE, group_no=gi + 1, player_id=pid))
    for p in prep.pin_list:
        db.add(AssignmentConstraint(run_id=run_row.id, type=ConstraintType.PIN, player_id=p.player_id, squad_no=p.squad_no))

    for strategy, pick in picks:
        _persist_candidate(db, run_row, strategy, pick, prep)
    db.commit()
    players = {r.id: r.player for r in roster}
    loaded = db.get(
        AssignmentRun, run_row.id,
        options=[
            selectinload(AssignmentRun.constraints),
            selectinload(AssignmentRun.candidates).selectinload(AssignmentCandidate.squads).selectinload(AssignmentSquad.slots),
        ],
        populate_existing=True,
    )
    loaded._roster_players = players  # type: ignore[attr-defined]  # run_view 가 선수를 다시 읽지 않도록 (명단은 방금 읽었다)
    return loaded, prep.warnings


def _drop_unadopted_runs(db: Session, event: Event) -> None:
    """확정되지 않은 지난 실행을 지운다. 확정된 편성은 새 안을 확정할 때까지 남겨 둔다."""
    for old_run in db.scalars(
        select(AssignmentRun).where(AssignmentRun.event_id == event.id)
        .options(selectinload(AssignmentRun.candidates))
    ).all():
        if not any(c.is_adopted for c in old_run.candidates):
            db.delete(old_run)
    db.flush()


def _persist_candidate(db: Session, run_row: AssignmentRun, strategy: Strategy, sc: Scored, prep: Prepared) -> AssignmentCandidate:
    """후보안 하나를 팀·슬롯까지 객체 그래프로 만들어 flush 한 번에 저장한다 (팀마다 따로 INSERT 하지 않는다)."""
    positions: dict[int, Position | None] = {}
    squads = []
    for i, s in enumerate(sc.squads):
        pos = assign_positions(s)
        positions.update(pos)
        squads.append(AssignmentSquad(
            squad_no=i + 1, squad_name=SQUAD_NAMES[i], avg_skill=Decimal(str(round(sc.terms["means"][i], 1))),
            slots=[AssignmentSlot(player_id=r.id, assigned_position=pos.get(r.id)) for r in s],
        ))
    for_manager, for_manager_en = in_both(lambda: explain_manager(sc, strategy, prep))
    for_player, for_player_en = in_both(lambda: explain_player(sc, positions))
    cand = AssignmentCandidate(
        run_id=run_row.id, strategy=strategy, total_score=Decimal(str(round(sc.total(STRATEGY_WEIGHTS[strategy]), 3))),
        metrics={
            **metrics_of(sc), "player_explanation": for_player, EN_COPY: {"manager": for_manager_en, "player": for_player_en},
            # 수동 수정 초기화용 원본 편성 (squad_no → player_ids)
            "original_squads": {str(i + 1): [r.id for r in s] for i, s in enumerate(sc.squads)},
        },
        explanation=for_manager, squads=squads,
    )
    db.add(cand)  # flush 는 run() 이 후보안을 다 만든 뒤 한 번에 (commit)
    return cand


# ---------------------------------------------------------------------------
# 조회 · 수정 · 확정
# ---------------------------------------------------------------------------


def _load_run(db: Session, run_id: int) -> AssignmentRun:
    r = db.get(
        AssignmentRun, run_id,
        options=[selectinload(AssignmentRun.constraints), selectinload(AssignmentRun.candidates).selectinload(AssignmentCandidate.squads).selectinload(AssignmentSquad.slots)],
    )
    if r is None:
        raise errors.NotFound(L("팀 배정 기록을 찾을 수 없어요.", "Couldn't find the squad split."))
    return r


def players_of(db: Session, ids: list[int]) -> dict[int, Player]:
    return {p.id: p for p in db.scalars(select(Player).where(Player.id.in_(ids)).options(*PLAYER_LOAD)).all()}


def _avg_height(players: list[Player]) -> float | None:
    hs = [h for h in ((p.height_cm if p.user is None else p.user.height_cm) for p in players) if h]  # 게스트 키(players.height_cm) 포함
    return round(mean(hs), 1) if hs else None


def squad_views(db: Session, cand: AssignmentCandidate, *, mask: bool, players: dict[int, Player] | None = None) -> list[SquadView]:
    """`players` 를 주면 참가자 조회를 건너뛴다 — 한 실행의 후보안 3개는 같은 사람들이라 한 번만 읽으면 된다."""
    ids = [s.player_id for sq in cand.squads for s in sq.slots]
    if players is None:
        players = players_of(db, ids)
    out = []
    for sq in sorted(cand.squads, key=lambda x: x.squad_no):
        rows = [players[s.player_id] for s in sq.slots if s.player_id in players]
        members = [to_card(p, include_grade=not mask) for p in rows]
        members.sort(key=lambda c: (c.kind == "GUEST", c.display_name))
        out.append(
            SquadView(
                squad_no=sq.squad_no, squad_name=sq.squad_name, avg_skill=None if mask else sq.avg_skill, members=members,
                assigned_positions={s.player_id: s.assigned_position for s in sq.slots},
                manual_override_ids=[s.player_id for s in sq.slots if s.is_manual_override],
                avg_height_cm=_avg_height(rows),
            )
        )
    return out


def constraints_of(run_row: AssignmentRun) -> ConstraintSet:
    locks: dict[int, list[int]] = defaultdict(list)
    seps: dict[int, list[int]] = defaultdict(list)
    pins = []
    for c in run_row.constraints:
        if c.type == ConstraintType.LOCK:
            locks[c.group_no].append(c.player_id)
        elif c.type == ConstraintType.SEPARATE:
            seps[c.group_no].append(c.player_id)
        else:
            pins.append(PinConstraint(player_id=c.player_id, squad_no=c.squad_no))
    return ConstraintSet(lock_groups=list(locks.values()), separate_groups=list(seps.values()), pins=pins)


def candidate_view(db: Session, cand: AssignmentCandidate, *, mask: bool = False, players: dict[int, Player] | None = None) -> CandidateView:
    return CandidateView(
        id=cand.id, strategy=cand.strategy, total_score=cand.total_score, metrics=public_metrics(cand),
        explanation=explanation_of(cand, mask=mask),
        is_adopted=cand.is_adopted, squads=squad_views(db, cand, mask=mask, players=players),
    )


def run_view(db: Session, run_row: AssignmentRun, warnings: list[str] | None = None) -> AssignmentRunView:
    ids = list({s.player_id for c in run_row.candidates for sq in c.squads for s in sq.slots})
    players = getattr(run_row, "_roster_players", None) or (players_of(db, ids) if ids else {})
    return AssignmentRunView(
        id=run_row.id, event_id=run_row.event_id, team_count=run_row.team_count, created_at=run_row.created_at,
        constraints=constraints_of(run_row), candidates=[candidate_view(db, c, players=players) for c in run_row.candidates],
        warnings=warnings if warnings is not None else list((run_row.params or {}).get("warnings", [])),
    )


def list_runs(db: Session, event: Event) -> list[AssignmentRunView]:
    rows = db.scalars(
        select(AssignmentRun).where(AssignmentRun.event_id == event.id)
        .options(selectinload(AssignmentRun.constraints), selectinload(AssignmentRun.candidates).selectinload(AssignmentCandidate.squads).selectinload(AssignmentSquad.slots))
        .order_by(AssignmentRun.created_at.desc())
    ).all()
    return [run_view(db, r) for r in rows]


def last_constraints(db: Session, event: Event) -> ConstraintSet:
    """직전 회차(같은 팀, 이 일정보다 앞선 일정)의 마지막 run 제약."""
    prev = db.scalar(
        select(AssignmentRun).join(Event)
        .where(Event.team_id == event.team_id, Event.id != event.id, Event.event_date <= event.event_date)
        .options(selectinload(AssignmentRun.constraints))
        .order_by(Event.event_date.desc(), AssignmentRun.created_at.desc())
        .limit(1)  # 없으면 지난 run 전부와 그 제약까지 읽어 온다
    )
    if prev is None:
        raise errors.NotFound(L("지난 일정의 팀 배정 기록이 없어요.", "There's no squad split from an earlier event."))
    return constraints_of(prev)


def get_run(db: Session, run_id: int) -> AssignmentRun:
    return _load_run(db, run_id)


def load_candidate(db: Session, candidate_id: int) -> AssignmentCandidate:
    # populate_existing: 슬롯의 squad_id 를 바꾼 뒤에도 식별 맵의 stale 컬렉션이 아니라 DB 상태를 다시 읽는다
    c = db.get(
        AssignmentCandidate, candidate_id,
        options=[selectinload(AssignmentCandidate.squads).selectinload(AssignmentSquad.slots), selectinload(AssignmentCandidate.run).selectinload(AssignmentRun.constraints)],
        populate_existing=True,
    )
    if c is None:
        raise errors.NotFound(L("배정안을 찾을 수 없어요.", "Couldn't find the option."))
    return c


def _separate_group_of(cand: AssignmentCandidate) -> dict[int, int]:
    """player_id → 갈라놓기 group_no. 갈라놓은 사람은 한 명만 옮길 수 없고 같은 그룹끼리 맞교체만 된다."""
    return {c.player_id: c.group_no for c in cand.run.constraints if c.type == ConstraintType.SEPARATE}


def _lock_groups_of(cand: AssignmentCandidate) -> dict[int, set[int]]:
    groups: dict[int, set[int]] = defaultdict(set)
    for c in cand.run.constraints:
        if c.type == ConstraintType.LOCK:
            groups[c.group_no].add(c.player_id)
    return {pid: members for members in groups.values() for pid in members}


def edit(
    db: Session, cand: AssignmentCandidate, *, swaps: list[SwapPair] = (), moves: list[MovePlayer] = (), exchanges: list[Exchange] = (),
) -> AssignmentCandidate:
    """`PATCH /assignments/candidates/{id}` 한 번의 수정 — 맞교체 → 옮기기 → 그룹 교환 순으로 적용하고 **한 번만** 저장한다.

    어느 단계에서든 검증에 걸리면 아무것도 저장하지 않는다 (예전에는 swaps 를 저장한 뒤 moves 에서 422 가 나면 반만 바뀌었다).
    확정한 배정안도 쿼터 기록 전까지는 고칠 수 있다 — 플레이어에게 바로 바뀐 팀이 보인다. 늦게 온 사람 한 명 때문에
    전원을 다시 섞지 않게 하려는 것 (docs/09). 확정안을 고칠 때는 일정 행을 잠가 사람 넣기 · 빼기와 겹치지 않게 한다.
    """
    if cand.is_adopted:
        _lock_event(db, cand.run.event_id)
    ensure_unlocked(db, cand.run.event_id)
    if swaps:
        _apply_exchanges(cand, [Exchange(a_player_ids=[sw.player_id_a], b_player_ids=[sw.player_id_b]) for sw in swaps])
    if moves:
        _apply_exchanges(cand, _moves_to_exchanges(cand, moves))  # 앞 단계에서 바뀐 소속을 기준으로 검사한다
    if exchanges:
        _apply_exchanges(cand, list(exchanges))
    _reload_slots(db, cand)
    _recompute_candidate(db, cand)
    db.commit()
    return load_candidate(db, cand.id)


def exchange(db: Session, cand: AssignmentCandidate, exchanges: list[Exchange]) -> AssignmentCandidate:
    """그룹 단위 교환만 하는 수정 (`edit` 의 한 경우)."""
    return edit(db, cand, exchanges=exchanges)


def _apply_exchanges(cand: AssignmentCandidate, exchanges: list[Exchange]) -> None:
    """그룹 단위 교환: a 쪽은 상대 팀으로, b 쪽은 a 팀으로. 한쪽이 비면 일방 이동. 메모리의 슬롯만 바꾼다 (flush 안 함).

    - 묶음(LOCK)에 속한 사람이 있으면 묶음 전체를 자동으로 포함한다 (묶음은 통째로만 움직인다).
    - 갈라놓기(SEPARATE)는 교환 뒤에도 서로 다른 팀이어야 한다 (짝을 반대편에 함께 넣으면 통과).
    - 미리 배치(PIN)는 옮길 수 없다. 각 팀에 최소 5명은 남아야 한다.
    """
    pinned = {c.player_id for c in cand.run.constraints if c.type == ConstraintType.PIN}
    lock_of = _lock_groups_of(cand)
    sep = _separate_group_of(cand)
    slot_of: dict[int, AssignmentSlot] = {s.player_id: s for sq in cand.squads for s in sq.slots}
    name_of = {sq.id: sq.squad_name for sq in cand.squads}
    for ex in exchanges:
        a, b = set(ex.a_player_ids), set(ex.b_player_ids)
        if not a and not b:
            continue
        for side in (a, b):  # 묶음 자동 확장
            for pid in list(side):
                side |= lock_of.get(pid, set())
        for pid in a | b:
            if pid not in slot_of:
                raise errors.InvalidSwap(L("이 배정안에 없는 사람이에요.", "This person isn't in this option."))
            if pid in pinned:
                raise errors.InvalidSwap(L("미리 배치한 사람은 옮길 수 없어요.", "A pre-assigned person can't be moved."))
        if a & b:
            raise errors.InvalidSwap(L("같은 사람이 양쪽에 들어 있어요.", "The same person is on both sides."))
        sq_a = {slot_of[p].squad_id for p in a}
        sq_b = {slot_of[p].squad_id for p in b}
        if len(sq_a) > 1 or len(sq_b) > 1:
            raise errors.InvalidSwap(L("한쪽에는 같은 팀 사람만 넣을 수 있어요.", "Each side can only have people from the same squad."))
        if sq_a and sq_b and sq_a == sq_b:
            raise errors.InvalidSwap(L("같은 팀 안에서는 교체할 필요가 없어요.", "There's no need to swap within the same squad."))
        squad_ids = [sq.id for sq in sorted(cand.squads, key=lambda x: x.squad_no)]
        id_of_no = {sq.squad_no: sq.id for sq in cand.squads}
        target = id_of_no.get(ex.to_squad_no) if ex.to_squad_no is not None else None
        if ex.to_squad_no is not None and target is None:
            raise errors.InvalidSwap(L("없는 팀이에요.", "That squad doesn't exist."))
        if sq_a and sq_b:  # 맞교체: a 는 b 의 팀으로, b 는 a 의 팀으로
            src_a, src_b = next(iter(sq_a)), next(iter(sq_b))
        elif len(squad_ids) == 2:  # 일방 이동 — 2팀이면 상대 팀이 정해져 있다
            src_a = next(iter(sq_a)) if sq_a else next(i for i in squad_ids if i not in sq_b)
            src_b = next(iter(sq_b)) if sq_b else next(i for i in squad_ids if i != src_a)
        else:  # 3팀 일방 이동은 옮길 팀(to_squad_no)이 있어야 한다
            if target is None:
                raise errors.InvalidSwap(L("옮길 팀을 골라 주세요.", "Pick the squad to move to."))
            src = next(iter(sq_a or sq_b))
            if target == src:
                raise errors.InvalidSwap(L("이미 그 팀에 있어요.", "Already in that squad."))
            src_a, src_b = (src, target) if sq_a else (target, src)
        # 결과 편성 계산 후 검증
        new_sq = {pid: s.squad_id for pid, s in slot_of.items()}
        for pid in a:
            new_sq[pid] = src_b
        for pid in b:
            new_sq[pid] = src_a
        groups: dict[int, list[int]] = defaultdict(list)
        for pid, g in sep.items():
            if pid in new_sq:
                groups[g].append(pid)
        for members in groups.values():
            if len({new_sq[p] for p in members}) < len(members):
                raise errors.InvalidSwap(L("갈라놓기로 설정된 사람은 갈라놓은 상대와 함께 팀을 바꿔야 해요. 한 명만 옮기면 같은 팀이 돼요.", "People set to Keep apart have to switch squads together. Moving just one puts them in the same squad."))
        for sid in squad_ids:
            if sum(1 for v in new_sq.values() if v == sid) < MIN_SQUAD:
                raise errors.InvalidSwap(L(f"{name_of[sid]} 팀에 최소 {MIN_SQUAD}명은 남아야 해요.", f"The {squad_name_en(name_of[sid])} squad needs at least {MIN_SQUAD} people."))
        for pid in a | b:
            slot_of[pid].squad_id = new_sq[pid]
            slot_of[pid].is_manual_override = True


def swap(db: Session, cand: AssignmentCandidate, swaps: list[SwapPair]) -> AssignmentCandidate:
    """두 선수 맞교체 — Exchange 1:1 로 위임 (묶음은 자동 확장)."""
    return edit(db, cand, swaps=swaps)


def move(db: Session, cand: AssignmentCandidate, moves: list[MovePlayer]) -> AssignmentCandidate:
    """한 명(또는 묶음)을 지정한 팀으로 일방 이동 — Exchange 한쪽 비움으로 위임."""
    return edit(db, cand, moves=moves)


def _moves_to_exchanges(cand: AssignmentCandidate, moves: list[MovePlayer]) -> list[Exchange]:
    squads = {sq.squad_no: sq for sq in cand.squads}
    slot_of = {s.player_id: s for sq in cand.squads for s in sq.slots}
    exs = []
    for mv in moves:
        target = squads.get(mv.to_squad_no)
        slot = slot_of.get(mv.player_id)
        if target is None or slot is None:
            raise errors.InvalidSwap(L("없는 팀이거나 이 배정안에 없는 사람이에요.", "That squad doesn't exist or the person isn't in this option."))
        if slot.squad_id == target.id:
            raise errors.InvalidSwap(L("이미 그 팀에 있어요.", "Already in that squad."))
        exs.append(Exchange(a_player_ids=[mv.player_id], b_player_ids=[], to_squad_no=mv.to_squad_no))
    return exs


def _reload_slots(db: Session, cand: AssignmentCandidate) -> None:
    """slot.squad_id 를 바꾼 뒤 squad.slots 컬렉션이 stale 이므로 DB 에서 다시 읽는다."""
    db.flush()
    for sq in cand.squads:
        db.expire(sq, ["slots"])
    db.expire(cand, ["squads"])


def reset_manual(db: Session, cand: AssignmentCandidate) -> AssignmentCandidate:
    """수동 수정을 모두 되돌려 알고리즘이 낸 원래 편성으로 복원한다. 확정 뒤 넣은 사람은 넣은 팀에 그대로 둔다."""
    if cand.is_adopted:
        _lock_event(db, cand.run.event_id)
    ensure_unlocked(db, cand.run.event_id)
    original = cand.metrics.get("original_squads") or {}
    if not original:
        raise errors.ValidationError(L("처음 배정 결과가 남아 있지 않아 되돌릴 수 없어요.", "The original split results are gone, so this can't be undone."))
    squads = {sq.squad_no: sq for sq in cand.squads}
    slot_of: dict[int, AssignmentSlot] = {s.player_id: s for sq in cand.squads for s in sq.slots}
    for no, ids in original.items():
        for pid in ids:
            if pid in slot_of:
                slot_of[pid].squad_id = squads[int(no)].id
                slot_of[pid].is_manual_override = False
    _reload_slots(db, cand)
    _recompute_candidate(db, cand, manual=False)
    db.commit()
    return load_candidate(db, cand.id)


def _score_layout(
    db: Session, cand: AssignmentCandidate, layout: list[list[int]], *,
    players: dict[int, Player] | None = None, pref_pairs: dict | None = None, recent_pairs: set | None = None,
) -> tuple[Scored, Prepared, list[list[RosterPlayer]]]:
    """팀 번호순 편성(`layout[i]` = i+1 번 팀의 player_id)을 이 후보안의 전략 · 제약으로 채점한다.

    명단은 지금의 참석 응답이 아니라 편성에 든 사람들이다. 같은 채점 함수를 쓰려고 편성을 partition 형태로 다시 만든다.
    """
    ids = [pid for sq in layout for pid in sq]
    if players is None:
        players = players_of(db, ids)
    roster = _roster_from(sorted((players[i] for i in ids if i in players), key=lambda p: p.display_name))
    rmap = {r.id: r for r in roster}
    squads = [[rmap[pid] for pid in sq if pid in rmap] for sq in layout]
    body = AssignmentRunRequest(team_count=cand.run.team_count, strategies=[cand.strategy], constraints=constraints_of(cand.run))
    prep = prepare(roster, body)
    node_sq = {prep.node_of[r.id]: i for i, s in enumerate(squads) for r in s}
    partition = tuple(node_sq.get(n, 0) for n in range(len(prep.supernodes)))
    if pref_pairs is None:
        pref_pairs = _load_pref_pairs(db, list(rmap))
    if recent_pairs is None:
        recent_pairs = _load_recent_pairs(db, db.get(Event, cand.run.event_id))
    sc = score_partition(prep, partition, pref_pairs, recent_pairs)
    sc.squads = squads
    return sc, prep, squads


def _recompute_candidate(db: Session, cand: AssignmentCandidate, *, manual: bool = True) -> None:
    """고친 편성을 다시 채점한다. 명단은 지금의 참석 응답이 아니라 이 후보안에 든 사람들이다 — 배정 뒤 참석을 바꾼
    사람이 1팀 점수에 섞이거나 빠지지 않게 (확정안에 사람을 넣고 빼는 건 `add_to_adopted` · `drop_from_adopted`)."""
    layout = [[s.player_id for s in sq.slots] for sq in sorted(cand.squads, key=lambda x: x.squad_no)]
    sc, prep, squads = _score_layout(db, cand, layout)
    cand.total_score = Decimal(str(round(sc.total(STRATEGY_WEIGHTS[cand.strategy]), 3)))
    positions: dict[int, Position | None] = {}
    for i, sq in enumerate(sorted(cand.squads, key=lambda x: x.squad_no)):
        pos = assign_positions(squads[i])
        positions.update(pos)
        sq.avg_skill = Decimal(str(round(mean(r.skill for r in squads[i]) if squads[i] else 0.0, 1)))
        for s in sq.slots:
            s.assigned_position = pos.get(s.player_id)
    original = cand.metrics.get("original_squads")
    for_manager, for_manager_en = in_both(
        lambda: explain_manager(sc, cand.strategy, prep) + (L("\n(매니저가 직접 수정한 편성이에요)", "\n(Edited by a manager)") if manual else "")
    )
    for_player, for_player_en = in_both(lambda: explain_player(sc, positions))
    cand.metrics = {
        **metrics_of(sc), "player_explanation": for_player, EN_COPY: {"manager": for_manager_en, "player": for_player_en},
        "manually_edited": manual, "original_squads": original,
    }
    cand.explanation = for_manager


def adopt(db: Session, cand: AssignmentCandidate) -> AssignmentCandidate:
    """후보안 확정 → 플레이어 공개. 이 회차의 지난 실행은 여기서 지운다.

    한 회차에 남는 배정 기록은 **확정한 실행 하나**뿐이다. 그 안의 후보안 3개는 지우지 않는다 —
    같은 결정의 비교 대상이고, 결과 화면이 확정 뒤에도 세 안을 그대로 보여 준다. 남은 run 의
    `roster_snapshot`·제약 덕분에 실력값이 바뀐 뒤에도 "그때 왜 이렇게 나눴는가" 를 설명할 수 있다.
    확정 전에는 지우지 않으므로, 재배정을 돌려 보는 동안에도 플레이어에게는 직전 확정안이 계속 보인다.

    동시성: 일정 행을 `SELECT … FOR UPDATE` 로 잠근 뒤 후보안을 다시 읽는다. 같은 실행의 두 안을 확정하면 차례로 처리되어
    나중 것이 확정으로 남는다(확정을 옮긴다). 다른 실행의 안을 동시에 확정해도 서로를 지우다 교착되지 않는다
    (앞 쪽이 지운 실행의 안이면 409).
    """
    event_id = cand.run.event_id
    _lock_event(db, event_id)
    ensure_unlocked(db, event_id)
    fresh = db.get(
        AssignmentCandidate, cand.id,
        options=[selectinload(AssignmentCandidate.run).selectinload(AssignmentRun.candidates)], populate_existing=True,
    )
    if fresh is None:  # 다른 실행의 안이 먼저 확정되면서 이 실행이 지워졌다
        raise errors.AlreadyAdopted(L("다른 배정안이 먼저 확정됐어요. 화면을 새로고침해 주세요.", "Another option was confirmed first. Refresh the page."))
    cand = fresh
    run_row = cand.run
    # 같은 실행의 다른 안을 확정해 두었으면 확정을 이 안으로 옮긴다 (결과 화면이 "먼저 확정한 배정은 풀려요" 라고 묻는다).
    # 부분 유니크 인덱스(실행당 확정 1개) 때문에 먼저 풀고 flush 한 뒤 이 안을 확정한다
    for other in run_row.candidates:
        if other.is_adopted and other.id != cand.id:
            other.is_adopted = False
    db.flush()
    cand.is_adopted = True
    # 배정을 돌린 뒤 불참으로 바꾼 사람(취소한 게스트 포함)은 확정하면서 뺀다 — 확정 뒤의 불참은 drop_from_adopted 가 뺀다 (FR-64)
    attending = set(db.scalars(select(EventAttendance.player_id).where(EventAttendance.event_id == run_row.event_id, EventAttendance.status == AttendanceStatus.ATTEND)))
    db.flush()  # 확정 표시를 먼저 내려 둔다 — load_candidate 가 다시 읽으며 덮어쓴다
    full = load_candidate(db, cand.id)
    gone = [s for sq in full.squads for s in sq.slots if s.player_id not in attending]
    if gone:
        for s in gone:
            db.delete(s)
        _reload_slots(db, full)
        _recompute_candidate(db, full)
    event = db.get(Event, run_row.event_id)
    if event.status == EventStatus.OPEN:
        event.status = EventStatus.CLOSED
    db.flush()
    _prune_history(db, run_row)
    db.commit()
    return load_candidate(db, cand.id)


def _lock_event(db: Session, event_id: int) -> None:
    """일정 행을 트랜잭션 끝까지 잠근다 (SELECT … FOR UPDATE). 배정 실행 · 확정이 같은 일정에서 겹치지 않게."""
    db.execute(select(Event.id).where(Event.id == event_id).with_for_update())


def is_locked(db: Session, event_id: int) -> bool:
    """쿼터 기록이 하나라도 있으면 잠김 — 기록(누가 어느 팀으로 뛰었나)이 그 편성을 근거로 한다."""
    return db.scalar(select(Quarter.id).where(Quarter.event_id == event_id).limit(1)) is not None


def ensure_unlocked(db: Session, event_id: int) -> None:
    """쿼터 기록이 있는 일정은 팀을 다시 짜거나 확정을 바꿀 수 없다 (422 ASSIGNMENT_LOCKED). validate() 는 같은 조건을 violations 로 돌려준다."""
    if is_locked(db, event_id):
        raise errors.AssignmentLocked()


def _prune_history(db: Session, run_row: AssignmentRun) -> None:
    """확정한 실행만 남기고 이 회차의 지난 실행(재배정 전 결과)을 지운다."""
    for other in db.scalars(
        select(AssignmentRun).where(AssignmentRun.event_id == run_row.event_id, AssignmentRun.id != run_row.id)
    ).all():
        db.delete(other)
    db.flush()


def adopted_candidate(db: Session, event: Event) -> AssignmentCandidate | None:
    return db.scalar(
        select(AssignmentCandidate).join(AssignmentRun).where(AssignmentRun.event_id == event.id, AssignmentCandidate.is_adopted.is_(True))
        .options(selectinload(AssignmentCandidate.squads).selectinload(AssignmentSquad.slots), contains_eager(AssignmentCandidate.run))
        .order_by(AssignmentRun.created_at.desc())
    )


def adopted_view(db: Session, event: Event, me: Player) -> AdoptedAssignment:
    cand = adopted_candidate(db, event)
    if cand is None:
        raise errors.NotAdoptedYet()
    mask = me.role != TeamRole.MANAGER
    squads = squad_views(db, cand, mask=mask)
    editable, unassigned = False, []
    if not mask:
        locked, attending = _lock_and_attending(db, event.id)
        editable = not locked
        unassigned = unassigned_attendees(db, event, cand, attending=attending) if editable else []
    my_sq, my_pos = None, None
    for sq in squads:
        if me.id in sq.assigned_positions:
            my_sq = sq.squad_no
            my_pos = sq.assigned_positions[me.id]
    return AdoptedAssignment(
        run_id=cand.run_id, candidate_id=cand.id, strategy=cand.strategy, squads=squads,
        explanation=explanation_of(cand, mask=mask),
        my_squad_no=my_sq, my_player_id=me.id if my_sq is not None else None,
        my_assigned_position=my_pos.value if isinstance(my_pos, Position) else my_pos,
        adopted_at=cand.run.created_at if isinstance(cand.run.created_at, datetime) else None,
        # 균형 점수는 매니저에게만 — 화면에서만 숨기면 팀원이 API 응답으로 읽을 수 있다 (9.2절 표시 정책)
        skill_spread=None if mask else cand.metrics.get("skill_spread"),
        total_score=None if mask or cand.total_score is None else float(cand.total_score),
        editable=editable, unassigned=unassigned,
    )


# ---------------------------------------------------------------------------
# 확정한 배정 고치기 — 늦게 온 사람 넣기 · 불참한 사람 빼기 (매니저, 쿼터 기록 전까지)
# ---------------------------------------------------------------------------
# 확정하면 일정이 응답 마감(CLOSED)이 되므로 그 뒤 참석 변경은 매니저만 한다(사용자 결정). 매니저가 늦게 온 사람을
# 참석으로 바꾸거나 게스트를 등록하면 그 사람은 "아직 팀 없음" 으로 뜨고, 앱이 넣을 팀을 추천해 한 번에 넣는다.
# 불참으로 바꾸면 확정 팀에서도 바로 빠진다. 전원을 다시 섞고 싶으면 '팀 다시 나누기'(확정 때 조건이 미리 채워진다).


def _squad_no_of(cand: AssignmentCandidate) -> dict[int, int]:
    return {s.player_id: sq.squad_no for sq in cand.squads for s in sq.slots}


def _allowed_squads(cand: AssignmentCandidate, player_id: int) -> tuple[list[int], str | None]:
    """확정안에 `player_id` 를 넣을 수 있는 팀 번호와 그 이유. 이 실행의 제약(미리 배치 → 묶기 → 갈라놓기)을 지킨다."""
    where = _squad_no_of(cand)
    nos = sorted(sq.squad_no for sq in cand.squads)
    pin = next((c.squad_no for c in cand.run.constraints if c.type == ConstraintType.PIN and c.player_id == player_id), None)
    if pin in nos:
        return [pin], L(f"{SQUAD_NAMES[pin - 1]} 팀에 미리 배치한 사람이에요", f"Pre-assigned to the {squad_name_en(SQUAD_NAMES[pin - 1])} squad")
    mates = sorted(m for m in _lock_groups_of(cand).get(player_id, set()) if m != player_id and m in where)
    if mates:
        return [where[mates[0]]], L("같은 팀으로 묶은 사람이 이 팀에 있어요", "Someone kept together with them is in this squad")
    sep = _separate_group_of(cand)
    if player_id in sep:
        banned = {where[q] for q, g in sep.items() if g == sep[player_id] and q != player_id and q in where}
        if banned:
            return [n for n in nos if n not in banned], L("갈라놓은 사람이 있는 팀에는 넣지 않아요", "Not added to a squad with someone they're kept apart from")
    return nos, None


def _lock_and_attending(db: Session, event_id: int) -> tuple[bool, list[int]]:
    """쿼터 기록이 있는지(잠김)와 참석(ATTEND)한 사람 — 확정 결과를 매번 읽는 화면이라 쿼리 하나로 (집계라 참석자가 없어도 한 줄)."""
    locked, ids = db.execute(
        select(
            select(Quarter.id).where(Quarter.event_id == event_id).exists(),
            func.array_agg(EventAttendance.player_id),
        ).where(EventAttendance.event_id == event_id, EventAttendance.status == AttendanceStatus.ATTEND)
    ).one()
    return bool(locked), list(ids or [])


def unassigned_attendees(
    db: Session, event: Event, cand: AssignmentCandidate, *, attending: list[int] | None = None,
) -> list[UnassignedAttendee]:
    """참석(ATTEND)인데 확정안 어느 팀에도 없는 사람과 추천 팀.

    추천: 넣을 수 있는 팀 중 **인원이 가장 적은 팀들** 안에서 이 후보안 전략의 목적함수가 가장 낮은 팀. 로테이션 공평이
    먼저라 인원부터 맞춘다 (7:6 이면 6명 팀). 여러 명이 기다려도 한 명씩 따로 계산한다 — 하나를 넣으면 화면이 다시 받는다.
    """
    if attending is None:
        attending = _lock_and_attending(db, event.id)[1]
    where = _squad_no_of(cand)
    waiting = [pid for pid in attending if pid not in where]
    if not waiting:
        return []
    players = players_of(db, [*where, *waiting])
    waiting = sorted(
        (pid for pid in waiting if pid in players and players[pid].status == PlayerStatus.ACTIVE),
        key=lambda pid: players[pid].display_name,
    )
    if not waiting:
        return []
    base = {sq.squad_no: [s.player_id for s in sq.slots] for sq in cand.squads}
    nos = sorted(base)
    pref = _load_pref_pairs(db, [*where, *waiting])
    recent = _load_recent_pairs(db, event)
    weights = STRATEGY_WEIGHTS[cand.strategy]
    out = []
    for pid in waiting:
        allowed, note = _allowed_squads(cand, pid)
        best = None
        if allowed:
            fewest = min(len(base[n]) for n in allowed)
            scored = []
            for no in (n for n in allowed if len(base[n]) == fewest):
                layout = [base[n] + ([pid] if n == no else []) for n in nos]
                sc, _, _ = _score_layout(db, cand, layout, players=players, pref_pairs=pref, recent_pairs=recent)
                scored.append((sc.total(weights), no))
            best = min(scored)[1]
        out.append(UnassignedAttendee(
            player=to_card(players[pid], include_grade=True), recommended_squad_no=best, allowed_squad_nos=allowed, note=note,
        ))
    return out


def add_to_adopted(db: Session, event: Event, player_id: int, squad_no: int) -> None:
    """확정안의 `squad_no` 팀에 참석자 한 명을 넣고 다시 채점한다. commit 까지."""
    _lock_event(db, event.id)
    ensure_unlocked(db, event.id)
    found = adopted_candidate(db, event)
    if found is None:
        raise errors.NotAdoptedYet()
    cand = load_candidate(db, found.id)
    if player_id in _squad_no_of(cand):
        raise errors.InvalidSwap(L("이미 팀에 있는 사람이에요.", "This person is already in a squad."))
    attends = db.scalar(select(EventAttendance.id).where(
        EventAttendance.event_id == event.id, EventAttendance.player_id == player_id, EventAttendance.status == AttendanceStatus.ATTEND,
    ))
    if attends is None:
        raise errors.InvalidSwap(L("참석으로 바꾼 사람만 팀에 넣을 수 있어요.", "Only people marked as going can be added to a squad."))
    allowed, note = _allowed_squads(cand, player_id)
    if squad_no not in allowed:
        raise errors.InvalidSwap(note or L("없는 팀이에요.", "That squad doesn't exist."))
    squad = next(sq for sq in cand.squads if sq.squad_no == squad_no)
    db.add(AssignmentSlot(squad_id=squad.id, player_id=player_id, is_manual_override=True))
    _reload_slots(db, cand)
    _recompute_candidate(db, cand)
    db.commit()


def drop_from_adopted(db: Session, event: Event, player_id: int) -> bool:
    """불참으로 바뀐 사람을 확정안에서 뺀다 (쿼터 기록 전까지). flush 까지 — commit 은 호출자. 뺐으면 True.

    쿼터 기록이 있으면 그대로 둔다 — 그날 명단은 경기 기록 화면이 다룬다. 팀이 5명 밑으로 내려가도 막지 않는다
    (불참은 막을 수 없다). 화면이 경고하고 매니저가 옮기거나 다시 나눈다.
    """
    found = adopted_candidate(db, event)
    if found is None or player_id not in _squad_no_of(found) or is_locked(db, event.id):
        return False
    _lock_event(db, event.id)
    cand = load_candidate(db, found.id)
    slot = next((s for sq in cand.squads for s in sq.slots if s.player_id == player_id), None)
    if slot is None:
        return False
    db.delete(slot)
    _reload_slots(db, cand)
    _recompute_candidate(db, cand)
    db.flush()
    return True

