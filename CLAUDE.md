# HOOPLY — Claude 작업 안내

농구 동호회 팀 매칭 서비스. 매니저가 참석자를 실력 · 포지션 · 선호에 맞춰 2~3팀으로 나누고, 쿼터 기록으로 실력 지표를 고쳐 간다. **실제 동호회가 쓰는 운영 서비스**다 — https://hooply-green.vercel.app

이 파일은 Claude 가 대화를 열 때마다 통째로 읽는다. 그래서 **짧게 유지한다.** 기획 · 설계 근거는 여기에 쓰지 말고 `docs/` 에 쓴다.

## 문서 — 필요한 것만 골라 읽는다

| 알고 싶은 것 | 문서 |
| --- | --- |
| 기획 · 설계 근거 전체 (실력 모델 · 시뮬레이션 · 케미 정책 · 배정 알고리즘 · AI 원칙) | `docs/00_기획설계서.md` — **1,300줄이다. 통째로 읽지 말고 필요한 절만 grep 해서 읽는다** |
| 왜 그렇게 정했나 (요약) | `docs/00_주요_의사결정.md` · `docs/00_요구사항_추적표.md` |
| 기능 요구사항 (FR · NFR) | `docs/01-서비스정의.md` |
| 화면별 요소 · 필드 · 흐름 | `docs/02-UI흐름및화면설계.md` |
| 테이블 · 컬럼 | `docs/03-데이터모델.md` |
| API | `docs/04-API명세.md` · `docs/04-API명세-openapi.yaml`(스크립트가 만든다) |
| 전술 · AI | `docs/07-AI전술-요구사항.md` · `docs/eval_result.md` |
| 실행 · 테스트 · 폴더 구성 | `docs/08-개발-실행-가이드.md` |
| 화면 모양의 규칙 (B안 "코트 나이트") | `docs/11-화면-리디자인-B안.md` |
| 영어 문구 규칙 · 용어 | `docs/12-영어-문구-규칙.md` |
| 구조 한눈에 | `docs/architecture.svg` · `.png` (`backend/scripts/make_architecture_svg.py` 가 만든다) |

기획서와 세부 명세(01~11)가 다르면 **세부 명세가 정본**이다. 읽는 순서는 `docs/README.md`.

## 구성

