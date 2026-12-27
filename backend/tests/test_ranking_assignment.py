"""매니저 실력 정렬(F14) · 팀 배정(F5 · F6 · F7 · F15) 흐름.

시나리오: 매니저 + 팀원 11 = 12명 팀. 설문·자기 위치로 실력이 갈리고, 포지션이 골고루 있는 상태에서
일정을 열어 12명 + 게스트 2명이 참석한다. 묶기 제약을 걸어 배정을 돌리고, 후보안 3개·교체·확정·플레이어 뷰를 확인한다.
13.4절 검증 방법: "제약이 걸린 모든 경우에 묶인 사람이 같은 팀인가" 를 무작위 묶음으로 반복 확인한다.
"""

import random

import pytest

from tests.test_survey_guest_event import _submit, _template

API = "/api/v1"

# 12명 구성: (이름, 자기 위치, 선호 포지션 순서, D3A 1번, D3B 5번)
ROSTER = [
    ("최준용", "TOP10", ("PG", "SG"), "CAN_PREFER", "CANNOT"),
    ("이정현", "TOP10", ("C", "PF"), "CANNOT", "CAN_PREFER"),
    ("함지훈", "TOP30", ("SF", "PF"), "CANNOT", "CAN_NO_PREFER"),
    ("이규섭", "TOP30", ("SG", "SF"), "CAN_NO_PREFER", "CANNOT"),
    ("양희승", "MID", ("PF", "C"), "CANNOT", "CAN_PREFER"),
    ("변기훈", "MID", ("PG",), "CAN_PREFER", "CANNOT"),
    ("정영삼", "MID", ("SF", "SG"), "CANNOT", "CANNOT"),
    ("김진", "BOT30", ("SG", "PG"), "CAN_NO_PREFER", "CANNOT"),
    ("신동파", "BOT30", ("SF",), "CANNOT", "CANNOT"),
    ("라건아", "BOT30", ("C",), "CANNOT", "CAN_PREFER"),
    ("김단비", "BOT10", ("PF", "SF"), "CANNOT", "CAN_NO_PREFER"),
    ("박지수", "BOT10", ("SG",), "CANNOT", "CANNOT"),
]


@pytest.fixture
def club(client, signup):
    """12명 팀(ACTIVE) + 설문·자기 위치 완료. 반환: manager 헤더, members 헤더 목록, team_id, name→player_id."""
    tpl = _template(client)
    manager = signup("mgr@club.com", name=ROSTER[0][0])
    team = client.post(f"{API}/teams", json={"name": "일요농구"}, headers=manager).json()
    tid, code = team["id"], team["team_code"]
    headers = [manager]
    for email_i, (name, lvl, d1, pg, c) in enumerate(ROSTER):
        h = manager if email_i == 0 else signup(f"p{email_i}@club.com", name=name)
        if email_i:
            assert client.post(f"{API}/teams/join", json={"team_code": code}, headers=h).status_code == 200
            headers.append(h)
        client.patch(f"{API}/me", json={"height_cm": 170 + email_i * 2}, headers=h)  # 평균 신장 계산용
        _submit(client, h, tpl, a3="AMATEUR" if lvl.startswith("TOP") else ("CLUB" if lvl == "MID" else "STREET"), d1=d1, pg=pg, c=c)
        assert client.put(f"{API}/teams/{tid}/self-rank", json={"level": lvl}, headers=h).status_code == 200
    cards = client.get(f"{API}/teams/{tid}/players", headers=manager).json()["items"]
    return {"manager": manager, "members": headers, "team_id": tid, "pid": {c["display_name"]: c["id"] for c in cards}}


def _event_with_attendance(client, club, guests=2):
    m, tid = club["manager"], club["team_id"]
    eid = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2026-09-13", "title": "일요 정기전"}, headers=m).json()["id"]
    for h in club["members"]:
        assert client.put(f"{API}/events/{eid}/attendance", json={"status": "ATTEND"}, headers=h).status_code == 200
    guest_ids = []
    for i in range(guests):
        r = client.post(f"{API}/events/{eid}/guests", json={"display_name": f"게스트{i}", "skill_grade": 3 if i == 0 else None, "playable_positions": ["SF"], "preferred_position": "SF", "team_lock_request": i == 0}, headers=club["members"][1])
        assert r.status_code == 201, r.text
        guest_ids.append(r.json()["player"]["id"])
    return eid, guest_ids


# ---------------------------------------------------------------------------
# F14 매니저 정렬
# ---------------------------------------------------------------------------


