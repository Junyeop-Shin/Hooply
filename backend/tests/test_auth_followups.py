"""인증 · 인가 점검(2026-12) 뒤 고친 것.

- 계정 선점: 남의 이메일로 가입해 자기 카카오를 연결해 둬도, 주인이 비밀번호를 재설정하면 그 카카오 연결이 끊긴다
- 카카오 연결 해제 · 다른 기기 로그아웃: 토큰 세대를 올리고 이 기기용 새 토큰을 준다
- 재설정 링크: 새로 받으면 앞의 링크는 못 쓰고, 비밀번호를 바꿔도 남은 링크는 못 쓴다. 같은 링크를 동시에 써도 한 번만 된다
- 관리자 콘솔 쿠키는 로그인 토큰과 다른 키로 서명한다
- 팀원에게는 확정 배정의 균형 점수(skill_spread · total_score)를 내려 주지 않는다
"""

import threading
from datetime import UTC, datetime

import pytest
from sqlalchemy import select

from app.core.config import Settings, get_settings
from app.db.session import SessionLocal
from app.models import AuthIdentity, PasswordResetToken, User
from app.services import kakao_service, mail_service
from app.services.kakao_service import KakaoProfile
from tests.test_adopted_edit import _adopt, _adopted
from tests.test_ranking_assignment import (  # noqa: F401 — 픽스처 재사용
    _event_with_attendance,
    club,
)

API = "/api/v1"


@pytest.fixture
def kakao(monkeypatch):
    """카카오 서버 호출을 대신한다 — 인가 코드 "attacker" · "owner" 가 서로 다른 카카오 회원번호를 돌려준다."""
    s = get_settings()
    monkeypatch.setattr(s, "kakao_client_id", "test-client-id")
    monkeypatch.setattr(s, "kakao_redirect_uri", "http://localhost:5173/auth/kakao/callback")
    profiles = {
        "attacker": KakaoProfile(uid="6660", nickname="공격자", profile_image_url=None, email=None),
        "owner": KakaoProfile(uid="7770", nickname="주인", profile_image_url=None, email=None),
    }
    monkeypatch.setattr(kakao_service, "fetch_profile", lambda code, redirect_uri: profiles[code])


@pytest.fixture
def mails(monkeypatch):
    sent: list[tuple[str, str, str]] = []
    monkeypatch.setattr(mail_service, "send", lambda to, subject, text, html=None: (sent.append((to, subject, text)) or True))
    return sent


def _token(mail) -> str:
    return mail[2].split("token=")[1].split()[0]


def _state(client) -> str:
    return client.get(f"{API}/auth/kakao/login-url").json()["state"]


def _link(client, headers, code):
    return client.post(f"{API}/auth/kakao/link", json={"code": code, "state": _state(client)}, headers=headers)


def _kakao_login(client, code):
    return client.get(f"{API}/auth/kakao/callback?code={code}&state={_state(client)}")


def _providers(email: str) -> list[str]:
    with SessionLocal() as db:
        return sorted(i.provider for i in db.scalars(select(AuthIdentity).join(User).where(User.email == email)).all())


# ---------------------------------------------------------------------------
# 계정 선점 (pre-hijacking)
# ---------------------------------------------------------------------------


# 검증: 공격자가 남의 이메일로 가입해 자기 카카오를 연결해 둬도, 주인이 메일로 비밀번호를 재설정하면 그 카카오 연결이 끊긴다
def test_reset_unlinks_kakao_linked_to_a_password_account(client, signup, kakao, mails):
    attacker = signup("victim@example.com", name="가짜", password="attacker-pass1")
    assert _link(client, attacker, "attacker").status_code == 200
    assert _providers("victim@example.com") == ["KAKAO", "LOCAL"]

    client.post(f"{API}/auth/password/forgot", json={"email": "victim@example.com"})
    r = client.post(f"{API}/auth/password/reset", json={"token": _token(mails[0]), "new_password": "owner-pass-123"})
    assert r.status_code == 200 and r.json()["kakao_unlinked"] is True
    assert _providers("victim@example.com") == ["LOCAL"]

    # 공격자의 카카오로 들어오면 주인의 계정이 아니라 새 계정이다
    again = _kakao_login(client, "attacker")
    assert again.status_code == 200 and again.json()["is_new"] is True
    me = client.get(f"{API}/me", headers={"Authorization": f"Bearer {again.json()['access_token']}"}).json()
    assert me["email"] is None


