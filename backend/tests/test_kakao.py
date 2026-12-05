"""카카오 로그인 (11.5절) — 인가 URL·state, 콜백 가입/로그인, 계정 연결. 카카오 서버 호출은 monkeypatch 로 대체."""

import pytest

from app.core.config import get_settings
from app.services import kakao_service
from app.services.kakao_service import KakaoProfile

API = "/api/v1"


@pytest.fixture(autouse=True)
def kakao_config(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "kakao_client_id", "test-client-id")
    monkeypatch.setattr(s, "kakao_redirect_uri", "http://localhost:5173/auth/kakao/callback")
    profiles = {"code-a": KakaoProfile(uid="1001", nickname="허재", profile_image_url="https://k.kakaocdn.net/a.jpg", email=None),
                "code-b": KakaoProfile(uid="2002", nickname="서장훈", profile_image_url=None, email="seo@example.com")}

    def fake_fetch(code, redirect_uri):
        if code not in profiles:
            raise kakao_service.errors.KakaoAuthFailed("bad code")
        return profiles[code]

    monkeypatch.setattr(kakao_service, "fetch_profile", fake_fetch)
    yield


# 검증: 11.5절 1단계 — 인가 URL 에 client_id·redirect_uri·state 가 들어가고, 허용되지 않은 redirect_uri 는 401
def test_login_url_and_redirect_allowlist(client):
    r = client.get(f"{API}/auth/kakao/login-url")
    assert r.status_code == 200
    body = r.json()
    assert body["url"].startswith("https://kauth.kakao.com/oauth/authorize?") and "client_id=test-client-id" in body["url"] and body["state"] in body["url"]
    assert client.get(f"{API}/auth/kakao/login-url?redirect_uri=https://evil.example/cb").status_code == 401
    assert client.get(f"{API}/auth/kakao/login-url?redirect_uri=http://localhost:5173/auth/kakao/callback").status_code == 200  # CORS 출처 기반 허용


# 검증: 11.5절 2~6단계 — 첫 콜백은 가입(is_new, 이메일 없는 계정), 두 번째는 로그인. state 위조·만료는 401
def test_callback_signup_then_login(client):
    state = client.get(f"{API}/auth/kakao/login-url").json()["state"]
    r = client.get(f"{API}/auth/kakao/callback?code=code-a&state={state}")
    assert r.status_code == 200, r.text
    assert r.json()["is_new"] is True and r.json()["access_token"]
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    me = client.get(f"{API}/me", headers=h).json()
    assert me["email"] is None and me["name"] == "허재" and me["onboarding_completed"] is False
    assert [i["provider"] for i in me["identities"]] == ["KAKAO"]
    # 같은 회원번호로 다시 → 로그인 (새 계정 없음)
    state2 = client.get(f"{API}/auth/kakao/login-url").json()["state"]
    r2 = client.get(f"{API}/auth/kakao/callback?code=code-a&state={state2}")
    assert r2.status_code == 200 and r2.json()["is_new"] is False
    assert client.get(f"{API}/me", headers={"Authorization": f"Bearer {r2.json()['access_token']}"}).json()["id"] == me["id"]
    # state 위조 / 잘못된 코드
    assert client.get(f"{API}/auth/kakao/callback?code=code-a&state=forged").status_code == 401
    assert client.get(f"{API}/auth/kakao/callback?code=nope&state={state2}").status_code == 401
    # 이메일 계정과 같은 이메일을 가진 카카오 계정은 이메일 없이 만들어진다 (5.4절 동일인 중복 가입 → 병합으로 해결)
    client.post(f"{API}/auth/signup", json={"email": "seo@example.com", "password": "password123", "name": "서장훈"})
    r3 = client.get(f"{API}/auth/kakao/callback?code=code-b&state={client.get(f'{API}/auth/kakao/login-url').json()['state']}")
    assert r3.status_code == 200 and r3.json()["is_new"] is True
    assert client.get(f"{API}/me", headers={"Authorization": f"Bearer {r3.json()['access_token']}"}).json()["email"] is None


# 검증: 6.2절 auth_identities 1:N — 이메일 계정에 카카오 연결, 다른 계정에 이미 연결된 회원번호는 409
def test_link(client, signup):
    h = signup("mail@example.com", name="이상민")
    state = client.get(f"{API}/auth/kakao/login-url").json()["state"]
    r = client.post(f"{API}/auth/kakao/link", json={"code": "code-a", "state": state}, headers=h)
    assert r.status_code == 200, r.text
    assert sorted(i["provider"] for i in r.json()["identities"]) == ["KAKAO", "LOCAL"]
    # 이제 카카오로 로그인하면 같은 계정
    state2 = client.get(f"{API}/auth/kakao/login-url").json()["state"]
    r2 = client.get(f"{API}/auth/kakao/callback?code=code-a&state={state2}")
    assert r2.json()["is_new"] is False and client.get(f"{API}/me", headers={"Authorization": f"Bearer {r2.json()['access_token']}"}).json()["email"] == "mail@example.com"
    # 다른 계정이 같은 카카오를 연결하려 하면 409
    h2 = signup("other@example.com", name="현주엽")
    r3 = client.post(f"{API}/auth/kakao/link", json={"code": "code-a", "state": client.get(f"{API}/auth/kakao/login-url").json()["state"]}, headers=h2)
    assert r3.status_code == 409 and r3.json()["code"] == "IDENTITY_ALREADY_LINKED"


