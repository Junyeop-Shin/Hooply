"""테스트 사이 DB 비우기 (conftest.clean_db) — 다음 테스트는 늘 빈 테이블과 1번부터 시작하는 번호로 시작한다.

TRUNCATE 는 로컬(Windows 의 Docker)에서 테이블 36개에 1초쯤 걸려 전체 테스트 시간의 대부분이었다. 그래서 DELETE 로 비우고
번호표(시퀀스)를 되돌리는데(약 0.02초), 남는 상태는 `TRUNCATE ... RESTART IDENTITY CASCADE` 와 같아야 한다.

이 파일의 테스트는 위에서 아래로 이어진다 — 앞 테스트가 남긴 것을 뒤 테스트가 본다.
"""

from sqlalchemy import text

from app.db.session import engine
from app.models import Base
from tests import conftest


def _counts() -> dict[str, int]:
    with engine.connect() as conn:
        return {t.name: conn.scalar(text(f'SELECT count(*) FROM "{t.name}"')) for t in Base.metadata.tables.values()}


def test_1_rows_and_ids_are_left_behind(client, signup):
    """앞 테스트가 데이터를 남긴다 — 가입 둘 · 팀 하나 (users 와 teams 는 서로를 가리킨다)."""
    owner = signup("a@example.com")
    signup("b@example.com")
    r = client.post("/api/v1/teams", json={"name": "비우기 확인"}, headers=owner)
    assert r.status_code == 201, r.text
    c = _counts()
    assert c["users"] == 2 and c["teams"] == 1 and c["players"] >= 1


def test_2_next_test_starts_empty_and_ids_restart_from_one(client, signup):
    c = _counts()
    assert {t: n for t, n in c.items() if n and t not in conftest._REFERENCE_TABLES} == {}
    assert c["survey_templates"] >= 1 and c["survey_questions"] >= 1  # 설문 문항(참조 데이터)은 남는다
    owner = signup("c@example.com")
    assert client.get("/api/v1/me", headers=owner).json()["id"] == 1
    assert client.post("/api/v1/teams", json={"name": "다시 1번"}, headers=owner).json()["id"] == 1


def test_3_reference_table_sequences_are_kept():
    """지우지 않는 테이블의 번호표는 되돌리지 않는다 — 되돌리면 설문 새 버전을 넣을 때 번호가 겹친다."""
    with engine.connect() as conn:
        for table in conftest._REFERENCE_TABLES:
            seq = conn.scalar(text("SELECT pg_get_serial_sequence(:t, 'id')"), {"t": table})
            assert conn.scalar(text(f"SELECT last_value FROM {seq}")) >= conn.scalar(text(f'SELECT max(id) FROM "{table}"'))


def test_4_delete_path_is_used_when_the_db_user_may():
    """FK 검사를 잠깐 끄려면 슈퍼유저여야 한다 (로컬 · CI 의 Postgres 컨테이너는 그렇다). 아니면 TRUNCATE 로 물러난다."""
    with engine.connect() as conn:
        superuser = conn.scalar(text("SELECT rolsuper FROM pg_roles WHERE rolname = current_user"))
    assert conftest.fast_reset_enabled() is bool(superuser)
