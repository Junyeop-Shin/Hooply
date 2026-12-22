"""계정 보안·관리: 이메일 정규화 · 요청 제한 · 로그아웃(refresh 폐기) · 비밀번호 변경 · 계정 삭제 · 팀 나가기."""

import pytest
from jose import jwt

from app.core import ratelimit
from app.core.config import get_settings
from tests.test_security_review import _limits_on

API = "/api/v1"


def _login(client, email, password="password123"):
    return client.post(f"{API}/auth/login", json={"email": email, "password": password})


def _delete_me(client, headers, password=None):
    """계정 삭제 요청. 비밀번호를 주면 본문에 실어 보낸다 (DELETE 는 client.delete 로 본문을 못 싣는다)."""
    return client.request("DELETE", f"{API}/me", json=None if password is None else {"password": password}, headers=headers)


# 검증: 이메일은 대소문자를 구분하지 않는다 — 다른 표기로 두 계정이 생기지 않고, 어느 표기로도 로그인된다
def test_email_is_case_insensitive(client, signup):
    signup("Case.User@Example.com")
    assert _login(client, "case.user@example.com").status_code == 200
    assert _login(client, "CASE.USER@EXAMPLE.COM").status_code == 200
    r = client.post(f"{API}/auth/signup", json={"email": "case.user@EXAMPLE.com", "password": "password123", "name": "x"})
    assert r.status_code == 409 and r.json()["code"] == "EMAIL_DUPLICATED"
    me = client.get(f"{API}/me", headers=signup("Other@Example.com")).json()
    assert me["email"] == "other@example.com"  # 저장도 소문자


# 검증: 로그인 시도가 분당 상한을 넘으면 429 RATE_LIMITED (IP 기준). 테스트 기본값은 꺼져 있어 여기서만 켠다
def test_login_rate_limit(client, signup):
    signup("victim@example.com")
    get_settings().rate_limit_enabled = True
    ratelimit.reset()
    try:
        codes = [_login(client, "victim@example.com", "wrong-password").status_code for _ in range(ratelimit.LOGIN.limit + 2)]
        assert codes[: ratelimit.LOGIN.limit] == [401] * ratelimit.LOGIN.limit
        assert codes[ratelimit.LOGIN.limit] == 429
        r = _login(client, "victim@example.com")  # 맞는 비밀번호여도 창이 닫히기 전엔 막힌다
        assert r.status_code == 429 and r.json()["code"] == "RATE_LIMITED"
    finally:
        get_settings().rate_limit_enabled = False
        ratelimit.reset()


# 검증: 로그아웃하면 refresh 토큰이 폐기되고, 재발급에 쓴 refresh 토큰은 다시 쓸 수 없다 (회전)
def test_logout_revokes_refresh_and_rotation(client, signup):
    signup("r@example.com")
    pair = _login(client, "r@example.com").json()
    # 회전: 한 번 쓴 refresh 는 폐기
    r = client.post(f"{API}/auth/refresh", json={"refresh_token": pair["refresh_token"]})
    assert r.status_code == 200
    new_pair = r.json()
    assert client.post(f"{API}/auth/refresh", json={"refresh_token": pair["refresh_token"]}).status_code == 401
    # 로그아웃: 그 뒤 재발급 불가, 토큰이 무효해도 204
    assert client.post(f"{API}/auth/logout", json={"refresh_token": new_pair["refresh_token"]}).status_code == 204
    assert client.post(f"{API}/auth/refresh", json={"refresh_token": new_pair["refresh_token"]}).status_code == 401
    assert client.post(f"{API}/auth/logout", json={"refresh_token": "garbage"}).status_code == 204


