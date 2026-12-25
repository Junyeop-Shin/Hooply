"""pytest 공통 픽스처 (설계서 11.2절 "pytest + httpx" · 13.4절 검증 방법).

테스트는 docker compose의 Postgres(hoops DB)를 그대로 사용한다. 각 테스트 전후로 테이블을 비운다.

왜 SQLite나 별도 테스트 DB를 쓰지 않는가:
- 스키마가 JSONB, 부분 유니크 인덱스, CHECK 제약 등 PostgreSQL 전용 기능을 쓴다 (6장).
  SQLite로 바꿔치기하면 제약 위반이 테스트에서 잡히지 않는다.
- 접속 정보는 앱의 `Settings.database_url` 에서 DB 이름만 `<이름>_test` 로 바꿔 쓴다(hoops → hoops_test).
  그래서 테스트가 테이블을 비워도 로컬 개발 DB 의 데모 데이터는 남는다 (docs/10 C-2). 테스트 DB 가 없으면
  만들고, 시작할 때 `alembic upgrade head` 로 스키마를 맞춘다.

이 파일의 픽스처는 모든 테스트 모듈에서 인자 이름만으로 주입된다.
"""

import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, make_url, text
from sqlalchemy.exc import DBAPIError


def _use_test_database() -> None:
    """앱 모듈을 불러오기 전에 DATABASE_URL 을 테스트 DB 로 바꾸고, 없으면 만든 뒤 마이그레이션한다."""
    from alembic.config import Config

    from alembic import command
    from app.core.config import get_settings

    url = make_url(get_settings().database_url)
    if not url.database.endswith("_test"):
        url = url.set(database=f"{url.database}_test")
    admin = create_engine(url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        if not conn.scalar(text("SELECT 1 FROM pg_database WHERE datname = :n"), {"n": url.database}):
            conn.execute(text(f'CREATE DATABASE "{url.database}"'))
    admin.dispose()
    os.environ["DATABASE_URL"] = url.render_as_string(hide_password=False)
    get_settings.cache_clear()
    here = Path(__file__).resolve().parents[1]
    cfg = Config(str(here / "alembic.ini"))
    cfg.set_main_option("script_location", str(here / "alembic"))
    command.upgrade(cfg, "head")


_use_test_database()

from app.db.session import engine  # 테스트 DB 로 바꾼 뒤에 엔진을 만든다
from app.db.survey_seed import seed_active_survey
from app.main import app
from app.models import Base

# 설문 문항은 시드 데이터(참조 데이터)라 테스트 사이에 지우지 않는다. 응답 테이블은 지운다.
_REFERENCE_TABLES = {"survey_templates", "survey_questions", "survey_options"}

# ---- 테스트 사이 비우기 (clean_db) ----
# TRUNCATE 는 테이블마다 파일을 새로 만들어서, 로컬(Windows 의 Docker)에서는 테이블 36개에 1초쯤 걸렸다 — 테스트가 천 개를
# 넘으니 전체 시간의 대부분이 비우기였다. 그래서 DELETE 로 비우고 번호표(시퀀스)를 처음 값으로 되돌린다 (재 보니 약 0.02초).
# 남는 상태는 `TRUNCATE ... RESTART IDENTITY CASCADE` 와 같다 (tests/test_clean_db.py 가 지킨다).
#  - users 와 teams 가 서로를 가리켜 지우는 순서를 정할 수 없으므로, 그 트랜잭션 안에서만 FK 검사를 끈다
#    (session_replication_role = replica). 지우는 테이블을 전부 비우니 끊긴 참조가 남지 않는다.
#  - 그 설정은 슈퍼유저만 바꿀 수 있다 (로컬 · CI 의 Postgres 컨테이너는 슈퍼유저다). 못 바꾸면 그 뒤로는 TRUNCATE 로 비운다.
_TABLES = [name for name in Base.metadata.tables if name not in _REFERENCE_TABLES]
_TRUNCATE_ALL = f"TRUNCATE {', '.join(_TABLES)} RESTART IDENTITY CASCADE"
_DELETE_ALL = "; ".join(f'DELETE FROM "{name}"' for name in _TABLES)
# 쓴 적이 있는 번호표만 처음 값으로. 지우지 않는 테이블(설문 문항)의 번호표는 그대로 둔다
_RESET_SEQUENCES = text(
    "SELECT count(setval(format('%I.%I', schemaname, sequencename)::regclass, start_value, false)) "
    "FROM pg_sequences WHERE last_value IS NOT NULL AND sequencename <> ALL(:keep)"
)
_keep_sequences: list[str] | None = None  # 지우지 않는 테이블의 번호표 이름 — 처음 비울 때 한 번 알아낸다
_fast_reset = True  # DELETE 로 비울 수 있는가. 한 번 실패하면 False


def fast_reset_enabled() -> bool:
    """지금 DELETE 방식으로 비우고 있는가 (False 면 TRUNCATE 로 물러났다)."""
    return _fast_reset


def _empty_tables() -> None:
    global _fast_reset, _keep_sequences
    if _fast_reset:
        try:
            with engine.begin() as conn:
                if _keep_sequences is None:
                    names = [conn.scalar(text("SELECT pg_get_serial_sequence(:t, 'id')"), {"t": t}) for t in _REFERENCE_TABLES]
                    _keep_sequences = [n.split(".")[-1] for n in names if n]
                conn.execute(text("SET LOCAL session_replication_role = replica"))
                conn.exec_driver_sql(_DELETE_ALL)
                conn.execute(_RESET_SEQUENCES, {"keep": _keep_sequences})
                conn.execute(text("SET LOCAL session_replication_role = origin"))
                seed_active_survey(conn)  # 혹시 지워졌더라도 활성 설문(최신 버전)이 항상 있게 보장
            return
        except DBAPIError:
            _fast_reset = False  # 권한이 없다 등 — 아래의 TRUNCATE 로
    with engine.begin() as conn:
        conn.execute(text(_TRUNCATE_ALL))
        seed_active_survey(conn)


@pytest.fixture(autouse=True, scope="session")
def approval_off():
    """테스트 기본값: 팀 승인 절차를 끈다. 승인 흐름 자체는 test_admin_leaderboard 가 켜서 검증한다."""
    from app.core.config import get_settings

    get_settings().team_approval_required = False
    get_settings().rate_limit_enabled = False  # 픽스처가 가입·로그인을 수십 번 부른다. 제한 자체는 test_account_security 가 켜서 검증
    # 비밀번호 해시 강도를 낮춘다 — 운영 강도(12)는 한 번에 0.4초라 팀원 12명을 가입시키는 픽스처가 느렸다 (docs/10 C-1)
    from passlib.context import CryptContext

    from app.core import security

    security._pwd = CryptContext(schemes=["bcrypt"], deprecated="auto", bcrypt__rounds=4)
    yield


@pytest.fixture(autouse=True)
def rsvp_clock(monkeypatch):
    """끝난 일정은 응답이 닫힌다(event_service.has_ended). 테스트는 편의상 지난 날짜(2026-09~)로 일정을 만들고
    팀원이 직접 응답 · 게스트 등록을 하므로, '일정이 끝났나' 를 볼 때의 지금만 2026-09-01 로 고정한다.
    (응답 마감 시각 · 투표 열림 등 다른 시각 판단은 실제 시계 그대로.) 규칙 자체는 test_attendance_rules 가
    이 고정을 풀고 실제 시계로 확인한다."""
    from datetime import UTC, datetime

    from app.services import event_service

    monkeypatch.setattr(event_service, "_now", lambda: datetime(2026, 9, 1, tzinfo=UTC))
    yield


@pytest.fixture(autouse=True)
def clean_db():
    """모든 테스트가 끝난 뒤 전 테이블을 비운다 (autouse → 명시 안 해도 적용).

    `yield` 앞에 아무것도 없으므로 테스트 **후**에만 정리한다. 실패한 테스트가 남긴
    데이터가 다음 테스트로 새지 않게 하려는 것이며, 테스트 간 순서 의존을 없앤다.

    - 비우는 방법은 위 `_empty_tables` — DELETE + 번호표 되돌리기 (못 하면 TRUNCATE). 어느 쪽이든 번호(BIGSERIAL)는
      1부터 다시 시작한다. 테스트가 id 값을 가정하지는 않지만, 디버깅할 때 id가 매번 같으면 읽기 편하다.
    - 앱의 세션이 아니라 `engine.begin()`으로 별도 커넥션을 열어 실행한다. 앱 세션이
      열어 둔 트랜잭션과 섞이지 않게 하기 위함이다.
    """
    yield
    _empty_tables()


@pytest.fixture
def client():
    """FastAPI 앱을 인프로세스로 호출하는 HTTP 클라이언트.

    실제 서버를 띄우지 않고 라우터 → 의존성 → 서비스 → DB까지 전 경로를 탄다.
    에러 핸들러(7.4절 `{code, message, details}` 형태)도 그대로 적용되므로,
    테스트는 `r.json()["code"]`로 에러 코드를 검증할 수 있다.
    """
    return TestClient(app)


@pytest.fixture
def signup(client):
    """회원가입을 수행하고 인증 헤더를 돌려주는 팩토리 픽스처.

    사용법: `headers = signup("owner@example.com", name="매니저")` → 이후 요청의
    `headers=`에 그대로 넘긴다. 한 테스트에서 여러 사용자를 만들 때 이메일만 바꿔 반복
    호출한다 (이메일은 UNIQUE라 같은 값으로 두 번 부르면 409가 나고 assert에 걸린다).

    가입 성공(201)까지를 이 안에서 검증하므로, 이 픽스처를 쓰는 테스트가 실패하면
    가입 자체가 깨진 것인지 그 다음 단계가 깨진 것인지 메시지(`r.text`)로 구분할 수 있다.
    """

    def _signup(email="a@example.com", name="최준용", password="password123"):
        r = client.post("/api/v1/auth/signup", json={"email": email, "password": password, "name": name})
        assert r.status_code == 201, r.text
        return {"Authorization": f"Bearer {r.json()['access_token']}"}

    return _signup
