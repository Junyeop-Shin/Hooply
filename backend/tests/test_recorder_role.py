"""기록원(RECORDER) — 실력 지표는 보지 못하고 경기 기록만 넣는 팀원 역할 (docs/01 FR-07 · FR-25).

- 팀장만 지정 · 해제한다 (매니저 지정과 같은 규칙).
- 팀 배정이 확정된 일정에만 기록한다. 일정째 새로 만드는 "지난 기록 추가" 는 매니저만.
- 기록 화면이 하는 일은 다 한다: 쿼터 저장 · 수정 · 삭제, 명단에 없는 사람 넣기(게스트 등록 포함),
  한 쿼터도 안 뛴 참석자 불참 처리.
- 기록 전체 삭제와 그 밖의 매니저 도구(일정 · 배정 · 실력)는 못 한다. 응답은 어디서나 일반 팀원과 같다.
"""

from tests.test_ranking_assignment import (  # noqa: F401 — 픽스처 재사용
    ROSTER,
    _event_with_attendance,
    club,
)

API = "/api/v1"
REC = 3  # club["members"][3] = 이규섭 — 기록원으로 지정할 사람
PLAIN = 5  # 역할이 없는 일반 팀원


def _make_recorder(client, club, i=REC):
    r = client.patch(
        f"{API}/teams/{club['team_id']}/players/{club['pid'][ROSTER[i][0]]}/role", json={"role": "RECORDER"}, headers=club["manager"],
    )
    assert r.status_code == 200, r.text
    return club["members"][i]


def _adopt(client, club, eid):
    """배정을 돌려 첫 안을 확정하고, 확정된 팀 명단(팀 번호 순)을 돌려준다."""
    m = club["manager"]
    run = client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2}, headers=m).json()
    assert client.post(f"{API}/assignments/candidates/{run['candidates'][0]['id']}:adopt", headers=m).status_code == 200
    squads = client.get(f"{API}/events/{eid}/assignment/adopted", headers=m).json()["squads"]
    return sorted(squads, key=lambda s: s["squad_no"])


def _quarter(squads, no=1, black=12, white=9):
    """확정된 두 팀에서 앞의 5명씩 뛴 쿼터."""
    def five(squad, side):
        return [{"player_id": p["id"], "side": side} for p in squad["members"][:5]]

    return {"quarter_no": no, "black_score": black, "white_score": white, "duration_min": 8, "lineups": five(squads[0], "BLACK") + five(squads[1], "WHITE")}


# 검증: 기록원은 팀장만 지정 · 해제한다. 게스트는 될 수 없고, 하나뿐인 매니저를 기록원으로 내릴 수 없다
def test_owner_makes_and_removes_recorder(client, club):
    m, tid, pid = club["manager"], club["team_id"], club["pid"]
    target = pid[ROSTER[REC][0]]
    url = f"{API}/teams/{tid}/players/{target}/role"
    assert client.patch(url, json={"role": "RECORDER"}, headers=club["members"][REC]).status_code == 403  # 팀원이 스스로

    r = client.patch(url, json={"role": "RECORDER"}, headers=m)
    assert r.status_code == 200 and r.json()["role"] == "RECORDER", r.text
    mine = client.get(f"{API}/me/teams", headers=club["members"][REC]).json()["items"]
    assert [t["role"] for t in mine if t["team_id"] == tid] == ["RECORDER"]
    assert client.get(f"{API}/teams/{tid}", headers=club["members"][REC]).json()["my_role"] == "RECORDER"

    # 기록원은 남의 역할을 바꿀 수 없다
    other = f"{API}/teams/{tid}/players/{pid[ROSTER[4][0]]}/role"
    assert client.patch(other, json={"role": "RECORDER"}, headers=club["members"][REC]).status_code == 403
    # 하나뿐인 매니저(팀장)를 기록원으로 내릴 수 없다
    r = client.patch(f"{API}/teams/{tid}/players/{pid[ROSTER[0][0]]}/role", json={"role": "RECORDER"}, headers=m)
    assert r.status_code == 422 and r.json()["code"] == "CANNOT_DEMOTE_LAST_MANAGER", r.text
    # 게스트는 기록원이 될 수 없다
    guest = client.post(f"{API}/teams/{tid}/guests", json={"display_name": "게스트"}, headers=m).json()
    assert client.patch(f"{API}/teams/{tid}/players/{guest['id']}/role", json={"role": "RECORDER"}, headers=m).status_code == 400

    r = client.patch(url, json={"role": "PLAYER"}, headers=m)
    assert r.status_code == 200 and r.json()["role"] == "PLAYER"
    assert client.get(f"{API}/teams/{tid}", headers=club["members"][REC]).json()["my_role"] == "PLAYER"


