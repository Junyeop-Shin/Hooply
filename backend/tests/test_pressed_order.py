"""참석을 누른 순서 (S-11 "누른 순" 정렬).

- 누른 시각(`responded_at`)은 가겠다 · 안 가겠다가 실제로 바뀔 때만 새로 찍힌다 — 같은 응답을 다시 보내거나 메모만 고치면 그대로
- 대기에서 참석으로 올라온 사람은(자리가 나서든 매니저가 넣어서든) 처음 누른 시각을 지킨다
- 누른 시각은 매니저에게만 내려간다. 팀원이 보는 대기 순서는 그래도 먼저 누른 순이다
"""

from tests.test_ranking_assignment import ROSTER, club  # noqa: F401 — 픽스처 재사용

API = "/api/v1"


def _event(client, club, **body):
    r = client.post(f"{API}/teams/{club['team_id']}/events", json={"event_date": "2099-02-01", **body}, headers=club["manager"])
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _pid(club, i):
    return club["pid"][ROSTER[i][0]]


def _rows(client, eid, headers):
    return {a["player"]["id"]: a for a in client.get(f"{API}/events/{eid}/attendances", headers=headers).json()["items"]}


def _pressed(client, club, eid, i):
    """매니저가 보는 i 번째 팀원의 누른 시각."""
    return _rows(client, eid, club["manager"])[_pid(club, i)]["responded_at"]


def _respond(client, eid, headers, status, **body):
    r = client.put(f"{API}/events/{eid}/attendance", json={"status": status, **body}, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def test_pressed_time_stays_when_the_same_answer_is_sent_again(client, club):
    eid, p1 = _event(client, club), club["members"][1]
    _respond(client, eid, p1, "ATTEND")
    first = _pressed(client, club, eid, 1)
    assert first is not None

    _respond(client, eid, p1, "ATTEND", note="조금 늦어요")  # 메모만 고친다
    row = _rows(client, eid, club["manager"])[_pid(club, 1)]
    assert row["note"] == "조금 늦어요"
    assert row["responded_at"] == first


def test_pressed_time_moves_when_the_answer_flips(client, club):
    eid, p1 = _event(client, club), club["members"][1]
    _respond(client, eid, p1, "ATTEND")
    first = _pressed(client, club, eid, 1)

    _respond(client, eid, p1, "ABSENT")
    absent_at = _pressed(client, club, eid, 1)
    assert absent_at > first

    _respond(client, eid, p1, "ATTEND")  # 다시 가겠다고 누르면 그때가 누른 시각 — 순서는 뒤로 간다
    assert _pressed(client, club, eid, 1) > absent_at


def test_manager_setting_the_same_status_again_keeps_the_time(client, club):
    eid, m = _event(client, club), club["manager"]
    url = f"{API}/events/{eid}/attendances/{_pid(club, 2)}"
    assert client.put(url, json={"status": "ATTEND"}, headers=m).status_code == 200
    first = _pressed(client, club, eid, 2)
    assert first is not None  # 매니저가 대신 넣은 사람은 넣은 시각

    assert client.put(url, json={"status": "ATTEND", "note": "차 가져옴"}, headers=m).status_code == 200
    assert _pressed(client, club, eid, 2) == first


def test_waitlisted_person_keeps_the_time_when_moved_up(client, club):
    eid, m = _event(client, club, capacity=1), club["manager"]
    p1, p2, p3 = club["members"][1:4]
    _respond(client, eid, p1, "ATTEND")
    assert _respond(client, eid, p2, "ATTEND")["status"] == "WAITLIST"
    assert _respond(client, eid, p3, "ATTEND")["status"] == "WAITLIST"
    waited2, waited3 = _pressed(client, club, eid, 2), _pressed(client, club, eid, 3)

    # 매니저가 대기 중인 사람을 정원을 넘겨 참석으로 넣어도, 처음 누른 시각은 그대로
    r = client.put(f"{API}/events/{eid}/attendances/{_pid(club, 3)}", json={"status": "ATTEND"}, headers=m)
    assert r.json()["status"] == "ATTEND"
    assert _pressed(client, club, eid, 3) == waited3

    # 자리가 나서 올라온 사람도 마찬가지
    _respond(client, eid, p1, "ABSENT")
    row = _rows(client, eid, m)[_pid(club, 2)]
    assert row["status"] == "WAITLIST"  # 매니저가 넘겨 넣은 한 명이 정원 1 을 채우고 있다
    assert client.patch(f"{API}/events/{eid}", json={"capacity": 2}, headers=m).status_code == 200
    row = _rows(client, eid, m)[_pid(club, 2)]
    assert row["status"] == "ATTEND" and row["responded_at"] == waited2


def test_pressed_time_is_sent_to_managers_only(client, club):
    eid, m = _event(client, club, capacity=1), club["manager"]
    p1, p2, p4 = club["members"][1], club["members"][2], club["members"][4]
    mine = _respond(client, eid, p1, "ATTEND")
    assert mine["responded_at"] is None  # 팀원이 받는 자기 응답에도 싣지 않는다
    # 번호가 큰 사람이 먼저 대기 — 팀원 응답에서 시각을 빼도 대기 순서는 누른 순이어야 한다
    _respond(client, eid, p4, "ATTEND")
    _respond(client, eid, p2, "ATTEND")

    for_member = client.get(f"{API}/events/{eid}/attendances", headers=p1).json()["items"]
    assert all(a["responded_at"] is None for a in for_member)
    assert [a["player"]["id"] for a in for_member if a["status"] == "WAITLIST"] == [_pid(club, 4), _pid(club, 2)]

    for_manager = client.get(f"{API}/events/{eid}/attendances", headers=m).json()["items"]
    answered = [a for a in for_manager if a["status"] != "PENDING"]
    assert len(answered) == 3 and all(a["responded_at"] for a in answered)
    assert [a["player"]["id"] for a in for_manager if a["status"] == "WAITLIST"] == [_pid(club, 4), _pid(club, 2)]
