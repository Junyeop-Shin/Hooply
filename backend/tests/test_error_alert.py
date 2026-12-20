"""처리되지 않은 오류(500)가 나면 운영자에게 메일로 알린다 (services/alert_service.py).

서버 500 은 Render 로그에만 남아서, 누가 말해 주기 전에는 알 길이 없었다. `ALERT_EMAIL` 을 넣어 두면 메일이 온다.
같은 오류로 메일함이 차지 않게 같은 오류는 30분에 한 통, 전체는 한 시간에 10통까지만 보낸다.
"""

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app
from app.services import alert_service, auth_service, mail_service

API = "/api/v1"


@pytest.fixture
def alerts(monkeypatch):
    sent: list[tuple[str, str, str]] = []
    monkeypatch.setattr(mail_service, "send", lambda to, subject, text, html=None: (sent.append((to, subject, text)) or True))
    monkeypatch.setattr(alert_service, "_spawn", lambda fn: fn())  # 테스트에서는 스레드를 띄우지 않고 그 자리에서 보낸다
    monkeypatch.setattr(get_settings(), "alert_email", "owner@example.com")
    alert_service.reset()
    yield sent
    alert_service.reset()


def _break_login(monkeypatch, message="db exploded"):
    def boom(*args, **kwargs):
        raise RuntimeError(message)

    monkeypatch.setattr(auth_service, "login", boom)


def _login():
    client = TestClient(app, raise_server_exceptions=False)
    return client.post(f"{API}/auth/login", json={"email": "a@example.com", "password": "password123"})


# 검증: 예상 못한 오류 → 사용자에게는 고정 문구의 500, 운영자에게는 어디서 무슨 오류인지 적힌 메일 한 통
def test_unexpected_error_mails_the_operator(alerts, monkeypatch):
    _break_login(monkeypatch)
    r = _login()
    assert r.status_code == 500 and r.json()["code"] == "INTERNAL_ERROR"
    assert "db exploded" not in r.text  # 사용자 응답에는 오류 내용이 새지 않는다
    assert len(alerts) == 1
    to, subject, text = alerts[0]
    assert to == "owner@example.com"
    assert "RuntimeError" in subject and "POST /api/v1/auth/login" in subject
    assert "db exploded" in text and "test_error_alert.py" in text  # 오류 문구와 난 자리(파일 · 줄)


# 검증: 같은 오류가 이어져도 메일은 한 통 — 다른 오류는 따로 한 통
def test_same_error_is_mailed_once(alerts, monkeypatch):
    _break_login(monkeypatch)
    _login()
    _login()
    assert len(alerts) == 1
    alert_service.notify("GET", "/api/v1/events/12", ValueError("other"))
    assert len(alerts) == 2


# 검증: 주소의 숫자만 다른 요청은 같은 오류로 본다 (일정마다 메일이 오지 않게)
def test_ids_in_path_do_not_make_a_new_alert(alerts):
    alert_service.notify("GET", "/api/v1/events/12", ValueError("x"))
    alert_service.notify("GET", "/api/v1/events/13", ValueError("x"))
    assert len(alerts) == 1 and "GET /api/v1/events/{id}" in alerts[0][1]


# 검증: 서로 다른 오류가 쏟아져도 한 시간에 10통까지만
def test_hourly_cap(alerts):
    for i in range(alert_service.MAX_PER_HOUR + 5):
        alert_service.notify("GET", f"/api/v1/route-{'x' * i}", ValueError("x"))
    assert len(alerts) == alert_service.MAX_PER_HOUR


# 검증: ALERT_EMAIL 을 넣지 않았으면 아무것도 보내지 않는다 (로컬 · 테스트 기본값)
def test_no_alert_address_no_mail(alerts, monkeypatch):
    monkeypatch.setattr(get_settings(), "alert_email", "")
    _break_login(monkeypatch)
    assert _login().status_code == 500
    assert alerts == []


# 검증: 메일 발송이 실패해도 사용자 응답은 그대로다 (알림이 오류를 더 키우지 않는다)
def test_mail_failure_does_not_change_the_response(alerts, monkeypatch):
    def broken_send(*args, **kwargs):
        raise OSError("mail server down")

    monkeypatch.setattr(mail_service, "send", broken_send)
    _break_login(monkeypatch)
    r = _login()
    assert r.status_code == 500 and r.json()["code"] == "INTERNAL_ERROR"


# 검증: 메일에는 요청 본문 · 쿼리가 들어가지 않고, 긴 오류 문구는 잘린다 (비밀번호 · 개인정보가 메일로 나가지 않게)
def test_mail_has_no_request_body_and_truncates(alerts):
    alert_service.notify("POST", "/api/v1/auth/login", RuntimeError("p" * 5000))
    text = alerts[0][2]
    assert len(text) < 3000
    assert "password123" not in text
