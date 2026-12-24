"""응답 문구의 언어 (core/i18n) — 화면이 `Accept-Language: en` 을 보내면 서버 문구가 영어로, 아니면 한국어로 나간다."""

import re

from app.core import errors, i18n
from app.core.i18n import L, T, pick, use_lang
from app.services import mail_service

_HANGUL = re.compile("[가-힣]")

API = "/api/v1"


# 검증: 앱이 보내는 `en` 한 단어일 때만 영어다 — 브라우저가 스스로 붙이는 목록(en-US,en;q=0.9)은 한국어로 본다
def test_only_the_exact_app_value_selects_english():
    assert i18n.parse_accept_language("en") == "en"
    assert i18n.parse_accept_language(" EN ") == "en"
    for header in (None, "", "ko", "en-US,en;q=0.9,ko;q=0.8", "en-US", "fr"):
        assert i18n.parse_accept_language(header) == "ko"


# 검증: L 은 지금 언어로 바로 고르고, T 는 한국어 문자열이면서 내보낼 때 고른다. 요청 밖에서는 한국어
def test_l_and_t_follow_the_current_language():
    text = T("참석", "Going")
    assert text == "참석" and text.en == "Going"  # 기존 코드 · 테스트에는 한국어 문자열 그대로
    assert L("참석", "Going") == "참석" and pick(text) == "참석"
    with use_lang("en"):
        assert L("참석", "Going") == "Going" and pick(text) == "Going"
        assert pick("이미 고른 문구") == "이미 고른 문구"
    with use_lang("xx"):  # 모르는 언어는 한국어
        assert L("참석", "Going") == "참석"
    assert i18n.current() == "ko"


# 검증: 같은 오류라도 요청의 언어에 따라 문구가 다르게 나간다. 코드는 같다
def test_error_message_follows_the_request_language(client):
    ko = client.get(f"{API}/me")
    en = client.get(f"{API}/me", headers={"Accept-Language": "en"})
    browser = client.get(f"{API}/me", headers={"Accept-Language": "en-US,en;q=0.9"})
    assert ko.status_code == en.status_code == 401
    assert ko.json()["code"] == en.json()["code"] == "TOKEN_EXPIRED"
    assert ko.json()["message"] == "로그인해 주세요."
    assert en.json()["message"] == "Please log in."
    assert browser.json()["message"] == ko.json()["message"]
    # 기본 문구(T)도 같은 길로 고른다 — 깨진 토큰은 오류 클래스의 기본 문구가 나간다
    bad = {"Authorization": "Bearer not-a-token"}
    assert client.get(f"{API}/me", headers=bad).json()["message"] == "로그인이 풀렸어요. 다시 로그인해 주세요."
    assert (
        client.get(f"{API}/me", headers={**bad, "Accept-Language": "en"}).json()["message"]
        == "You've been logged out. Please log in again."
    )


# 검증: 형식 오류(400)의 문구도 언어를 따른다
def test_validation_message_follows_the_request_language(client):
    body = {"email": "not-an-email", "password": "x", "name": ""}
    assert client.post(f"{API}/auth/signup", json=body).json()["message"] == "입력한 내용을 다시 확인해 주세요."
    en = client.post(f"{API}/auth/signup", json=body, headers={"Accept-Language": "en"})
    assert en.status_code == 400 and en.json()["message"] == "Please check what you entered."


# 검증: 한 요청의 언어가 다음 요청으로 새지 않는다
def test_language_does_not_leak_between_requests(client):
    client.get(f"{API}/me", headers={"Accept-Language": "en"})
    assert client.get(f"{API}/me").json()["message"] == "로그인해 주세요."


# 검증: 계정의 언어는 기본이 한국어이고, PATCH /me 로 바꾸면 GET /me 에 남는다. ko · en 이 아니면 400
def test_account_language_is_saved(client, signup):
    headers = signup("lang@example.com", name="언어")
    assert client.get(f"{API}/me", headers=headers).json()["locale"] == "ko"
    changed = client.patch(f"{API}/me", headers=headers, json={"locale": "en"})
    assert changed.status_code == 200 and changed.json()["locale"] == "en"
    assert client.get(f"{API}/me", headers=headers).json()["locale"] == "en"
    # 다른 칸만 고치면 언어는 그대로다
    assert client.patch(f"{API}/me", headers=headers, json={"nickname": "Lang"}).json()["locale"] == "en"
    assert client.patch(f"{API}/me", headers=headers, json={"locale": None}).json()["locale"] == "en"
    bad = client.patch(f"{API}/me", headers=headers, json={"locale": "jp"})
    assert bad.status_code == 400 and bad.json()["code"] == "VALIDATION_ERROR"


