"""메일 발송 — 비밀번호 재설정 링크 등. Resend HTTP API 를 쓰고, 키가 없으면(로컬·테스트) 서버 로그에만 남긴다.

설정: RESEND_API_KEY (없으면 로그 모드), MAIL_FROM (예: "HOOPLY <noreply@example.com>"; Resend 는 인증된 도메인 또는
onboarding@resend.dev 만 허용). 실패해도 예외를 밖으로 내지 않는다 — 비밀번호 찾기 응답은 항상 202 여야 하기 때문 (7.4절).
"""

from __future__ import annotations

from html import escape

import httpx

from app.core.config import get_settings
from app.core.i18n import L, use_lang

RESEND_URL = "https://api.resend.com/emails"


def send(to: str, subject: str, text: str, html: str | None = None) -> bool:
    """메일 1통. 반환값은 발송 성공 여부 (로그 모드는 True). 테스트는 이 함수를 monkeypatch 한다."""
    s = get_settings()
    if not s.resend_api_key:
        print(f"[mail:dev] to={to} subject={subject}\n{text}")
        return True
    try:
        r = httpx.post(
            RESEND_URL, timeout=10,
            headers={"Authorization": f"Bearer {s.resend_api_key}"},
            # HTML 본문을 따로 받지 않았으면 글자 본문을 감싸 보낸다. 오류 알림에는 사용자가 넣은 글자(DB 오류 문구 속 이름 등)가
            # 섞일 수 있어, 태그 · 링크로 살아나지 않게 바꿔서 싣는다
            json={"from": s.mail_from, "to": [to], "subject": subject, "text": text, "html": html or f"<pre>{escape(text)}</pre>"},
        )
        if r.status_code >= 300:
            print(f"[mail] 발송 실패 {r.status_code}: {r.text[:200]}")
            return False
        return True
    except httpx.HTTPError as e:  # 네트워크 오류도 삼킨다
        print(f"[mail] 발송 오류: {e}")
        return False


def send_password_reset(to: str, link: str) -> bool:
    """재설정 메일 본문을 지금 언어로 만들어 보낸다. 받는 사람의 언어로 보내려면 `send_password_reset_for` 로 부른다."""
    text = L(
        (
            "HOOPLY 비밀번호 재설정 링크예요. 30분 안에 아래 링크를 열어 새 비밀번호를 정해 주세요.\n\n"
            f"{link}\n\n"
            "본인이 요청하지 않았다면 이 메일은 무시해도 돼요. 비밀번호는 바뀌지 않아요."
        ),
        (
            "Here is your HOOPLY password reset link. Open the link below within 30 minutes to set a new password.\n\n"
            f"{link}\n\n"
            "If you didn't request this, you can ignore this email. Your password won't change."
        ),
    )
    html = L(
        (
            "<p>HOOPLY 비밀번호 재설정 링크예요. <b>30분 안에</b> 아래 버튼을 눌러 새 비밀번호를 정해 주세요.</p>"
            f'<p><a href="{link}" style="display:inline-block;padding:12px 20px;background:#f26b1d;color:#fff;border-radius:10px;text-decoration:none;font-weight:700">비밀번호 재설정</a></p>'
            f'<p style="color:#666;font-size:12px">버튼이 안 눌리면 이 주소를 여세요: {link}<br>본인이 요청하지 않았다면 무시해도 돼요.</p>'
        ),
        (
            "<p>Here is your HOOPLY password reset link. Tap the button below <b>within 30 minutes</b> to set a new password.</p>"
            f'<p><a href="{link}" style="display:inline-block;padding:12px 20px;background:#f26b1d;color:#fff;border-radius:10px;text-decoration:none;font-weight:700">Reset password</a></p>'
            f'<p style="color:#666;font-size:12px">If the button doesn\'t work, open this address: {link}<br>If you didn\'t request this, you can ignore this email.</p>'
        ),
    )
    return send(to, L("[HOOPLY] 비밀번호 재설정", "[HOOPLY] Reset password"), text, html)


def send_password_reset_for(to: str, link: str, locale: str | None) -> bool:
    """받는 사람의 언어(`users.locale`)로 재설정 메일을 보낸다 — 요청을 보낸 화면의 언어가 아니다.

    비밀번호 찾기는 로그인 전에 누르므로 그 기기의 화면 언어가 계정의 언어와 다를 수 있다 (남이 대신 누를 수도 있다).
    라우터가 응답을 보낸 뒤 BackgroundTasks 로 부른다. 본문은 `send_password_reset` 이 만든다.
    """
    with use_lang(locale):
        return send_password_reset(to, link)