- **backend/** — FastAPI(Python 3.12) · SQLAlchemy 2.0 · Alembic · PostgreSQL. 운영은 Render(API) + Neon(DB).
  - `app/api/v1/*.py` 라우터 → `app/api/deps.py` 권한 의존성 → `app/services/*.py` 도메인 → `app/models/` · `app/schemas/`
  - `app/core/` 설정 · 오류 · 보안 · 요청 제한 · 권한 판단(`permissions.py`), `app/llm/` AI 호출 가드, `app/tactics/` 전술 판정
  - 배정 탐색은 DB 를 모르는 `services/assignment_search.py`, 실력 재계산은 `services/rating_service.py`
- **frontend/** — React 19 · TypeScript · Vite · Tailwind v4 · TanStack Query · Zustand. 운영은 Vercel.
  - `src/pages/` 화면, `src/components/ui.tsx` 공통 부품, `src/api/` 호출과 타입(`types.ts` 는 손으로 쓴다 — OpenAPI 와 필드명을 맞춘다), `src/lib/` 순수 함수
- **.github/workflows/** — CI(린트 · 마이그레이션 검사 · pytest · 타입 · Vitest · 빌드 · Playwright), 데모 데이터 주간 갱신, DB 백업, 서버 깨워 두기

## 명령

```bash
docker compose up -d db                      # 로컬 Postgres (컨테이너 hooply-db-1)
cd backend && uv run uvicorn app.main:app --reload      # 뜰 때 스키마가 뒤처졌으면 스스로 마이그레이션한다
cd backend && uv run pytest -q tests/test_xxx.py        # <DB 이름>_test DB 를 쓴다 — 개발 DB 의 데모 데이터는 남는다
cd backend && uv run ruff check app tests scripts
cd backend && python -m scripts.export_openapi          # API 를 바꾸면 docs/04-API명세-openapi.yaml 다시 만들기
cd backend && python -m scripts.seed_demo --reset       # 데모 데이터 (계정은 docs/05)
cd frontend && npm run dev | npm test | npm run typecheck | npm run lint | npm run test:e2e
```

- 테스트 · 서버 · 타입 검사는 무겁다. **한 번에 하나씩**, 테스트는 바뀐 영역의 파일을 골라 돌리고 전체는 CI 에 맡긴다.
- `backend/alembic.ini` 는 **ASCII 로만** 쓴다. Alembic 이 OS 로캘 인코딩으로 읽어서, 한글 Windows 에서 한글 주석이 있으면 `alembic` · pytest · 서버 시작이 `UnicodeDecodeError` 로 멈춘다.

## 배포 — main 에 푸시하면 곧 운영이다

- `main` 푸시 → Render · Vercel 자동 배포. **커밋 · 푸시는 사용자가 말했을 때만** 한다.
- 마이그레이션은 서버가 뜰 때 스스로 돌린다(`app/main.py` `migrate_if_behind`). 운영 데이터 위에서 도는 것이므로 컬럼 삭제 · NOT NULL 추가는 되돌릴 길을 먼저 생각한다.
- 서버는 한 대라는 전제다 — 요청 제한(`core/ratelimit.py`) · 청소 타이머가 메모리 안에 있다.

## 지켜야 할 설계 규칙

1. **추천은 알고리즘이, 결정은 매니저가.** 배정안 3개를 내놓고 매니저가 고르거나 고친다.
2. **남의 실력 수치는 매니저에게만.** 팀원은 자기 등급(A~E)만 본다. 화면에서만 숨기지 말고 **서버 응답에서 뺀다**(`mask`).
3. **판단은 규칙이, 문장은 AI 가.** AI(LangChain + Gemini)는 규칙이 정한 사실을 문장으로만 바꾼다. 실패하면 규칙 문장이 그대로 나온다.
4. **게스트는 계정이 아니라 참가자다.** 경기 관련 테이블은 모두 `players.id` 를 가리킨다(`users` 가 아니다). 같은 사람이 두 팀에 있으면 `players` 행도 실력도 둘이다.
5. **실력은 누적이 아니라 재계산.** 쿼터를 고치거나 지우면 팀 전체를 처음부터 다시 계산한다. 재계산에 이르는 쓰기는 **첫 쓰기 전에** 팀 잠금(`lock_team_stats`)을 건다. 팀의 첫 2회 모임은 지표에 넣지 않는다.
6. **케미는 측정하지 않고 선언받는다.** 코트 마진으로 시너지를 계산하지 않는다 — 피어 투표의 "같이 뛰고 싶은 사람"만 쓴다.
7. **배정 제약은 회차마다 새로.** 묶기 · 갈라놓기 · 미리 배치는 그 실행(`assignment_runs`)에만 속한다. 묶기는 벌점이 아니라 슈퍼노드로 — 어떤 전략에서도 깨지지 않게.

## 코드 규칙

- **권한** — 경로에 `team_id` · `event_id` 가 있으면 `TeamMember` · `TeamManager` · `EventMember` · `EventManager`, 배정 실행 · 배정안 · 게스트 ID 면 `RunManager` · `CandidateManager` · `GuestManager`(`app/api/deps.py`). 경기 기록을 쓰는 곳은 기록원(`RECORDER` — 팀 배정이 확정된 일정만)도 통과하는 `EventRecorder` · `QuarterRecorder`. 라우터 본문에서 손으로 검사하지 않는다. 전역 ADMIN 이 비소속 팀에 오면 `id` 가 없는 가상 매니저가 온다 — 본인 행이 필요한 곳은 `me.id is None` 을 막는다.
- **오류** — 형식 400 · 인증 401 · 권한 403 · 없음 404 · 상태 충돌 409 · 도메인 규칙 422. `code` 로 분기하고 `message` 는 그대로 보여 줄 수 있는 한국어 해요체. 새 코드는 `core/errors.py` 와 `docs/04` 에 같이.
- **커밋 위치** — 서비스의 바깥(라우터가 부르는) 함수가 커밋한다. 다른 서비스가 부르는 도우미 함수는 커밋하지 않는다.
- **인증** — 비밀번호는 bcrypt 해시, 토큰은 access 30분 / refresh 60일(회전 · 폐기 목록). 비밀번호 변경 · 재설정 · 다른 기기 로그아웃 · 카카오 연결 해제는 `users.token_version` 을 올려 다른 기기를 끊는다. 계정이 있는지 응답 · 응답 시간으로 드러내지 않는다. `users.email` 은 NULL 일 수 있다(카카오 계정).
- **스키마 변경** — 모델을 고치면 Alembic 리비전(`00NN_이름.py`)을 같이 만든다. CI 가 `alembic check` 로 어긋남을 잡는다. 값 범위는 CHECK 로도 지킨다.
- **화면** — 모바일(390px) 우선, 터치 영역 44px 이상, 색은 토큰 클래스만. 문구는 해요체이고, **새 문구는 쓴 자리에 영어를 나란히** 적는다 — 화면 · 서버 모두 `L('한국어', 'English')`(`docs/12`). **새 버튼 · 링크의 이름은 이미 있는 이름을 품지 않게** 짓는다(테스트가 이름으로 찾는다). 화면에 보이는 영어 옆에는 `sr-only` 한글. 글자 버튼의 색과 "꼭 넣어야 하는 칸은 버튼을 꺼 두지 않고 눌렀을 때 그 칸을 표시한다"는 규칙은 `docs/11` 규칙 9 · 10.
- **문서** — 동작을 바꾸면 같은 변경에서 `docs/01`(FR) · `docs/02`(화면) · `docs/03`(모델) · `docs/04`(API)를 고친다. `docs/08` 의 테스트 건수도 맞춘다.
- **테스트** — 서버는 pytest + 실제 Postgres(JSONB · 부분 유니크 · CHECK 를 쓰므로 SQLite 로 바꾸지 않는다), 화면은 Vitest + Testing Library, 핵심 흐름은 Playwright(모바일 Chromium). 새 동작은 테스트를 먼저 쓴다.