# 검증: 기록원은 팀 배정이 확정된 일정에만 기록한다. 저장 · 수정 · 쿼터 삭제는 되고, 기록을 통째로 지우는 것은 매니저만
def test_recorder_records_only_on_confirmed_squads(client, club):
    m = club["manager"]
    rec, plain = _make_recorder(client, club), club["members"][PLAIN]
    eid, _ = _event_with_attendance(client, club)

    # 확정 전: 기록할 수 없다 (참석자만으로 기록하는 것은 매니저만)
    r = client.put(f"{API}/events/{eid}/quarters", json={"quarters": []}, headers=rec)
    assert r.status_code == 403 and r.json()["code"] == "FORBIDDEN_ROLE" and "배정" in r.json()["message"], r.text

    squads = _adopt(client, club, eid)
    assert client.get(f"{API}/events/{eid}", headers=rec).json()["my_role"] == "RECORDER"
    r = client.put(f"{API}/events/{eid}/quarters", json={"quarters": [_quarter(squads, 1)]}, headers=rec)
    assert r.status_code == 200 and r.json()["created"] == 1, r.text
    assert client.put(f"{API}/events/{eid}/quarters", json={"quarters": [_quarter(squads, 1)]}, headers=plain).status_code == 403

    # 쿼터 추가 · 수정
    r = client.post(f"{API}/events/{eid}/quarters", json=_quarter(squads, 2, 7, 7), headers=rec)
    assert r.status_code == 201, r.text
    q2 = r.json()["id"]
    r = client.patch(f"{API}/quarters/{q2}", json={"black_score": 9}, headers=rec)
    assert r.status_code == 200 and r.json()["black_score"] == 9, r.text
    assert client.patch(f"{API}/quarters/{q2}", json={"black_score": 3}, headers=plain).status_code == 403
    assert client.delete(f"{API}/quarters/{q2}", headers=plain).status_code == 403

    # 쿼터 하나 삭제는 되지만, 마지막 쿼터까지 지워 기록을 없애는 것은 매니저만 (실력이 기록 전으로 돌아가고 팀을 다시 나눌 수 있게 된다)
    assert client.delete(f"{API}/quarters/{q2}", headers=rec).status_code == 204
    q1 = client.get(f"{API}/events/{eid}/quarters", headers=rec).json()["items"][0]["id"]
    r = client.delete(f"{API}/quarters/{q1}", headers=rec)
    assert r.status_code == 403 and r.json()["code"] == "FORBIDDEN_ROLE", r.text
    r = client.put(f"{API}/events/{eid}/quarters", json={"quarters": []}, headers=rec)
    assert r.status_code == 403 and r.json()["code"] == "FORBIDDEN_ROLE", r.text
    assert client.get(f"{API}/events/{eid}/quarters", headers=rec).json()["summary"]["quarter_count"] == 1
    r = client.put(f"{API}/events/{eid}/quarters", json={"quarters": []}, headers=m)
    assert r.status_code == 200 and r.json()["deleted"] == 1, r.text


def _grades(value, out=None):
    """응답 어디에든 들어 있는 (참가자 id, 등급) 을 모은다."""
    out = [] if out is None else out
    if isinstance(value, dict):
        if "skill_grade" in value and "id" in value:
            out.append((value["id"], value["skill_grade"]))
        for v in value.values():
            _grades(v, out)
    elif isinstance(value, list):
        for v in value:
            _grades(v, out)
    return out


def _filled(value, out=None):
    """응답 어디에든 값이 채워져 온 필드 이름들."""
    out = set() if out is None else out
    if isinstance(value, dict):
        for k, v in value.items():
            if v is not None:
                out.add(k)
            _filled(v, out)
    elif isinstance(value, list):
        for v in value:
            _filled(v, out)
    return out


