"""앱 설정 — 환경 변수를 읽어 `Settings` 객체 하나로 모은다.

11.2절 기술 스택의 pydantic-settings를 사용한다. 각 값은 다음 우선순위로 결정된다.

  1. 프로세스 환경 변수            (예: `JWT_SECRET_KEY=...`, 필드명을 대문자로)
  2. backend/.env 파일             (같은 이름. 대소문자 구분 없음)
  3. 아래 클래스에 적힌 기본값     (로컬 개발 편의용. 운영에서는 반드시 덮어쓴다)

`.env`에 우리가 모르는 키가 있어도 무시한다(`extra="ignore"`). 그래서 프론트용 변수를
같은 파일에 두어도 백엔드가 깨지지 않는다.

관련 설계서 절: 7.1절(Base URL·토큰 수명), 11.3절(컨테이너·DB), 11.5절(카카오 로그인),
13.2절 1항(첫 2회 모임 데이터 미반영).
"""

import hashlib
import hmac
import os
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from zoneinfo import ZoneInfo

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# 기본 서명 키. 로컬 · 테스트에서만 쓸 수 있다 (운영 같은 환경이면 시작을 거부한다 — Settings._refuse_default_secret)
DEFAULT_JWT_SECRET = "change-me"

# 연말 리캡이 팀원에게 열리는 기본 시각 — 2026-12-27 00:00 (Asia/Seoul). 처음엔 19:00 이었는데 그날 바로 열기로 했다. 한국은 서머타임이 없어 UTC+9 고정 오프셋으로 적는다
# (시간대 DB 를 읽지 않으므로 이 모듈을 불러오는 것만으로는 실패할 일이 없다)
DEFAULT_RECAP_OPEN_AT = datetime(2026, 12, 27, 0, 0, tzinfo=timezone(timedelta(hours=9)))


