"""데모 시드의 '이번 주 일요일'은 앱 시간대(서울) 기준이다 — 실행 기기(UTC 인 CI)의 날짜가 아니라.

한국 월요일 05:26 은 UTC 로 아직 일요일이다. 예전에는 그 일요일(서울로는 어제)을 '이번 주'로 잡아,
화면에서 이번 주 일정이 지난 일정으로 보이고 E2E(three-teams)가 다음 주 일정을 열어 실패했다 (2026-11-23 CI).
"""

import time
from datetime import UTC, date, datetime

import pytest

from scripts import seed_demo


@pytest.fixture
def machine_in_utc(monkeypatch):
    """CI 러너처럼 실행 기기의 시간대를 UTC 로 (끝나면 되돌린다)."""
    monkeypatch.setenv("TZ", "UTC")
    time.tzset()
    yield
    monkeypatch.undo()
    time.tzset()


@pytest.mark.skipif(not hasattr(time, "tzset"), reason="time.tzset 은 Unix 에만 있다 — Windows 에서는 건너뛰고 CI(리눅스)에서 확인한다")
def test_next_sunday_uses_app_timezone_not_machine(monkeypatch, machine_in_utc):
    utc_sunday_night = datetime(2026, 11, 22, 20, 26, tzinfo=UTC)  # = 서울 2026-11-23(월) 05:26

    class FrozenDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return utc_sunday_night.astimezone(tz) if tz else utc_sunday_night.replace(tzinfo=None)

    monkeypatch.setattr(seed_demo, "datetime", FrozenDatetime)
    assert seed_demo.next_sunday() == date(2026, 11, 29)  # 서울의 다가오는 일요일 (UTC 날짜로는 11-22 였다)


def test_next_sunday_on_sunday_is_today():
    assert seed_demo.next_sunday(date(2026, 11, 29)) == date(2026, 11, 29)
    assert seed_demo.next_sunday(date(2026, 11, 30)) == date(2026, 12, 6)