# 검증: 로그인은 60일 유지된다 — 두 주 넘게 안 들어온 팀원이 링크를 누를 때마다 다시 로그인하지 않게 (docs/10 F-4).
# 재발급한 refresh 도 그때부터 60일이라, 60일 안에 한 번만 열면 계속 유지된다. access 는 그대로 30분
def test_login_stays_for_60_days(client, signup):
    signup("stay@example.com")
    pair = _login(client, "stay@example.com").json()
    refresh = jwt.get_unverified_claims(pair["refresh_token"])
    assert refresh["exp"] - refresh["iat"] == 60 * 24 * 3600
    access = jwt.get_unverified_claims(pair["access_token"])
    assert access["exp"] - access["iat"] == 30 * 60
    rotated = client.post(f"{API}/auth/refresh", json={"refresh_token": pair["refresh_token"]}).json()
    again = jwt.get_unverified_claims(rotated["refresh_token"])
    assert again["exp"] - again["iat"] == 60 * 24 * 3600


# 검증: 비밀번호 변경은 현재 비밀번호가 맞아야 하고, 바꾼 뒤에는 새 비밀번호로만 로그인된다
def test_change_password(client, signup):
    h = signup("p@example.com")
    r = client.post(f"{API}/me/password", json={"current_password": "nope-nope", "new_password": "newpassword1"}, headers=h)
    assert r.status_code == 401 and r.json()["code"] == "INVALID_CREDENTIALS"
    assert client.post(f"{API}/me/password", json={"current_password": "password123", "new_password": "short"}, headers=h).status_code == 400
    other_device = _login(client, "p@example.com").json()  # 다른 기기의 로그인
    r = client.post(f"{API}/me/password", json={"current_password": "password123", "new_password": "newpassword1"}, headers=h)
    assert r.status_code == 200 and {"access_token", "refresh_token", "token_type"} <= set(r.json())
    assert _login(client, "p@example.com", "password123").status_code == 401
    assert _login(client, "p@example.com", "newpassword1").status_code == 200
    # 바꾼 기기는 응답의 새 토큰으로 계속 쓰고, 예전 토큰(이 기기의 옛 access · 다른 기기의 access/refresh)은 모두 막힌다
    assert client.get(f"{API}/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"}).status_code == 200
    assert client.post(f"{API}/auth/refresh", json={"refresh_token": r.json()["refresh_token"]}).status_code == 200
    assert client.get(f"{API}/me", headers=h).status_code == 401
    assert client.get(f"{API}/me", headers={"Authorization": f"Bearer {other_device['access_token']}"}).status_code == 401
    assert client.post(f"{API}/auth/refresh", json={"refresh_token": other_device["refresh_token"]}).status_code == 401


# 검증: 계정 삭제 — 로그인·토큰이 막히고, 개인정보가 지워지고, 팀에서 나가며, 같은 이메일로 다시 가입할 수 있다
def test_delete_account(client, signup):
    owner = signup("owner@example.com", name="팀장")
    tid = client.post(f"{API}/teams", json={"name": "삭제팀"}, headers=owner).json()["id"]
    code = client.get(f"{API}/teams/{tid}", headers=owner).json()["team_code"]
    member = signup("gone@example.com", name="나갈사람")
    assert client.post(f"{API}/teams/join", json={"team_code": code}, headers=member).status_code == 200
    pair = _login(client, "gone@example.com").json()

    assert _delete_me(client, member, "password123").status_code == 204
    assert client.get(f"{API}/me", headers=member).status_code == 401
    assert client.post(f"{API}/auth/refresh", json={"refresh_token": pair["refresh_token"]}).status_code == 401
    assert _login(client, "gone@example.com").status_code == 401
    names = [p["display_name"] for p in client.get(f"{API}/teams/{tid}/players", headers=owner).json()["items"]]
    assert "나갈사람" not in names
    left = client.get(f"{API}/teams/{tid}/players?status=LEFT", headers=owner).json()["items"]
    assert any(p["display_name"] == "탈퇴한 회원" for p in left)  # 기록용 행은 비식별화돼 남는다
    assert client.post(f"{API}/auth/signup", json={"email": "gone@example.com", "password": "password123", "name": "다시"}).status_code == 201

    # 다른 팀원이 있는 팀의 유일한 매니저는 삭제 전에 권한을 넘겨야 한다
    stay = signup("stay@example.com", name="남는사람")
    assert client.post(f"{API}/teams/join", json={"team_code": code}, headers=stay).status_code == 200
    r = _delete_me(client, owner, "password123")
    assert r.status_code == 422 and r.json()["code"] == "CANNOT_DEMOTE_LAST_MANAGER"


