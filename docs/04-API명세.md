# HOOPLY — API 명세

전체 명세(OpenAPI 3.0.3)는 `04-API명세-openapi.yaml` 에 있으며 FastAPI 가 코드에서 생성한 것을 그대로 옮긴 것이다. 이 문서는 규약과 엔드포인트 요약이다.

## 1. 공통 규약

- Base URL: `https://hooply-backend.onrender.com/api/v1` (로컬 `http://localhost:8000/api/v1`)
- 인증: `Authorization: Bearer <access_token>` (JWT, access 30분 / refresh 60일). 토큰에는 계정의 토큰 세대(`users.token_version`)가 실려 있어, 비밀번호를 바꾸거나 재설정하면 그 전에 발급된 토큰은 모든 기기에서 401 이 된다. 가입·로그인·토큰 갱신·로그아웃·비밀번호 찾기/재설정·카카오 로그인 URL/콜백·설문 템플릿 조회·프로필 사진 이미지(`?v=키`)·헬스 체크만 인증 없이 호출.
- 본문: `application/json`, 필드명 `snake_case`, 시각은 ISO 8601(TIMESTAMPTZ).
- 목록: `{ items: [...] }` (ItemList) 또는 `{ items, meta: { page, size, total, has_next } }` (Page).
- 오류: 모든 4xx/5xx 본문은 `ErrorResponse { code, message, details[]{field, reason} }`. 프론트는 `code` 로 분기하고 `message` 를 그대로 노출한다.
- 언어: 요청 헤더가 정확히 `Accept-Language: en` 일 때만 `message` 와 서버가 만드는 문장(사유 · 배정 설명 · 안내 · AI 문장)이 영어로 나가고, 그 밖에는 한국어다 — 브라우저가 스스로 붙이는 `en-US,en;q=0.9` 도 한국어로 본다(화면에서 영어를 고른 사람에게만 영어가 가게). `code` 는 언어와 무관하다. 이미 저장된 문장(메모 · 댓글 · 저장된 설명)은 쓴 때의 언어 그대로다. 비밀번호 재설정 메일은 요청 헤더가 아니라 계정의 언어(`users.locale`)로 보낸다. 관리자 콘솔 · 로그 · API 문서의 설명은 한국어다. 문구 규칙과 용어는 `docs/12`.
- 액션형 경로는 `:동사` 접미사를 쓴다 (`/teams/{id}/code:regenerate`, `/assignments/candidates/{id}:adopt`, `/events/{id}/rsvp:close`).
- 요청 제한(429)은 메모리 안의 슬라이딩 윈도우다(단일 인스턴스 전제). 로그인은 IP 당 분당 10회에 더해 **(IP, 이메일) 쌍마다 10분에 실패 10회**(성공하면 그 쌍의 실패 기록을 비운다 — 남의 이메일로 틀린 비밀번호를 보내 그 사람을 다른 IP 에서까지 잠그지 못하게), 관리자 콘솔 로그인도 같다. 가입은 IP 당 분당 5회(이메일로는 세지 않는다 — 같은 이메일은 어차피 409). 비밀번호 찾기는 IP 당 분당 5회에 더해 이메일마다 한 시간에 메일 5통 — 넘으면 429 없이 **조용히** 보내지 않고 202. 비밀번호 재설정은 IP 당 분당 5회. 카카오 경로(인가 주소 · 콜백 · 연결)는 합쳐서 IP 당 분당 30회 — 콜백마다 카카오 서버를 부르므로, 엉뚱한 코드를 쏟아부어 앱의 카카오 호출 한도를 태우지 못하게. 로그인한 채 비밀번호 바꾸기는 **(IP, 계정) 쌍마다 현재 비밀번호를 10분에 5회 틀리면** 429(맞히면 비운다 — 로그인 토큰을 훔친 사람이 이 경로로 비밀번호를 알아내지 못하게). 계정 삭제의 현재 비밀번호 확인도 같은 통에 센다. AI 호출 · 전술 댓글은 사용자당 분당 10회. AI 호출은 여기에 더해 팀마다 하루(최근 24시간) 100회(`LLM_DAILY_PER_TEAM`) — 넘으면 429 가 아니라 규칙 문장이 나온다(`fallback=true`, `fail_reason="daily_limit"`, 저장하지 않음).
- 요청 제한의 IP 는 운영 같은 환경에서만 프록시 헤더(`TRUSTED_PROXY_HEADER`, 기본 `cf-connecting-ip` — Cloudflare 가 자기가 본 접속 IP 로 덮어쓴다)를 믿고, 그 밖에는 `X-Forwarded-For` 의 **마지막** 값 → 접속 주소 순으로 정한다. 첫 값은 클라이언트가 꾸밀 수 있어 믿지 않는다.
- CORS 는 쿠키를 싣지 않는다(`allow_credentials=False`) — 인증은 Bearer 헤더뿐이다.
- **화면 주소를 거친 읽기:** 운영 화면(Vercel)은 `GET /api/v1/…` 을 같은 주소로 보내고 Vercel 이 서버로 넘겨 준다(`frontend/vercel.json` — `/auth/…` 와 `/me/password` 는 넘기지 않는다). 쓰기와 `/auth` 는 화면이 서버로 직접 보낸다. 넘겨받은 요청(`x-vercel-id` · `x-vercel-forwarded-for` 가 붙어 온다)은 접속 IP 가 Vercel 의 것이라 요청 제한에서 **모두 한 묶음**으로 센다.
- 응답 저장: `/api/v1` 아래 응답에는 `Cache-Control: no-store` 가 붙는다 — 중간 서버(CDN)나 브라우저가 로그인한 사람의 응답을 남겨 두지 않게. 스스로 저장 규칙을 정한 응답(프로필 사진: `public, max-age=31536000, immutable`)은 그대로다.
- 목록 · 문자열 필드에는 길이 상한이 있다 (배정 전략 1~3개, 묶기 · 갈라놓기 그룹 30개 · 그룹당 30명, 미리 배치 60명, 정렬 100명, 일정 메모 1000자, 전술 한 단계의 동작 20개, 설문 한 문항의 선택지 20개 — 같은 선택지를 두 번 보내면 하나로 센다 등). 넘으면 `400 VALIDATION_ERROR`.
- 관리자 콘솔(SQLAdmin)은 API 가 아닌 서버 페이지 `/admin` 이다. 로그인은 API 로그인과 같은 요청 제한을 받고, 세션은 로그인 당시의 토큰 세대(`users.token_version`)를 담아 비밀번호를 바꾸거나 재설정하면 함께 끝난다. 참가자 · 일정 · 참석 · 쿼터 · 배정 실행 · 후보안 · 투표 · 정렬은 지우기까지 읽기 전용이다(지표 재계산 같은 서비스 규칙을 건너뛰지 않게). 사용자 수정은 `audit_logs` 에 남고 이메일은 소문자로 맞춰 저장한다.

