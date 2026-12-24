"""팀 배정 엔진 (설계서 9.5 ~ 9.7절 · F5 · F6 · F7 · F15 · F16).

흐름 (9.5절)
  1. 입력: 참석 확정자(회원+게스트), 팀 수 T, 회차별 제약(LOCK / SEPARATE / PIN)
  2. 실현가능성 사전 검사 → 실패면 422 + details (9.6절 표)
  3. PIN 은 그 팀에 고정, LOCK 은 Union-Find 로 **슈퍼노드** 로 축약 (제약 위반이 원천적으로 불가능)
  4. 2팀 · 12~16명 규모는 **완전 탐색** (조합 ≤ 수천 개, 9.7절) — 슈퍼노드 부분집합을 전부 평가.
     3팀(참석 16명 이상, 21명이면 7·7·7)은 조합이 수천만 개라 **지역 탐색** — 여러 번 새로 출발하는 탐욕 초기해에서
     맞바꾸기·옮기기 이웃을 한꺼번에(행렬로) 채점해 가장 좋은 쪽으로 옮기기를 더 나아지지 않을 때까지 되풀이한다
  5. 하드 제약: 각 팀에 1번(PG) 가능자 ≥ 1, 5번(PF/C) 가능자 ≥ 1. 만족하는 해가 없으면 경고 후 완화
  6. 목적함수 J 를 전략 3종 가중치로 각각 최소화 → 후보안 3개 (서로 다른 편성을 보장)
  7. 규칙 기반 설명 생성 (매니저용 수치 / 플레이어용 문장)

목적함수 (9.5절 7단계)
  J = w_skill·(팀 평균 실력 차)  + w_position·(포지션 커버리지 결손)
    + w_pref·(−팀 내 선호 조합)   + w_role·(선호 포지션 미충족)
    + w_fair·(최근 회차 같은 팀 반복) + w_guest·(게스트 편중)

2팀 · 3팀을 지원한다 (13.1절 Q4 — 참석이 많은 날 7명씩 3팀). 4팀 이상은 422 로 안내한다.
"""

from __future__ import annotations

import itertools
import random
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from statistics import mean, pstdev

import numpy as np

from app.core import errors
from app.core.errors import ErrorDetail
from app.core.i18n import L
from app.models import Player
from app.models.enums import DEFAULT_SQUAD_NAMES, PlayerKind, Position, Strategy, squad_name_en
from app.schemas.assignment import (
    AssignmentRunRequest,
    ConstraintViolation,
    PinConstraint,
    ValidateResult,
)

SQUAD_NAMES = list(DEFAULT_SQUAD_NAMES)  # 13.1절 Q6 기본값 — 1 블랙 · 2 화이트 · 3 레드
MAX_SUPERNODES = 18  # 2팀 완전 탐색 상한. 팀 인원을 고르게 맞추는 분할만 세므로 18개면 약 2만 개, 실측 0.09초 (2026-10, 행렬 채점). 넘으면 막지 않고 지역 탐색으로 푼다
HARD_PENALTY = 10.0
MIN_SQUAD = 5  # 팀마다 코트에 설 5명은 있어야 한다 (배정 · 수동 수정 모두)
MAX_TEAMS = 3
LS_RESTARTS = 6  # 3팀 지역 탐색: 전략마다 새로 출발하는 횟수
LS_RESTARTS_2 = 12  # 2팀(18명 초과)은 이웃이 맞바꾸기뿐이라 국소 최적에 잘 빠진다 — 두 배로 (16명 60건 모두 완전 탐색 최적, 24명 0.13초)
LS_PATIENCE = 8  # 흔들기가 이만큼 연달아 나아지지 않으면 멈춘다 (시간 대부분이 헛도는 흔들기였다)
LS_KICKS = 25  # 국소 최적에 빠지면 두 번 무작위로 맞바꿔 흔든 뒤 다시 내려가 보는 횟수 (더 나으면 옮겨 간다)
LS_SEED = 20260929  # 같은 입력이면 같은 결과가 나오도록 고정

# 9.5절 전략별 가중치 표 + 공통 w_fair / w_guest
STRATEGY_WEIGHTS: dict[Strategy, dict[str, float]] = {
    Strategy.SKILL: {"skill": 0.70, "position": 0.15, "pref": 0.05, "role": 0.10},
    Strategy.CHEMISTRY: {"skill": 0.30, "position": 0.15, "pref": 0.40, "role": 0.15},
    Strategy.BALANCED: {"skill": 0.45, "position": 0.25, "pref": 0.15, "role": 0.15},
}
W_FAIR = 0.05
W_GUEST = 0.05


# ---------------------------------------------------------------------------
# 입력 준비
# ---------------------------------------------------------------------------


@dataclass
class RosterPlayer:
    player: Player
    skill: float  # skill_overall 또는 prior_overall, 없으면 팀 평균
    known: bool  # 실력 정보가 있는지 (게스트 미지정 → False)
    playable: set[Position]
    primary: Position | None
    pref_rank: dict[Position, int]

    @property
    def id(self) -> int:
        return self.player.id

    @property
    def is_guest(self) -> bool:
        return self.player.kind == PlayerKind.GUEST

    @property
    def can_handle(self) -> bool:
        return Position.PG in self.playable

    @property
    def can_big(self) -> bool:
        return bool(self.playable & {Position.PF, Position.C})



def _skill_of(p: Player) -> tuple[float | None, bool]:
    """(실력값, 믿을 만한가). 경기 실력 > 사전값. 게스트처럼 신뢰도 0 이면 모르는 값으로 본다."""
    prof = p.profile
    v = prof.skill_overall if prof and prof.skill_overall is not None else (prof.prior_overall if prof else None)
    return (float(v) if v is not None else None), v is not None and not (prof and prof.skill_confidence == 0)


