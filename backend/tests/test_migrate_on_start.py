"""앱이 뜰 때 스키마가 뒤처진 경우에만 마이그레이션한다 (docs/10 C-7)."""

from pathlib import Path

from alembic.config import Config
from sqlalchemy import text

from alembic import command
from app.db.session import engine
from app.main import migrate_if_behind

HERE = Path(__file__).resolve().parents[1]


def _cfg() -> Config:
    cfg = Config(str(HERE / "alembic.ini"))
    cfg.set_main_option("script_location", str(HERE / "alembic"))
    return cfg


def _version() -> str:
    with engine.connect() as conn:
        return conn.execute(text("SELECT version_num FROM alembic_version")).scalar()


def test_skips_when_at_head_and_upgrades_when_behind():
    head = _version()
    assert migrate_if_behind() is False  # 최신이면 alembic 을 띄우지 않는다

    command.downgrade(_cfg(), "-1")
    try:
        assert _version() != head
        assert migrate_if_behind() is True
        assert _version() == head
    finally:
        command.upgrade(_cfg(), "head")  # 실패해도 다른 테스트가 최신 스키마를 쓰게


def test_db_ahead_of_code_starts_without_migrating():
    """배포를 되돌려 DB 가 코드가 모르는 리비전이면 alembic 을 돌리지 않고(실패해서 서버가 안 뜬다) 그대로 띄운다."""
    head = _version()
    with engine.begin() as conn:
        conn.execute(text("UPDATE alembic_version SET version_num = '9999_future'"))
    try:
        assert migrate_if_behind() is False
        assert _version() == "9999_future"
    finally:
        with engine.begin() as conn:
            conn.execute(text("UPDATE alembic_version SET version_num = :h"), {"h": head})