## 2. HTTP 상태와 에러 코드

| HTTP | code | 상황 |
| --- | --- | --- |
| 400 | VALIDATION_ERROR, INVALID_LINEUP_SIZE, SELF_VOTE_NOT_ALLOWED, TOKEN_INVALID_OR_EXPIRED, REFERENCE_NOT_FOUND | 형식·범위 위반. `REFERENCE_NOT_FOUND` 는 요청이 가리킨 행(선수 · 일정 …)이 검사와 저장 사이에 지워진 경우(DB 외래키 위반) — "그사이 지워진 사람이나 일정이 있어요. 화면을 새로고침해 주세요." |
| 401 | INVALID_CREDENTIALS, TOKEN_EXPIRED, KAKAO_AUTH_FAILED | 인증 실패 |
| 403 | FORBIDDEN_ROLE, NOT_A_MEMBER, NOT_ATTENDEE, SURVEY_NOT_OPEN, FORBIDDEN_NOT_OWNER, REMOVED_FROM_TEAM | 권한 부족·아직 열리지 않음·매니저가 제외한 팀에 코드로 재가입 |
| 404 | NOT_FOUND, TEAM_CODE_NOT_FOUND, NOT_ADOPTED_YET, NO_RANKING | 리소스 없음 |
| 409 | EMAIL_DUPLICATED, ALREADY_MEMBER, ALREADY_SUBMITTED, QUARTER_EXISTS, ALREADY_ADOPTED, IDENTITY_ALREADY_LINKED, ALREADY_MERGED, CONFLICT | 상태 충돌. `CONFLICT` 는 동시에 들어온 요청이 같은 행을 먼저 만든 경우(DB 유니크 위반) — "다른 사람이 방금 같은 걸 바꿨어요. 새로고침한 뒤 다시 해 주세요." 교착 · 직렬화 실패도 같은 코드지만 문구는 "잠시 뒤 다시 시도해 주세요."(같은 요청을 그대로 다시 보내면 된다). (DB 외래키 위반은 400 REFERENCE_NOT_FOUND, CHECK 위반은 400 VALIDATION_ERROR) |
| 422 | TEAM_NOT_ACTIVE, NOT_ENOUGH_PLAYERS, RSVP_CLOSED, INVALID_SWAP, CANNOT_DEMOTE_LAST_MANAGER, PLAYER_NOT_IN_TEAM, PLAYER_NOT_IN_SQUAD, PLAY_NOT_PLAYABLE, MERGE_KIND_MISMATCH, LOCK_GROUP_TOO_LARGE, CONSTRAINT_CONFLICT, SEPARATE_INFEASIBLE, LOCK_PARTITION_INFEASIBLE, SQUAD_OVERFLOW, ASSIGNMENT_LOCKED | 도메인 규칙 위반 (배정 제약 오류는 details 에 문제 인원 포함). `ASSIGNMENT_LOCKED` 는 쿼터 기록이 있는 일정에서 배정 실행 · 수정 · 초기화 · 확정 |
| 429 | RATE_LIMITED | 요청이 너무 많음 — 로그인(IP 분당 10회 + (IP, 이메일) 실패 10분 10회) · 관리자 콘솔 로그인(같음) · 가입(IP 분당 5회) · 비밀번호 찾기 · 재설정(IP 분당 5회) · 카카오 인가 주소/콜백/연결(IP 분당 30회) · 비밀번호 변경 · 계정 삭제((IP, 계정) 현재 비밀번호 실패 10분 5회 — 두 경로가 같이 센다), AI 호출 · 전술 댓글(사용자당 분당 10회 — AI 의 팀별 하루 상한은 429 가 아니라 규칙 문장). 비밀번호 찾기 메일의 이메일당 상한(한 시간 5통)은 429 가 아니라 조용히 202 |
| 500 | INTERNAL_ERROR | 서버 오류 |

## 3. 공통 스키마 (`components/schemas`, `$ref` 재사용)