# 검증: FR-14 · 8.5절 — 정렬 저장 → 새 버전 활성, 이전 버전 비활성, 순위가 prior 에 반영(설문 0.5 + 정렬 0.5)
def test_manager_ranking_versions_and_prior(client, club):
    m, tid, pid = club["manager"], club["team_id"], club["pid"]
    assert client.get(f"{API}/teams/{tid}/rankings/latest", headers=m).json()["code"] == "NO_RANKING"
    assert client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": [pid["최준용"], pid["이정현"]]}, headers=club["members"][1]).status_code == 403

    before = {c["display_name"]: float(c["prior_overall"]) for c in client.get(f"{API}/teams/{tid}/players", headers=m).json()["items"]}
    # 설문상 하위(박지수)를 1위로 올린 정렬
    order = ["박지수"] + [n for n, *_ in ROSTER if n != "박지수"]
    r = client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": [pid[n] for n in order]}, headers=m)
    assert r.status_code == 201, r.text
    v1 = r.json()
    assert v1["is_active"] and [e["player"]["display_name"] for e in v1["entries"]][:2] == ["박지수", "최준용"]
    after = {c["display_name"]: float(c["prior_overall"]) for c in client.get(f"{API}/teams/{tid}/players", headers=m).json()["items"]}
    assert after["박지수"] > before["박지수"]  # 정렬 1위 → 상승
    assert after["박지수"] > after["김단비"]  # 설문상 둘 다 하위 10% 였지만 정렬(1위 vs 12위)이 갈라놓는다

    # 두 번째 버전 → 첫 버전 비활성, 이력 2개
    r = client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": [pid[n] for n, *_ in ROSTER]}, headers=m)
    assert r.status_code == 201
    hist = client.get(f"{API}/teams/{tid}/rankings", headers=m).json()["items"]
    assert len(hist) == 2 and hist[0]["is_active"] and not hist[1]["is_active"]
    assert client.get(f"{API}/teams/{tid}/rankings/latest", headers=m).json()["id"] == hist[0]["id"]
    # 다른 팀 참가자 → 422
    r = client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": [pid["최준용"], 999999]}, headers=m)
    assert r.status_code == 422 and r.json()["code"] == "PLAYER_NOT_IN_TEAM"


# 검증: 5칸 정렬 — 같은 칸은 같은 사전값 기여, 모두 한 칸이면 400, 예전 전체 순서는 분위수로 칸이 된다
def test_manager_ranking_tiers(client, club):
    from types import SimpleNamespace

    from app.services.ranking_service import tiers_of

    m, tid, pid = club["manager"], club["team_id"], club["pid"]
    names = [n for n, *_ in ROSTER]
    ids = [pid[n] for n in names]
    r = client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": ids, "tiers": [3] * len(ids)}, headers=m)
    assert r.status_code == 400  # 모두 한 칸
    r = client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": ids, "tiers": [1, 2]}, headers=m)
    assert r.status_code == 400  # 길이 불일치

    tiers = [1, 1] + [3] * (len(ids) - 3) + [5]
    r = client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": ids, "tiers": tiers}, headers=m)
    assert r.status_code == 201, r.text
    assert {e["player"]["id"]: e["tier"] for e in r.json()["entries"]} == dict(zip(ids, tiers, strict=True))
    stats = client.get(f"{API}/players/{ids[0]}/stats", headers=m).json()
    assert stats["manager_rank"]["tier"] == 1

    # 예전 전체 순서(10명) → 10·20·40·20·10%
    old = [SimpleNamespace(player_id=i, rank_no=i) for i in range(1, 11)]
    assert list(tiers_of(old).values()) == [1, 2, 2, 3, 3, 3, 3, 4, 4, 5]


# 검증: 정렬에 든 게스트를 회원에 병합하면 그 자리(칸)를 회원이 이어받고, 되돌리면 게스트에게 돌아간다
def test_merged_guest_hands_ranking_tier_to_member(client, club):
    m, tid, pid = club["manager"], club["team_id"], club["pid"]
    names = [n for n, *_ in ROSTER]
    newbie = pid[names[-1]]  # 정렬에 넣지 않은 회원 — 게스트로 오다 가입한 사람
    ev = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2026-09-06"}, headers=m).json()["id"]
    gid = client.post(f"{API}/events/{ev}/guests", json={"display_name": "게스트시절", "skill_grade": 3}, headers=m).json()["player"]["id"]
    ids = [gid] + [pid[n] for n in names[:-1]]
    tiers = [1] + [3] * (len(ids) - 2) + [5]
    assert client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": ids, "tiers": tiers}, headers=m).status_code == 201

    def stat(p):
        return client.get(f"{API}/players/{p}/stats", headers=m).json()

    assert stat(newbie)["manager_rank"] is None
    before = float(stat(newbie)["prior_overall"])
    assert client.post(f"{API}/players/{gid}:merge", json={"into_player_id": newbie}, headers=m).status_code == 200
    latest = client.get(f"{API}/teams/{tid}/rankings/latest", headers=m).json()
    assert {e["player"]["id"]: e["tier"] for e in latest["entries"]}[newbie] == 1
    assert gid not in {e["player"]["id"] for e in latest["entries"]}
    assert stat(newbie)["manager_rank"]["tier"] == 1
    assert float(stat(newbie)["prior_overall"]) > before  # A 칸 → 사전값 상승

    assert client.post(f"{API}/players/{gid}:unmerge", headers=m).status_code == 200
    latest = client.get(f"{API}/teams/{tid}/rankings/latest", headers=m).json()
    assert newbie not in {e["player"]["id"] for e in latest["entries"]} and gid in {e["player"]["id"] for e in latest["entries"]}
    assert float(stat(newbie)["prior_overall"]) == before  # 되돌리면 이어받았던 칸의 사전값도 빠진다


