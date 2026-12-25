"""API 응답을 중간 서버(CDN)와 브라우저가 저장해 두지 않게 한다.

화면(Vercel)이 읽기 요청을 서버로 넘겨 주므로(`frontend/vercel.json` 의 `/api/v1/...` 규칙) 응답이 Vercel 의 CDN 을 지난다.
로그인한 사람마다 다른 응답이 저장돼 남에게 나가는 일이 없도록, 저장 규칙을 스스로 정하지 않은 응답에는 `no-store` 를 붙인다.
프로필 사진처럼 `Cache-Control` 을 직접 정한 응답은 그대로 둔다.
"""

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send


class NoStoreMiddleware:
    """`prefix` 아래 응답에 `Cache-Control` 이 없으면 `no-store` 를 붙이는 순수 ASGI 미들웨어."""

    def __init__(self, app: ASGIApp, prefix: str):
        self.app = app
        self.prefix = prefix

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not scope.get("path", "").startswith(self.prefix):
            await self.app(scope, receive, send)
            return

        async def send_with_header(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                if "cache-control" not in headers:
                    headers["Cache-Control"] = "no-store"
            await send(message)

        await self.app(scope, receive, send_with_header)