# 검증: 영어의 단수 · 복수 도우미
def test_english_plural_helpers():
    assert (i18n.count(1, "quarter"), i18n.count(3, "quarter"), i18n.count(0, "quarter")) == ("1 quarter", "3 quarters", "0 quarters")
    assert (i18n.people(1), i18n.people(2)) == ("1 person", "2 people")


# 검증: 모든 오류 코드의 기본 문구에 영어 짝이 있고, 영어 자리에 한글이 섞이지 않았다
def test_every_error_default_has_an_english_partner():
    classes = [c for c in vars(errors).values() if isinstance(c, type) and issubclass(c, errors.AppError)]
    assert len(classes) > 30
    for cls in classes:
        assert isinstance(cls.message, T), cls.code
        assert cls.message.en and not _HANGUL.search(cls.message.en), cls.code
    assert isinstance(errors.RETRY_MESSAGE, T) and errors.RETRY_MESSAGE.en


# 검증: 서비스 · 라우터가 던지는 도메인 오류도 영어로 나간다 — 기본 문구(T)도, 그 자리에서 바꿔 넣은 문구(L)도
def test_domain_errors_are_english_for_english_requests(client, signup):
    headers = signup("domain@example.com", name="도메인")
    wrong = {"email": "domain@example.com", "password": "wrong-password"}
    assert client.post(f"{API}/auth/login", json=wrong).json()["message"] == "이메일 또는 비밀번호가 올바르지 않아요."
    en = client.post(f"{API}/auth/login", json=wrong, headers={"Accept-Language": "en"})
    assert en.status_code == 401 and en.json()["message"] == "The email or password is incorrect."
    # 바꿔 넣은 문구 — 소속이 아닌 팀을 기본 팀으로
    body = {"primary_team_id": 999999}
    assert client.patch(f"{API}/me", headers=headers, json=body).json()["message"] == "내가 속한 팀만 기본 팀으로 정할 수 있어요."
    en = client.patch(f"{API}/me", headers={**headers, "Accept-Language": "en"}, json=body)
    assert en.json()["code"] == "PLAYER_NOT_IN_TEAM"
    assert en.json()["message"] == "You can only set a team you're in as your default team."


# 검증: 비밀번호 재설정 메일은 누른 화면의 언어가 아니라 받는 사람(계정)의 언어로 간다
def test_reset_mail_uses_the_account_language(client, signup, monkeypatch):
    sent = []
    monkeypatch.setattr(mail_service, "send", lambda to, subject, text, html=None: (sent.append((to, subject, text)) or True))
    en_user = signup("en-user@example.com", name="영어")
    assert client.patch(f"{API}/me", headers=en_user, json={"locale": "en"}).status_code == 200
    signup("ko-user@example.com", name="한국어")
    # 한국어 화면에서 눌러도 영어 계정에는 영어로, 영어 화면에서 눌러도 한국어 계정에는 한국어로
    assert client.post(f"{API}/auth/password/forgot", json={"email": "en-user@example.com"}).status_code == 202
    forgot = client.post(f"{API}/auth/password/forgot", json={"email": "ko-user@example.com"}, headers={"Accept-Language": "en"})
    assert forgot.status_code == 202
    mails = {to: (subject, text) for to, subject, text in sent}
    assert mails["en-user@example.com"][0] == "[HOOPLY] Reset password"
    assert "password reset link" in mails["en-user@example.com"][1] and not _HANGUL.search(mails["en-user@example.com"][1])
    assert mails["ko-user@example.com"][0] == "[HOOPLY] 비밀번호 재설정" and "재설정 링크" in mails["ko-user@example.com"][1]
    # 메일을 보낸 뒤에도 요청 밖의 언어는 한국어로 돌아와 있다
    assert i18n.current() == "ko"