# 검증: 정렬에 들어 있다가 새 정렬에서 빠진 사람은 예전 칸 값이 남지 않는다 — 게스트는 자기 등급으로, 칸에 든 게스트는 등급을 바꿔도 칸이 앞선다
def test_dropped_from_ranking_returns_to_grade(client, club):
    m, tid, pid = club["manager"], club["team_id"], club["pid"]
    names = [n for n, *_ in ROSTER]
    ev = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2026-09-06"}, headers=m).json()["id"]
    gid = client.post(f"{API}/events/{ev}/guests", json={"display_name": "칸게스트", "skill_grade": 3}, headers=m).json()["player"]["id"]

    def prior(p):
        return float(client.get(f"{API}/players/{p}/stats", headers=m).json()["prior_overall"])

    graded = prior(gid)
    ids = [gid] + [pid[n] for n in names]
    tiers = [1] + [3] * (len(ids) - 2) + [5]
    assert client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": ids, "tiers": tiers}, headers=m).status_code == 201
    ranked = prior(gid)
    assert ranked > graded
    # 칸에 든 게스트의 등급을 바꿔도 사전값은 칸 그대로
    assert client.patch(f"{API}/players/{gid}", json={"skill_grade": 5}, headers=m).status_code == 200
    assert prior(gid) == ranked
    # 새 정렬에서 빼면 등급(5)으로 돌아간다
    ids2, tiers2 = ids[1:], tiers[1:]
    tiers2[0] = 1
    assert client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": ids2, "tiers": tiers2}, headers=m).status_code == 201
    assert prior(gid) != ranked and prior(gid) > graded


# 검증: 정렬에 없는 게스트의 등급 사전값은 이번 저장으로 바뀐 회원 분포를 따른다 — 예전에는 바뀌기 전 분포를 읽어
# 한 박자 늦었다(세션이 autoflush=False 라 아직 DB 에 안 쓴 회원 값을 못 봤다). 2026-12 사전값 폭을 절반으로 줄였을 때
# 정렬을 다시 저장해도 등급만 있는 게스트 9명이 예전 폭에 남아서 드러났다
def test_unranked_guest_grade_follows_new_member_priors(client, club):
    from app.services.guest_service import grade_to_prior

    m, tid, pid = club["manager"], club["team_id"], club["pid"]
    names = [n for n, *_ in ROSTER]
    ev = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2026-09-06"}, headers=m).json()["id"]
    gid = client.post(f"{API}/events/{ev}/guests", json={"display_name": "등급게스트", "skill_grade": 5}, headers=m).json()["player"]["id"]

    def prior(p):
        return float(client.get(f"{API}/players/{p}/stats", headers=m).json()["prior_overall"])

    before = prior(gid)
    # 설문과 거꾸로 나눈 칸 — 설문 z 와 반반 섞여 회원 분포가 좁아진다(게스트는 정렬에 넣지 않는다)
    ids = [pid[n] for n in reversed(names)]
    tiers = [1, 1, 2, 2, 3, 3, 3, 3, 4, 4, 5, 5]
    assert client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": ids, "tiers": tiers}, headers=m).status_code == 201
    members = sorted(prior(pid[n]) for n in names)
    expected = float(grade_to_prior(None, tid, 5, priors=members))
    assert expected != before  # 분포가 실제로 바뀐 경우여야 시험이 뜻이 있다
    assert prior(gid) == expected


# 검증: 단골 게스트(두 번 이상 온 사람)를 불러와 실력 정렬에 넣으면, 게스트도 정렬 순위가 사전값에 들어간다
def test_regular_guests_join_ranking(client, club):
    m, tid, pid = club["manager"], club["team_id"], club["pid"]
    e1 = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2026-09-06"}, headers=m).json()["id"]
    e2 = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2026-09-13"}, headers=m).json()["id"]
    regular = client.post(f"{API}/events/{e1}/guests", json={"display_name": "단골", "skill_grade": 1}, headers=m).json()["player"]["id"]
    assert client.post(f"{API}/events/{e2}/guests", json={"display_name": "단골", "existing_player_id": regular}, headers=m).status_code == 201
    once = client.post(f"{API}/events/{e2}/guests", json={"display_name": "한번"}, headers=m).json()["player"]["id"]

    items = client.get(f"{API}/teams/{tid}/guests", params={"min_events": 2}, headers=m).json()["items"]
    assert [g["id"] for g in items] == [regular]  # 한 번 온 게스트는 빠진다
    assert once in {g["id"] for g in client.get(f"{API}/teams/{tid}/guests", headers=m).json()["items"]}

    def prior(player_id):
        return float(client.get(f"{API}/players/{player_id}/stats", headers=m).json()["prior_overall"])

    before = prior(regular)  # 등급 1 = 팀 하위
    order = [regular] + [pid[n] for n, *_ in ROSTER]
    assert client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": order}, headers=m).status_code == 201
    assert prior(regular) > before  # 정렬 1위라 올라간다


# ---------------------------------------------------------------------------
# F5 · F15 배정
# ---------------------------------------------------------------------------


