"""배정 결과의 포지션 · 지표 · 규칙 기반 설명 (설계서 9.5절 9단계 · F6). DB 를 읽지 않는다."""

from __future__ import annotations

from collections.abc import Callable

from app.core.i18n import L, T, is_en, pick, use_lang
from app.models.enums import Position, Strategy, squad_name_en
from app.services.assignment_search import _TEAMS_WORD, SQUAD_NAMES, Prepared, RosterPlayer, Scored

# 값은 두 말을 든 T — 문장에 끼울 때는 pick() 으로 고른다 (f-문자열에 그대로 넣으면 한국어만 남는다)
STRATEGY_LABEL = {
    Strategy.SKILL: T("실력 우선", "Skill first"),
    Strategy.CHEMISTRY: T("친화도 우선", "Chemistry first"),
    Strategy.BALANCED: T("종합", "Balanced"),
}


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


# 저장해 두는 설명의 영어 사본이 들어가는 metrics 키 — {"manager": ..., "player": ...}. 응답의 지표에는 싣지 않는다 (public_metrics)
EN_COPY = "en"


def in_both(make: Callable[[], str]) -> tuple[str, str]:
    """(한국어, 영어) 두 말로 만든 설명.

    배정 설명은 만들 때 저장해 두고 여러 사람이 읽는다. 만든 사람의 언어로만 남기면 한국어로 쓰는 매니저가 만든 배정을
    영어로 보는 팀원이 한국어로 읽게 되므로, 둘 다 만들어 두고 읽을 때 고른다 (explanation_of).
    """
    with use_lang("ko"):
        ko = make()
    with use_lang("en"):
        en = make()
    return ko, en


def explanation_of(cand, *, mask: bool) -> str | None:
    """읽는 사람의 언어로 고른 배정 설명 — mask 면 팀원용, 아니면 매니저용. 영어 사본이 없는 옛 배정은 저장된 한국어 그대로."""
    m = cand.metrics or {}
    if is_en():
        en = (m.get(EN_COPY) or {}).get("player" if mask else "manager")
        if en:
            return en
    return m.get("player_explanation") if mask else cand.explanation


def public_metrics(cand) -> dict:
    """응답에 싣는 지표 — 설명의 영어 사본은 뺀다 (매니저용 설명이 지표를 타고 팀원에게 가지 않게)."""
    return {k: v for k, v in (cand.metrics or {}).items() if k != EN_COPY}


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
    vs = L("가장 강한 팀과 가장 약한 팀이" if three else "두 팀이", "the strongest and weakest squads" if three else "the two squads")
    # 저장하는 문장이다 — 배정을 실행한 사람의 언어로 남는다 (core/i18n.py)
    lines = [
        L(
            f"[{STRATEGY_LABEL[strategy]}] " + " · ".join(f"{names[i]} {len(sc.squads[i])}명" for i in range(len(means)))
            + f" — {vs} 붙으면 한 쿼터에 약 {gap:.2f}점 차가 날 것으로 예상돼요 (0에 가까울수록 균형).",  # 결과 화면 상단 카드(skill_spread 소수 둘째 자리)와 같은 자릿수
            f"[{pick(STRATEGY_LABEL[strategy])}] " + " · ".join(f"{squad_name_en(names[i])} {len(sc.squads[i])}" for i in range(len(means)))
            + f" — expect a gap of about {gap:.2f} points per quarter between {vs} (closer to 0 is more even).",
        )
    ]
    if sc.hard_ok:
        lines.append(L(
            f"{'세 팀' if three else '양 팀'} 모두 1번(볼 운반)·5번(골밑)을 맡을 사람이 있어요.",
            f"{'All three' if three else 'Both'} squads have someone to bring the ball up (PG) and someone to play inside (C).",
        ))
    else:
        lines.append(L(
            "오늘 인원으로는 어느 팀에 볼 운반이나 골밑을 맡을 사람이 없어요.",
            "With the people going today, at least one squad has no one to bring the ball up or play inside.",
        ))
    if prep.pin_list:
        lines.append(L(
            f"미리 배치한 {len(prep.pin_list)}명은 지정한 팀에 그대로 뒀어요.",
            f"Pre-assigned people ({len(prep.pin_list)}) stayed in the squads you chose.",
        ))
    newcomers = [r for s in sc.squads for r in s if not r.is_guest and not r.known]
    if newcomers:
        lines.append(L(
            f"팀원 {len(newcomers)}명({', '.join(r.player.display_name for r in newcomers)})은 설문 · 실력 정렬이 없어 팀 평균으로 계산했어요.",
            f"{len(newcomers)} member{'' if len(newcomers) == 1 else 's'} ({', '.join(r.player.display_name for r in newcomers)}) had no survey or skill ranking, so the team average was used.",
        ))
    unknown = [r for s in sc.squads for r in s if r.is_guest and not r.known]
    if unknown:
        lines.append(L(
            f"게스트 {len(unknown)}명({', '.join(r.player.display_name for r in unknown)})은 실력 정보가 없어 팀 평균으로 계산했어요.",
            f"{len(unknown)} guest{'' if len(unknown) == 1 else 's'} ({', '.join(r.player.display_name for r in unknown)}) had no skill info, so the team average was used.",
        ))
    graded = [r for s in sc.squads for r in s if r.is_guest and r.known]
    if graded:
        lines.append(L(
            f"게스트 {len(graded)}명은 등록자가 지정한 등급으로 계산했어요.",
            f"{len(graded)} guest{'' if len(graded) == 1 else 's'} used the grade set by the person who added them.",
        ))
    if sc.terms["fair"] > 0:
        lines.append(L("지난 일정과 같은 팀이 된 사람이 일부 있어요.", "Some people are in the same squad as in the last event."))
    return "\n".join(lines)


def explain_player(sc: Scored, positions: dict[int, Position | None]) -> str:
    lines = [L(f"실력이 비슷하도록 {_TEAMS_WORD.get(len(sc.squads), '팀')}을 나눴어요.", "The squads were split to be close in skill.")]
    if sc.hard_ok:
        lines.append(L("각 팀에 볼 운반과 골밑을 맡을 수 있는 사람이 있어요.", "Each squad has someone to bring the ball up and someone to play inside."))
    got = sum(1 for s in sc.squads for r in s if r.primary and positions.get(r.id) == r.primary)
    total = sum(1 for s in sc.squads for r in s if r.primary)
    if total:
        lines.append(L(f"{total}명 중 {got}명이 가장 선호하는 포지션을 받았어요.", f"{got} of {total} people got their most preferred position."))
    return " ".join(lines)