# 검증: 카카오로 만든 계정(비밀번호 없음)이 재설정으로 비밀번호를 더할 때는 카카오 연결을 그대로 둔다
def test_reset_keeps_kakao_when_account_had_no_password(client, kakao, mails):
    with SessionLocal() as db:
        u = User(email="kakao-first@example.com", name="이상민", password_hash=None)
        u.identities.append(AuthIdentity(provider="KAKAO", provider_uid="7770", linked_at=datetime.now(UTC)))
        db.add(u)
        db.commit()
    client.post(f"{API}/auth/password/forgot", json={"email": "kakao-first@example.com"})
    r = client.post(f"{API}/auth/password/reset", json={"token": _token(mails[0]), "new_password": "newpassword1"})
    assert r.status_code == 200 and r.json()["kakao_unlinked"] is False
    assert _providers("kakao-first@example.com") == ["KAKAO", "LOCAL"]
    assert _kakao_login(client, "owner").json()["is_new"] is False


# ---------------------------------------------------------------------------
# 카카오 연결 해제 · 다른 기기 로그아웃
# ---------------------------------------------------------------------------


# 검증: 카카오 연결을 끊으면 그 카카오로는 이 계정에 못 들어오고, 끊기 전에 받은 토큰도 막힌다. 이 기기는 새 토큰으로 이어진다
def test_unlink_kakao_revokes_other_sessions(client, signup, kakao):
    h = signup("both@example.com", name="허재")
    assert _link(client, h, "owner").status_code == 200
    via_kakao = _kakao_login(client, "owner").json()
    assert via_kakao["is_new"] is False

    r = client.delete(f"{API}/auth/kakao/link", headers=h)
    assert r.status_code == 200, r.text
    new_h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert [i["provider"] for i in client.get(f"{API}/me", headers=new_h).json()["identities"]] == ["LOCAL"]
    # 카카오로 들어와 있던 세션 · 끊기 전의 이 기기 토큰은 모두 무효
    assert client.get(f"{API}/me", headers={"Authorization": f"Bearer {via_kakao['access_token']}"}).status_code == 401
    assert client.post(f"{API}/auth/refresh", json={"refresh_token": via_kakao["refresh_token"]}).status_code == 401
    assert client.get(f"{API}/me", headers=h).status_code == 401
    # 같은 카카오로 다시 오면 새 계정
    assert _kakao_login(client, "owner").json()["is_new"] is True


# 검증: 비밀번호가 없는 계정은 카카오가 유일한 로그인 수단이라 연결을 끊을 수 없다
def test_unlink_kakao_refused_without_password(client, kakao):
    first = _kakao_login(client, "owner").json()
    h = {"Authorization": f"Bearer {first['access_token']}"}
    r = client.delete(f"{API}/auth/kakao/link", headers=h)
    assert r.status_code == 400 and r.json()["code"] == "VALIDATION_ERROR"
    assert _kakao_login(client, "owner").json()["is_new"] is False


# 검증: 다른 기기 로그아웃 — 전에 받은 access · refresh 토큰이 모두 막히고, 응답으로 받은 새 토큰만 된다
def test_logout_all_keeps_only_this_device(client, signup):
    signup("many@example.com")
    phone = client.post(f"{API}/auth/login", json={"email": "many@example.com", "password": "password123"}).json()
    laptop = client.post(f"{API}/auth/login", json={"email": "many@example.com", "password": "password123"}).json()

    r = client.post(f"{API}/auth/logout-all", headers={"Authorization": f"Bearer {phone['access_token']}"})
    assert r.status_code == 200, r.text
    fresh = r.json()
    assert client.get(f"{API}/me", headers={"Authorization": f"Bearer {fresh['access_token']}"}).status_code == 200
    assert client.post(f"{API}/auth/refresh", json={"refresh_token": fresh["refresh_token"]}).status_code == 200
    for old in (phone, laptop):
        assert client.get(f"{API}/me", headers={"Authorization": f"Bearer {old['access_token']}"}).status_code == 401
        assert client.post(f"{API}/auth/refresh", json={"refresh_token": old["refresh_token"]}).status_code == 401


def test_logout_all_requires_login(client):
    assert client.post(f"{API}/auth/logout-all").status_code == 401


# ---------------------------------------------------------------------------
# 비밀번호 재설정 링크
# ---------------------------------------------------------------------------


# 검증: 링크를 새로 받으면 앞서 받은 링크는 못 쓴다
def test_new_reset_link_invalidates_older_link(client, signup, mails):
    signup("twice@example.com")
    client.post(f"{API}/auth/password/forgot", json={"email": "twice@example.com"})
    client.post(f"{API}/auth/password/forgot", json={"email": "twice@example.com"})
    first, second = _token(mails[0]), _token(mails[1])
    assert client.post(f"{API}/auth/password/reset", json={"token": first, "new_password": "newpassword1"}).json()["code"] == "TOKEN_INVALID_OR_EXPIRED"
    assert client.post(f"{API}/auth/password/reset", json={"token": second, "new_password": "newpassword1"}).status_code == 200