# 검증: FR-16 · FR-17 · FR-21 · FR-34 — 후보안 3개가 서로 다르고, 묶음이 모든 전략에서 같은 팀이며,
#       각 팀에 1번·5번 가능자가 있고, 팀 크기가 7/7 이고, 게스트가 한쪽에 몰리지 않는다
def test_assignment_run_candidates(client, club):
    m = club["manager"]
    eid, guests = _event_with_attendance(client, club)
    # 묶기 제안(게스트0 ↔ 등록자 팀원1) 확인 후 승인 → lock_groups
    sug = client.get(f"{API}/events/{eid}/assignment/suggestions", headers=m).json()["items"]
    assert len(sug) == 1 and sug[0]["guest"]["id"] == guests[0]
    lock = [sug[0]["guest"]["id"], sug[0]["target"]["id"]]
    pair = [club["pid"]["함지훈"], club["pid"]["이규섭"]]  # 등록자(이정현)와 겹치지 않는 두 번째 묶음
    body = {"team_count": 2, "strategies": ["SKILL", "CHEMISTRY", "BALANCED"], "constraints": {"lock_groups": [lock, pair]}}

    v = client.post(f"{API}/events/{eid}/assignments:validate", json=body, headers=m).json()
    assert v["feasible"] and any("게스트 1명" in w for w in v["warnings"])

    r = client.post(f"{API}/events/{eid}/assignments", json=body, headers=m)
    assert r.status_code == 201, r.text
    run = r.json()
    assert [c["strategy"] for c in run["candidates"]] == ["SKILL", "CHEMISTRY", "BALANCED"]
    assert len(run["constraints"]["lock_groups"]) == 2
    partitions = set()
    for cand in run["candidates"]:
        squads = cand["squads"]
        assert [s["squad_name"] for s in squads] == ["블랙", "화이트"]
        sizes = sorted(len(s["members"]) for s in squads)
        assert sizes == [7, 7]
        for s in squads:
            ids = {mbr["id"] for mbr in s["members"]}
            # 묶음은 통째로
            for g in (lock, pair):
                assert len(ids & set(g)) in (0, len(g))
            playable = [set(mbr["playable_positions"]) for mbr in s["members"]]
            assert any("PG" in p for p in playable) and any(p & {"PF", "C"} for p in playable)
            assert all(str(pid) in s["assigned_positions"] for pid in ids)  # JSON 키는 문자열
        assert cand["metrics"]["hard_constraints_met"] is True
        assert max(cand["metrics"]["guest_count_per_squad"]) - min(cand["metrics"]["guest_count_per_squad"]) <= 1
        assert cand["explanation"] and "평균" in cand["explanation"]
        assert cand["metrics"]["player_explanation"]
        partitions.add(frozenset(frozenset(mbr["id"] for mbr in s["members"]) for s in squads))
    assert len(partitions) == 3  # 후보안끼리 편성이 다르다
    # 실력 우선안은 평균 차이가 가장 작거나 같아야 한다
    spread = {c["strategy"]: c["metrics"]["skill_spread"] for c in run["candidates"]}
    assert spread["SKILL"] <= spread["CHEMISTRY"] + 1e-9

    # 이력·조회·플레이어 권한
    assert len(client.get(f"{API}/events/{eid}/assignments", headers=m).json()["items"]) == 1
    again = client.get(f"{API}/assignments/runs/{run['id']}", headers=m)
    assert again.status_code == 200
    # 실행 때 나온 경고는 결과를 다시 열어도 그대로 (docs/09 2-3)
    assert run["warnings"] and again.json()["warnings"] == run["warnings"]
    assert client.get(f"{API}/assignments/runs/{run['id']}", headers=club["members"][1]).status_code == 403
    assert client.get(f"{API}/events/{eid}/assignment/adopted", headers=club["members"][1]).json()["code"] == "NOT_ADOPTED_YET"


# 검증: 9.6절 사전 검사 표 — 인원 부족·그룹 과대·묶기/갈라놓기 충돌·PIN 정원 초과·비참석자 포함이 실행 전에 차단된다
def test_assignment_validation_errors(client, club):
    m, pid = club["manager"], club["pid"]
    eid, _ = _event_with_attendance(client, club, guests=0)
    ids = [pid[n] for n, *_ in ROSTER]
    # 인원 부족: 새 일정에 5명만 참석
    small = client.post(f"{API}/teams/{club['team_id']}/events", json={"event_date": "2026-09-20"}, headers=m).json()["id"]
    for h in club["members"][:5]:
        client.put(f"{API}/events/{small}/attendance", json={"status": "ATTEND"}, headers=h)
    r = client.post(f"{API}/events/{small}/assignments", json={"team_count": 2}, headers=m)
    assert r.status_code == 422 and r.json()["code"] == "NOT_ENOUGH_PLAYERS"

    def violate(constraints):
        return client.post(f"{API}/events/{eid}/assignments:validate", json={"team_count": 2, "constraints": constraints}, headers=m).json()

    # 12명: 한 팀 최대 7명 (상대 팀에 5명은 남아야 한다). 8명 묶음부터 막힌다
    assert violate({"lock_groups": [ids[:8]]})["violations"][0]["code"] == "LOCK_GROUP_TOO_LARGE"
    assert violate({"lock_groups": [ids[:2]], "separate_groups": [ids[:2]]})["violations"][0]["code"] == "CONSTRAINT_CONFLICT"
    assert violate({"pins": [{"player_id": p, "squad_no": 1} for p in ids[:8]]})["violations"][0]["code"] == "SQUAD_OVERFLOW"
    assert violate({"lock_groups": [[ids[0], 999999]]})["violations"][0]["code"] == "PLAYER_NOT_IN_TEAM"
    # 분할 불가: 4명 그룹 셋 → 한 팀이 될 수 있는 인원은 4·8명뿐, 5~7명(양 팀 5명 이상)을 만들 수 없음
    v = violate({"lock_groups": [ids[:4], ids[4:8], ids[8:12]]})
    assert not v["feasible"] and v["violations"][0]["code"] == "LOCK_PARTITION_INFEASIBLE"
    # 갈라놓기 + PIN 같은 팀 → SEPARATE_INFEASIBLE
    v = violate({"separate_groups": [ids[:2]], "pins": [{"player_id": ids[0], "squad_no": 1}, {"player_id": ids[1], "squad_no": 1}]})
    assert v["violations"][0]["code"] == "SEPARATE_INFEASIBLE"
    # 실행도 같은 코드로 차단 + details
    r = client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2, "constraints": {"lock_groups": [ids[:8]]}}, headers=m)
    assert r.status_code == 422 and r.json()["code"] == "LOCK_GROUP_TOO_LARGE" and r.json()["details"]