# 검증: 비밀번호가 있는 계정은 현재 비밀번호를 다시 넣어야 지울 수 있다 — 잠금이 풀린 휴대폰을 잡은 사람이 지우지 못하게.
# 안 넣거나 틀리면 계정은 그대로다
def test_delete_account_asks_for_the_current_password(client, signup):
    h = signup("keep@example.com")
    r = _delete_me(client, h)
    assert r.status_code == 401 and r.json()["code"] == "INVALID_CREDENTIALS"
    r = _delete_me(client, h, "wrong-pass-1")
    assert r.status_code == 401 and r.json()["code"] == "INVALID_CREDENTIALS"
    assert client.get(f"{API}/me", headers=h).json()["email"] == "keep@example.com"
    assert _delete_me(client, h, "password123").status_code == 204
    assert client.get(f"{API}/me", headers=h).status_code == 401


# 검증: 삭제 화면으로 비밀번호를 알아내지 못하게, 틀린 횟수는 비밀번호 변경과 같은 통에 센다 — 상한에 닿으면 맞는 비밀번호도 잠시 받지 않는다
def test_delete_account_wrong_guesses_share_the_password_change_limit(client, signup):
    h = signup("guess-del@example.com")
    wrong_change = {"current_password": "wrong-pass-1", "new_password": "newpassword1"}
    with _limits_on():
        assert client.post(f"{API}/me/password", json=wrong_change, headers=h).status_code == 401
        for _ in range(ratelimit.PASSWORD_CHANGE_FAIL.limit - 1):
            assert _delete_me(client, h, "wrong-pass-1").status_code == 401
        r = _delete_me(client, h, "password123")
        assert r.status_code == 429 and r.json()["code"] == "RATE_LIMITED"
    assert client.get(f"{API}/me", headers=h).status_code == 200


# 검증: 팀 나가기 — 일반 팀원은 나갈 수 있고, 유일한 매니저는 다른 팀원이 있으면 못 나간다
def test_leave_team(client, signup):
    owner = signup("o2@example.com", name="팀장")
    tid = client.post(f"{API}/teams", json={"name": "나가기팀"}, headers=owner).json()["id"]
    code = client.get(f"{API}/teams/{tid}", headers=owner).json()["team_code"]
    m = signup("m2@example.com", name="팀원")
    client.post(f"{API}/teams/join", json={"team_code": code}, headers=m)

    r = client.post(f"{API}/teams/{tid}:leave", headers=owner)
    assert r.status_code == 422 and r.json()["code"] == "CANNOT_DEMOTE_LAST_MANAGER"
    assert client.post(f"{API}/teams/{tid}:leave", headers=m).status_code == 204
    assert client.get(f"{API}/teams/{tid}", headers=m).status_code == 403  # 더는 팀원이 아니다
    assert all(t["team_id"] != tid for t in client.get(f"{API}/me/teams", headers=m).json()["items"])
    # 마지막 사람(매니저)은 나갈 수 있고, 팀 코드로 다시 들어오면 복원된다
    assert client.post(f"{API}/teams/{tid}:leave", headers=owner).status_code == 204
    assert client.post(f"{API}/teams/join", json={"team_code": code}, headers=m).status_code == 200


@pytest.fixture(autouse=True)
def _limits_off():
    ratelimit.reset()
    yield
    ratelimit.reset()