# 검증: 로그인한 채 비밀번호를 바꾸면 그 전에 받아 둔 재설정 링크는 못 쓴다
def test_change_password_invalidates_reset_link(client, signup, mails):
    h = signup("changer@example.com", password="oldpassword1")
    client.post(f"{API}/auth/password/forgot", json={"email": "changer@example.com"})
    assert client.post(f"{API}/me/password", json={"current_password": "oldpassword1", "new_password": "midpassword1"}, headers=h).status_code == 200
    r = client.post(f"{API}/auth/password/reset", json={"token": _token(mails[0]), "new_password": "lastpassword1"})
    assert r.status_code == 400 and r.json()["code"] == "TOKEN_INVALID_OR_EXPIRED"
    assert client.post(f"{API}/auth/login", json={"email": "changer@example.com", "password": "midpassword1"}).status_code == 200


# 검증: 같은 링크를 두 요청이 동시에 써도 한 번만 된다 — 먼저 잡은 쪽이 끝날 때까지 기다렸다가, 이미 쓴 링크면 거절한다
def test_reset_link_cannot_be_used_twice_concurrently(client, signup, mails):
    signup("race-reset@example.com")
    client.post(f"{API}/auth/password/forgot", json={"email": "race-reset@example.com"})
    token = _token(mails[0])
    codes: list[int] = []

    def late_request():
        codes.append(client.post(f"{API}/auth/password/reset", json={"token": token, "new_password": "second-pass-1"}).status_code)

    # 먼저 온 요청 흉내: 토큰 행을 잠그고 "사용함" 으로 바꾸되 아직 커밋하지 않았다
    with SessionLocal() as first:
        row = first.scalar(select(PasswordResetToken).with_for_update())
        t = threading.Thread(target=late_request)
        t.start()
        t.join(timeout=1.5)  # 늦게 온 요청은 여기서 기다리고 있어야 한다 (잠금 없이 읽으면 used_at 이 비어 보여 통과해 버린다)
        row.used_at = datetime.now(UTC)
        first.commit()
    t.join(timeout=10)
    assert codes == [400]


# ---------------------------------------------------------------------------
# 서명 키 나누기
# ---------------------------------------------------------------------------


# 검증: 관리자 콘솔 세션 쿠키 키는 로그인 토큰 키와 다르고(같은 키에서 늘 같은 값이 나온다), 환경 변수로 따로 줄 수도 있다
def test_admin_session_secret_is_separate_from_jwt_secret():
    s = Settings(jwt_secret_key="j" * 40)
    assert s.admin_session_secret and s.admin_session_secret != s.jwt_secret_key
    assert Settings(jwt_secret_key="j" * 40).admin_session_secret == s.admin_session_secret
    assert Settings(jwt_secret_key="k" * 40).admin_session_secret != s.admin_session_secret
    assert Settings(jwt_secret_key="j" * 40, admin_session_key="explicit-admin-key").admin_session_secret == "explicit-admin-key"


# 검증: 로그인 토큰 키로 서명한 쿠키로는 관리자 콘솔에 못 들어간다 (콘솔은 나눈 키를 쓴다)
def test_admin_console_rejects_cookie_signed_with_jwt_secret(client, signup):
    import json
    from base64 import b64encode

    import itsdangerous
    from sqlalchemy import update

    signup("admin2@hooply.com")
    with SessionLocal() as db:
        db.execute(update(User).where(User.email == "admin2@hooply.com").values(global_role="ADMIN"))
        db.commit()
        uid = db.scalar(select(User.id).where(User.email == "admin2@hooply.com"))
    payload = b64encode(json.dumps({"admin_user_id": uid, "admin_token_version": 0}).encode())

    def cookie(secret: str) -> str:
        return itsdangerous.TimestampSigner(secret).sign(payload).decode()

    s = get_settings()
    client.cookies.set("session", cookie(s.admin_session_secret))
    assert client.get("/admin/", follow_redirects=False).status_code == 200
    client.cookies.set("session", cookie(s.jwt_secret_key))
    assert client.get("/admin/", follow_redirects=False).status_code in (302, 303, 307)


# ---------------------------------------------------------------------------
# 팀원에게 균형 점수 숨기기
# ---------------------------------------------------------------------------


# 검증: 확정 배정을 팀원이 읽으면 균형 점수(skill_spread · total_score)가 비어 있고, 매니저에게는 그대로 온다
def test_adopted_view_hides_balance_scores_from_players(client, club):
    eid, _guests = _event_with_attendance(client, club)
    _adopt(client, club, eid)
    as_manager = _adopted(client, eid, club["manager"])
    assert as_manager["skill_spread"] is not None and as_manager["total_score"] is not None
    as_player = _adopted(client, eid, club["members"][1])  # members[0] 은 매니저
    assert as_player["skill_spread"] is None and as_player["total_score"] is None
