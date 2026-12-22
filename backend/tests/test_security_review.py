"""보안 점검 · 코드 리뷰(2026-12-21) 뒤 고친 것.

- 게스트를 부른 팀원이 게스트를 고칠 때 응답에 등급(A~E)이 실려 가지 않는다 — 등급은 매니저에게만 (설계 규칙 2)
- 팀에서 나갔거나 제외된 사람은 그 팀의 자기 기록 · 잘 맞는 사람을 더 읽지 못한다
- 카카오 로그인 경로(인가 주소 · 콜백 · 연결)에 IP 기준 요청 제한 — 엉뚱한 코드로 카카오 서버를 두드려 앱 전체의 카카오 로그인을 막지 못하게
- 로그인한 채 비밀번호를 바꿀 때 현재 비밀번호를 계속 틀리면 잠시 막는다 (훔친 로그인으로 비밀번호를 알아내지 못하게)
- 카카오로 만든 계정은 비밀번호를 두 번째로 재설정해도 카카오 로그인이 남는다
- 메일 본문을 HTML 로 감쌀 때 글자를 그대로 싣지 않는다 (오류 알림에는 사용자가 넣은 글자가 섞일 수 있다)
"""

from datetime import UTC, datetime, timedelta

from app.core import ratelimit
from app.core.config import get_settings
from app.db.session import SessionLocal
from app.models import AuthIdentity, User
from app.services import mail_service
from tests.test_auth_followups import (  # noqa: F401 — 픽스처 · 도우미 재사용
    _kakao_login,
    _providers,
    _token,
    kakao,
    mails,
)
from tests.test_ranking_assignment import club  # noqa: F401 — 픽스처 재사용

API = "/api/v1"


class _limits_on:
    """요청 제한을 켜고 테스트한다 (기본은 꺼져 있다 — conftest). 나올 때 다시 끄고 카운터를 비운다."""

    def __enter__(self):
        get_settings().rate_limit_enabled = True
        ratelimit.reset()

    def __exit__(self, *exc):
        get_settings().rate_limit_enabled = False
        ratelimit.reset()


# ---------------------------------------------------------------------------
# 남의 등급은 매니저에게만
# ---------------------------------------------------------------------------


# 검증: 게스트를 부른 팀원은 게스트 정보를 고칠 수 있지만, 그 응답으로 게스트의 등급을 알 수는 없다. 매니저에게는 그대로 간다
def test_guest_edit_response_hides_grade_from_inviting_member(client, club):
    m, tid = club["manager"], club["team_id"]
    inviter = club["members"][3]
    eid = client.post(f"{API}/teams/{tid}/events", json={"event_date": "2026-09-13"}, headers=m).json()["id"]
    reg = client.post(f"{API}/events/{eid}/guests", json={"display_name": "친구", "skill_grade": 4}, headers=inviter)
    assert reg.status_code == 201, reg.text
    assert reg.json()["player"]["skill_grade"] is None
    gid = reg.json()["player"]["id"]

    mine = client.patch(f"{API}/players/{gid}", json={"display_name": "친구"}, headers=inviter)
    assert mine.status_code == 200, mine.text
    assert mine.json()["skill_grade"] is None

    managers = client.patch(f"{API}/players/{gid}", json={"display_name": "친구"}, headers=m)
    assert managers.status_code == 200 and managers.json()["skill_grade"] is not None


# ---------------------------------------------------------------------------
# 팀을 떠난 사람
# ---------------------------------------------------------------------------


# 검증: 팀에서 제외된 사람은 그 팀에 남은 자기 기록 · 잘 맞는 사람(팀원 카드)을 더 읽지 못한다. 매니저는 지난 기록을 계속 본다
def test_removed_member_cannot_read_own_player_pages(client, club):
    m, tid = club["manager"], club["team_id"]
    gone = club["members"][5]
    pid = client.get(f"{API}/me/teams", headers=gone).json()["items"][0]["player_id"]
    for page in ("stats", "compatible"):
        assert client.get(f"{API}/players/{pid}/{page}", headers=gone).status_code == 200

    assert client.delete(f"{API}/teams/{tid}/players/{pid}", headers=m).status_code == 204
    for page in ("stats", "compatible"):
        r = client.get(f"{API}/players/{pid}/{page}", headers=gone)
        assert r.status_code == 403 and r.json()["code"] == "FORBIDDEN_ROLE", r.text
    assert client.get(f"{API}/players/{pid}/stats", headers=m).status_code == 200


# ---------------------------------------------------------------------------
# 요청 제한
# ---------------------------------------------------------------------------