# 검증: 묶음 때문에 고르게 못 나누면 인원을 벌려서라도 나눈다 (게스트 여럿을 한 팀으로 묶어 7:5 · 9:7 로 뛰는 경우)
def test_lock_group_allows_uneven_split(client, club):
    m, pid = club["manager"], club["pid"]
    eid, _ = _event_with_attendance(client, club, guests=0)
    ids = [pid[n] for n, *_ in ROSTER]
    # 묶음이 없거나 고르게 나눌 수 있으면 6:6 그대로
    v = client.post(f"{API}/events/{eid}/assignments:validate", json={"team_count": 2, "constraints": {"lock_groups": [ids[:6]]}}, headers=m).json()
    assert v["feasible"] and not any("나눴어요" in w for w in v["warnings"])
    # 7명 묶음 → 6:6 은 불가능하니 7:5, 경고로 알려 준다
    v = client.post(f"{API}/events/{eid}/assignments:validate", json={"team_count": 2, "constraints": {"lock_groups": [ids[:7]]}}, headers=m).json()
    assert v["feasible"] and any("7:5" in w for w in v["warnings"]), v
    r = client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2, "constraints": {"lock_groups": [ids[:7]]}}, headers=m)
    assert r.status_code == 201, r.text
    for cand in r.json()["candidates"]:
        squads = [{mb["id"] for mb in sq["members"]} for sq in cand["squads"]]
        assert sorted(len(s) for s in squads) == [5, 7]
        assert any(set(ids[:7]) <= s for s in squads)  # 묶음은 한 팀에
    # 비율 제한은 없다 — 게스트 2명을 더해 14명이면 9:5 까지 (조사도 '9:5로')
    eid2, _ = _event_with_attendance(client, club, guests=2)
    big = ids[:9]
    v = client.post(f"{API}/events/{eid2}/assignments:validate", json={"team_count": 2, "constraints": {"lock_groups": [big]}}, headers=m).json()
    assert v["feasible"] and any("9:5로" in w for w in v["warnings"]), v
    v = client.post(f"{API}/events/{eid2}/assignments:validate", json={"team_count": 2, "constraints": {"lock_groups": [ids[:10]]}}, headers=m).json()
    assert not v["feasible"] and v["violations"][0]["code"] == "LOCK_GROUP_TOO_LARGE"
    # 5명씩 두 묶음 + 나머지 2명 → 6:6 이 가능하니 고르게
    v = client.post(f"{API}/events/{eid}/assignments:validate", json={"team_count": 2, "constraints": {"lock_groups": [ids[:5], ids[5:10]]}}, headers=m).json()
    assert v["feasible"] and not any("나눴어요" in w for w in v["warnings"])


# 검증: 13.4절 속성 검사 — 무작위 LOCK/SEPARATE/PIN 조합에서 제약이 항상 지켜진다
def test_constraints_always_honored(client, club):
    m, pid = club["manager"], club["pid"]
    eid, _ = _event_with_attendance(client, club, guests=0)
    ids = [pid[n] for n, *_ in ROSTER]
    rng = random.Random(42)
    checked = 0
    for _ in range(8):
        shuffled = ids[:]
        rng.shuffle(shuffled)
        locks = [shuffled[:rng.randint(2, 3)], shuffled[3:5]]
        seps = [[shuffled[5], shuffled[6]]]
        pins = [{"player_id": shuffled[7], "squad_no": 1}, {"player_id": shuffled[8], "squad_no": 2}]
        body = {"team_count": 2, "strategies": ["SKILL", "BALANCED"], "constraints": {"lock_groups": locks, "separate_groups": seps, "pins": pins}}
        v = client.post(f"{API}/events/{eid}/assignments:validate", json=body, headers=m).json()
        if not v["feasible"]:
            continue
        run = client.post(f"{API}/events/{eid}/assignments", json=body, headers=m).json()
        for cand in run["candidates"]:
            squad_of = {mbr["id"]: s["squad_no"] for s in cand["squads"] for mbr in s["members"]}
            for g in locks:
                assert len({squad_of[p] for p in g}) == 1, ("LOCK 위반", g)
            assert squad_of[seps[0][0]] != squad_of[seps[0][1]], "SEPARATE 위반"
            assert squad_of[pins[0]["player_id"]] == 1 and squad_of[pins[1]["player_id"]] == 2, "PIN 위반"
            checked += 1
    assert checked >= 4


# 검증: 배정안을 고칠 때는 지금의 참석 응답이 아니라 그 배정안에 든 사람들로 다시 채점한다
def test_edit_rescored_with_candidate_roster(client, club):
    m = club["manager"]
    eid, _ = _event_with_attendance(client, club)
    cand = client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2}, headers=m).json()["candidates"][0]
    everyone = {x["id"] for s in cand["squads"] for x in s["members"]}
    # 배정을 돌린 뒤 한 명이 불참으로 바꿨다 — 재배정 전까지 이 배정안에는 그대로 있다
    assert client.put(f"{API}/events/{eid}/attendance", json={"status": "ABSENT"}, headers=club["members"][3]).status_code == 200
    black, white = cand["squads"]
    r = client.patch(f"{API}/assignments/candidates/{cand['id']}", json={"swaps": [{"player_id_a": black["members"][0]["id"], "player_id_b": white["members"][0]["id"]}]}, headers=m)
    assert r.status_code == 200, r.text
    squads = r.json()["squads"]
    assert {x["id"] for s in squads for x in s["members"]} == everyone
    assert all(s["assigned_positions"].get(str(x["id"])) for s in squads for x in s["members"])  # 빠진 사람 없이 모두 포지션을 받는다