| 스키마 | 용도 |
| --- | --- |
| ErrorResponse, ErrorDetail | 모든 오류 응답 |
| ItemList[T], Page[T], PageMeta | 목록 응답 |
| TokenPair, KakaoTokenPair | 로그인·갱신 결과 (`is_new` 포함) |
| UserSummary, UserDetail, IdentityView | 계정 |
| PlayerCard | 참가자 카드 — 이름·역할·포지션·키·등급(매니저에게만)·신뢰도. 팀원 목록, 참석자, 배정 팀원, 투표 후보 등 어디서나 재사용 |
| PlayerCardDetailed | PlayerCard + 실력 수치·사전값·6축·평균 마진·출전 쿼터·참여 횟수 (MANAGER/ADMIN 전용) |
| TeamDetail, TeamMembershipView, TeamCreated | 팀 |
| EventView, EventCreate/Update, AttendanceView, AttendanceList, AttendanceSummary | 일정·참석 |
| EventGuestCreate/Update, GuestSimilar, GuestSuggestion, GuestPresetView, MergeCandidate | 게스트 |
| SurveyTemplateView, SurveyQuestionView, SurveyOptionView, SurveyResponseIn, MyProfile, TeamProfileSummary | 설문·프로필 |
| RankingCreate, RankingView | 매니저 정렬 |
| AssignmentRunRequest, ConstraintSet, PinConstraint, ValidateResult, ConstraintViolation, AssignmentRunView, CandidateView, SquadView, SwapRequest, SwapPair, AdoptedAssignment, UnassignedAttendee, AdoptedAddRequest | 배정 |
| QuarterIn, LineupIn, QuarterUpdate, QuarterBulkSave, QuarterBulkResult, QuarterView, QuarterListView, QuarterSummary, SquadTally | 경기 기록 (3팀이면 팀별 집계) |
| VoteTargets, VoteCandidate, VoteIn, PostGameSurveyIn, ShareMessage, PlayerStats, MarginPoint, QuarterRecord, RatingChange, LeaderboardEntry | 투표·통계 |
| AdminUserRow, PlayerRawData, RatingAdjust, AuditLogView | 관리자 |
| TacticRecommendation, SquadRecommendation, EventPlayView, PresetList, Play, TeamPlayIn, TeamPlayView, TeamPlayList, PlayCheck, RoleSuggestion, TacticStars, TacticCommentIn, TacticCommentView, TacticCommentList | 전술 · 팀 전술 · 댓글 · 별표 (docs/07) |
| AiExplanation, AiMessage, AiTactics | AI 설명 (체인 A · B · C, 체인 D 는 RoleSuggestion) |
| BadgeView, MonthlyMarginView, MonthlyMarginEntry, TutorialView, TutorialStep, TutorialUpdate | 기록 탭 배지 · 월간 코트 마진 · 시작 안내 |
| RecapView, RecapTeam, RecapMe, RecapSquad, RecapCount, RecapDuo, RecapPartner, RecapBestQuarter, RecapBestDay | 연말 리캡 — 팀의 한 해(`RecapTeam`)와 내 기록(`RecapMe`). 이름 · 쿼터 수 · 득점 · 승패뿐, 실력 수치는 없다 |

## 4. 엔드포인트 요약 (123개, `/health` 포함)

응답 코드 열의 `200/201/204` 는 성공, 나머지는 위 에러 코드 표의 HTTP 상태다. Path 파라미터는 `{…}`, Query 는 각 엔드포인트의 `parameters`(yaml 참조).

### 인증 · 프로필

| Method | Path | 기능 | 응답 코드 |
| --- | --- | --- | --- |
| POST | `/auth/signup` | 이메일 회원가입 | 201 · 409 |
| POST | `/auth/login` | 이메일 로그인 | 200 · 401 |
| GET | `/auth/kakao/login-url` | 카카오 인가 URL 생성 | 200 · 401 · 429 |
| GET | `/auth/kakao/callback` | 카카오 콜백 (가입/로그인) — `is_new` 면 화면이 팀에 보일 이름을 묻고, 이메일 계정이 있으면 빈 계정 탈퇴 → 카카오 연결로 안내 | 200 · 401 · 429 |
| POST | `/auth/kakao/link` | 기존 계정에 카카오 연결 | 200 · 401 · 409 · 429 |
| DELETE | `/auth/kakao/link` | 카카오 연결 해제 — 새 `TokenPair` 를 돌려주고 다른 기기의 토큰은 무효. 비밀번호가 없는 계정은 400 | 200 · 400 |
| POST | `/auth/refresh` | 토큰 갱신 | 200 · 401 |
| POST | `/auth/logout` | refresh 토큰 폐기 (토큰이 무효해도 204) | 204 |
| POST | `/auth/logout-all` | 다른 기기 로그아웃 — 토큰 세대를 올리고 이 기기용 새 `TokenPair` 를 돌려준다 | 200 · 401 |
| POST | `/auth/password/forgot` | 비밀번호 재설정 요청 (메일은 응답 뒤 백그라운드로, 이메일당 한 시간 5통을 넘으면 보내지 않고 그대로 202). 새 링크를 만들면 앞의 링크는 못 쓴다 | 202 |
| POST | `/auth/password/reset` | 비밀번호 재설정 (모든 기기의 로그인을 끊는다). 이미 비밀번호가 있던 계정이면 **그 뒤에 연결된** 카카오 로그인도 끊고 `kakao_unlinked: true` (카카오로 만든 계정의 카카오는 원래 로그인 수단이라 몇 번을 재설정해도 남긴다) | 200 · 400 |
| GET | `/me` | 내 정보 조회 | 200 |
| PATCH | `/me` | 내 프로필 수정 — 이름 · 닉네임을 바꾸면 내가 속한 모든 팀의 표시 이름도 바뀐다(닉네임, 없으면 이름). `name: null` 은 무시. `locale`(`ko` · `en`)을 보내면 화면 언어를 계정에 저장한다(`null` 은 무시, 다른 값은 400) | 200 |
| POST | `/me/password` | 비밀번호 변경 (현재 비밀번호 확인) — 새 `TokenPair` 를 돌려주고 다른 기기의 토큰은 무효. 현재 비밀번호를 10분에 5회 틀리면 429 | 200 · 400 · 401 · 429 |
| DELETE | `/me` | 계정 삭제 (비식별화, 팀 LEFT, 유일한 매니저면 422). 이메일 비밀번호가 있는 계정은 본문 `{"password"}` 로 현재 비밀번호를 다시 확인한다 — 없거나 틀리면 401(계정은 그대로). 카카오로만 쓰는 계정은 본문 없이 | 204 · 401 · 422 · 429 |
| POST | `/me/avatar` | 프로필 사진 등록 · 교체 | 200 · 400 |
| DELETE | `/me/avatar` | 프로필 사진 삭제 | 200 |
| GET | `/users/{user_id}/avatar` | 프로필 사진 이미지 (주소의 키로 확인) | 200 · 404 |
| GET | `/me/teams` | 내 소속 팀 목록 | 200 |

