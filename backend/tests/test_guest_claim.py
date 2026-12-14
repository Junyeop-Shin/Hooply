"""게스트 기록 본인 확인 — 같은 이름의 회원이 가입하면 홈에 확인 카드가 뜨고, 확인하면 매니저에게 합치기 요청이 가고(매니저가 합친다) / 거절하면 다시 묻지 않는다."""

API = "/api/v1"


def _team_with_guest(client, signup):
    """5명 팀(ACTIVE) + 지난 일정에 게스트 '게스트 허웅' 참석 → (매니저 헤더, 팀 코드, 게스트 id, 일정 id)."""
    m = signup("mgr@claim.com", name="매니저")
    team = client.post(f"{API}/teams", json={"name": "확인팀"}, headers=m).json()
    for i in range(4):
        client.post(f"{API}/teams/join", json={"team_code": team["team_code"]}, headers=signup(f"p{i}@claim.com", name=f"팀원{i}"))
    eid = client.post(f"{API}/teams/{team['id']}/events", json={"event_date": "2026-08-30", "start_time": "10:00", "end_time": "12:00"}, headers=m).json()["id"]
    g = client.post(f"{API}/events/{eid}/guests", json={"display_name": "게스트 허웅", "skill_grade": 3, "playable_positions": ["SG"], "force_new": True}, headers=m).json()
    return m, team["team_code"], g["player"]["id"], eid


def test_claim_confirm_merges_records(client, signup):
    m, code, gid, eid = _team_with_guest(client, signup)
    # 이름이 다른 회원에게는 뜨지 않는다
    other = signup("other@claim.com", name="서장훈")
    client.post(f"{API}/teams/join", json={"team_code": code}, headers=other)
    assert client.get(f"{API}/me/guest-claims", headers=other).json()["items"] == []
    # 같은 이름("허웅" ≒ "게스트 허웅")의 회원이 가입하면 확인 카드가 뜬다
    me = signup("hw@claim.com", name="허웅")
    client.post(f"{API}/teams/join", json={"team_code": code}, headers=me)
    items = client.get(f"{API}/me/guest-claims", headers=me).json()["items"]
    assert len(items) == 1 and items[0]["guest"]["id"] == gid and items[0]["events_attended"] == 1 and items[0]["team_name"] == "확인팀"
    # 남의 게스트를 가져가려 하면 403 (이름 불일치)
    assert client.post(f"{API}/players/{gid}:claim", json={"accept": True}, headers=other).status_code == 403
    # 확인 → 바로 합치지 않고 매니저 후보 맨 앞에 "본인 요청" 으로 뜬다 (이름은 본인이 바꿀 수 있어서)
    r = client.post(f"{API}/players/{gid}:claim", json={"accept": True}, headers=me)
    assert r.status_code == 200 and r.json()["items"] == []
    pid = items[0]["member_player_id"]
    assert client.get(f"{API}/players/{pid}/stats", headers=me).json()["events_attended"] == 0
    tid = client.get(f"{API}/me/teams", headers=me).json()["items"][0]["team_id"]
    cands = client.get(f"{API}/teams/{tid}/guests/merge-candidates", headers=m).json()["items"]
    assert [(c["guest"]["id"], c["member"]["id"], c["requested"]) for c in cands] == [(gid, pid, True)]
    # 매니저가 합치면: 내 통계에 게스트 시절 참석이 합산되며, 게스트 행은 병합 상태
    assert client.post(f"{API}/players/{gid}:merge", json={"into_player_id": pid}, headers=m).status_code == 200
    assert client.get(f"{API}/players/{pid}/stats", headers=me).json()["events_attended"] == 1
    att = client.get(f"{API}/events/{eid}/attendances", headers=m).json()["items"]
    assert not any(a["player"]["id"] == gid and a["player"]["kind"] == "GUEST" and a["status"] == "ATTEND" and a["player"].get("merged") for a in att)
    # 두 번째 확인은 이미 병합됨
    assert client.post(f"{API}/players/{gid}:claim", json={"accept": True}, headers=me).status_code == 409


