"""운영 알림 — 처리되지 않은 오류(500)가 나면 운영자에게 메일로 알린다.

서버의 500 은 Render 로그에만 남아서, 누가 "안 돼요" 라고 말해 주기 전에는 알 길이 없었다. `ALERT_EMAIL` 을 넣어 두면
`core/errors.py` 의 마지막 예외 핸들러가 `notify()` 를 불러 메일을 보낸다 (발송은 비밀번호 재설정과 같은 Resend).

메일함이 넘치지 않게
  - **같은 오류**(예외 종류 + 메서드 + 숫자를 `{id}` 로 바꾼 경로)는 30분에 한 통
  - 서로 다른 오류를 다 합쳐 한 시간에 10통
까지만 보낸다. 카운터는 메모리 안에 있다 — 서버가 한 대라는 전제이며(core/ratelimit.py 와 같다), 재시작하면 비워진다.

메일에 담는 것: 시각, 메서드와 경로, 예외 종류와 문구(300자까지), 오류가 난 코드 위치 몇 줄.
담지 않는 것: 요청 본문 · 쿼리 문자열 · 헤더 · 지역 변수 — 비밀번호나 개인정보가 메일로 나가지 않게.
"""

from __future__ import annotations

import logging
import re
import threading
import time
import traceback
from collections import deque
from collections.abc import Callable
from datetime import datetime
from zoneinfo import ZoneInfo

from app.core.config import get_settings

SAME_ERROR_SECONDS = 30 * 60
MAX_PER_HOUR = 10
MESSAGE_LIMIT = 300  # 예외 문구는 여기까지만 — SQL 오류 문구에는 값이 섞여 나올 수 있다
TRACE_FRAMES = 6  # 오류가 난 자리에서 가까운 순으로 이만큼의 줄만

_lock = threading.Lock()
_last_sent: dict[str, float] = {}  # 오류 키 → 마지막으로 알린 시각
_recent: deque[float] = deque()  # 최근 한 시간에 보낸 시각들
_log = logging.getLogger("hooply")


def reset() -> None:
    """테스트용 — 카운터를 비운다."""
    with _lock:
        _last_sent.clear()
        _recent.clear()


def _spawn(fn: Callable[[], None]) -> None:
    """메일 발송은 요청을 붙잡지 않게 따로 스레드에서. (테스트가 이 함수를 바꿔 그 자리에서 실행한다)"""
    threading.Thread(target=fn, name="error-alert", daemon=True).start()


def _route(path: str) -> str:
    """`/api/v1/events/285/quarters` → `/api/v1/events/{id}/quarters`. 일정 · 선수마다 다른 오류로 세지 않게."""
    return re.sub(r"/\d+", "/{id}", path)


def _allow(key: str, now: float) -> bool:
    with _lock:
        while _recent and now - _recent[0] > 3600:
            _recent.popleft()
        for k in [k for k, t in _last_sent.items() if now - t > SAME_ERROR_SECONDS]:
            del _last_sent[k]
        if key in _last_sent or len(_recent) >= MAX_PER_HOUR:
            return False
        _last_sent[key] = now
        _recent.append(now)
        return True


def _where(exc: BaseException) -> str:
    """오류가 난 코드 위치 (파일 · 줄 · 함수 · 그 줄). 지역 변수 값은 넣지 않는다."""
    frames = traceback.extract_tb(exc.__traceback__)[-TRACE_FRAMES:]
    return "\n".join(f"  {f.filename}:{f.lineno} in {f.name}\n    {f.line or ''}" for f in frames)


def notify(method: str, path: str, exc: BaseException) -> None:
    """처리되지 않은 오류 하나를 알린다. 주소가 설정돼 있지 않거나 상한을 넘었으면 아무것도 하지 않는다. 예외를 던지지 않는다."""
    try:
        s = get_settings()
        to = s.alert_email.strip()
        if not to:
            return
        kind, route = type(exc).__name__, _route(path)
        if not _allow(f"{kind}:{method}:{route}", time.monotonic()):
            return
        when = datetime.now(ZoneInfo(s.timezone)).strftime("%Y-%m-%d %H:%M:%S")
        subject = f"[HOOPLY] 서버 오류 {kind} — {method} {route}"  # i18n-ok — 운영자에게 보내는 알림 메일 (한국어 그대로)
        text = "\n".join(
            [
                f"{when} ({s.timezone})",
                f"{method} {path}",
                "",
                f"{kind}: {str(exc)[:MESSAGE_LIMIT]}",
                "",
                _where(exc) or "  (오류가 난 자리 정보 없음)",  # i18n-ok — 운영자 알림 메일
                "",
                f"같은 오류는 {SAME_ERROR_SECONDS // 60}분에 한 번, 모두 합쳐 한 시간에 {MAX_PER_HOUR}통까지만 보냅니다. 전체 기록은 서버 로그에 있습니다.",  # i18n-ok — 운영자 알림 메일
            ]
        )
        _spawn(lambda: _send(to, subject, text))
    except Exception:  # noqa: BLE001 — 알림이 오류를 더 키우면 안 된다
        _log.exception("오류 알림을 준비하지 못했어요")


def _send(to: str, subject: str, text: str) -> None:
    from app.services import mail_service

    try:
        mail_service.send(to, subject, text)
    except Exception:  # noqa: BLE001
        _log.exception("오류 알림 메일을 보내지 못했어요")