# 검증: 카카오 인가 주소 · 콜백은 같은 IP 에서 분당 정해진 횟수까지만 — 넘으면 카카오 서버를 부르지 않고 429
def test_kakao_routes_are_rate_limited(client, kakao):
    with _limits_on():
        state = client.get(f"{API}/auth/kakao/login-url").json()["state"]  # 한 번 썼다
        codes = [client.get(f"{API}/auth/kakao/callback?code=owner&state={state}").status_code for _ in range(ratelimit.KAKAO.limit)]
        assert codes[0] == 200
        assert codes[-2] == 200 and codes[-1] == 429
        r = client.get(f"{API}/auth/kakao/login-url")
        assert r.status_code == 429 and r.json()["code"] == "RATE_LIMITED"


# 검증: 로그인한 채 현재 비밀번호를 계속 틀리면 잠시 막는다 — 그동안은 맞는 비밀번호도 받지 않는다. 틀린 횟수가 상한 전이면 맞히는 순간 초기화
def test_change_password_wrong_guesses_are_limited(client, signup):
    h = signup("guess@example.com", password="password123")
    wrong = {"current_password": "wrong-pass-1", "new_password": "newpassword1"}
    with _limits_on():
        for _ in range(ratelimit.PASSWORD_CHANGE_FAIL.limit):
            assert client.post(f"{API}/me/password", json=wrong, headers=h).status_code == 401
        r = client.post(f"{API}/me/password", json={"current_password": "password123", "new_password": "newpassword1"}, headers=h)
        assert r.status_code == 429 and r.json()["code"] == "RATE_LIMITED"

    other = signup("careful@example.com", password="password123")
    with _limits_on():
        for _ in range(ratelimit.PASSWORD_CHANGE_FAIL.limit - 1):
            assert client.post(f"{API}/me/password", json=wrong, headers=other).status_code == 401
        ok = client.post(f"{API}/me/password", json={"current_password": "password123", "new_password": "newpassword1"}, headers=other)
        assert ok.status_code == 200
        again = {"Authorization": f"Bearer {ok.json()['access_token']}"}
        assert client.post(f"{API}/me/password", json=wrong, headers=again).status_code == 401  # 다시 0 부터 센다


# ---------------------------------------------------------------------------
# 카카오로 만든 계정의 비밀번호 재설정
# ---------------------------------------------------------------------------


# 검증: 카카오로 만든 계정은 재설정으로 비밀번호를 만든 뒤 한 번 더 재설정해도 카카오 로그인이 남는다.
# 전에는 두 번째 재설정에서 카카오 연결이 지워져, 다음 카카오 로그인이 빈 새 계정을 만들었다
def test_second_reset_keeps_kakao_on_kakao_first_account(client, kakao, mails):
    with SessionLocal() as db:
        u = User(email="kakao-first@example.com", name="이상민", password_hash=None)
        u.identities.append(AuthIdentity(provider="KAKAO", provider_uid="7770", linked_at=datetime.now(UTC) - timedelta(days=30)))
        db.add(u)
        db.commit()
    for i, password in enumerate(("newpassword1", "newpassword2")):
        client.post(f"{API}/auth/password/forgot", json={"email": "kakao-first@example.com"})
        r = client.post(f"{API}/auth/password/reset", json={"token": _token(mails[i]), "new_password": password})
        assert r.status_code == 200 and r.json()["kakao_unlinked"] is False, r.text
    assert _providers("kakao-first@example.com") == ["KAKAO", "LOCAL"]
    assert _kakao_login(client, "owner").json()["is_new"] is False


# ---------------------------------------------------------------------------
# 메일 본문
# ---------------------------------------------------------------------------


# 검증: HTML 본문을 따로 주지 않은 메일(오류 알림)은 글자를 그대로 싣지 않고 바꿔서 감싼다 — 링크 · 태그가 메일함에서 살아나지 않게
def test_default_html_body_escapes_text(monkeypatch):
    monkeypatch.setattr(get_settings(), "resend_api_key", "test-key")
    sent: dict = {}

    class _Ok:
        status_code = 200
        text = ""

    monkeypatch.setattr(mail_service.httpx, "post", lambda url, **kw: (sent.update(kw["json"]) or _Ok()))
    body = 'IntegrityError: <a href="http://evil.example">눌러 보세요</a> & <script>alert(1)</script>'
    assert mail_service.send("op@example.com", "[HOOPLY] 서버 오류", body) is True
    assert sent["text"] == body  # 글자 본문은 그대로
    assert sent["html"].startswith("<pre>") and sent["html"].endswith("</pre>")
    assert "<a " not in sent["html"] and "<script>" not in sent["html"]
    assert "&lt;a href=" in sent["html"] and "&amp;" in sent["html"]