# 검증: 직접 올린 프로필 사진은 카카오 로그인이 덮어쓰지 않는다 (사진이 "혼자 사라지던" 문제)
def test_kakao_login_keeps_uploaded_avatar(client):
    import base64

    png = "data:image/png;base64," + base64.b64encode(base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )).decode()
    state = client.get(f"{API}/auth/kakao/login-url").json()["state"]
    tok = client.get(f"{API}/auth/kakao/callback?code=code-a&state={state}").json()["access_token"]
    h = {"Authorization": f"Bearer {tok}"}
    assert client.get(f"{API}/me", headers=h).json()["profile_image_url"] == "https://k.kakaocdn.net/a.jpg"
    uploaded = client.post(f"{API}/me/avatar", json={"data_url": png}, headers=h).json()["profile_image_url"]
    assert uploaded.startswith("/api/v1/users/")
    # 다시 로그인해도 올린 사진이 그대로 남는다
    state2 = client.get(f"{API}/auth/kakao/login-url").json()["state"]
    tok2 = client.get(f"{API}/auth/kakao/callback?code=code-a&state={state2}").json()["access_token"]
    assert client.get(f"{API}/me", headers={"Authorization": f"Bearer {tok2}"}).json()["profile_image_url"] == uploaded
    # 사진을 지우면 다음 로그인에 카카오 사진을 다시 받아 온다
    client.delete(f"{API}/me/avatar", headers=h)
    state3 = client.get(f"{API}/auth/kakao/login-url").json()["state"]
    tok3 = client.get(f"{API}/auth/kakao/callback?code=code-a&state={state3}").json()["access_token"]
    assert client.get(f"{API}/me", headers={"Authorization": f"Bearer {tok3}"}).json()["profile_image_url"] == "https://k.kakaocdn.net/a.jpg"


# 검증: 카카오로 잘못 만든 빈 계정을 지우면 카카오 연결이 풀려, 이메일 계정에 같은 카카오를 연결할 수 있다 (docs/09 3-2 화면의 "이메일 계정이 있어요")
def test_duplicate_kakao_account_can_be_deleted_then_linked(client, signup):
    h_mail = signup("mail2@example.com", name="이상민")
    state = client.get(f"{API}/auth/kakao/login-url").json()["state"]
    dup = client.get(f"{API}/auth/kakao/callback?code=code-a&state={state}").json()
    assert dup["is_new"] is True
    r = client.post(f"{API}/auth/kakao/link", json={"code": "code-a", "state": client.get(f"{API}/auth/kakao/login-url").json()["state"]}, headers=h_mail)
    assert r.status_code == 409 and "탈퇴" in r.json()["message"]  # 해결 방법을 알려 준다
    assert client.delete(f"{API}/me", headers={"Authorization": f"Bearer {dup['access_token']}"}).status_code == 204
    r = client.post(f"{API}/auth/kakao/link", json={"code": "code-a", "state": client.get(f"{API}/auth/kakao/login-url").json()["state"]}, headers=h_mail)
    assert r.status_code == 200, r.text
    r2 = client.get(f"{API}/auth/kakao/callback?code=code-a&state={client.get(f'{API}/auth/kakao/login-url').json()['state']}")
    assert r2.json()["is_new"] is False


# 검증: 이름 · 닉네임을 바꾸면 이미 들어간 팀의 표시 이름도 바뀐다 (닉네임, 없으면 이름 — docs/09 3-3). 이름은 비울 수 없다
def test_name_change_updates_team_display_name(client, signup):
    m = signup("mgr3@example.com", name="매니저")
    tid = client.post(f"{API}/teams", json={"name": "수요 픽업"}, headers=m).json()["id"]
    state = client.get(f"{API}/auth/kakao/login-url").json()["state"]
    tok = client.get(f"{API}/auth/kakao/callback?code=code-a&state={state}").json()["access_token"]
    h = {"Authorization": f"Bearer {tok}"}
    code = client.get(f"{API}/teams/{tid}", headers=m).json()["team_code"]
    assert client.post(f"{API}/teams/join", json={"team_code": code}, headers=h).status_code == 200

    def shown():
        return {p["display_name"] for p in client.get(f"{API}/teams/{tid}/players", headers=m).json()["items"]}

    assert "허재" in shown()  # 카톡 닉네임
    assert client.patch(f"{API}/me", json={"name": "허재원", "nickname": None}, headers=h).status_code == 200
    assert "허재원" in shown() and "허재" not in shown()
    assert client.patch(f"{API}/me", json={"nickname": "농구대통령"}, headers=h).status_code == 200
    assert "농구대통령" in shown()
    assert client.patch(f"{API}/me", json={"name": None}, headers=h).status_code == 200  # 무시
    assert client.get(f"{API}/me", headers=h).json()["name"] == "허재원"


# 검증: 카카오가 인증한 이메일만 받는다 — 인증 안 된 남의 주소로 계정이 생기지 않게
def test_kakao_email_only_when_verified():
    from app.services.kakao_service import profile_from

    base = {"id": 5, "kakao_account": {"profile": {"nickname": "카"}, "email": "a@x.com"}}
    def with_flags(**f):
        return {**base, "kakao_account": {**base["kakao_account"], **f}}
    assert profile_from(with_flags(is_email_valid=True, is_email_verified=True)).email == "a@x.com"
    assert profile_from(with_flags(is_email_valid=True, is_email_verified=False)).email is None
    assert profile_from(with_flags(is_email_valid=False, is_email_verified=True)).email is None
    assert profile_from(base).email is None  # 표시가 없으면 믿지 않는다
    assert profile_from({"id": 6}).email is None and profile_from({"id": 6}).uid == "6"