def _roster_from(rows: Sequence[Player]) -> list[RosterPlayer]:
    """참가자 → 배정 입력. 실력을 모르는 사람은 이 명단의 평균으로 둔다. `rows` 는 이름순이어야 한다."""
    skills = [(p, *_skill_of(p)) for p in rows]
    known = [v for _, v, ok in skills if ok and v is not None]
    default = mean(known) if known else 0.0
    roster = []
    for p, v, is_known in skills:
        playable = {pp.position for pp in p.positions if pp.can_play}
        ranked = sorted((pp for pp in p.positions if pp.can_play and pp.preference_rank), key=lambda x: x.preference_rank)
        roster.append(
            RosterPlayer(
                player=p, skill=v if is_known and v is not None else default, known=is_known, playable=playable,
                primary=ranked[0].position if ranked else None, pref_rank={pp.position: pp.preference_rank for pp in ranked},
            )
        )
    return roster


def _squad_sizes(n: int, t: int) -> list[int]:
    """N명을 T팀으로 최대한 고르게. 13명 2팀 → [7, 6]."""
    base, extra = divmod(n, t)
    return [base + (1 if i < extra else 0) for i in range(t)]


def _size_levels(n: int) -> list[list[int]]:
    """2팀일 때 첫 팀(블랙) 인원 후보를 '고른 정도' 순으로 묶는다. 16명 → [[8], [7, 9], [6, 10], [5, 11]].

    배정은 가장 고른 단계부터 해를 찾고, 묶음 때문에 그 단계에 해가 없을 때만 다음 단계(한 명씩 더 벌어진 인원)로
    넘어간다 — 게스트 여럿을 한 팀으로 묶어 9:7 로 뛰려는 경우를 막지 않기 위해서. 어느 팀이든 5명 밑으로는 내려가지 않는다.
    """
    xs = [x for x in range(MIN_SQUAD, n - MIN_SQUAD + 1)]
    gaps = sorted({abs(2 * x - n) for x in xs})
    return [[x for x in xs if abs(2 * x - n) == g] for g in gaps]


# ---------------------------------------------------------------------------
# 제약 → 슈퍼노드 (9.6절)
# ---------------------------------------------------------------------------


@dataclass
class Prepared:
    roster: dict[int, RosterPlayer]
    team_count: int
    sizes: list[int]
    supernodes: list[list[int]]  # 각 슈퍼노드의 player_id 목록
    node_of: dict[int, int]  # player_id → 슈퍼노드 index
    pins: dict[int, int]  # 슈퍼노드 index → squad index (0-based)
    separate_pairs: set[tuple[int, int]]  # 슈퍼노드 index 쌍
    lock_groups: list[list[int]]
    separate_groups: list[list[int]]
    pin_list: list[PinConstraint]
    violations: list[ConstraintViolation] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    skill_sd: float = 0.0  # 명단 전체 실력 표준편차 — 분할 수천 개를 채점할 때 매번 다시 구하지 않는다