# 검증: 기록원의 응답은 어디서나 일반 팀원과 같다 — 남의 등급 · 수치가 없고, 일정 · 배정 · 실력 도구는 403
def test_recorder_sees_no_skill_and_gets_no_manager_tools(client, club):
    tid, pid = club["team_id"], club["pid"]
    rec, plain = _make_recorder(client, club), club["members"][PLAIN]
    me = pid[ROSTER[REC][0]]
    eid, _ = _event_with_attendance(client, club)
    squads = _adopt(client, club, eid)
    assert client.put(f"{API}/events/{eid}/quarters", json={"quarters": [_quarter(squads)]}, headers=rec).status_code == 200

    for path in (f"/teams/{tid}/players", f"/teams/{tid}/guests", f"/events/{eid}/attendances", f"/events/{eid}/assignment/adopted", f"/events/{eid}/quarters"):
        r = client.get(API + path, headers=rec)
        assert r.status_code == 200, (path, r.text)
        for word in ("skill_overall", "prior_overall", "skill_axes", "avg_margin"):  # 매니저용 카드에만 있는 수치
            assert word not in r.text, (path, word)
        assert all(grade is None for who, grade in _grades(r.json()) if who != me), path
        # 일반 팀원이 받지 못하는 필드를 기록원이 받는 일이 없다 (기록 신뢰도처럼 팀원에게도 주는 값은 같이 온다)
        assert _filled(r.json()) <= _filled(client.get(API + path, headers=plain).json()), path
    adopted = client.get(f"{API}/events/{eid}/assignment/adopted", headers=rec).json()
    assert all(s["avg_skill"] is None for s in adopted["squads"])
    att = client.get(f"{API}/events/{eid}/attendances", headers=rec).json()["items"]
    assert all(a["responded_at"] is None for a in att)  # 누른 시각도 매니저에게만

    # 매니저 도구: 나간 사람 명단 · 일정 만들기 · 수정 · 응답 마감 · 배정 실행 · 실력 정렬 · 선수 실력 상세
    assert client.get(f"{API}/teams/{tid}/players?status=REMOVED", headers=rec).status_code == 403
    assert client.post(f"{API}/teams/{tid}/events", json={"event_date": "2026-09-20"}, headers=rec).status_code == 403
    assert client.patch(f"{API}/events/{eid}", json={"title": "바꾼 제목"}, headers=rec).status_code == 403
    assert client.post(f"{API}/events/{eid}/rsvp:close", headers=rec).status_code == 403
    assert client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2}, headers=rec).status_code == 403
    assert client.get(f"{API}/teams/{tid}/rankings/latest", headers=rec).status_code == 403


# 검증: 기록원이 남의 참석을 바꿀 수 있는 것은 "기록이 있는 일정에서 한 쿼터도 안 뛴 사람을 불참으로" 하나뿐
def test_recorder_marks_only_idle_attendees_absent(client, club):
    rec, plain = _make_recorder(client, club), club["members"][PLAIN]
    eid, _ = _event_with_attendance(client, club)
    squads = _adopt(client, club, eid)
    played = {x["player_id"] for x in _quarter(squads)["lineups"]}
    idle = next(p["id"] for s in squads for p in s["members"] if p["id"] not in played and p["kind"] == "MEMBER")
    busy = next(p["id"] for s in squads for p in s["members"] if p["id"] in played)

    def put(player_id, status, headers):
        return client.put(f"{API}/events/{eid}/attendances/{player_id}", json={"status": status}, headers=headers)

    # 기록 전에는 안 된다 — 확정한 팀이 경기 전에 매니저 모르게 바뀌지 않게
    r = put(idle, "ABSENT", rec)
    assert r.status_code == 403 and r.json()["code"] == "FORBIDDEN_ROLE", r.text
    assert client.put(f"{API}/events/{eid}/quarters", json={"quarters": [_quarter(squads)]}, headers=rec).status_code == 200

    assert put(busy, "ABSENT", rec).status_code == 403  # 뛴 사람
    assert put(idle, "ATTEND", rec).status_code == 403  # 불참 말고 다른 값
    assert put(idle, "ABSENT", plain).status_code == 403  # 일반 팀원
    r = put(idle, "ABSENT", rec)
    assert r.status_code == 200 and r.json()["status"] == "ABSENT", r.text
    assert put(idle, "ATTEND", club["manager"]).status_code == 200  # 매니저는 그대로 무엇이든


# 검증: 응답이 마감된 뒤 게스트 추가는 매니저만이지만, 기록원은 팀 배정이 확정된 일정이면 넣을 수 있다
#       (기록 화면의 "처음 온 게스트 추가" — 정원이 차 있어도 대기가 아니라 참석으로)
def test_recorder_adds_guest_after_responses_close(client, club):
    m = club["manager"]
    rec, plain = _make_recorder(client, club), club["members"][PLAIN]
    eid, _ = _event_with_attendance(client, club)
    assert client.patch(f"{API}/events/{eid}", json={"capacity": 14}, headers=m).status_code == 200  # 지금 참석 14명 — 정원이 찼다
    assert client.post(f"{API}/events/{eid}/rsvp:close", headers=m).status_code == 200

    r = client.post(f"{API}/events/{eid}/guests", json={"display_name": "늦은손님"}, headers=rec)
    assert r.status_code == 422 and r.json()["code"] == "RSVP_CLOSED", r.text  # 확정 전에는 일반 팀원과 같다

    _adopt(client, club, eid)
    r = client.post(f"{API}/events/{eid}/guests", json={"display_name": "늦은손님"}, headers=rec)
    assert r.status_code == 201 and r.json()["status"] == "ATTEND", r.text
    r = client.post(f"{API}/events/{eid}/guests", json={"display_name": "또다른손님"}, headers=plain)
    assert r.status_code == 422 and r.json()["code"] == "RSVP_CLOSED", r.text