### 온보딩 설문

| Method | Path | 기능 | 응답 코드 |
| --- | --- | --- | --- |
| GET | `/surveys/onboarding` | 온보딩 설문 템플릿 조회 | 200 |
| POST | `/surveys/onboarding/responses` | 온보딩 설문 응답 제출 | 201 · 400 · 409 |
| GET | `/surveys/onboarding/responses/me` | 내가 낸 설문 응답 (다시 할 때 채워 넣기) | 200 · 404 |
| PUT | `/surveys/onboarding/responses` | 온보딩 설문 다시 하기 (30일에 한 번) | 200 · 400 · 404 · 409 |
| GET | `/me/profile` | 내 실력·포지션 프로필 | 200 |
| PUT | `/me/positions` | 가능/선호 포지션 수정 | 200 |
| PUT | `/teams/{team_id}/self-rank` | 이 팀에서 내 실력 위치 응답 | 200 · 403 |

### 팀 · 참가자

| Method | Path | 기능 | 응답 코드 |
| --- | --- | --- | --- |
| POST | `/teams` | 팀 생성 | 201 |
| POST | `/teams/join` | 팀 코드로 가입 — 스스로 나간 팀은 다시 들어올 수 있고, 매니저가 제외한 팀이면 코드 재발급 전까지 403 `REMOVED_FROM_TEAM`(재발급하면 새 코드로 돌아올 수 있다) | 200 · 403 · 404 · 409 |
| GET | `/teams/{team_id}` | 팀 상세 조회 | 200 · 403 |
| PATCH | `/teams/{team_id}` | 팀 정보 수정 — 소개 · 홈 코트는 `null` 이면 지우고, 팀명 `null` 은 무시 | 200 · 403 |
| POST | `/teams/{team_id}/code:regenerate` | 팀 코드 재발급 — 옛 코드는 즉시 무효, 제외된(REMOVED) 팀원은 LEFT 로 풀려 새 코드로 돌아올 수 있다 | 200 · 403 |
| GET | `/teams/{team_id}/players` | 팀원 목록 조회 | 200 |
| PATCH | `/teams/{team_id}/players/{player_id}/role` | 역할 바꾸기 `role` = `MANAGER` · `RECORDER`(기록원) · `PLAYER` — 지정 · 해제는 팀장만, 위임 매니저는 스스로 그만두기(`PLAYER`)만. 게스트는 400, 하나뿐인 매니저를 내리면 422 | 200 · 400 · 403 · 422 |
| PUT | `/teams/{team_id}/players/{player_id}/positions` | 회원 포지션 수정 (매니저, 이 팀만) | 200 · 400 · 403 · 404 |
| POST | `/teams/{team_id}/players/{player_id}:unremove` | 제외 풀기 | 200 · 400 · 403 · 404 |
| POST | `/teams/{team_id}:transfer-owner` | 팀장 넘기기 | 200 · 400 · 403 · 404 |
| DELETE | `/teams/{team_id}/players/{player_id}` | 팀원 제외 — 매니저는 팀장(또는 ADMIN)만 제외, 팀장은 누구도 제외할 수 없음(`FORBIDDEN_NOT_OWNER`), 마지막 매니저면 422 | 204 · 403 · 422 |
| POST | `/teams/{team_id}:leave` | 팀 나가기 (유일한 매니저면 422) | 204 · 422 |

### 게스트 관리