def prepare(roster: list[RosterPlayer], body: AssignmentRunRequest) -> Prepared:
    """제약을 검증하고 슈퍼노드로 축약한다. 위반은 violations 에 모아 돌려준다 (예외를 던지지 않는다)."""
    rmap = {r.id: r for r in roster}
    t = body.team_count
    n = len(roster)
    v: list[ConstraintViolation] = []
    warnings: list[str] = []
    c = body.constraints

    if t not in (2, MAX_TEAMS):
        v.append(ConstraintViolation(code="VALIDATION_ERROR", message=L("2팀 또는 3팀으로만 나눌 수 있어요.", "You can only split into 2 or 3 squads.")))
    if n < t * 5:
        v.append(ConstraintViolation(code="NOT_ENOUGH_PLAYERS", message=L(f"{t}팀을 만들려면 최소 {t * 5}명이 필요해요 (현재 {n}명)", f"You need at least {t * 5} people going to make {t} squads (now {n})")))

    # 알 수 없는 참가자
    referenced = {pid for g in c.lock_groups + c.separate_groups for pid in g} | {p.player_id for p in c.pins}
    unknown = sorted(pid for pid in referenced if pid not in rmap)
    if unknown:
        v.append(ConstraintViolation(code="PLAYER_NOT_IN_TEAM", message=L("참석하지 않는 사람이 조건에 들어 있어요. 그 사람을 빼 주세요.", "The rules include someone who isn't going. Remove that person."), player_ids=unknown))

    sizes = _squad_sizes(n, t) if t > 0 else []
    # 한 팀이 가질 수 있는 최대 인원 = 상대 팀에 5명을 남기는 선. 고르게 못 나누면 인원을 벌려서라도 묶음을 지킨다
    capacity = n - MIN_SQUAD * (t - 1) if t > 1 else n

    # Union-Find 로 LOCK 병합
    parent = {pid: pid for pid in rmap}

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for gi, g in enumerate(c.lock_groups):
        ids = [pid for pid in g if pid in rmap]
        for a, b in itertools.pairwise(ids):
            parent[find(a)] = find(b)
    groups: dict[int, list[int]] = defaultdict(list)
    for pid in rmap:
        groups[find(pid)].append(pid)
    supernodes = sorted(groups.values(), key=lambda ids: (-len(ids), ids[0]))
    node_of = {pid: i for i, ids in enumerate(supernodes) for pid in ids}

    for i, ids in enumerate(supernodes):
        if len(ids) > capacity > 0:
            v.append(ConstraintViolation(code="LOCK_GROUP_TOO_LARGE", message=L(f"묶음이 {len(ids)}명이라 상대 팀에 {MIN_SQUAD}명이 남지 않아요 (한 팀 최대 {capacity}명).", f"A Keep together group has {len(ids)} people, which leaves fewer than {MIN_SQUAD} for the other squad (max {capacity} per squad)."), player_ids=ids, group_no=i))

    # SEPARATE: 슈퍼노드 쌍으로 변환. 같은 슈퍼노드 안에 있으면 충돌
    sep_pairs: set[tuple[int, int]] = set()
    for gi, g in enumerate(c.separate_groups):
        ids = [pid for pid in g if pid in rmap]
        for a, b in itertools.combinations(ids, 2):
            na, nb = node_of[a], node_of[b]
            if na == nb:
                v.append(ConstraintViolation(code="CONSTRAINT_CONFLICT", message=L("같은 팀으로 묶은 사람을 갈라놓을 수는 없어요.", "You can't keep apart people you've kept together."), player_ids=[a, b], group_no=gi))
            else:
                sep_pairs.add((min(na, nb), max(na, nb)))

    # PIN: 슈퍼노드 단위. 같은 묶음이 서로 다른 팀에 고정되면 충돌, 팀 정원 초과면 SQUAD_OVERFLOW
    pins: dict[int, int] = {}
    for p in c.pins:
        if p.player_id not in rmap:
            continue
        if not (1 <= p.squad_no <= t):
            v.append(ConstraintViolation(code="VALIDATION_ERROR", message=L(f"팀 번호는 1~{t} 사이여야 해요.", f"The squad number must be between 1 and {t}."), player_ids=[p.player_id]))
            continue
        node = node_of[p.player_id]
        sq = p.squad_no - 1
        if node in pins and pins[node] != sq:
            v.append(ConstraintViolation(code="CONSTRAINT_CONFLICT", message=L("같이 묶은 사람을 서로 다른 팀에 미리 배치했어요.", "People kept together are pre-assigned to different squads."), player_ids=supernodes[node]))
        pins[node] = sq
    pinned_count = [0] * t
    for node, sq in pins.items():
        pinned_count[sq] += len(supernodes[node])
    for sq, cnt in enumerate(pinned_count):
        if sizes and cnt > capacity:
            v.append(ConstraintViolation(code="SQUAD_OVERFLOW", message=L(f"{SQUAD_NAMES[sq]} 팀에 {cnt}명을 미리 배치하면 상대 팀에 {MIN_SQUAD}명이 남지 않아요 (한 팀 최대 {capacity}명).", f"Pre-assigning {cnt} people to the {squad_name_en(SQUAD_NAMES[sq])} squad leaves fewer than {MIN_SQUAD} for the other squad (max {capacity} per squad).")))
    # SEPARATE 인데 같은 팀에 PIN
    for a, b in sep_pairs:
        if a in pins and b in pins and pins[a] == pins[b]:
            v.append(ConstraintViolation(code="SEPARATE_INFEASIBLE", message=L("갈라놓은 두 사람을 같은 팀에 미리 배치했어요.", "Two people kept apart are pre-assigned to the same squad."), player_ids=supernodes[a] + supernodes[b]))


    # 경고 (차단 아님)
    handlers = sum(1 for r in roster if r.can_handle)
    bigs = sum(1 for r in roster if r.can_big)
    if roster and handlers < t:
        warnings.append(L(f"볼 운반(1번)을 맡을 사람이 {handlers}명뿐이라 팀마다 1명씩 두기 어려워요", f"Only {handlers} can bring the ball up (PG), so it's hard to put one on every squad"))
    if roster and bigs < t:
        warnings.append(L(f"골밑(4·5번)을 맡을 사람이 {bigs}명뿐이라 팀마다 1명씩 두기 어려워요", f"Only {bigs} can play inside (PF · C), so it's hard to put one on every squad"))
    unknown_guests = [r for r in roster if r.is_guest and not r.known]
    if unknown_guests:
        warnings.append(L(f"게스트 {len(unknown_guests)}명은 실력 정보가 없어 팀 평균으로 계산해요", f"{len(unknown_guests)} guest{'' if len(unknown_guests) == 1 else 's'} with no skill info will be counted at the team average"))
    # 설문도 실력 정렬도 없는 팀원 — 초대 링크로 막 온 새 팀원은 설문 전에 가입 · 응답할 수 있다 (docs/10 F-3)
    unknown_members = [r for r in roster if not r.is_guest and not r.known]
    if unknown_members:
        warnings.append(L(
            f"팀원 {len(unknown_members)}명은 설문 · 실력 정렬이 없어 팀 평균으로 계산해요 (실력 정렬에서 칸에 넣으면 그 칸을 써요)",
            f"{len(unknown_members)} member{'' if len(unknown_members) == 1 else 's'} with no survey or skill ranking will be counted at the team average (put them in a tier in Skill ranking to use that tier)",
        ))

    return Prepared(
        roster=rmap, team_count=t, sizes=sizes, supernodes=supernodes, node_of=node_of, pins=pins,
        separate_pairs=sep_pairs, lock_groups=[ids for ids in supernodes if len(ids) > 1],
        separate_groups=[[pid for pid in g if pid in rmap] for g in c.separate_groups], pin_list=[p for p in c.pins if p.player_id in rmap],
        violations=v, warnings=warnings,
    )


# ---------------------------------------------------------------------------
# 완전 탐색 (2팀)
# ---------------------------------------------------------------------------


def enumerate_partitions(prep: Prepared):
    """슈퍼노드를 두 팀으로 나누는 모든 방법을 (squad index per node) 튜플로 낸다. PIN·SEPARATE 를 지킨다.

    인원은 가장 고른 단계(16명이면 8:8)의 해만 낸다. 묶음·미리 배치 때문에 그 단계에 해가 하나도 없을 때만
    한 명씩 더 벌어진 단계(9:7 → 10:6 …, 팀마다 5명 이상)로 넘어간다. 해를 찾은 단계의 인원을 `prep.sizes` 에 적는다.
    """
    nodes = list(range(len(prep.supernodes)))
    free = [i for i in nodes if i not in prep.pins]
    size = [len(prep.supernodes[i]) for i in nodes]
    n = sum(size)
    pinned0 = sum(size[i] for i, sq in prep.pins.items() if sq == 0)
    # 대칭 제거: PIN 이 없으면 첫 자유 노드는 항상 팀 0 (블랙/화이트 이름만 바뀌는 중복 해 제거).
    # 팀 0 인원 후보를 단계마다 둘 다(9 와 7) 보므로 앵커가 큰 팀·작은 팀에 있는 경우를 모두 센다
    anchor = free[0] if free and not prep.pins else None
    sizes_free = sorted(size[i] for i in free)
    for level in _size_levels(n):
        found = False
        for team0 in level:
            need0 = team0 - pinned0
            if need0 < 0:
                continue
            for k in range(len(free) + 1):
                # 가지치기: k개 노드로는 need0 를 못 채우는 k 는 조합을 아예 만들지 않는다
                if sum(sizes_free[:k]) > need0 or sum(sizes_free[len(free) - k:]) < need0:
                    continue
                for subset in itertools.combinations(free, k):
                    if anchor is not None and anchor not in subset:
                        continue
                    if sum(size[i] for i in subset) != need0:
                        continue
                    assign = dict(prep.pins)
                    for i in free:
                        assign[i] = 0 if i in subset else 1
                    if any(assign[a] == assign[b] for a, b in prep.separate_pairs):
                        continue
                    if not found:
                        found = True
                        prep.sizes = [team0, n - team0]
                    yield tuple(assign[i] for i in nodes)
        if found:
            return