class Settings(BaseSettings):
    """런타임 설정. 코드에서 직접 만들지 말고 `get_settings()`로 받는다."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # --- 앱 식별 ---
    # Swagger UI(/docs) 상단 제목으로 쓰인다 (app/main.py `FastAPI(title=...)`).
    # 서비스명이 확정되면(13.1절 Q1) 여기만 바꾸면 된다.
    app_name: str = "HOOPLY — 농구 동호회 팀 매칭 서비스"  # i18n-ok — API 문서(Swagger) 제목
    # 모든 라우터 앞에 붙는 경로 (7.1절 Base URL). /health 는 이 prefix 밖에 있다.
    api_prefix: str = "/api/v1"

    # --- 데이터베이스 ---
    # SQLAlchemy 접속 URL. app/db/session.py 의 engine 이 이 값으로 만들어진다.
    # 형식: postgresql+psycopg://<user>:<password>@<host>:<port>/<db>
    # 기본값은 docker-compose 의 db 컨테이너(11.3절) 기준. 운영에서는 DATABASE_URL 로 덮어쓴다.
    database_url: str = "postgresql+psycopg://hoops:hoops@localhost:5432/hoops"

    # --- JWT (7.1절 · security.py) ---
    # 토큰 서명 키. 이 값이 새면 누구나 토큰을 위조할 수 있으므로 운영에서는 반드시
    # 길고 무작위한 값으로 교체한다. 바꾸면 기존에 발급된 토큰은 전부 무효가 된다.
    jwt_secret_key: str = DEFAULT_JWT_SECRET
    # 서명 알고리즘. HS256 = 대칭키(HMAC). 서버 한 대가 발급·검증을 모두 하므로 충분하다.
    jwt_algorithm: str = "HS256"
    # access 토큰 수명(분). API 호출마다 Authorization 헤더로 보내는 짧은 토큰.
    jwt_access_minutes: int = 30  # 7.1절: access 30분
    # refresh 토큰 수명(일). access 가 만료되면 POST /auth/refresh 로 재발급받을 때 쓴다.
    jwt_refresh_days: int = 60  # 7.1절: refresh 60일 — 60일 안에 한 번만 열면 로그인이 이어진다 (docs/10 F-4)

    # --- 카카오 로그인 (11.5절) ---
    # 카카오 디벨로퍼스 콘솔의 [앱 키] → REST API 키. 인가 URL의 client_id 로 들어간다.
    kakao_client_id: str = ""
    # [카카오 로그인] → [보안] 에서 발급하는 Client Secret. 토큰 교환 시 함께 보낸다 (선택 설정).
    kakao_client_secret: str = ""
    # 콘솔에 등록한 Redirect URI 와 글자 단위로 같아야 한다.
    # 개발 중에는 localhost 주소를 등록해 테스트한다. 비어 있으면 카카오 경로는 동작하지 않는다.
    kakao_redirect_uri: str = ""

    # --- CORS ---
    # 브라우저에서 API 를 호출할 수 있는 프론트 주소 목록 (app/main.py CORSMiddleware).
    # 기본값은 Vite 개발 서버. 배포 시 Vercel 도메인을 추가한다.
    # 환경 변수로 줄 때는 JSON 배열 문자열: CORS_ORIGINS='["https://example.com"]'
    cors_origins: list[str] = ["http://localhost:5173"]
    # 사용자에게 보여줄 프론트 주소 — 피어 투표 독려 메시지의 survey_link 등 (피어 투표 설계)
    frontend_base_url: str = "http://localhost:5173"
    # --- 메일 (비밀번호 재설정) --- 키가 없으면 링크를 서버 로그에만 찍는다 (로컬·테스트)
    resend_api_key: str = ""
    mail_from: str = "HOOPLY <onboarding@resend.dev>"
    password_reset_minutes: int = 30
    # 처리되지 않은 오류(500)가 나면 이 주소로 메일을 보낸다 (services/alert_service.py — 같은 오류는 30분에 한 통).
    # 비우면 보내지 않는다. 발송은 위 Resend 설정을 쓴다 (onboarding@resend.dev 발신은 Resend 계정 주인의 주소로만 간다)
    alert_email: str = ""
    # 일정의 날짜·시간(event_date, end_time)은 이 시간대의 벽시계 값이다. 컨테이너 로컬(UTC)이 아니라 이걸로 해석한다
    timezone: str = "Asia/Seoul"
    # 팀 생성 후 관리자 승인이 있어야 활성화되는지. 테스트에서는 끈다 (conftest)
    team_approval_required: bool = True
    # --- 배포 ---
    docs_enabled: bool = True  # 운영에서는 False 로 두면 /docs, /openapi.json 이 닫힌다
    rate_limit_enabled: bool = True  # 로그인·가입·비밀번호 경로 요청 제한 (core/ratelimit.py). 테스트에서는 끈다
    admin_cookie_secure: bool = False  # HTTPS 배포에서는 True (SQLAdmin 세션 쿠키 https_only + same_site=lax)
    # 관리자 콘솔(/admin) 세션 쿠키 서명 키. 비우면 JWT_SECRET_KEY 에서 갈라낸 키를 쓴다 (admin_session_secret) —
    # 로그인 토큰과 같은 키를 쓰지 않아, 한쪽 키가 새도 다른 쪽을 위조할 수 없다
    admin_session_key: str = ""
    # 접속 IP 를 담아 주는 프록시 헤더 (요청 제한의 IP 키, core/ratelimit.client_ip). 운영 같은 환경(is_production_like)에서만 믿는다 —
    # 프록시 없이 바로 받는 곳에서는 누구나 적어 보낼 수 있기 때문. Cloudflare 는 cf-connecting-ip, 엔터프라이즈는 true-client-ip.
    # 비우면 어디서든 X-Forwarded-For 의 마지막 값 → 소켓 주소 순으로 본다
    trusted_proxy_header: str = "cf-connecting-ip"
    # 배포 환경 이름. "production" 이면 운영으로 본다. 비워 둬도 Render(환경 변수 RENDER) · HTTPS 쿠키 · /docs 닫힘이면 운영으로 본다
    app_env: str = ""

    # --- AI 설명 (docs/07 D1·D2) --- LangChain 으로 부른다. 키가 없거나 꺼져 있으면 모든 AI 카드가 규칙 문장(폴백)을 보여 준다
    llm_enabled: bool = True
    # init_chat_model 형식 "<공급자>:<모델명>". 다른 모델로 바꿀 때는 이 값·LLM_API_KEY·공급자 패키지(langchain-openai 등)만 바꾼다
    # 기본값은 특정 버전이 아니라 Google 이 최신 모델로 유지하는 별칭 — 버전 모델(gemini-2.5-flash 등)은 은퇴하면 404 가 난다.
    # 설명 문장에는 가벼운 Flash-Lite 로 충분하고 빠르다. 최신 Flash 는 무료 등급에서 과부하(503)·시간 초과(504)가 잦았다
    llm_model: str = "google_genai:gemini-flash-lite-latest"
    # 기본 모델이 일시적으로 실패(503·429·500)하면 두 번째 시도는 이 모델로. 비우면 같은 모델로 한 번 더
    llm_fallback_model: str = "google_genai:gemini-flash-latest"
    llm_api_key: str = ""  # 서버 전용. 비우면 공급자 기본 환경 변수(GOOGLE_API_KEY 등)를 본다
    # 넘으면 폴백 (FR-50). 명세는 8초였지만 Gemini 는 10초 미만 마감을 거절하고(400), 최신 Flash 는 답 전에 생각하는 시간이 있어 15초로
    llm_timeout_seconds: float = 15.0
    # 사용자당 분당 실제 호출 횟수 (캐시 적중은 세지 않는다). 설명이 화면에 바로 뜨고 배정안 3개를 오가므로 5에서 10으로
    llm_rate_per_minute: int = 10
    # 팀마다 하루(최근 24시간) 실제 호출 횟수. 내용을 조금씩 바꿔 가며 종일 불러 사용량을 태우는 것을 막는다 — 넘으면 오류가 아니라
    # 규칙 문장이 나온다. 모임 한 번에 배정 설명 3안 · 팀원 메시지 · 전술 설명을 다 받아도 스무 번 안쪽이라 평소에는 닿지 않는다
    llm_daily_per_team: int = 100

    # --- 실력 지표 ---
    # 13.2절 1항: 첫 2회 모임 데이터는 실력 지표에 미반영
    # 팀 생성 직후의 노이즈가 설문 사전값을 망치지 않도록, 팀의 처음 N회 모임(events)은
    # 쿼터 기록만 저장하고 잔차 갱신(9.2절)에는 넣지 않는다. 잊지 않도록 상수로 뽑아둔 것.
    rating_warmup_events: int = 2

    # 월간 코트 마진 랭킹에 오르려면 그 달 팀이 뛴 전체 쿼터의 이 비율 이상 출전해야 한다 (기록 탭).
    # 절대 횟수 대신 비율로 두어 한 달에 2회 모인 달과 5회 모인 달의 기준이 자동으로 달라진다.
    margin_rank_min_share: float = 0.30

    # --- 연말 리캡 (GET /teams/{id}/recap, services/recap_service.py) ---
    # 집계하는 해. 그 해 1월 1일부터 오늘(늦어도 12월 31일)까지의 일정 · 쿼터를 부를 때마다 다시 센다 — 저장해 두는 집계가 없다
    recap_year: int = 2026
    # 팀원에게 열리는 시각. 그 전에는 매니저만 미리 본다. 환경 변수로 줄 때는 시간대를 붙인 ISO 형식으로
    # (RECAP_OPEN_AT=2026-12-27T00:00:00+09:00). 시간대 없이 적으면 위 `timezone`(Asia/Seoul)의 벽시계로 읽는다 (_recap_open_at_aware).
    # 리캡(홈 띠 · 팀 화면 기록 탭의 "다시 보기" 줄 · 리캡 화면)은 이듬해(recap_year + 1) 1월 3일 23:59:59 에 닫는다 — 따로 설정하지 않고
    # 계산한다 (recap_service.banner_end). 닫아도 코드는 그대로다: 이듬해에 RECAP_YEAR · RECAP_OPEN_AT 만 바꾸면 다시 열린다
    recap_open_at: datetime = DEFAULT_RECAP_OPEN_AT

    @property
    def is_production_like(self) -> bool:
        """운영처럼 다뤄야 하는 환경인가. Render 는 모든 서비스에 RENDER=true 를 넣는다. 로컬 · CI 는 기본값이라 False."""
        return (
            self.app_env.strip().lower() in ("production", "prod")
            or bool(os.environ.get("RENDER"))
            or self.admin_cookie_secure
            or not self.docs_enabled
        )

    @property
    def admin_session_secret(self) -> str:
        """관리자 콘솔 세션 쿠키 서명 키. `ADMIN_SESSION_KEY` 가 있으면 그 값, 없으면 JWT 키에서 한 방향으로 갈라낸 값.

        HMAC 으로 갈라내므로 이 키를 알아도 JWT 키는 알 수 없다. JWT 키가 같으면 늘 같은 값이라 재시작해도 콘솔 로그인이 유지된다.
        """
        if self.admin_session_key.strip():
            return self.admin_session_key.strip()
        return hmac.new(self.jwt_secret_key.encode(), b"hooply:admin-session", hashlib.sha256).hexdigest()

    @model_validator(mode="after")
    def _refuse_default_secret(self) -> "Settings":
        # 기본 키로 서명하면 누구나 토큰을 위조할 수 있다. 운영에서 JWT_SECRET_KEY 를 빠뜨리면 조용히 뜨지 않고 여기서 멈춘다
        if self.is_production_like and self.jwt_secret_key.strip() in ("", DEFAULT_JWT_SECRET):
            raise ValueError("운영 환경에서는 JWT_SECRET_KEY 를 기본값(change-me)이 아닌 길고 무작위한 값으로 설정해야 합니다.")  # i18n-ok — 운영자가 보는 시작 오류
        return self

    @model_validator(mode="after")
    def _recap_open_at_aware(self) -> "Settings":
        # 시간대 없는 값("2026-12-27T19:00:00")은 서비스 시간대의 벽시계로 읽는다. naive 로 두면 지금(UTC)과 비교할 때 500 이 난다
        if self.recap_open_at.tzinfo is None:
            self.recap_open_at = self.recap_open_at.replace(tzinfo=ZoneInfo(self.timezone))
        return self


@lru_cache
def get_settings() -> Settings:
    """설정 싱글턴. 첫 호출에서 .env 를 읽고 이후에는 캐시된 객체를 돌려준다.

    테스트에서 값을 바꾸고 싶으면 `get_settings.cache_clear()` 후 환경 변수를 바꾸고 다시 부른다.
    """
    return Settings()


def db_host_for_log() -> str:
    """로그용 DB 호스트 (비밀번호 제외). 배포 환경에서 DATABASE_URL 이 전달됐는지 바로 확인하려는 용도."""
    from urllib.parse import urlsplit

    try:
        url = get_settings().database_url
        u = urlsplit(url)
        if not u.hostname or "@" in u.path:
            # 호스트를 못 읽으면 형식 오류. 경로에 자격증명이 섞여 있을 수 있으니 절대 출력하지 않는다
            return "(형식 오류 — 'postgresql+psycopg://' 처럼 스킴 뒤에 '://' 가 있는지 확인)"  # i18n-ok — 시작 로그
        db = u.path.lstrip("/").split("?")[0]
        return f"{u.hostname}:{u.port or 5432}/{db}"
    except Exception:  # noqa: BLE001 — 로그용이라 어떤 오류도 삼킨다
        return "(파싱 실패)"  # i18n-ok — 시작 로그