| Method | Path | 기능 | 응답 코드 |
| --- | --- | --- | --- |
| POST | `/teams/{team_id}/guests` | 게스트 레코드 등록 | 201 · 200 |
| GET | `/teams/{team_id}/guests` | 기존 게스트 검색. `min_events=N` 이면 지난 일정에 N번 이상 참석한 게스트만, 많이 온 순 (실력 정렬의 단골 게스트) | 200 |
| GET | `/teams/{team_id}/guests/merge-candidates` | 게스트–회원 병합 후보 | 200 · 403 |
| POST | `/teams/{team_id}/guests/merge-candidates:dismiss` | 병합 후보 숨기기 (다른 사람이에요) | 204 · 403 · 404 · 422 |
| GET | `/teams/{team_id}/guests/merged` | 기록을 이어 준 게스트 | 200 · 403 |
| PATCH | `/players/{player_id}` | 게스트 정보 수정 — 응답의 등급(`skill_grade`)은 매니저에게만, 게스트를 부른 팀원에게는 null | 200 · 403 |
| POST | `/players/{guest_player_id}:merge` | 게스트를 회원 계정에 병합 | 200 · 403 · 409 |
| GET | `/me/guest-claims` | 내 것일 수 있는 게스트 기록 | 200 |
| POST | `/players/{guest_player_id}:claim` | 게스트 기록 본인 확인 (병합 / 거절) | 200 · 403 · 409 |
| POST | `/players/{player_id}:unmerge` | 게스트 병합 되돌리기 | 200 · 403 · 404 |

### 매니저 실력 정렬

| Method | Path | 기능 | 응답 코드 |
| --- | --- | --- | --- |
| GET | `/teams/{team_id}/rankings/latest` | 현재 활성 정렬 조회 | 200 · 403 · 404 |
| POST | `/teams/{team_id}/rankings` | 새 정렬 버전 저장 | 201 · 403 |
| GET | `/teams/{team_id}/rankings` | 정렬 이력 목록 | 200 · 403 |

### 일정 · 참석

| Method | Path | 기능 | 응답 코드 |
| --- | --- | --- | --- |
| POST | `/teams/{team_id}/events` | 일정 등록 — 종료 시각이 시작 시각 이하면 자정을 넘기는 일정(다음 날로 해석) | 201 |
| GET | `/teams/{team_id}/events` | 일정 목록 조회 | 200 |
| GET | `/events/{event_id}` | 일정 상세 조회 | 200 |
| PATCH | `/events/{event_id}` | 일정 수정 — 보낸 칸만 바뀌고 `null` 은 지운다(날짜는 `null` 이면 그대로) | 200 |
| DELETE | `/events/{event_id}` | 일정 삭제 (참석·배정·투표 함께 삭제, 경기 기록이 있으면 400) | 204 |
| POST | `/events/{event_id}/rsvp:close` | 응답 미리 마감 | 200 |
| POST | `/events/{event_id}/rsvp:reopen` | 미리 마감한 응답 다시 받기 — 팀 확정 전 · 마감 시각 전만(아니면 400). 일정 수정으로 마감을 앞으로 늦춰도 다시 열린다 | 200 · 400 · 403 |
| PUT | `/events/{event_id}/attendance` | 내 참석 응답. 누른 시각(`responded_at`)은 가겠다 · 안 가겠다가 실제로 바뀔 때만 새로 남는다(같은 응답 다시 보내기 · 메모 수정 · 대기에서 참석으로 올라옴은 그대로) | 200 |
| PUT | `/events/{event_id}/attendances/{player_id}` | 매니저 대리 참석 등록 — 마감 · 확정 뒤에도 가능, 불참으로 바꾸면 확정 팀에서 빠진다(경기 기록 전). 기록원은 한 가지만: 경기 기록이 있는 일정에서 한 쿼터도 안 뛴 사람을 `ABSENT` 로(그 밖은 403, 응답에 등급 · 누른 시각 없음) | 200 · 403 |
| GET | `/events/{event_id}/attendances` | 참석 현황 · 포지션 분포. `responded_at`(누른 시각)은 매니저에게만 준다 — 팀원에게는 null (S-11 "누른 순" 정렬) | 200 |
| POST | `/events/{event_id}/guests` | 회차에 게스트 등록 — 응답 마감 뒤에는 매니저와 팀 배정이 확정된 일정의 기록원만(`422 RSVP_CLOSED`). `existing_player_id` 로 다시 부를 때 정보 수정은 등록한 사람 · 매니저만 반영 | 201 · 200 · 422 |
| PATCH | `/events/{event_id}/guests/{player_id}` | 회차 게스트 수정 | 200 · 403 |
| DELETE | `/events/{event_id}/guests/{player_id}` | 회차 게스트 삭제 (불참 처리, 확정 팀에서도 빠진다) | 204 · 403 |
| GET | `/events/{event_id}/guests/suggest?q=&limit=` | 게스트 이름 자동완성 — 팀에 왔던 게스트 중 앞글자(자모 단위) 일치, 최근 온 순 `limit`명(기본 8, 최대 30). `q` 가 비면 최근 온 게스트 전체(초대 시트의 여러 명 고르기). 이 일정 참석자 · 병합된 게스트 제외. 등급은 매니저에게만, `guest_grade` · `can_edit` 은 등록한 사람 · 매니저에게만 | 200 |
| GET | `/events/{event_id}/guests/presets` | 이전에 초대한 게스트 목록 (화면에서는 더 쓰지 않음 — 자동완성으로 바뀜) | 200 |

### 팀 배정