# ---------------------------------------------------------------------------
# 목적함수
# ---------------------------------------------------------------------------


def _squads_of(prep: Prepared, partition: tuple[int, ...]) -> list[list[RosterPlayer]]:
    squads: list[list[RosterPlayer]] = [[] for _ in range(prep.team_count)]
    for node, sq in enumerate(partition):
        for pid in prep.supernodes[node]:
            squads[sq].append(prep.roster[pid])
    return squads


@dataclass
class Scored:
    partition: tuple[int, ...]
    terms: dict[str, float]
    hard_ok: bool
    # 팀별 명단은 처음 읽을 때 만든다 — 분할 수천 개를 채점해도 실제로 쓰는 건 후보안 3개뿐이다
    _squads: list[list[RosterPlayer]] | None = field(default=None, repr=False)
    _prep: Prepared | None = field(default=None, repr=False)

    @property
    def squads(self) -> list[list[RosterPlayer]]:
        if self._squads is None:
            if self._prep is None:
                raise RuntimeError("Scored 에 명단도 준비 정보도 없어요")  # i18n-ok — 코드 오류(개발자용). 사람에게는 500 기본 문구가 나간다
            self._squads = _squads_of(self._prep, self.partition)
        return self._squads

    @squads.setter
    def squads(self, value: list[list[RosterPlayer]]) -> None:
        self._squads = value  # 수동 교체(exchange)는 채점 뒤 명단을 바꿔 넣는다

    def total(self, w: dict[str, float]) -> float:
        j = (
            w["skill"] * self.terms["skill"] + w["position"] * self.terms["position"]
            + w["pref"] * self.terms["pref"] + w["role"] * self.terms["role"]
            + W_FAIR * self.terms["fair"] + W_GUEST * self.terms["guest"]
        )
        return j + (0.0 if self.hard_ok else HARD_PENALTY)


def _skill_sd(prep: Prepared) -> float:
    skills = [r.skill for r in prep.roster.values()]
    return pstdev(skills) if len(skills) > 1 else 0.0


def score_partition(prep: Prepared, partition: tuple[int, ...], pref_pairs: dict, recent_pairs: set) -> Scored:
    """분할 하나를 채점한다. 읽기 쉬운 기준 구현 — 완전 탐색은 같은 식을 행렬로 푸는 `score_partitions` 를 쓴다."""
    squads = _squads_of(prep, partition)
    if not prep.skill_sd:
        prep.skill_sd = _skill_sd(prep)
    means = [sum(r.skill for r in s) / len(s) if s else 0.0 for s in squads]
    # skill: 팀 평균 차이를 실력 표준편차로 정규화 (0 = 완전 균형)
    skill = (max(means) - min(means)) / max(prep.skill_sd, 0.5)

    # position: 하드 제약 결손 + 포지션 분포 불균형
    hard_ok = True
    missing = 0
    for s in squads:
        if not any(r.can_handle for r in s):
            missing += 1
            hard_ok = False
        if not any(r.can_big for r in s):
            missing += 1
            hard_ok = False
    counts = []
    for s in squads:
        c = {pos: 0 for pos in Position}
        for r in s:
            if r.primary:
                c[r.primary] += 1
        counts.append(c)
    # 포지션 분포 불균형: 포지션마다 가장 많은 팀과 가장 적은 팀의 차이 (2팀이면 |블랙 − 화이트|)
    imbalance = sum(max(c[pos] for c in counts) - min(c[pos] for c in counts) for pos in Position) / max(1, len(prep.roster))
    position = missing + imbalance

    # role: 같은 팀에서 같은 주 포지션이 과다 (정원 5 기준 포지션당 1자리, 팀 인원이 많으면 2자리)
    role = 0.0
    for s, c in zip(squads, counts, strict=True):
        slots = 1 if len(s) <= 5 else 2
        role += sum(max(0, cnt - slots) for cnt in c.values())
    role /= max(1, len(prep.roster))

    # pref: 팀 내 선호 조합 합 (클수록 좋음 → 음수로) · fair: 최근 회차 같은 팀 반복 쌍 비율
    # 둘 다 같은 팀 쌍을 훑으므로 한 번에 돈다. 자료가 없으면 아예 훑지 않는다
    pref = 0.0
    repeats = 0
    if pref_pairs or recent_pairs:
        for s in squads:
            ids = sorted(r.id for r in s)
            for pair in itertools.combinations(ids, 2):
                pref += pref_pairs.get(pair, 0.0)
                if pair in recent_pairs:
                    repeats += 1
    pref = -pref / max(1, len(prep.roster) / 2)
    fair = repeats / max(1, len(recent_pairs)) if recent_pairs else 0.0

    # guest: 게스트(특히 데이터 없는) 편중
    gcounts = [sum(1 for r in s if r.is_guest) for s in squads]
    guest = (max(gcounts) - min(gcounts)) / max(1, sum(gcounts)) if sum(gcounts) else 0.0

    return Scored(partition=partition, _squads=squads, terms={"skill": skill, "position": position, "pref": pref, "role": role, "fair": fair, "guest": guest, "means": means}, hard_ok=hard_ok)


