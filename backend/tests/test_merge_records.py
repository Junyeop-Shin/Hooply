"""게스트 → 회원 병합이 지난 기록(참석 · 팀 배정 · 쿼터 · 정렬 칸)까지 회원에게 옮기고, 되돌리면 그대로 돌려주는지 (0031)."""

from sqlalchemy import func, select

from app.db.session import SessionLocal
from app.models import (
    AssignmentSlot,
    EventAttendance,
    ManagerRankingEntry,
    PlayerMergeMove,
    QuarterLineup,
)
from tests.test_adopted_edit import _adopt, _adopted, _lineups
from tests.test_ranking_assignment import _event_with_attendance, club  # noqa: F401 — 픽스처 재사용

API = "/api/v1"


def _n(model, col, pid):
    with SessionLocal() as db:
        return db.scalar(select(func.count()).select_from(model).where(getattr(model, col) == pid))


def _att(eid, pid):
    with SessionLocal() as db:
        row = db.scalar(select(EventAttendance).where(EventAttendance.event_id == eid, EventAttendance.player_id == pid))
        return row.status.value if row else None


def test_merge_moves_past_records_and_unmerge_restores(client, signup, club):
    m, tid = club["manager"], club["team_id"]
    eid, (gid, _) = _event_with_attendance(client, club, guests=2)
    _adopt(client, club, eid)
    squads = {s["squad_no"]: [x["id"] for x in s["members"]] for s in _adopted(client, eid, m)["squads"]}
    pick = {no: ([gid] if gid in ids else []) + [p for p in ids if p != gid] for no, ids in squads.items()}
    q = {"quarter_no": 1, "black_score": 10, "white_score": 8, "lineups": _lineups(pick[1][:5], pick[2][:5])}
    assert client.put(f"{API}/events/{eid}/quarters", json={"quarters": [q]}, headers=m).status_code == 200
    members = [p for p in club["pid"].values()][:4]
    assert client.post(f"{API}/teams/{tid}/rankings", json={"player_ids": [*members, gid]}, headers=m).status_code == 201

    newbie = signup("guest0@club.com", name="게스트영")
    client.post(f"{API}/teams/join", json={"team_code": client.get(f"{API}/teams/{tid}", headers=m).json()["team_code"]}, headers=newbie)
    new_pid = client.get(f"{API}/teams/{tid}", headers=newbie).json()["my_player_id"]
    # 지난 일정: 회원은 불참 행이 있다 → 게스트의 참석이 더 확실하니 그쪽이 남는다
    assert client.put(f"{API}/events/{eid}/attendances/{new_pid}", json={"status": "ABSENT"}, headers=m).status_code == 200
    # 다가오는 일정: 둘 다 참석 → 같은 사람이 두 번이라 회원 것만 남는다
    e2 = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2026-09-20"}, headers=m).json()["id"]
    for pid in (gid, new_pid):
        assert client.put(f"{API}/events/{e2}/attendances/{pid}", json={"status": "ATTEND"}, headers=m).status_code == 200

    assert client.post(f"{API}/players/{gid}:merge", json={"into_player_id": new_pid}, headers=m).status_code == 200
    assert _n(EventAttendance, "player_id", gid) == 0
    assert _att(eid, new_pid) == "ATTEND" and _att(e2, new_pid) == "ATTEND"
    assert _n(QuarterLineup, "player_id", gid) == 0 and _n(QuarterLineup, "player_id", new_pid) == 1
    assert _n(AssignmentSlot, "player_id", gid) == 0 and _n(AssignmentSlot, "player_id", new_pid) == 3  # 후보안 3개 모두
    assert any(new_pid in [x["id"] for x in s["members"]] for s in _adopted(client, eid, m)["squads"])
    assert _n(ManagerRankingEntry, "player_id", gid) == 0 and _n(ManagerRankingEntry, "player_id", new_pid) == 1
    card = next(c for c in client.get(f"{API}/teams/{tid}/players", headers=m).json()["items"] if c["id"] == new_pid)
    assert card["quarters_played"] == 1
    # 그 일정의 쿼터를 다시 저장해도 행이 그대로라 되돌리기가 된다 — 회원 id 로 보내든, 합치기 전에 열어 둔 화면이 게스트 id 로 보내든
    q2 = q | {"black_score": 11, "lineups": [x | {"player_id": new_pid} if x["player_id"] == gid else x for x in q["lineups"]]}
    assert client.put(f"{API}/events/{eid}/quarters", json={"quarters": [q2]}, headers=m).status_code == 200
    assert client.put(f"{API}/events/{eid}/quarters", json={"quarters": [q | {"black_score": 12}]}, headers=m).status_code == 200
    assert _n(QuarterLineup, "player_id", gid) == 0 and _n(QuarterLineup, "player_id", new_pid) == 1

    assert client.post(f"{API}/players/{gid}:unmerge", headers=m).status_code == 200
    assert _n(PlayerMergeMove, "guest_player_id", gid) == 0
    assert _att(eid, gid) == "ATTEND" and _att(eid, new_pid) == "ABSENT"  # 지운 회원 불참 행도 돌아온다
    assert _att(e2, gid) == "ATTEND" and _att(e2, new_pid) == "ATTEND"
    assert _n(QuarterLineup, "player_id", gid) == 1 and _n(QuarterLineup, "player_id", new_pid) == 0
    assert _n(AssignmentSlot, "player_id", gid) == 3 and _n(AssignmentSlot, "player_id", new_pid) == 0
    assert _n(ManagerRankingEntry, "player_id", gid) == 1 and _n(ManagerRankingEntry, "player_id", new_pid) == 0
