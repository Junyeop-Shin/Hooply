"""매니저 실력 정렬 (F14 · 설계서 8.5절).

매니저가 팀원을 5칸(A(가장 잘함) ~ E)에 나눈 결과를 **버전**으로 쌓는다 (2026-12 전에는 한 줄 순위였다 — 그 버전은
`tiers_of` 가 5칸으로 환산해 보여 준다) (덮어쓰지 않는다 — 6.2절
manager_rankings 설명). 새 버전을 저장하면 이전 버전은 is_active=false 가 되고, 활성 버전의 순위가
z-score 로 바뀌어 사전 실력값의 절반을 차지한다 (`prior_final_z = 0.5·설문 + 0.5·정렬`).
순위 → z 변환과 prior 갱신은 survey_service.recompute_team_priors 가 담당한다.
"""

from __future__ import annotations

from typing import NamedTuple

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core import errors
from app.core.errors import ErrorDetail
from app.core.i18n import L
from app.db.session import lock_team_stats
from app.models import ManagerRanking, ManagerRankingEntry, Player, Team, User
from app.models.enums import PlayerStatus
from app.schemas.team import RANKING_TIERS, RankingEntryView, RankingView
from app.services import survey_service
from app.services.player_service import to_card

# 한 줄 순위 → 5칸 환산 경계: 위에서부터 누적 10 · 30 · 70 · 90% (등급 A~E 분포와 같다, 설계서 9.2절)
_TIER_CUTS = (0.1, 0.3, 0.7, 0.9)


class Entry(NamedTuple):
    id: int
    player_id: int
    rank_no: int


def effective_entries(db: Session, entries: list[ManagerRankingEntry], into: dict[int, int] | None = None) -> list[Entry]:
    """정렬 항목을 지금 사람 기준으로 — 회원에 병합된 게스트의 자리는 그 회원이 이어받는다(박하중 사례).
    병합은 포인터라 되돌리면 자리도 저절로 게스트에게 돌아간다. 회원이 같은 버전에 이미 있으면 회원 자기 자리가 남는다."""
    ids = {e.player_id for e in entries}
    if into is None:  # 게스트 id → 병합된 회원 id (호출한 쪽이 항목과 함께 읽었으면 넘겨받는다)
        into = dict(db.execute(select(Player.id, Player.merged_into_player_id).where(Player.id.in_(ids), Player.merged_into_player_id.is_not(None))).all())
    used = ids - into.keys()
    out = []
    for e in sorted(entries, key=lambda x: (x.rank_no, x.id)):
        pid = into.get(e.player_id, e.player_id)
        if pid in used and pid != e.player_id:
            continue
        used.add(pid)
        out.append(Entry(e.id, pid, e.rank_no))
    return out


def tiers_of(entries: list[Entry]) -> dict[int, int]:
    """player_id → 칸(1 A ~ 5 E). 5칸 버전은 rank_no 그대로, 예전 한 줄 순위(6명 이상)는 위치를 등급 분포로 나눈다.

    5명 이하 한 줄 순위(1..5)는 칸 번호와 구별되지 않지만 그대로 읽어도 같은 칸 · 같은 사전값이 된다."""
    if not entries or max(e.rank_no for e in entries) <= RANKING_TIERS:
        return {e.player_id: e.rank_no for e in entries}
    ordered = sorted(entries, key=lambda e: e.rank_no)
    n = len(ordered)
    return {e.player_id: 1 + sum((i + 0.5) / n > cut for cut in _TIER_CUTS) for i, e in enumerate(ordered)}


def _players(db: Session, ids: set[int]) -> dict[int, Player]:
    return {
        p.id: p
        for p in db.scalars(
            select(Player).where(Player.id.in_(ids)).options(selectinload(Player.profile), selectinload(Player.positions), selectinload(Player.user))
        ).all()
    }


def _load(db: Session, ranking: ManagerRanking, players: dict[int, Player] | None = None, entries: list[Entry] | None = None) -> RankingView:
    if entries is None:
        entries = effective_entries(db, ranking.entries)
    if players is None:
        players = _players(db, {e.player_id for e in entries})
    tiers = tiers_of(entries)
    return RankingView(
        id=ranking.id, ranked_at=ranking.created_at, ranked_by=ranking.ranked_by, is_active=ranking.is_active,
        entries=[
            RankingEntryView(rank_no=e.rank_no, tier=tiers[e.player_id], player=to_card(players[e.player_id]))
            for e in entries if e.player_id in players
        ],
    )


def latest(db: Session, team: Team) -> RankingView:
    r = db.scalar(
        select(ManagerRanking).where(ManagerRanking.team_id == team.id, ManagerRanking.is_active.is_(True))
        .options(selectinload(ManagerRanking.entries)).order_by(ManagerRanking.created_at.desc())
    )
    if r is None:
        raise errors.NoRanking()
    return _load(db, r)


def history(db: Session, team: Team) -> list[RankingView]:
    rows = db.scalars(
        select(ManagerRanking).where(ManagerRanking.team_id == team.id)
        .options(selectinload(ManagerRanking.entries)).order_by(ManagerRanking.created_at.desc())
    ).all()
    entries = {r.id: effective_entries(db, r.entries) for r in rows}
    players = _players(db, {e.player_id for es in entries.values() for e in es})  # 버전마다 따로 읽지 않고 한 번에
    return [_load(db, r, players, entries[r.id]) for r in rows]


def create(db: Session, team: Team, by: User, player_ids: list[int], tiers: list[int] | None = None) -> RankingView:
    """새 정렬 버전 저장. `tiers` 가 있으면 칸 번호(1~5)를, 없으면 한 줄 순위(1..N)를 rank_no 로 넣는다.
    중복 id 는 400, 이 팀의 활성 참가자가 아닌 id 가 있으면 422 PLAYER_NOT_IN_TEAM."""
    if len(set(player_ids)) != len(player_ids):
        raise errors.ValidationError(L("같은 사람이 두 번 들어 있어요.", "The same person is in there twice."))
    valid = set(
        db.scalars(
            select(Player.id).where(Player.team_id == team.id, Player.status == PlayerStatus.ACTIVE, Player.id.in_(player_ids))
        ).all()
    )
    bad = [pid for pid in player_ids if pid not in valid]
    if bad:
        raise errors.PlayerNotInTeam(details=[ErrorDetail(field="player_ids", reason=L(f"이 팀에 없는 사람이 {len(bad)}명 있어요.", f"{len(bad)} {'person is' if len(bad) == 1 else 'people are'} not in this team."))])
    lock_team_stats(db, team.id)  # 정렬을 쓰기 전에 — 뒤따르는 사전값 · 지표 재계산과 잠금 순서를 맞춘다
    for old in db.scalars(select(ManagerRanking).where(ManagerRanking.team_id == team.id, ManagerRanking.is_active.is_(True))).all():
        old.is_active = False
    db.flush()  # 팀당 활성 버전은 하나 (uq_manager_rankings_active) — 새 버전을 넣기 전에 이전 것을 먼저 끈다
    ranking = ManagerRanking(team_id=team.id, ranked_by=by.id, is_active=True)
    ranks = tiers if tiers is not None else range(1, len(player_ids) + 1)
    ranking.entries = [ManagerRankingEntry(player_id=pid, rank_no=r) for pid, r in zip(player_ids, ranks, strict=True)]
    db.add(ranking)
    db.flush()
    survey_service.recompute_team_priors(db, team.id)
    db.commit()
    db.refresh(ranking)
    return _load(db, ranking)