@dataclass
class _NodeStats:
    """슈퍼노드별 값과 노드 쌍 행렬 — 분할 여러 개를 한 번에 채점할 때 쓴다. 명단 · 선호 · 최근 쌍마다 한 번 만든다."""

    size: np.ndarray
    skill_sum: np.ndarray
    handle: np.ndarray
    big: np.ndarray
    guest: np.ndarray
    prim: np.ndarray  # (노드, 포지션) 주 포지션 인원
    pref_u: np.ndarray  # (노드, 노드) i<j 쌍 사이 선호 합
    rec_u: np.ndarray  # (노드, 노드) i<j 쌍 사이 최근 같은 팀 쌍 수
    pref_const: float  # 노드 안의 쌍 — 어느 분할에서도 같은 팀이라 상수
    rec_const: int
    has_pairs: bool


def _node_stats(prep: Prepared, pref_pairs: dict, recent_pairs: set) -> _NodeStats:
    n_nodes = len(prep.supernodes)
    positions = list(Position)
    pos_idx = {pos: i for i, pos in enumerate(positions)}
    size = np.zeros(n_nodes)
    skill_sum = np.zeros(n_nodes)
    handle = np.zeros(n_nodes)
    big = np.zeros(n_nodes)
    guest = np.zeros(n_nodes)
    prim = np.zeros((n_nodes, len(positions)))
    members: list[list[int]] = []
    for i, ids in enumerate(prep.supernodes):
        rs = [prep.roster[pid] for pid in ids]
        members.append(list(ids))
        size[i] = len(rs)
        skill_sum[i] = sum(r.skill for r in rs)
        handle[i] = float(any(r.can_handle for r in rs))
        big[i] = float(any(r.can_big for r in rs))
        guest[i] = sum(1 for r in rs if r.is_guest)
        for r in rs:
            if r.primary:
                prim[i, pos_idx[r.primary]] += 1
    pref_u = np.zeros((n_nodes, n_nodes))
    rec_u = np.zeros((n_nodes, n_nodes))
    pref_const = 0.0
    rec_const = 0
    has_pairs = bool(pref_pairs or recent_pairs)
    if has_pairs:
        def pair_terms(ids_a: list[int], ids_b: list[int] | None) -> tuple[float, int]:
            pairs = itertools.combinations(sorted(ids_a), 2) if ids_b is None else ((min(a, b), max(a, b)) for a in ids_a for b in ids_b)
            pv, rc = 0.0, 0
            for key in pairs:
                pv += pref_pairs.get(key, 0.0)
                if key in recent_pairs:
                    rc += 1
            return pv, rc

        for i in range(n_nodes):
            pv, rc = pair_terms(members[i], None)
            pref_const += pv
            rec_const += rc
            for j in range(i + 1, n_nodes):
                pref_u[i, j], rec_u[i, j] = pair_terms(members[i], members[j])
    return _NodeStats(size, skill_sum, handle, big, guest, prim, pref_u, rec_u, pref_const, rec_const, has_pairs)


def _terms_matrix(prep: Prepared, st: _NodeStats, P: np.ndarray, n_recent: int) -> dict[str, np.ndarray]:
    """분할 행렬 P(분할 × 노드, 값 = 팀 번호 0..T-1)의 항을 한꺼번에 계산한다. `score_partition` 과 같은 식이다.

    팀 s 의 소속 여부 M_s = (P == s) 로 인원·실력 합·포지션 수를 M_s·(노드별 값) 으로, 같은 팀 쌍의 선호·반복 합은
    노드 쌍 행렬 U 로 M_sᵀ U M_s 를 팀마다 더해 얻는다. 파이썬 루프 대신 행렬 연산이라 수천 개도 수 ms 다.
    """
    t = prep.team_count
    n_roster = max(1, len(prep.roster))
    Ms = [(P == s).astype(float) for s in range(t)]
    sizes = np.stack([M @ st.size for M in Ms])  # (T, m)
    sums = np.stack([M @ st.skill_sum for M in Ms])
    means = np.where(sizes > 0, sums / np.maximum(sizes, 1), 0.0)
    skill = (means.max(axis=0) - means.min(axis=0)) / max(prep.skill_sd, 0.5)
    missing = sum(((M @ st.handle) == 0).astype(int) + ((M @ st.big) == 0).astype(int) for M in Ms)
    counts = np.stack([M @ st.prim for M in Ms])  # (T, m, 포지션)
    imbalance = (counts.max(axis=0) - counts.min(axis=0)).sum(axis=1) / n_roster
    slots = np.where(sizes <= 5, 1, 2)[:, :, None]
    role = np.maximum(0, counts - slots).sum(axis=(0, 2)) / n_roster
    m = P.shape[0]
    if st.has_pairs:
        # 같은 팀 쌍 합 = Σ_s rowsum((M_s U) ⊙ M_s) — einsum 보다 행렬곱이 열 배 넘게 빠르다
        pref_sum = sum(((M @ st.pref_u) * M).sum(axis=1) for M in Ms) + st.pref_const
        repeats = sum(((M @ st.rec_u) * M).sum(axis=1) for M in Ms) + st.rec_const
    else:
        pref_sum = np.zeros(m)
        repeats = np.zeros(m)
    pref = -pref_sum / max(1, n_roster / 2)
    fair = repeats / max(1, n_recent) if n_recent else np.zeros(m)
    g = np.stack([M @ st.guest for M in Ms])
    gsum = g.sum(axis=0)
    guest = np.where(gsum > 0, (g.max(axis=0) - g.min(axis=0)) / np.maximum(gsum, 1), 0.0)
    return {"skill": skill, "position": missing + imbalance, "pref": pref, "role": role, "fair": fair, "guest": guest, "missing": missing, "means": means}


def _totals(terms: dict[str, np.ndarray], w: dict[str, float]) -> np.ndarray:
    j = (w["skill"] * terms["skill"] + w["position"] * terms["position"] + w["pref"] * terms["pref"] + w["role"] * terms["role"]
         + W_FAIR * terms["fair"] + W_GUEST * terms["guest"])
    return j + np.where(terms["missing"] > 0, HARD_PENALTY, 0.0)