# 검증: FR-22 · FR-23 · FR-24 — 교체 후 재계산, 묶인 사람 교체 거부, 확정 → 플레이어 뷰 마스킹, 재확정 409, 직전 회차 제약
def test_swap_adopt_and_player_view(client, club):
    m, pid = club["manager"], club["pid"]
    eid, _ = _event_with_attendance(client, club)
    lock = [pid["최준용"], pid["이정현"]]
    run = client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2, "constraints": {"lock_groups": [lock]}}, headers=m).json()
    cand = run["candidates"][0]
    black, white = cand["squads"]
    a = next(mbr["id"] for mbr in black["members"] if mbr["id"] not in lock)
    b = next(mbr["id"] for mbr in white["members"] if mbr["id"] not in lock)

    # 묶인 사람 하나만 지정해도 묶음 전체가 함께 움직인다 (b 는 반대로)
    r = client.patch(f"{API}/assignments/candidates/{cand['id']}", json={"swaps": [{"player_id_a": lock[0], "player_id_b": b}]}, headers=m)
    assert r.status_code == 200, r.text
    moved = {mbr["id"]: s["squad_no"] for s in r.json()["squads"] for mbr in s["members"]}
    assert moved[lock[0]] == moved[lock[1]] == 2 and moved[b] == 1
    # 되돌리기
    client.post(f"{API}/assignments/candidates/{cand['id']}:reset", headers=m)
    # 정상 교체 → 팀이 바뀌고 수동 수정 표시
    r = client.patch(f"{API}/assignments/candidates/{cand['id']}", json={"swaps": [{"player_id_a": a, "player_id_b": b}]}, headers=m)
    assert r.status_code == 200, r.text
    c2 = r.json()
    assert b in {x["id"] for x in c2["squads"][0]["members"]} and a in {x["id"] for x in c2["squads"][1]["members"]}
    assert set(c2["squads"][0]["manual_override_ids"]) == {b} and c2["metrics"]["manually_edited"] is True
    # 플레이어는 교체 불가
    assert client.patch(f"{API}/assignments/candidates/{cand['id']}", json={"swaps": [{"player_id_a": a, "player_id_b": b}]}, headers=club["members"][1]).status_code == 403

    # 확정
    assert client.post(f"{API}/assignments/candidates/{cand['id']}:adopt", headers=club["members"][1]).status_code == 403
    r = client.post(f"{API}/assignments/candidates/{cand['id']}:adopt", headers=m)
    assert r.status_code == 200 and r.json()["is_adopted"] is True
    assert client.get(f"{API}/events/{eid}", headers=m).json()["status"] == "CLOSED"
    assert client.get(f"{API}/events/{eid}", headers=m).json()["adopted_candidate_id"] == cand["id"]
    # 같은 run 의 다른 후보안 확정 → 확정이 옮겨 간다. 다시 처음 안으로 되돌린다 (docs/09)
    r = client.post(f"{API}/assignments/candidates/{run['candidates'][1]['id']}:adopt", headers=m)
    assert r.status_code == 200 and r.json()["is_adopted"] is True
    assert client.get(f"{API}/events/{eid}", headers=m).json()["adopted_candidate_id"] == run["candidates"][1]["id"]
    assert client.post(f"{API}/assignments/candidates/{cand['id']}:adopt", headers=m).status_code == 200
    # 확정안도 쿼터 기록 전까지는 고칠 수 있다 — 맞바꾼 것을 다시 맞바꿔 원래대로
    r = client.patch(f"{API}/assignments/candidates/{cand['id']}", json={"swaps": [{"player_id_a": a, "player_id_b": b}]}, headers=m)
    assert r.status_code == 200 and r.json()["is_adopted"] is True
    assert client.patch(f"{API}/assignments/candidates/{cand['id']}", json={"swaps": [{"player_id_a": a, "player_id_b": b}]}, headers=m).status_code == 200

    # 플레이어 뷰: 수치·등급 마스킹, 내 팀·포지션, 문장 설명
    me = club["members"][1]
    view = client.get(f"{API}/events/{eid}/assignment/adopted", headers=me).json()
    assert view["candidate_id"] == cand["id"] and view["my_squad_no"] in (1, 2)
    assert all(s["avg_skill"] is None for s in view["squads"]) and "평균" not in view["explanation"]
    assert all("prior_overall" not in mbr and mbr["skill_grade"] is None for s in view["squads"] for mbr in s["members"])
    # 팀 상세·홈 카드용: 일정 조회에 내 팀·포지션이 붙는다
    ev = client.get(f"{API}/events/{eid}", headers=me).json()
    assert ev["my_squad_name"] in ("블랙", "화이트") and ev["adopted_candidate_id"] == cand["id"]
    mgr_view = client.get(f"{API}/events/{eid}/assignment/adopted", headers=m).json()
    assert all(s["avg_skill"] is not None for s in mgr_view["squads"])

    # 재배정(새 run): 확정하기 전에는 직전 확정안이 그대로 보인다
    run2 = client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2}, headers=m).json()
    assert client.get(f"{API}/events/{eid}/assignment/adopted", headers=m).json()["candidate_id"] == cand["id"]
    client.post(f"{API}/assignments/candidates/{run2['candidates'][2]['id']}:adopt", headers=m)
    assert client.get(f"{API}/events/{eid}/assignment/adopted", headers=m).json()["candidate_id"] == run2["candidates"][2]["id"]
    # 확정하는 순간 지난 실행은 사라진다 — 한 회차에 남는 배정 기록은 확정한 것 하나뿐
    runs = client.get(f"{API}/events/{eid}/assignments", headers=m).json()["items"]
    assert [x["id"] for x in runs] == [run2["id"]]
    assert client.get(f"{API}/assignments/runs/{run['id']}", headers=m).status_code == 404
    # 확정하지 않은 실행도 다음 실행 때 지워진다 (확정안은 남는다)
    run3 = client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2}, headers=m).json()
    run4 = client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2}, headers=m).json()
    assert client.get(f"{API}/assignments/runs/{run3['id']}", headers=m).status_code == 404
    assert {x["id"] for x in client.get(f"{API}/events/{eid}/assignments", headers=m).json()["items"]} == {run2["id"], run4["id"]}

    # 직전 회차 제약: 다음 일정에서 불러오기
    nxt = client.post(f"{API}/teams/{club['team_id']}/events", json={"event_date": "2026-09-20"}, headers=m).json()["id"]
    lc = client.get(f"{API}/events/{nxt}/assignments/last-constraints", headers=m).json()
    assert lc == {"lock_groups": [], "separate_groups": [], "pins": []}  # 직전 회차의 마지막 run(run2)은 제약 없음
    assert client.get(f"{API}/events/{eid}/assignments/last-constraints", headers=m).json()["code"] == "NOT_FOUND"