| Method | Path | 기능 | 응답 코드 |
| --- | --- | --- | --- |
| GET | `/events/{event_id}/assignment/suggestions` | 게스트 묶기 제안 목록 | 200 · 403 |
| POST | `/events/{event_id}/assignments` | 팀 배정 실행 — `team_count` 2(완전 탐색) · 3(지역 탐색, 15명 이상). 쿼터 기록이 있으면 `ASSIGNMENT_LOCKED` | 201 · 422 |
| GET | `/events/{event_id}/assignments` | 배정 실행 이력 | 200 |
| POST | `/events/{event_id}/assignments:validate` | 배정 제약 실현가능성 검사. 쿼터 기록이 있는 일정이면 422 대신 200 으로 `violations[]` 에 `ASSIGNMENT_LOCKED` 하나만 담아 `feasible=false` | 200 |
| GET | `/events/{event_id}/assignments/last-constraints` | 직전 회차 제약 불러오기 | 200 · 404 |
| GET | `/assignments/runs/{run_id}` | 배정 실행 결과 조회 | 200 |
| PATCH | `/assignments/candidates/{candidate_id}` | 후보안 선수 교체 — 3팀 일방 이동은 `exchanges[].to_squad_no` 또는 `moves[].to_squad_no`. swaps → moves → exchanges 를 한 번에 저장(하나라도 422 면 아무것도 안 바뀜). 확정한 안도 경기 기록 전까지 고칠 수 있다 | 200 · 422 |
| POST | `/assignments/candidates/{candidate_id}:reset` | 수동 수정 초기화 (확정한 안도 경기 기록 전까지) | 200 · 422 |
| POST | `/assignments/candidates/{candidate_id}:adopt` | 후보안 확정 (같은 일정의 실행 · 확정은 일정 행을 잠가 차례로). 같은 실행의 다른 안을 확정하면 확정이 옮겨 간다 | 200 · 409 · 422 |
| GET | `/events/{event_id}/assignment/adopted` | 확정된 배정 결과 — 매니저에게는 `editable`(경기 기록 전) · `unassigned[]`(팀이 없는 참석자, 추천 팀 · 넣을 수 있는 팀 · 이유) | 200 · 404 |
| POST | `/events/{event_id}/assignment/adopted:add` | 팀이 없는 참석자를 확정 팀에 넣기 (매니저, 다른 사람의 팀은 그대로, 묶기 · 갈라놓기 · 미리 배치를 어기는 팀이면 422) | 200 · 403 · 422 |
| POST | `/assignments/candidates/{candidate_id}/ai-explanation` | AI 배정 설명 — LangChain 체인 A (매니저, 같은 배정이면 저장한 결과) | 200 · 403 · 404 · 429 |
| GET | `/events/{event_id}/assignment/adopted/ai-message` | AI 한마디 — 체인 B (팀원, 내 것만, 팀마다 한 번 호출) | 200 · 403 · 404 · 429 |

### 경기 기록

| Method | Path | 기능 | 응답 코드 |
| --- | --- | --- | --- |
| POST | `/events/{event_id}/quarters` | 쿼터 1건 추가 — 매니저, 또는 기록원(팀 배정이 확정된 일정만. 아니면 `403 FORBIDDEN_ROLE`) | 201 · 400 · 403 · 409 |
| PUT | `/events/{event_id}/quarters` | 쿼터 일괄 저장 — 쿼터마다 `home_squad_no` · `away_squad_no`(3팀 대진, 기본 1 · 2), 득점은 팀당 0~99. 출전한 사람은 참석(ATTEND)으로 맞춘다(매니저가 대신 바꾼 것으로). 매니저, 또는 기록원(팀 배정이 확정된 일정만). 저장된 기록을 빈 목록으로 덮어 전부 지우는 것은 매니저만(기록원은 403) | 200 · 400 · 403 |
| GET | `/events/{event_id}/quarters` | 쿼터 기록 조회 — 요약에 `team_count` · 팀별 `squads[]{quarters, points_for, points_against, wins, losses}` | 200 |
| PATCH | `/quarters/{quarter_id}` | 쿼터 수정 — 매니저 · 기록원(팀 배정이 확정된 일정만) | 200 · 400 · 403 |
| DELETE | `/quarters/{quarter_id}` | 쿼터 삭제 (마진 롤백) — 매니저 · 기록원. 마지막 남은 쿼터(기록 전체 삭제)는 매니저만 | 204 · 403 |

### 경기 후 설문 · 통계