def score_partitions(prep: Prepared, partitions: list[tuple[int, ...]], pref_pairs: dict, recent_pairs: set, stats: _NodeStats | None = None) -> list[Scored]:
    """분할 전부를 한 번에 채점한다 — `score_partition` 과 같은 값을 내지만 파이썬 루프 대신 행렬 연산이다 (2팀 · 3팀)."""
    if not partitions:
        return []
    if not prep.skill_sd:
        prep.skill_sd = _skill_sd(prep)
    st = stats or _node_stats(prep, pref_pairs, recent_pairs)
    tm = _terms_matrix(prep, st, np.asarray(partitions, dtype=int), len(recent_pairs))
    out = []
    for k, part in enumerate(partitions):
        out.append(Scored(
            partition=part,
            terms={"skill": float(tm["skill"][k]), "position": float(tm["position"][k]), "pref": float(tm["pref"][k]), "role": float(tm["role"][k]),
                   "fair": float(tm["fair"][k]), "guest": float(tm["guest"][k]), "means": [float(x) for x in tm["means"][:, k]]},
            hard_ok=bool(tm["missing"][k] == 0), _prep=prep,
        ))
    return out


# ---------------------------------------------------------------------------
# 지역 탐색 (3팀)
# ---------------------------------------------------------------------------


def _sep_of(prep: Prepared) -> dict[int, set[int]]:
    out: dict[int, set[int]] = defaultdict(set)
    for a, b in prep.separate_pairs:
        out[a].add(b)
        out[b].add(a)
    return out


def _construct(prep: Prepared, rng: random.Random, sep_of: dict[int, set[int]]) -> tuple[int, ...] | None:
    """탐욕 초기해: 큰 묶음·센 사람부터, 갈라놓기를 지키며 정원이 남는 팀 중 실력 합이 가장 낮은 팀에 넣는다.
    정원에 맞는 팀이 없으면(묶음이 커서) 가장 적은 팀에 넣어 인원이 벌어지는 것을 허용한다. 5명 못 채우는 팀이 생기면 None."""
    t = prep.team_count
    size = [len(ids) for ids in prep.supernodes]
    skill = [sum(prep.roster[p].skill for p in ids) for ids in prep.supernodes]
    target = _squad_sizes(sum(size), t)
    rng.shuffle(target)
    assign: dict[int, int] = dict(prep.pins)
    load = [0] * t
    ssum = [0.0] * t
    for node, sq in prep.pins.items():
        load[sq] += size[node]
        ssum[sq] += skill[node]
    noise = max(prep.skill_sd, 0.5) * 0.35
    free = sorted((i for i in range(len(size)) if i not in prep.pins), key=lambda i: (-size[i], -(skill[i] / size[i]) + rng.uniform(-noise, noise)))
    for i in free:
        ok = [s for s in range(t) if all(assign.get(o) != s for o in sep_of.get(i, ()))]
        if not ok:
            return None
        fit = [s for s in ok if load[s] + size[i] <= target[s]]
        s = min(fit, key=lambda x: (ssum[x], load[x], rng.random())) if fit else min(ok, key=lambda x: (load[x], rng.random()))
        assign[i] = s
        load[s] += size[i]
        ssum[s] += skill[i]
    if min(load) < MIN_SQUAD:
        return None
    return tuple(assign[i] for i in range(len(size)))


def _spread(prep: Prepared, part: tuple[int, ...]) -> int:
    sizes = [sum(len(prep.supernodes[i]) for i, s in enumerate(part) if s == sq) for sq in range(prep.team_count)]
    return max(sizes) - min(sizes)


def _good_start(prep: Prepared, rng: random.Random, sep_of: dict[int, set[int]], ideal_spread: int, tries: int = 30) -> tuple[int, ...] | None:
    """초기해 여러 개 중 인원이 가장 고른 것 — 갈라놓기 때문에 탐욕이 가끔 인원을 벌리므로, 고르게 되면 바로 쓴다."""
    best: tuple[int, ...] | None = None
    for _ in range(tries):
        c = _construct(prep, rng, sep_of)
        if c is None:
            continue
        if _spread(prep, c) <= ideal_spread:
            return c
        if best is None or _spread(prep, c) < _spread(prep, best):
            best = c
    return best


EXACT_BUDGET = 200_000  # 백트래킹이 살펴볼 최대 단계 — 조건 조합이 아무리 나빠도 1초 안에 끝나게


def _exact_partition(prep: Prepared, budget: int = EXACT_BUDGET) -> tuple[int, ...] | None:
    """미리 배치 · 갈라놓기 · 팀마다 5명 이상 · 한 팀 최대 인원을 지키는 편성 하나를 백트래킹으로 찾는다.
    탐욕 초기해가 못 찾을 때만 쓴다 — 큰 묶음과 갈라놓기가 겹치면 탐욕은 답이 있어도 놓쳤다."""
    t = prep.team_count
    size = [len(ids) for ids in prep.supernodes]
    cap = sum(size) - MIN_SQUAD * (t - 1)
    sep_of = _sep_of(prep)
    # 미리 배치를 먼저 — 그러면 그 뒤에 아직 빈 팀은 서로 바꿔도 같은 편성이라 하나만 시도하면 된다
    order = sorted(range(len(size)), key=lambda i: (i not in prep.pins, -len(sep_of.get(i, ())), -size[i]))
    rest = [0] * (len(order) + 1)
    for k in range(len(order) - 1, -1, -1):
        rest[k] = rest[k + 1] + size[order[k]]
    assign: dict[int, int] = {}
    load = [0] * t
    steps = 0

    def dfs(k: int) -> bool:
        nonlocal steps
        steps += 1
        if steps > budget or sum(max(0, MIN_SQUAD - x) for x in load) > rest[k]:
            return False
        if k == len(order):
            return True
        i = order[k]
        tried_empty = False
        for s in ([prep.pins[i]] if i in prep.pins else range(t)):
            if load[s] + size[i] > cap or any(assign.get(o) == s for o in sep_of.get(i, ())):
                continue
            if load[s] == 0 and i not in prep.pins:
                if tried_empty:
                    continue
                tried_empty = True
            assign[i] = s
            load[s] += size[i]
            if dfs(k + 1):
                return True
            del assign[i]
            load[s] -= size[i]
        return False

    return tuple(assign[i] for i in range(len(size))) if dfs(0) else None