def test_claim_decline_is_remembered(client, signup):
    _, code, gid, _ = _team_with_guest(client, signup)
    me = signup("hw2@claim.com", name="허웅")
    client.post(f"{API}/teams/join", json={"team_code": code}, headers=me)
    assert len(client.get(f"{API}/me/guest-claims", headers=me).json()["items"]) == 1
    r = client.post(f"{API}/players/{gid}:claim", json={"accept": False}, headers=me)
    assert r.status_code == 200 and r.json()["items"] == []
    assert client.get(f"{API}/me/guest-claims", headers=me).json()["items"] == []  # 다시 묻지 않는다
    # 매니저 병합 경로는 여전히 살아 있다 (게스트는 미병합 상태)
    pl = client.get(f"{API}/teams/{client.get(f'{API}/me/teams', headers=me).json()['items'][0]['team_id']}/players?kind=GUEST", headers=me).json()["items"]
    assert any(p["id"] == gid for p in pl)


# 검증: docs/09 3-4 · 3-5 — 이어 준 기록 목록과 되돌리기, 되돌린 짝 · "다른 사람이에요" 는 후보 · 본인 확인에 다시 뜨지 않음,
# 이름이 다른 게스트도 매니저가 이어 줄 수 있음
def test_merged_list_unmerge_and_dismiss(client, signup):
    m, code, gid, _ = _team_with_guest(client, signup)
    me = signup("hw3@claim.com", name="허웅")
    client.post(f"{API}/teams/join", json={"team_code": code}, headers=me)
    tid = client.get(f"{API}/me/teams", headers=me).json()["items"][0]["team_id"]
    cands = client.get(f"{API}/teams/{tid}/guests/merge-candidates", headers=m).json()["items"]
    assert len(cands) == 1
    pid = cands[0]["member"]["id"]
    # 본인이 요청하고 매니저가 이었다 → 매니저의 "이어 준 기록" 에 보이고, 플레이어는 볼 수 없다
    client.post(f"{API}/players/{gid}:claim", json={"accept": True}, headers=me)
    client.post(f"{API}/players/{gid}:merge", json={"into_player_id": pid}, headers=m)
    assert client.get(f"{API}/teams/{tid}/guests/merged", headers=me).status_code == 403
    merged = client.get(f"{API}/teams/{tid}/guests/merged", headers=m).json()["items"]
    assert [(x["guest"]["id"], x["member"]["id"]) for x in merged] == [(gid, pid)]
    # 되돌리면 목록에서 빠지고, 같은 짝이 후보 · 본인 확인으로 다시 뜨지 않는다
    assert client.post(f"{API}/players/{gid}:unmerge", headers=m).status_code == 200
    assert client.get(f"{API}/teams/{tid}/guests/merged", headers=m).json()["items"] == []
    assert client.get(f"{API}/teams/{tid}/guests/merge-candidates", headers=m).json()["items"] == []
    assert client.get(f"{API}/me/guest-claims", headers=me).json()["items"] == []
    # 이름이 다른 회원에게도 매니저는 이어 줄 수 있다
    other = signup("other3@claim.com", name="서장훈")
    client.post(f"{API}/teams/join", json={"team_code": code}, headers=other)
    other_pid = next(p["id"] for p in client.get(f"{API}/teams/{tid}/players", headers=m).json()["items"] if p["display_name"] == "서장훈")
    assert client.post(f"{API}/players/{gid}:merge", json={"into_player_id": other_pid}, headers=m).status_code == 200


def test_dismiss_candidate_hides_pair_and_claim_card(client, signup):
    m, code, gid, _ = _team_with_guest(client, signup)
    me = signup("hw4@claim.com", name="허웅")
    client.post(f"{API}/teams/join", json={"team_code": code}, headers=me)
    tid = client.get(f"{API}/me/teams", headers=me).json()["items"][0]["team_id"]
    pid = client.get(f"{API}/teams/{tid}/guests/merge-candidates", headers=m).json()["items"][0]["member"]["id"]
    body = {"guest_player_id": gid, "member_player_id": pid}
    assert client.post(f"{API}/teams/{tid}/guests/merge-candidates:dismiss", json=body, headers=me).status_code == 403
    assert client.post(f"{API}/teams/{tid}/guests/merge-candidates:dismiss", json=body, headers=m).status_code == 204
    assert client.get(f"{API}/teams/{tid}/guests/merge-candidates", headers=m).json()["items"] == []
    assert client.get(f"{API}/me/guest-claims", headers=me).json()["items"] == []
    # 게스트 자리에 회원을 넣으면 거절
    r = client.post(f"{API}/teams/{tid}/guests/merge-candidates:dismiss", json={"guest_player_id": pid, "member_player_id": pid}, headers=m)
    assert r.status_code in (400, 422)
