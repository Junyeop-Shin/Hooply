"""데모 정리 스크립트는 데모 팀만 지운다 — 데모 팀과 이름만 같은 실제 팀은 남는다."""

import sys

from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import Team
from scripts import remove_demo

API = "/api/v1"


def test_keeps_real_team_with_demo_name(client, signup, monkeypatch):
    real = signup("real@example.com", name="실제 팀장")
    real_team = client.post(f"{API}/teams", json={"name": "수요 픽업"}, headers=real).json()
    demo = signup("m01@demo.com", name="데모 팀장")
    demo_team = client.post(f"{API}/teams", json={"name": "일요 코트메이트"}, headers=demo).json()

    monkeypatch.setattr(sys, "argv", ["remove_demo", "--yes"])
    remove_demo.main()

    with SessionLocal() as db:
        left = set(db.scalars(select(Team.id)).all())
    assert real_team["id"] in left
    assert demo_team["id"] not in left