def _canon(part: tuple[int, ...], pinned: bool) -> tuple[int, ...]:
    """미리 배치가 없으면 팀 이름만 바뀐 같은 편성을 하나로 — 처음 나온 순서로 팀 번호를 다시 매긴다."""
    if pinned:
        return part
    remap: dict[int, int] = {}
    return tuple(remap.setdefault(x, len(remap)) for x in part)


@dataclass
class _MoveIndex:
    """이웃을 만들 인덱스 — 자유 노드 쌍(맞바꾸기)과 (노드, 팀)(옮기기). 탐색 동안 바뀌지 않아 한 번만 만든다."""

    swap_a: np.ndarray
    swap_b: np.ndarray
    move_node: np.ndarray
    move_team: np.ndarray


def _move_index(free: list[int], t: int) -> _MoveIndex:
    pairs = [(a, b) for x, a in enumerate(free) for b in free[x + 1:]]
    moves = [(a, s) for a in free for s in range(t)]
    arr = lambda xs, k: np.array([p[k] for p in xs], dtype=int)
    return _MoveIndex(arr(pairs, 0), arr(pairs, 1), arr(moves, 0), arr(moves, 1))


def _neighbors(prep: Prepared, part: np.ndarray, mi: _MoveIndex, sep: np.ndarray, st: _NodeStats, max_spread: float) -> np.ndarray:
    """맞바꾸기(서로 다른 팀의 두 노드) · 옮기기(노드 하나를 다른 팀으로) 이웃 중 인원 · 갈라놓기 조건을 지키는 것.
    행을 하나씩 복사하지 않고 인덱스 배열로 한꺼번에 만든다 (예전 파이썬 루프의 절반 이상이던 시간)."""
    t = prep.team_count
    sw = part[mi.swap_a] != part[mi.swap_b]
    a, b = mi.swap_a[sw], mi.swap_b[sw]
    P1 = np.repeat(part[None, :], len(a), axis=0)
    r1 = np.arange(len(a))
    P1[r1, a], P1[r1, b] = part[b], part[a]
    mv = part[mi.move_node] != mi.move_team
    n, sq = mi.move_node[mv], mi.move_team[mv]
    P2 = np.repeat(part[None, :], len(n), axis=0)
    P2[np.arange(len(n)), n] = sq
    P = np.concatenate([P1, P2]) if len(P2) else P1
    if not len(P):
        return P
    sizes = np.stack([(P == s) @ st.size for s in range(t)])
    ok = (sizes.min(axis=0) >= MIN_SQUAD) & ((sizes.max(axis=0) - sizes.min(axis=0)) <= max_spread + 1e-9)
    if len(sep):
        ok &= (P[:, sep[:, 0]] != P[:, sep[:, 1]]).all(axis=1)
    return P[ok]


def search_partitions(prep: Prepared, pref_pairs: dict, recent_pairs: set, strategies: list[Strategy]) -> tuple[list[Scored], int]:
    """지역 탐색 — 3팀, 그리고 묶음 뒤 사람이 MAX_SUPERNODES 를 넘는 2팀. 전략마다 LS_RESTARTS 번 새로 출발해, 이웃 전부를 한 번에 채점하고 가장 좋은 이웃으로 옮기기를
    더 나아지지 않을 때까지 한다. 찾은 국소 최적해들(서로 다른 편성)을 돌려준다 — 후보안 3개가 서로 달라야 하므로.
    반환: (채점한 국소 최적해, 채점한 분할 수)."""
    if not prep.skill_sd:
        prep.skill_sd = _skill_sd(prep)
    st = _node_stats(prep, pref_pairs, recent_pairs)
    rng = random.Random(LS_SEED + len(prep.roster))
    sep_of = _sep_of(prep)
    sep = np.array(sorted(prep.separate_pairs), dtype=int).reshape(-1, 2)
    free = [i for i in range(len(prep.supernodes)) if i not in prep.pins]
    ideal = _squad_sizes(sum(len(x) for x in prep.supernodes), prep.team_count)
    ideal_spread = max(ideal) - min(ideal)
    mi = _move_index(free, prep.team_count)
    optima: dict[tuple[int, ...], tuple[int, ...]] = {}
    evaluated = 0
    exact: list[tuple[int, ...] | None] = []  # 탐욕이 실패할 때만 한 번 구한다
    n_recent = len(recent_pairs)

    def descend(part: np.ndarray, cur: float, w: dict[str, float], max_spread: float) -> tuple[np.ndarray, float]:
        nonlocal evaluated
        while True:
            P = _neighbors(prep, part, mi, sep, st, max_spread)
            if not len(P):
                return part, cur
            j = _totals(_terms_matrix(prep, st, P, n_recent), w)
            evaluated += len(P)
            k = int(np.argmin(j))
            if j[k] >= cur - 1e-9:
                return part, cur
            part, cur = P[k], float(j[k])

    for strategy in strategies:
        w = STRATEGY_WEIGHTS[strategy]
        for _ in range(LS_RESTARTS_2 if prep.team_count == 2 else LS_RESTARTS):
            start = _good_start(prep, rng, sep_of, ideal_spread)
            if start is None:
                if not exact:
                    exact.append(_exact_partition(prep))
                start = exact[0]
            if start is None:
                break
            part = np.array(start, dtype=int)
            max_spread = max(ideal_spread, _spread(prep, start))  # 묶음 때문에 벌어진 인원보다 더 벌리지는 않는다
            part, cur = descend(part, float(_totals(_terms_matrix(prep, st, part[None, :], n_recent), w)[0]), w, max_spread)
            optima.setdefault(_canon(tuple(int(x) for x in part), bool(prep.pins)), ())
            # 흔들기: 서로 다른 팀의 두 노드를 두 번 맞바꾼 뒤 다시 내려간다. 더 나으면 거기서 이어 간다
            stale = 0
            for _ in range(LS_KICKS if len(free) >= 2 else 0):
                if stale >= LS_PATIENCE:  # 연달아 나아지지 않으면 이 출발점은 여기까지
                    break
                stale += 1
                trial = part.copy()
                for _ in range(2):
                    x, y = rng.sample(free, 2)
                    if trial[x] != trial[y] and st.size[x] == st.size[y]:
                        trial[x], trial[y] = trial[y], trial[x]
                if len(sep) and not (trial[sep[:, 0]] != trial[sep[:, 1]]).all():
                    continue
                t_cur = float(_totals(_terms_matrix(prep, st, trial[None, :], n_recent), w)[0])
                trial, t_cur = descend(trial, t_cur, w, max_spread)
                optima.setdefault(_canon(tuple(int(x) for x in trial), bool(prep.pins)), ())
                if t_cur < cur - 1e-9:
                    part, cur, stale = trial, t_cur, 0
    parts = list(optima)
    if parts:
        sizes = [sum(len(prep.supernodes[i]) for i, s in enumerate(parts[0]) if s == sq) for sq in range(prep.team_count)]
        prep.sizes = sizes
    return score_partitions(prep, parts, pref_pairs, recent_pairs, st), evaluated + len(parts)