| Method | Path | 기능 | 응답 코드 |
| --- | --- | --- | --- |
| GET | `/events/{event_id}/post-game-survey` | 피어 투표 후보 명단 · 내 상태 | 200 · 403 |
| POST | `/events/{event_id}/post-game-survey` | 피어 투표 제출 | 201 · 400 · 403 · 409 |
| GET | `/events/{event_id}/post-game-survey/candidates` | 피어 투표 후보 명단 | 200 · 403 |
| GET | `/events/{event_id}/post-game-survey/share-message` | 피어 투표 독려 메시지 (매니저) | 200 · 403 |
| GET | `/players/{player_id}/compatible` | 나와 잘 맞는 참여자 (본인은 지금 그 팀에 있을 때만 — 나갔거나 제외된 팀의 행은 403) | 200 · 403 |
| GET | `/players/{player_id}/stats` | 선수 통계 (참여 이력 · 쿼터 기록 · 실력 지표). 본인은 지금 그 팀에 있을 때만 | 200 · 403 |
| GET | `/teams/{team_id}/stats/leaderboard` | 팀 리더보드 | 200 · 403 |
| GET | `/teams/{team_id}/stats/periods` | 리더보드 · 월간 랭킹에서 고를 수 있는 달 | 200 · 403 |
| GET | `/teams/{team_id}/stats/monthly-margin` | 이달의 점수 차 순위(월간 코트 마진) (기록 탭, `?period=YYYY-MM`) | 200 · 400 · 403 |
| GET | `/teams/{team_id}/recap` | 연말 리캡 — `RecapView {year, opens_at, is_open, closes_at, is_closed, show_banner, team, me}`. 쿼리 파라미터 없음(해 · 열리는 시각은 설정 `RECAP_YEAR` · `RECAP_OPEN_AT`). 부를 때마다 그 해 1월 1일 ~ 오늘의 취소하지 않은 일정과 쿼터 기록에서 다시 센다(합친 게스트는 그 회원으로, 3팀인 날은 쿼터마다 선 두 팀으로). 열리기 전에는 매니저만 미리 보고 팀원에게는 `team` · `me` 가 `null`, 소속이 아닌 전역 ADMIN 에게는 `me` 가 `null`. `show_banner` 는 열린 뒤 이듬해 1월 3일 23:59:59(`closes_at`) 까지이고 기록한 쿼터가 있는 팀만 `true`. 그 뒤에는 `is_closed` 가 `true` 이고 누구에게도(매니저 포함) `team` · `me` 가 `null` — 코드는 남겨 두고 이듬해 설정만 바꿔 다시 연다. 팀은 번호로만(1 블랙 · 2 화이트 · 3 레드), 실력 수치 · 등급 · 마진은 없다. 기록이 없는 팀은 0 · 빈 목록 · `null` | 200 · 403 · 404 |
| GET | `/me/badges` | 내 배지 — 획득·진행도 (기록 탭) | 200 |
| GET | `/me/tutorial` | 시작 안내 상태 + 체크리스트 단계 (서버가 실제 데이터로 판정) | 200 |
| PUT | `/me/tutorial` | 시작 안내 상태·경로 변경, 닫은 첫 안내 기록 | 200 · 400 |

### 전술 (docs/07)

| Method | Path | 기능 | 응답 코드 |
| --- | --- | --- | --- |
| GET | `/tactics/presets` | 프리셋 전술 22개(하프코트 20 · 인바운드 2, `situation`) + `presets_version` | 200 |
| GET | `/events/{event_id}/tactics/recommend` | 팀별 자동 추천 — 적합도 75 이상 상위 3개 · 자리 · 예비 (`?squad_no=&zone=`, 참석자 · 점수는 매니저만) | 200 · 403 · 404 |
| GET | `/events/{event_id}/tactics/{play_key}` | 전술 + 그날 팀별 자리 배치 · 예비 (참석자) | 200 · 403 · 404 |
| POST | `/events/{event_id}/tactics/ai-recommend` | AI 전술 추천 설명 — LangChain 체인 C (`?squad_no=&zone=`, 참석자, 팀·수비 보기마다 한 번) | 200 · 403 · 404 · 429 |
| PUT | `/events/{event_id}/tactics/{play_key}/slots` | 자리 바꿔 저장 · 빈 목록이면 추천 배치로 (매니저) | 200 · 400 · 403 · 404 · 422 |
| GET | `/teams/{team_id}/plays` | 팀이 직접 만든 전술 목록 (팀원) | 200 · 403 |
| POST | `/teams/{team_id}/plays` | 팀 전술 만들기 — `roles` 를 비우면 규칙 추출, `opp_defense` · `screen_call` 가정한 상대 수비 (팀원) | 201 · 400 · 403 · 422 |
| POST | `/teams/{team_id}/plays:check` | 재생 가능성 검사 + 역할 자동 추출, 저장 안 함 (팀원) | 200 · 400 · 403 |
| POST | `/teams/{team_id}/plays:ai-roles` | AI 역할 설명 — LangChain 체인 D. 역할은 보낸 그대로, 자리마다 이유만. 실패하면 규칙이 읽은 이유 (팀원) | 200 · 400 · 403 · 422 · 429 |
| GET | `/teams/{team_id}/plays/{play_id}` | 팀 전술 보기 (팀원) | 200 · 403 · 404 |
| PUT | `/teams/{team_id}/plays/{play_id}` | 팀 전술 고치기 — 역할이 바뀌면 저장한 자리 배치 삭제 (만든 사람 · 매니저) | 200 · 400 · 403 · 404 · 422 |
| DELETE | `/teams/{team_id}/plays/{play_id}` | 팀 전술 지우기 — 자리 배치 · 댓글 · 별표 함께 (만든 사람 · 매니저) | 204 · 403 · 404 |
| GET | `/teams/{team_id}/tactics/stars` | 별표한 전술 `{play_keys, can_edit}` (팀원) | 200 · 403 |
| PUT | `/teams/{team_id}/tactics/{play_key}/star` | 별표 달기 (매니저) | 200 · 403 · 404 |
| DELETE | `/teams/{team_id}/tactics/{play_key}/star` | 별표 떼기 (매니저) | 200 · 403 · 404 |
| GET | `/teams/{team_id}/tactics/{play_key}/comments` | 전술 댓글 (팀원) | 200 · 403 · 404 |
| POST | `/teams/{team_id}/tactics/{play_key}/comments` | 댓글 쓰기 (팀원, 500자, 분당 10개) | 201 · 400 · 403 · 404 · 429 |
| DELETE | `/teams/{team_id}/tactic-comments/{comment_id}` | 댓글 지우기 (쓴 사람 · 매니저) | 204 · 403 · 404 |

### 관리자