# 검증: 홀수 인원(13명 → 7/6)도 배정되고, 한 명 이동(moves)·수동 수정 초기화(:reset)가 동작한다
def test_odd_roster_move_and_reset(client, club):
    m = club["manager"]
    eid, _ = _event_with_attendance(client, club, guests=1)  # 12 + 1 = 13명
    run = client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2}, headers=m).json()
    cand = run["candidates"][0]
    sizes = sorted(len(s["members"]) for s in cand["squads"])
    assert sizes == [6, 7]
    assert cand["metrics"]["original_squads"]
    big = max(cand["squads"], key=lambda s: len(s["members"]))
    small = min(cand["squads"], key=lambda s: len(s["members"]))
    mover = big["members"][0]["id"]
    # 한 명을 작은 팀으로 이동 → 6/7 이 뒤집힘
    r = client.patch(f"{API}/assignments/candidates/{cand['id']}", json={"moves": [{"player_id": mover, "to_squad_no": small["squad_no"]}]}, headers=m)
    assert r.status_code == 200, r.text
    c2 = r.json()
    moved_to = next(s for s in c2["squads"] if s["squad_no"] == small["squad_no"])
    assert mover in {x["id"] for x in moved_to["members"]} and len(moved_to["members"]) == 7
    assert mover in moved_to["manual_override_ids"] and c2["metrics"]["manually_edited"] is True
    # 5명 아래로는 못 옮긴다: 작은 팀(6명)에서 2명을 빼면 4명
    small_now = next(s for s in c2["squads"] if s["squad_no"] != small["squad_no"])
    ids = [x["id"] for x in small_now["members"]][:2]
    r = client.patch(f"{API}/assignments/candidates/{cand['id']}", json={"moves": [{"player_id": pid, "to_squad_no": small["squad_no"]} for pid in ids]}, headers=m)
    assert r.status_code == 422 and r.json()["code"] == "INVALID_SWAP"
    # 초기화 → 원래 편성으로, 수동 표시 해제
    r = client.post(f"{API}/assignments/candidates/{cand['id']}:reset", headers=m)
    assert r.status_code == 200
    c3 = r.json()
    assert c3["metrics"]["manually_edited"] is False
    assert all(not s["manual_override_ids"] for s in c3["squads"])
    assert {frozenset(x["id"] for x in s["members"]) for s in c3["squads"]} == {frozenset(x["id"] for x in s["members"]) for s in cand["squads"]}


# 검증: 갈라놓기(SEPARATE)된 사람은 한 명만 옮길 수 없고, 갈라놓은 상대와만 맞교체할 수 있다
def test_separated_players_edit_rules(client, club):
    m, pid = club["manager"], club["pid"]
    eid, _ = _event_with_attendance(client, club, guests=0)
    a, b = pid["최준용"], pid["이정현"]
    run = client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2, "constraints": {"separate_groups": [[a, b]]}}, headers=m).json()
    cand = run["candidates"][0]
    squad_of = {mbr["id"]: s["squad_no"] for s in cand["squads"] for mbr in s["members"]}
    assert squad_of[a] != squad_of[b]
    # 한 명 이동 → 422
    r = client.patch(f"{API}/assignments/candidates/{cand['id']}", json={"moves": [{"player_id": a, "to_squad_no": squad_of[b]}]}, headers=m)
    assert r.status_code == 422 and "갈라놓기" in r.json()["message"]
    # 갈라놓지 않은 사람과 맞교체 → 422 (같은 팀이 되어 버림)
    other = next(x["id"] for s in cand["squads"] for x in s["members"] if s["squad_no"] == squad_of[b] and x["id"] != b)
    r = client.patch(f"{API}/assignments/candidates/{cand['id']}", json={"swaps": [{"player_id_a": a, "player_id_b": other}]}, headers=m)
    assert r.status_code == 422
    # 갈라놓은 상대와 맞교체 → 200, 여전히 다른 팀
    r = client.patch(f"{API}/assignments/candidates/{cand['id']}", json={"swaps": [{"player_id_a": a, "player_id_b": b}]}, headers=m)
    assert r.status_code == 200
    after = {mbr["id"]: s["squad_no"] for s in r.json()["squads"] for mbr in s["members"]}
    assert after[a] == squad_of[b] and after[b] == squad_of[a]