def first_partition(prep: Prepared) -> tuple[int, ...] | None:
    """조건을 지키는 편성이 하나라도 있는가 — 완전 탐색하는 2팀은 그 첫 해, 그 밖은 탐욕 초기해를 여러 번 시도."""
    if prep.team_count == 2 and len(prep.supernodes) <= MAX_SUPERNODES:
        return next(enumerate_partitions(prep), None)
    ideal = _squad_sizes(sum(len(x) for x in prep.supernodes), prep.team_count)
    c = _good_start(prep, random.Random(LS_SEED), _sep_of(prep), max(ideal) - min(ideal), tries=60) or _exact_partition(prep)
    if c is not None:
        prep.sizes = [sum(len(prep.supernodes[i]) for i, s in enumerate(c) if s == sq) for sq in range(prep.team_count)]
    return c


# ---------------------------------------------------------------------------
# 실현가능성 검사 · 인원 경고 (9.6절)
# ---------------------------------------------------------------------------


def _validate_prepared(prep: Prepared) -> ValidateResult:
    if prep.violations:
        return ValidateResult(feasible=False, violations=prep.violations, warnings=prep.warnings)
    # 분할 가능성: 해가 하나라도 있는지 (찾으면 prep.sizes 가 실제 인원으로 바뀐다)
    ideal = list(prep.sizes)
    if first_partition(prep) is None:
        code = "SEPARATE_INFEASIBLE" if prep.separate_pairs else "LOCK_PARTITION_INFEASIBLE"
        msg = L("갈라놓기를 모두 지키는 팀 구성이 없어요.", "There's no way to split the squads that honors every Keep apart.") if prep.separate_pairs else _partition_msg(prep)
        return ValidateResult(feasible=False, violations=[ConstraintViolation(code=code, message=msg)], warnings=prep.warnings)
    if prep.team_count == 2 and len(prep.supernodes) <= MAX_SUPERNODES:  # 지역 탐색은 초기해 인원이라 실제 결과와 다를 수 있다 → run() 이 고른 안으로
        _warn_uneven(prep, ideal)
    return ValidateResult(feasible=True, warnings=prep.warnings)


def _ro(n: int) -> str:
    """숫자 뒤 조사 '로/으로' — 끝자리를 읽는 소리 기준 (0 영·3 삼·6 육 은 받침이 있어 '으로')."""
    return "으로" if n % 10 in (0, 3, 6) else "로"  # i18n-ok — 한국어 조사 (한국어 문장에만 쓴다)


def _warn_uneven(prep: Prepared, ideal: list[int]) -> None:
    """묶음 때문에 고르게 못 나눴으면 알려 준다 (차단 아님). 팀마다 5명 이상이면 비율은 제한하지 않는다."""
    if sorted(prep.sizes) != sorted(ideal):
        ordered = sorted(prep.sizes, reverse=True)
        small = ordered[-1]
        note = L(
            f"묶음을 지키려고 {_TEAMS_WORD.get(len(ordered), '팀')} 인원을 {':'.join(map(str, ordered))}{_ro(small)} 나눴어요",
            f"Split the squads {':'.join(map(str, ordered))} to keep the Keep together groups",
        )
        if note not in prep.warnings:
            prep.warnings.append(note)


_TEAMS_WORD = {2: "두 팀", 3: "세 팀"}  # i18n-ok — 한국어 문장에만 끼우는 낱말. 영어 문장은 쓰는 자리에서 따로 적는다


def _partition_msg(prep: Prepared) -> str:
    sizes = sorted((len(ids) for ids in prep.supernodes if len(ids) > 1), reverse=True)
    return L(
        f"{'명 그룹과 '.join(str(x) for x in sizes)}명 그룹으로는 {_TEAMS_WORD.get(prep.team_count, '팀')}을 각각 {MIN_SQUAD}명 이상으로 나눌 수 없어요.",
        f"With Keep together groups of {' and '.join(str(x) for x in sizes)}, the squads can't each have at least {MIN_SQUAD} people.",
    )


def _raise_violations(vr: ValidateResult) -> None:
    first = vr.violations[0]
    cls = {
        "NOT_ENOUGH_PLAYERS": errors.NotEnoughPlayers, "LOCK_GROUP_TOO_LARGE": errors.LockGroupTooLarge,
        "CONSTRAINT_CONFLICT": errors.ConstraintConflict, "SEPARATE_INFEASIBLE": errors.SeparateInfeasible,
        "LOCK_PARTITION_INFEASIBLE": errors.LockPartitionInfeasible, "SQUAD_OVERFLOW": errors.SquadOverflow,
        "PLAYER_NOT_IN_TEAM": errors.PlayerNotInTeam,
    }.get(first.code, errors.ValidationError)
    raise cls(first.message, details=[ErrorDetail(field=str(v.player_ids) if v.player_ids else None, reason=v.message) for v in vr.violations])
