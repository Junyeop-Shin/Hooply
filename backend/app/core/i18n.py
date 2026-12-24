"""응답 문구의 언어 — 한국어(기본) · 영어.

화면이 그대로 보여 주는 서버 문구(오류 `message` · 안내 · 설명)를 요청한 사람의 언어로 고른다. 언어는 화면이 요청마다
`Accept-Language: en` 으로 알린다 — 정확히 `en` 일 때만 영어다. 브라우저가 스스로 붙이는 값(`en-US,en;q=0.9` 처럼 목록인 것)은
한국어로 본다: 앱에서 영어를 고르지 않은 사람에게, 기기 언어가 영어라는 이유로 서버 문구만 영어로 나가지 않게.

문구는 쓰는 자리에 두 말을 나란히 적는다 (화면의 `L()` 과 같은 방식).

- `L("한국어", "English")` — **요청을 처리하는 중**에 부른다. 지금 요청의 언어로 바로 고른 `str` 을 돌려준다.
  f-string 도 그대로: `L(f"{n}명이 필요해요.", f"You need {n} players.")`.
- `T("한국어", "English")` — **모듈이 불릴 때** 한 번 만들어 두는 문구(오류 클래스의 기본 문구, 파일 맨 위의 표)에 쓴다.
  그때는 아직 요청이 없어 언어를 모르므로 두 말을 다 들고 있다가, 내보낼 때 `pick()` 이 고른다.
  `T` 는 `str`(한국어)이기도 해서, 영어를 모르는 기존 코드 · 테스트는 한국어 문자열로 그대로 쓴다.
- 저장하는 문장(배정 설명 · 이력 사유 …)은 쓴 사람의 언어로 저장된다 — 읽는 사람의 언어로 바꾸지 않는다.
"""

from __future__ import annotations

from contextvars import ContextVar
from typing import Self

from starlette.types import ASGIApp, Receive, Scope, Send

LANGS = ("ko", "en")
DEFAULT_LANG = "ko"

_lang: ContextVar[str] = ContextVar("hooply_lang", default=DEFAULT_LANG)


def current() -> str:
    """지금 요청의 언어. 요청 밖(스크립트 · 타이머)에서는 한국어."""
    return _lang.get()


def is_en() -> bool:
    return _lang.get() == "en"


def L(ko: str, en: str) -> str:
    """지금 요청의 언어로 고른 문구."""
    return en if _lang.get() == "en" else ko


class T(str):
    """두 말을 든 문구. 값 자체는 한국어 문자열이고, 영어는 `.en` 에 든다. 내보낼 때 `pick()` 으로 고른다."""

    __slots__ = ("en",)
    en: str

    def __new__(cls, ko: str, en: str) -> Self:
        obj = super().__new__(cls, ko)
        obj.en = en
        return obj


def pick(text: str) -> str:
    """내보낼 문구를 지금 요청의 언어로. `T` 가 아니면(이미 고른 문구 · 영어가 없는 문구) 그대로."""
    if isinstance(text, T):
        return text.en if _lang.get() == "en" else str(text)
    return text


def count(n: int, one: str, many: str | None = None) -> str:
    """영어의 단수 · 복수: count(1, "quarter") → "1 quarter", count(3, "quarter") → "3 quarters", count(2, "person", "people")."""
    return f"{n} {one if n == 1 else (many or one + 's')}"


def people(n: int) -> str:
    """ "3 people" · "1 person" — 한국어의 "N명" 자리."""
    return count(n, "person", "people")


def parse_accept_language(header: str | None) -> str:
    """요청 머리말에서 언어를 읽는다 — 앱이 보내는 `en` 한 단어일 때만 영어 (모듈 설명 참고)."""
    return "en" if header is not None and header.strip().lower() == "en" else DEFAULT_LANG


class use_lang:
    """요청 밖에서 언어를 정해 문구를 만들 때 (받는 사람의 언어로 보내는 메일, 테스트): `with use_lang("en"): ...`"""

    def __init__(self, lang: str | None):
        self.lang = lang if lang in LANGS else DEFAULT_LANG

    def __enter__(self) -> None:
        self._token = _lang.set(self.lang)

    def __exit__(self, *exc) -> None:
        _lang.reset(self._token)


class LocaleMiddleware:
    """요청마다 `Accept-Language` 를 읽어 그 요청을 처리하는 동안의 언어로 둔다.

    순수 ASGI 미들웨어다 — 같은 태스크 안에서 값을 두므로 라우터 · 의존성 · 오류 처리기가 모두 같은 언어를 본다.
    동기 엔드포인트는 스레드 풀에서 돌지만, 넘어갈 때 지금의 컨텍스트가 복사되어 그대로 보인다.
    """

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        header = next((v.decode("latin-1") for k, v in scope.get("headers", []) if k == b"accept-language"), None)
        token = _lang.set(parse_accept_language(header))
        try:
            await self.app(scope, receive, send)
        finally:
            _lang.reset(token)