# 검증: 그룹 교환 — 묶음 한 명만 골라 옮겨도 묶음 전체가 이동, 평균 신장이 팀 카드에 나온다
def test_exchange_moves_whole_lock_group_and_height(client, club):
    m, pid = club["manager"], club["pid"]
    eid, _ = _event_with_attendance(client, club, guests=0)
    lock = [pid["최준용"], pid["이정현"], pid["함지훈"]]
    run = client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2, "constraints": {"lock_groups": [lock]}}, headers=m).json()
    cand = run["candidates"][0]
    for s in cand["squads"]:
        assert s["avg_height_cm"] is not None and 150 < s["avg_height_cm"] < 210
    squad_of = {mbr["id"]: s["squad_no"] for s in cand["squads"] for mbr in s["members"]}
    src, dst = squad_of[lock[0]], 3 - squad_of[lock[0]]
    # 묶음 한 명 + 상대 팀 한 명 교환 → 묶음 3명이 통째로 넘어가고 상대 1명이 온다 (5명 최소 유지: 6명 팀에서 3명 나가고 1명 옴 → 4명이면 422)
    other = next(mbr["id"] for s in cand["squads"] for mbr in s["members"] if s["squad_no"] == dst)
    r = client.patch(f"{API}/assignments/candidates/{cand['id']}", json={"exchanges": [{"a_player_ids": [lock[0]], "b_player_ids": [other]}]}, headers=m)
    if r.status_code == 422:
        assert "최소 5명" in r.json()["message"]
    else:
        after = {mbr["id"]: s["squad_no"] for s in r.json()["squads"] for mbr in s["members"]}
        assert all(after[p] == dst for p in lock) and after[other] == src
        assert all(p in next(s for s in r.json()["squads"] if s["squad_no"] == dst)["manual_override_ids"] for p in lock)
    # 확정 결과: 평균 신장은 팀원에게도 내려가고, 균형 점수·예상 차이·팀 평균 실력은 매니저에게만 (화면이 팀원에게 숨기는 값은
    # 서버 응답에서도 뺀다 — tests/test_auth_followups.py)
    client.post(f"{API}/assignments/candidates/{cand['id']}:adopt", headers=m)
    view = client.get(f"{API}/events/{eid}/assignment/adopted", headers=club["members"][1]).json()
    assert view["total_score"] is None and view["skill_spread"] is None
    assert all(s["avg_height_cm"] is not None and s["avg_skill"] is None for s in view["squads"])
    as_manager = client.get(f"{API}/events/{eid}/assignment/adopted", headers=m).json()
    assert as_manager["total_score"] is not None and as_manager["skill_spread"] is not None


# 검증: docs/10 F-3 — 초대 링크로 온 새 팀원은 설문 전에도 가입 · 응답할 수 있다. 설문도 실력 정렬도 없는 팀원은 게스트처럼
# 명단 평균으로 계산하고, 그 사실을 실행 전 경고와 배정 설명에 이름과 함께 밝힌다. 매니저가 실력 정렬에 넣으면 그 순서를 쓴다
def test_member_without_survey_is_averaged_and_disclosed(client, club, signup):
    m, tid = club["manager"], club["team_id"]
    code = client.get(f"{API}/teams/{tid}", headers=m).json()["team_code"]
    newbie = signup("newbie@club.com", name="새팀원")
    assert client.post(f"{API}/teams/join", json={"team_code": code}, headers=newbie).status_code == 200  # 설문 전에도 가입된다
    eid, _ = _event_with_attendance(client, club, guests=0)
    assert client.put(f"{API}/events/{eid}/attendance", json={"status": "ATTEND"}, headers=newbie).status_code == 200  # 응답도 된다
    body = {"team_count": 2, "strategies": ["SKILL"], "constraints": {"lock_groups": [], "separate_groups": [], "pins": []}}

    run = client.post(f"{API}/events/{eid}/assignments", json=body, headers=m).json()
    assert any("팀원 1명" in w and "팀 평균" in w for w in run["warnings"]), run["warnings"]
    explanation = run["candidates"][0]["explanation"]
    assert "팀원 1명(새팀원)은 설문 · 실력 정렬이 없어 팀 평균으로 계산했어요." in explanation, explanation

    pids = [p["id"] for p in client.get(f"{API}/teams/{tid}/players", headers=m).json()["items"]]
    assert client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": pids}, headers=m).status_code in (200, 201)
    run2 = client.post(f"{API}/events/{eid}/assignments", json=body, headers=m).json()
    assert not any("팀원" in w and "팀 평균" in w for w in run2["warnings"]), run2["warnings"]
    assert "새팀원" not in run2["candidates"][0]["explanation"]
