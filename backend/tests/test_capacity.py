"""일정 정원 · 대기 (docs/10 F-10) 와 마지막 접속 기록 (F-9).

- 정원이 차면 본인 "참석" 은 대기(WAITLIST)가 되고, 참석자가 빠지면 먼저 대기한 사람부터 참석으로 올라간다
- 대기 중에 참석을 다시 눌러도 순번을 잃지 않는다. 매니저 대리 등록은 정원을 넘길 수 있다
- 팀원이 부른 게스트도 정원을 지킨다. 정원을 늘리거나 없애면 빈자리만큼 올라온다
"""

from tests.test_ranking_assignment import ROSTER, club  # noqa: F401 — 픽스처 재사용

API = "/api/v1"


def _status(client, eid, h):
    return client.get(f"{API}/events/{eid}", headers=h).json()


def test_waitlist_fills_and_promotes_in_order(client, club):
    m, tid = club["manager"], club["team_id"]
    p1, p2, p3, p4 = club["members"][1:5]
    eid = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2099-01-10", "capacity": 2}, headers=m).json()["id"]

    for h in (p1, p2, p3, p4):
        assert client.put(f"{API}/events/{eid}/attendance", json={"status": "ATTEND"}, headers=h).status_code == 200
    ev = _status(client, eid, p3)
    assert ev["capacity"] == 2 and ev["attend_count"] == 2 and ev["waitlist_count"] == 2
    assert ev["my_attendance"] == "WAITLIST" and ev["my_waitlist_no"] == 1
    assert _status(client, eid, p4)["my_waitlist_no"] == 2

    # 대기 중에 참석을 다시 눌러도 1번 그대로, WAITLIST 를 직접 보낼 수는 없다
    assert client.put(f"{API}/events/{eid}/attendance", json={"status": "ATTEND"}, headers=p3).json()["status"] == "WAITLIST"
    assert _status(client, eid, p3)["my_waitlist_no"] == 1
    assert client.put(f"{API}/events/{eid}/attendance", json={"status": "WAITLIST"}, headers=p3).status_code == 400

    # 참석자가 빠지면 대기 1번이 올라온다
    assert client.put(f"{API}/events/{eid}/attendance", json={"status": "ABSENT"}, headers=p1).status_code == 200
    assert _status(client, eid, p3)["my_attendance"] == "ATTEND"
    ev = _status(client, eid, p4)
    assert ev["my_waitlist_no"] == 1 and ev["attend_count"] == 2

    # 참석 목록: 대기 묶음과 요약
    lst = client.get(f"{API}/events/{eid}/attendances", headers=m).json()
    assert lst["summary"]["waitlist"] == 1
    assert [a["status"] for a in lst["items"]][:3] == ["ATTEND", "ATTEND", "WAITLIST"]

    # 매니저 대리 등록은 정원을 넘긴다
    pid5 = club["pid"][ROSTER[6][0]]  # p1~p4 가 아닌 팀원
    assert client.put(f"{API}/events/{eid}/attendances/{pid5}", json={"status": "ATTEND"}, headers=m).json()["status"] == "ATTEND"
    assert _status(client, eid, m)["attend_count"] == 3

    # 정원을 없애면 대기 전원이 참석으로
    assert client.patch(f"{API}/events/{eid}", json={"capacity": None}, headers=m).status_code == 200
    ev = _status(client, eid, p4)
    assert ev["my_attendance"] == "ATTEND" and ev["waitlist_count"] == 0


def test_guest_by_member_respects_capacity(client, club):
    m, tid, p1 = club["manager"], club["team_id"], club["members"][1]
    eid = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2099-01-11", "capacity": 1}, headers=m).json()["id"]
    assert client.put(f"{API}/events/{eid}/attendance", json={"status": "ATTEND"}, headers=p1).status_code == 200
    r = client.post(f"{API}/events/{eid}/guests", json={"display_name": "정원게스트", "force_new": True}, headers=p1)
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "WAITLIST"
    # 정원을 늘리면 대기 게스트가 올라온다
    assert client.patch(f"{API}/events/{eid}", json={"capacity": 2}, headers=m).status_code == 200
    assert _status(client, eid, m)["attend_count"] == 2


def test_last_seen_is_recorded_and_shown_to_managers(client, club):
    m, tid, p1 = club["manager"], club["team_id"], club["members"][1]
    assert client.get(f"{API}/me", headers=p1).status_code == 200
    rows = client.get(f"{API}/teams/{tid}/players", headers=m).json()["items"]
    assert any(r.get("last_seen_at") for r in rows)
    # 플레이어 뷰에는 없다
    assert all("last_seen_at" not in r for r in client.get(f"{API}/teams/{tid}/players", headers=p1).json()["items"])
