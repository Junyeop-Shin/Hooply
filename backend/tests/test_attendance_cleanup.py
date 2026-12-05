"""참석 정리 — 팀을 떠난 사람 · 끝난 경기 · 마감 뒤 게스트 취소.

- 팀을 나가거나 제외되면 다가오는 일정의 참석이 불참이 돼 정원 자리가 나고, 팀 배정에 들어가지 않는다
- 게스트를 회원에 병합하면 회원이 응답하지 않은 일정의 참석이 회원에게 넘어간다
- 끝난 일정은 노쇼를 불참으로 바꿔도 대기자가 참석으로 올라가지 않는다
- 응답 마감 · 확정 뒤 팀원은 자기가 부른 게스트의 참석을 바꾸거나 취소할 수 없다 (매니저는 된다)
"""

from datetime import UTC, datetime

from tests.test_ranking_assignment import ROSTER, _event_with_attendance, club  # noqa: F401

API = "/api/v1"


def _ev(client, eid, h):
    return client.get(f"{API}/events/{eid}", headers=h).json()


def _full_event(client, club, capacity=2):
    m, tid = club["manager"], club["team_id"]
    p1, p2, p3 = club["members"][1:4]
    eid = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2099-01-10", "capacity": capacity}, headers=m).json()["id"]
    for h in (p1, p2, p3):
        assert client.put(f"{API}/events/{eid}/attendance", json={"status": "ATTEND"}, headers=h).status_code == 200
    assert _ev(client, eid, p3)["my_attendance"] == "WAITLIST"
    return eid


def test_leaving_frees_the_seat(client, club):
    eid = _full_event(client, club)
    p1, p3 = club["members"][1], club["members"][3]
    assert client.post(f"{API}/teams/{club['team_id']}:leave", headers=p1).status_code in (200, 204)
    ev = _ev(client, eid, p3)
    assert ev["attend_count"] == 2 and ev["my_attendance"] == "ATTEND"  # 대기 1번이 올라왔다


def test_removed_member_frees_seat_and_is_not_assigned(client, club):
    m, tid = club["manager"], club["team_id"]
    eid = _full_event(client, club)
    victim = club["pid"][ROSTER[1][0]]
    assert client.delete(f"{API}/teams/{tid}/players/{victim}", headers=m).status_code == 204
    assert _ev(client, eid, club["members"][3])["my_attendance"] == "ATTEND"

    eid2 = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2099-01-17"}, headers=m).json()["id"]
    for h in club["members"]:
        client.put(f"{API}/events/{eid2}/attendance", json={"status": "ATTEND"}, headers=h)  # 제외된 사람은 403
    other = club["pid"][ROSTER[5][0]]
    assert client.delete(f"{API}/teams/{tid}/players/{other}", headers=m).status_code == 204
    run = client.post(f"{API}/events/{eid2}/assignments", json={"team_count": 2, "strategies": ["SKILL"]}, headers=m)
    assert run.status_code == 201, run.text
    ids = {x["id"] for s in run.json()["candidates"][0]["squads"] for x in s["members"]}
    assert other not in ids and victim not in ids


def test_merge_moves_guest_attendance_to_member(client, club):
    m, tid = club["manager"], club["team_id"]
    eid = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2099-01-10"}, headers=m).json()["id"]
    gid = client.post(f"{API}/events/{eid}/guests", json={"display_name": "곧가입", "force_new": True}, headers=m).json()["player"]["id"]
    member = club["pid"][ROSTER[2][0]]  # 이 일정에 응답하지 않은 회원
    assert client.post(f"{API}/players/{gid}:merge", json={"into_player_id": member}, headers=m).status_code == 200
    rows = {a["player"]["id"]: a["status"] for a in client.get(f"{API}/events/{eid}/attendances", headers=m).json()["items"]}
    assert rows.get(member) == "ATTEND" and gid not in rows


def test_no_waitlist_promotion_after_the_game(client, club, monkeypatch):
    from app.services import event_service

    m, tid = club["manager"], club["team_id"]
    p1, p2, p3 = club["members"][1:4]
    eid = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2026-09-13", "start_time": "10:00", "end_time": "12:00", "capacity": 2}, headers=m).json()["id"]
    for h in (p1, p2, p3):
        client.put(f"{API}/events/{eid}/attendance", json={"status": "ATTEND"}, headers=h)
    assert _ev(client, eid, p3)["my_attendance"] == "WAITLIST"
    monkeypatch.setattr(event_service, "_now", lambda: datetime(2026, 9, 20, tzinfo=UTC))  # 경기가 끝난 뒤
    pid1 = club["pid"][ROSTER[1][0]]
    assert client.put(f"{API}/events/{eid}/attendances/{pid1}", json={"status": "ABSENT"}, headers=m).status_code == 200  # 노쇼
    assert _ev(client, eid, p3)["my_attendance"] == "WAITLIST"


def test_member_cannot_change_own_guest_after_adoption(client, club):
    m, p1 = club["manager"], club["members"][1]
    eid, gids = _event_with_attendance(client, club, guests=2)  # 게스트는 members[1] 이 불렀다
    assert client.post(f"{API}/events/{eid}/rsvp:close", headers=m).status_code == 200
    cand = client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2, "strategies": ["SKILL"]}, headers=m).json()["candidates"][0]
    assert client.post(f"{API}/assignments/candidates/{cand['id']}:adopt", headers=m).status_code == 200

    r = client.delete(f"{API}/events/{eid}/guests/{gids[0]}", headers=p1)
    assert r.status_code == 422 and r.json()["code"] == "RSVP_CLOSED"
    r = client.patch(f"{API}/events/{eid}/guests/{gids[0]}", json={"status": "ABSENT"}, headers=p1)
    assert r.status_code == 422 and r.json()["code"] == "RSVP_CLOSED"
    assert client.patch(f"{API}/events/{eid}/guests/{gids[0]}", json={"skill_grade": 4}, headers=p1).status_code == 200  # 정보 고치기는 된다
    assert client.delete(f"{API}/events/{eid}/guests/{gids[1]}", headers=m).status_code == 204  # 매니저는 된다
