"""배정 결과의 포지션 · 지표 · 규칙 기반 설명 (설계서 9.5절 9단계 · F6). DB 를 읽지 않는다."""

from __future__ import annotations

from app.models.enums import Position, Strategy
from app.services.assignment_search import _TEAMS_WORD, SQUAD_NAMES, Prepared, RosterPlayer, Scored

STRATEGY_LABEL = {Strategy.SKILL: "실력 우선", Strategy.CHEMISTRY: "친화도 우선", Strategy.BALANCED: "종합"}


# ---------------------------------------------------------------------------
# 포지션 배정 · 지표 · 설명
# ---------------------------------------------------------------------------


def assign_positions(squad: list[RosterPlayer]) -> dict[int, Position | None]:
    """팀 안에서 슬롯(PG, C, SG, SF, PF)을 선호 순위가 좋은 사람부터 채운다. 남는 사람은 주 포지션."""
    out: dict[int, Position | None] = {}
    remaining = list(squad)
    for pos in (Position.PG, Position.C, Position.SG, Position.SF, Position.PF):
        cands = [r for r in remaining if pos in r.playable]
        if not cands:
            continue
        best = min(cands, key=lambda r: r.pref_rank.get(pos, 9))
        out[best.id] = pos
        remaining.remove(best)
    for r in remaining:
        out[r.id] = r.primary
    return out


def metrics_of(sc: Scored) -> dict:
    means = sc.terms["means"]
    return {
        "squad_avg_skill": [round(m, 2) for m in means],
        "skill_spread": round(max(means) - min(means), 2),
        "position_coverage": {
            str(i + 1): {
                "handler": any(r.can_handle for r in s), "bigman": any(r.can_big for r in s),
                "primary_counts": {pos.value: sum(1 for r in s if r.primary == pos) for pos in Position},
            }
            for i, s in enumerate(sc.squads)
        },
        "team_count": len(sc.squads),
        "guest_count_per_squad": [sum(1 for r in s if r.is_guest) for s in sc.squads],
        "unknown_skill_per_squad": [sum(1 for r in s if not r.known) for s in sc.squads],
        "terms": {k: round(v, 3) for k, v in sc.terms.items() if k != "means"},
        "hard_constraints_met": sc.hard_ok,
    }


def explain_manager(sc: Scored, strategy: Strategy, prep: Prepared) -> str:
    means = sc.terms["means"]
    names = SQUAD_NAMES
    gap = max(means) - min(means)
    three = len(means) >= 3
    vs = "가장 강한 팀과 가장 약한 팀이" if three else "두 팀이"
    lines = [
        f"[{STRATEGY_LABEL[strategy]}] " + " · ".join(f"{names[i]} {len(sc.squads[i])}명" for i in range(len(means)))
        + f" — {vs} 붙으면 한 쿼터에 약 {gap:.2f}점 차가 날 것으로 예상돼요 (0에 가까울수록 균형)."  # 결과 화면 상단 카드(skill_spread 소수 둘째 자리)와 같은 자릿수
    ]
    if sc.hard_ok:
        lines.append(f"{'세 팀' if three else '양 팀'} 모두 1번(볼 운반)·5번(골밑)을 맡을 사람이 있어요.")
    else:
        lines.append("오늘 인원으로는 어느 팀에 볼 운반이나 골밑을 맡을 사람이 없어요.")
    if prep.pin_list:
        lines.append(f"미리 배치한 {len(prep.pin_list)}명은 지정한 팀에 그대로 뒀어요.")
    newcomers = [r for s in sc.squads for r in s if not r.is_guest and not r.known]
    if newcomers:
        lines.append(f"팀원 {len(newcomers)}명({', '.join(r.player.display_name for r in newcomers)})은 설문 · 실력 정렬이 없어 팀 평균으로 계산했어요.")
    unknown = [r for s in sc.squads for r in s if r.is_guest and not r.known]
    if unknown:
        lines.append(f"게스트 {len(unknown)}명({', '.join(r.player.display_name for r in unknown)})은 실력 정보가 없어 팀 평균으로 계산했어요.")
    graded = [r for s in sc.squads for r in s if r.is_guest and r.known]
    if graded:
        lines.append(f"게스트 {len(graded)}명은 등록자가 지정한 등급으로 계산했어요.")
    if sc.terms["fair"] > 0:
        lines.append("지난 일정과 같은 팀이 된 사람이 일부 있어요.")
    return "\n".join(lines)


def explain_player(sc: Scored, positions: dict[int, Position | None]) -> str:
    lines = [f"실력이 비슷하도록 {_TEAMS_WORD.get(len(sc.squads), '팀')}을 나눴어요."]
    if sc.hard_ok:
        lines.append("각 팀에 볼 운반과 골밑을 맡을 수 있는 사람이 있어요.")
    got = sum(1 for s in sc.squads for r in s if r.primary and positions.get(r.id) == r.primary)
    total = sum(1 for s in sc.squads for r in s if r.primary)
    if total:
        lines.append(f"{total}명 중 {got}명이 가장 선호하는 포지션을 받았어요.")
    return " ".join(lines)