| Method | Path | 기능 | 응답 코드 |
| --- | --- | --- | --- |
| GET | `/admin/users` | 전체 사용자 검색 | 200 |
| GET | `/admin/players/{player_id}/raw` | 선수 원시 데이터 열람 | 200 · 403 |
| PATCH | `/admin/players/{player_id}/rating` | 실력 지표 수동 보정 — 재계산 출발점에 더하는 오프셋 `admin_adjust`(±50)로 저장해 설문 · 정렬 · 쿼터 재계산 뒤에도 남는다. 대상에는 `ADMIN_ADJUST` 이력 한 줄, 여파로 바뀐 다른 선수에게는 "관리자 조정 반영"(ref_id = 보정한 선수) 이력, 감사 로그 `after.affected_players` 에 그 인원수 | 200 · 400 · 403 |
| GET | `/admin/audit-logs` | 감사 로그 조회 | 200 |
| GET | `/admin/teams` | 팀 목록 (승인 대기 우선) | 200 |
| POST | `/admin/teams/{team_id}:approve` | 팀 승인 | 200 |
| POST | `/admin/teams/{team_id}:reject` | 팀 승인 거절 | 200 |

### 시스템

| Method | Path | 기능 | 응답 코드 |
| --- | --- | --- | --- |
| GET | `/health` | 헬스 체크 | 200 |

## 5. 화면 ↔ API 대응

| 화면 | 사용 API |
| --- | --- |
| S-01/02/24 인증 | POST /auth/signup, POST /auth/login, POST /auth/refresh, GET /auth/kakao/login-url, GET /auth/kakao/callback, POST /auth/kakao/link, DELETE /auth/kakao/link, POST /auth/logout-all |
| S-03 설문 · S-23 내 위치 | GET /surveys/onboarding, POST /surveys/onboarding/responses, GET …/responses/me, PUT /surveys/onboarding/responses, PUT /teams/{id}/self-rank |
| S-04 홈 · S-17 프로필 | GET /me, PATCH /me, GET /me/teams, GET /me/profile, PUT /me/positions, GET /players/{id}/stats |
| S-27 시작 안내 | GET /me, GET/PUT /me/tutorial |
| S-28 전술 탭 · S-29 전술판 · S-14 이 팀에 맞는 전술 | GET /tactics/presets, GET /teams/{id}/plays, GET /teams/{id}/tactics/stars, PUT/DELETE /teams/{id}/tactics/{play_key}/star, GET /events/{id}/tactics/recommend(S-14만), POST /events/{id}/tactics/ai-recommend, GET/PUT /events/{id}/tactics/{play_key}[/slots], GET /teams/{id}/plays/{play_id}, GET/POST /teams/{id}/tactics/{play_key}/comments, DELETE /teams/{id}/tactic-comments/{id} |
| S-30 전술 편집기 | POST /teams/{id}/plays:check, POST /teams/{id}/plays:ai-roles, POST /teams/{id}/plays, GET/PUT/DELETE /teams/{id}/plays/{play_id} |
| S-25 기록 탭 | GET /players/{id}/stats, GET /teams/{id}/stats/periods, GET /teams/{id}/stats/monthly-margin, GET /me/badges |
| 연말 리캡 (홈 띠 · 리캡 화면) | GET /teams/{id}/recap |
| S-17 프로필 사진 | POST /me/avatar, DELETE /me/avatar, GET /users/{id}/avatar |
| S-04/S-07 게스트 기록 확인 | GET /me/guest-claims, POST /players/{id}:claim |
| S-05/06/07 팀 | POST /teams, POST /teams/join, GET /teams/{id}, GET /teams/{id}/players, GET /teams/{id}/events, GET /events/{id}/assignment/adopted |
| S-08 팀 관리 · S-19 정렬 · S-20 지표 · S-21 리더보드 | PATCH /teams/{id}, POST …/code:regenerate, PATCH …/players/{pid}/role, PUT …/players/{pid}/positions, DELETE …/players/{pid}, POST …/players/{pid}:unremove, POST /teams/{id}:transfer-owner, GET …/guests/merge-candidates, POST …/merge-candidates:dismiss, GET …/guests/merged, POST /players/{id}:merge, :unmerge, GET/POST /teams/{id}/rankings, GET /players/{id}/stats, GET /teams/{id}/stats/leaderboard |
| S-09/10/11 일정·참석·게스트 | POST /teams/{id}/events, GET/PATCH/DELETE /events/{id}, POST /events/{id}/rsvp:close, PUT /events/{id}/attendance, PUT /events/{id}/attendances/{pid}, GET /events/{id}/attendances, POST/PATCH/DELETE /events/{id}/guests…, GET /events/{id}/guests/presets |
| S-12/13/14 배정 | POST /assignments/candidates/{id}/ai-explanation, GET /events/{id}/assignment/adopted/ai-message, GET /events/{id}/assignment/suggestions, POST /events/{id}/assignments:validate, POST /events/{id}/assignments, GET /events/{id}/assignments/last-constraints, GET /assignments/runs/{id}, PATCH /assignments/candidates/{id}, POST …:reset, POST …:adopt, GET /events/{id}/assignment/adopted |
| S-15 쿼터 · S-22 지난 기록 | GET/PUT/POST /events/{id}/quarters, PATCH/DELETE /quarters/{id} (+ 일정·참석·게스트 API) |
| S-16 투표 | GET/POST /events/{id}/post-game-survey, GET …/candidates, GET …/share-message |
| S-18 관리자 | GET /admin/users, GET /admin/teams, POST /admin/teams/{id}:approve|:reject, GET /admin/players/{id}/raw, PATCH /admin/players/{id}/rating, GET /admin/audit-logs |
