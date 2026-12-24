"""공통 의존성 — DB 세션, 현재 사용자, 전역/팀 단위 권한 (3.1절 액터 정의, 3.3절 권한 매트릭스).

권한은 **전역 권한**(`users.global_role`: ADMIN/USER)과 **팀 단위 권한**(`players.role`:
MANAGER/RECORDER/PLAYER)으로 나뉜다. 기록원(RECORDER)은 경기 기록을 쓰는 것 말고는 일반 팀원과 같다 —
매니저 검사(`role == MANAGER`)를 통과하지 못하므로 실력 지표가 내려가는 응답은 그대로 받지 못한다. 한 사람이 A팀에서는 매니저, B팀에서는 플레이어일 수 있으므로 팀 권한은
항상 "이 팀에서의 `players` 행"을 통해 판단한다.

의존성 체인 (라우터에서는 `Annotated` 별칭으로 사용)

    Bearer 토큰 ──get_current_user──▶ User (CurrentUser)
        ├─ require_admin ─────────────▶ User (AdminUser)          global_role == ADMIN
        ├─ get_team_or_404(team_id) ──▶ Team
        │     └─ require_team_member ─▶ Player (TeamMember)       이 팀의 ACTIVE players 행
        │           └─ require_team_manager ▶ Player (TeamManager) role == MANAGER
        ├─ get_event_or_404(event_id) ▶ Event
        │     └─ require_event_member ▶ Player (EventMember)      event.team_id 기준 동일 흐름
        │           ├─ require_event_manager ▶ Player (EventManager)
        │           └─ require_event_recorder ▶ Player (EventRecorder) 매니저, 또는 기록원 + 확정된 팀 배정
        ├─ require_run/candidate/guest_manager(경로의 그 ID) ▶ 그 행 (RunManager · CandidateManager · GuestManager)
        │     행을 읽고 → 그 행이 속한 팀의 매니저인지 (core/permissions.is_manager)
        └─ require_quarter_recorder(quarter_id) ▶ Quarter (QuarterRecorder)   그 팀의 매니저 · 기록원인지

각 단계가 던지는 오류 (7.4절)
- 토큰 없음·만료·위조·삭제된 계정        → `401 TOKEN_EXPIRED`
- ADMIN이 아님                            → `403 FORBIDDEN_ROLE`
- 팀/일정 없음                            → `404 NOT_FOUND`
- 그 팀의 활성 참가자가 아님              → `403 NOT_A_MEMBER`
- 팀원이지만 매니저가 아님                → `403 FORBIDDEN_ROLE`
- 배정 실행·배정안·쿼터·게스트 ID 경로    → 행 없음 `404 NOT_FOUND`, 그 팀 매니저가 아님 `403 FORBIDDEN_ROLE`
  (팀원이 아닌 사람도 `NOT_A_MEMBER` 가 아니라 `FORBIDDEN_ROLE` 이다 — 팀·일정 경로와 다르다)

ADMIN "가상 매니저": 전역 ADMIN이 소속되지 않은 팀의 리소스에 접근하면 DB에 없는 임시
`Player(role=MANAGER, id=None)` 객체를 돌려주어 매니저 검사를 통과시킨다. 라우터는 `me.id`가 비어
있으면 "이 팀의 실제 참가자가 아님"으로 해석해야 한다 (예: `teams.get_team`의 `my_player_id`).
"""

from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import Depends, Path
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.core import errors, permissions
from app.core.i18n import L
from app.core.security import decode_token
from app.db.session import get_db
from app.models import AssignmentCandidate, AssignmentRun, Event, Player, Quarter, Team, User
from app.models.enums import GlobalRole, TeamRole
from app.services import assignment_service, guest_service, quarter_service

# auto_error=False: 토큰이 없어도 FastAPI 기본 403 대신 우리 규약의 401 TOKEN_EXPIRED를 낸다.
_bearer = HTTPBearer(auto_error=False)

DB = Annotated[Session, Depends(get_db)]
"""요청 단위 SQLAlchemy 세션. 라우터가 직접 commit 한다."""


def get_current_user(
    db: DB, cred: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)]
) -> User:
    """`Authorization: Bearer <access_token>`을 검증해 로그인 사용자를 돌려준다.

    access 토큰(30분)의 서명·만료·`type=access`를 확인하고 `sub`의 user_id로 `users`를 조회한다.
    삭제된 계정(`deleted_at` 있음)은 유효한 토큰이라도 거부한다.

    오류: `401 TOKEN_EXPIRED` — 헤더 없음, 만료, 위조, refresh 토큰을 잘못 보냄, 삭제된 계정,
    비밀번호를 바꾸기 전에 발급된 토큰(`users.token_version` 불일치).
    """
    if cred is None:
        raise errors.TokenExpired(L("로그인해 주세요.", "Please log in."))
    decoded = decode_token(cred.credentials, "access")
    if decoded is None:
        raise errors.TokenExpired()
    user_id, version = decoded
    user = db.get(User, user_id)
    if user is None or user.deleted_at is not None or user.token_version != version:
        raise errors.TokenExpired()  # 세대가 다르면 비밀번호를 바꾸기 전에 받은 토큰 (다른 기기 로그아웃)
    _touch_last_seen(db, user)
    return user


LAST_SEEN_STEP = timedelta(minutes=10)


def _touch_last_seen(db: Session, user: User) -> None:
    """마지막 접속을 남긴다 — 요청마다 쓰지 않고 10분이 지났을 때만 (쓰기 한 번 · 커밋 한 번)."""
    now = datetime.now(UTC)
    if user.last_seen_at is not None and now - user.last_seen_at < LAST_SEEN_STEP:
        return
    db.execute(update(User).where(User.id == user.id).values(last_seen_at=now))
    db.commit()
    user.last_seen_at = now


CurrentUser = Annotated[User, Depends(get_current_user)]
"""로그인 사용자. 401 TOKEN_EXPIRED 가능."""


def require_admin(user: CurrentUser) -> User:
    """전역 ADMIN만 통과시킨다 (관리자 라우터 전용).

    오류: `403 FORBIDDEN_ROLE` — `users.global_role != ADMIN`.
    """
    if user.global_role != GlobalRole.ADMIN:
        raise errors.ForbiddenRole()
    return user


AdminUser = Annotated[User, Depends(require_admin)]
"""전역 관리자. 401 TOKEN_EXPIRED / 403 FORBIDDEN_ROLE 가능."""


def get_team_or_404(db: DB, team_id: Annotated[int, Path()]) -> Team:
    """경로의 `team_id`로 팀을 찾는다. 소속 여부는 검사하지 않는다.

    오류: `404 NOT_FOUND` — 팀 없음.
    """
    team = db.get(Team, team_id)
    if team is None:
        raise errors.NotFound(L("팀을 찾을 수 없어요.", "Couldn't find the team."))
    return team


def require_team_member(db: DB, user: CurrentUser, team: Annotated[Team, Depends(get_team_or_404)]) -> Player:
    """소속 팀원(또는 ADMIN)만 통과. 반환값은 이 팀에서의 `players` 행.

    ADMIN이 비소속 팀에 접근하면 DB에 없는 가상 매니저 `Player(role=MANAGER)`를 돌려준다
    (`id`가 None이므로 라우터에서 실제 참가자와 구분 가능).

    오류: `404 NOT_FOUND` — 팀 없음. `403 NOT_A_MEMBER` — 활성 참가자가 아니고 ADMIN도 아님.
    """
    player = permissions.caller_player(db, user, team.id)  # 이 팀의 ACTIVE players 행 (탈퇴·제외면 None)
    if player is None:
        if user.global_role == GlobalRole.ADMIN:
            return Player(team_id=team.id, user_id=user.id, role=TeamRole.MANAGER)  # 가상 매니저
        raise errors.NotAMember()
    return player


def require_team_manager(player: Annotated[Player, Depends(require_team_member)]) -> Player:
    """팀 매니저(또는 ADMIN 가상 매니저)만 통과.

    오류: `403 FORBIDDEN_ROLE` — 팀원이지만 `players.role != MANAGER`.
    (`require_team_member`의 404/403 NOT_A_MEMBER가 먼저 적용된다.)
    """
    if player.role != TeamRole.MANAGER:
        raise errors.ForbiddenRole()
    return player


TeamMember = Annotated[Player, Depends(require_team_member)]
"""경로 `{team_id}` 팀의 활성 참가자(또는 ADMIN 가상 매니저). 404 / 403 NOT_A_MEMBER 가능."""
TeamManager = Annotated[Player, Depends(require_team_manager)]
"""경로 `{team_id}` 팀의 매니저(또는 ADMIN). 404 / 403 NOT_A_MEMBER / 403 FORBIDDEN_ROLE 가능."""


def get_event_or_404(db: DB, event_id: Annotated[int, Path()]) -> Event:
    """경로의 `event_id`로 일정을 찾는다. 소속 여부는 검사하지 않는다.

    오류: `404 NOT_FOUND` — 일정 없음.
    """
    event = db.get(Event, event_id)
    if event is None:
        raise errors.NotFound(L("일정을 찾을 수 없어요.", "Couldn't find the event."))
    return event


def require_event_member(db: DB, user: CurrentUser, event: Annotated[Event, Depends(get_event_or_404)]) -> Player:
    """일정이 속한 팀(`event.team_id`)의 팀원(또는 ADMIN)만 통과. `require_team_member`와 같은 규칙.

    오류: `404 NOT_FOUND` — 일정 없음. `403 NOT_A_MEMBER` — 그 팀의 활성 참가자가 아님.
    """
    player = permissions.caller_player(db, user, event.team_id)
    if player is None:
        if user.global_role == GlobalRole.ADMIN:
            return Player(team_id=event.team_id, user_id=user.id, role=TeamRole.MANAGER)
        raise errors.NotAMember()
    return player


def require_event_manager(player: Annotated[Player, Depends(require_event_member)]) -> Player:
    """일정이 속한 팀의 매니저(또는 ADMIN)만 통과.

    오류: `403 FORBIDDEN_ROLE` — 팀원이지만 매니저가 아님.
    """
    if player.role != TeamRole.MANAGER:
        raise errors.ForbiddenRole()
    return player


def _check_record_role(db: Session, role: TeamRole | None, event_id: int) -> None:
    """경기 기록을 쓸 수 있는 역할인가 — 매니저는 언제나, 기록원은 팀 배정이 확정된 일정에서만. 아니면 `403 FORBIDDEN_ROLE`.

    기록원은 실력 지표를 못 보는 팀원이다. 확정된 팀이 있어야 그 명단대로 기록할 수 있고, 참석자만으로 기록하거나
    일정째 새로 만드는 일(지난 기록 추가)은 매니저만 한다.
    """
    if role == TeamRole.MANAGER:
        return
    if role != TeamRole.RECORDER:
        raise errors.ForbiddenRole()
    if not permissions.has_adopted_assignment(db, event_id):
        raise errors.ForbiddenRole(L(
            "기록원은 팀 배정이 확정된 일정만 기록할 수 있어요. 매니저에게 알려 주세요.",
            "A scorekeeper can only record events whose squads are confirmed. Let a manager know.",
        ))


def require_event_recorder(
    db: DB, event: Annotated[Event, Depends(get_event_or_404)], player: Annotated[Player, Depends(require_event_member)],
) -> Player:
    """일정이 속한 팀의 매니저(또는 ADMIN), 또는 기록원(팀 배정이 확정된 일정에서만)만 통과.

    돌려주는 값은 호출자의 `players` 행 — 매니저만 되는 일(기록 전체 삭제 등)은 라우터가 `role` 로 가른다.

    오류: `403 FORBIDDEN_ROLE` — 일반 팀원이거나, 기록원인데 확정된 팀 배정이 없음.
    """
    _check_record_role(db, player.role, event.id)
    return player


EventMember = Annotated[Player, Depends(require_event_member)]
"""경로 `{event_id}` 일정의 팀 참가자(또는 ADMIN). 404 / 403 NOT_A_MEMBER 가능."""
EventManager = Annotated[Player, Depends(require_event_manager)]
"""경로 `{event_id}` 일정의 팀 매니저(또는 ADMIN). 404 / 403 NOT_A_MEMBER / 403 FORBIDDEN_ROLE 가능."""
EventRecorder = Annotated[Player, Depends(require_event_recorder)]
"""경로 `{event_id}` 일정의 경기 기록을 쓸 수 있는 사람 — 매니저(또는 ADMIN) · 기록원(팀 배정이 확정된 일정). 404 / 403 가능."""


# ---------------------------------------------------------------------------
# 경로가 팀 · 일정 ID 가 아니라 배정 실행 · 배정안 · 쿼터 · 게스트 ID 인 엔드포인트
#
# 행을 먼저 읽고(없으면 서비스의 로드 함수가 404) 그 행이 속한 팀의 매니저인지 본다. 팀 · 일정 경로와 달리
# 팀원이 아닌 사람도 `NOT_A_MEMBER` 가 아니라 `FORBIDDEN_ROLE` 이다. ADMIN 은 가상 매니저 없이 그대로 통과한다.
#
# 아래 `require_*` 는 의존성(`RunManager` …)으로도, 일반 함수로도 쓴다. **요청 본문이 있는 엔드포인트**
# (PATCH /assignments/candidates/{id} · PATCH /quarters/{id} · POST /players/{id}:merge)는 의존성으로 걸지 않고
# 라우터 본문에서 `require_*(db, user, id)` 로 직접 부른다 — 의존성은 본문 검증보다 먼저 실행되므로, 의존성으로
# 걸면 "본문 형식 오류(400)가 404 · 403 보다 먼저" 이던 순서가 뒤집힌다.
# ---------------------------------------------------------------------------


def _require_event_team_manager(db: Session, user: User, event_id: int) -> None:
    """그 일정이 속한 팀의 매니저(또는 ADMIN)가 아니면 `403 FORBIDDEN_ROLE`."""
    event = db.get(Event, event_id)
    if not permissions.is_manager(db, user, event.team_id):
        raise errors.ForbiddenRole()


def require_run_manager(db: DB, user: CurrentUser, run_id: Annotated[int, Path()]) -> AssignmentRun:
    """경로의 `run_id`(배정 실행)가 속한 팀의 매니저(또는 ADMIN)만 통과. 반환값은 그 실행(후보안 · 제약 포함).

    오류: `404 NOT_FOUND` — 실행 없음. `403 FORBIDDEN_ROLE` — 그 팀의 매니저가 아님.
    """
    run_row = assignment_service.get_run(db, run_id)
    _require_event_team_manager(db, user, run_row.event_id)
    return run_row


def require_candidate_manager(db: DB, user: CurrentUser, candidate_id: Annotated[int, Path()]) -> AssignmentCandidate:
    """경로의 `candidate_id`(배정안)가 속한 팀의 매니저(또는 ADMIN)만 통과. 반환값은 그 배정안(팀 · 슬롯 · 실행 포함).

    오류: `404 NOT_FOUND` — 배정안 없음. `403 FORBIDDEN_ROLE` — 그 팀의 매니저가 아님.
    """
    cand = assignment_service.load_candidate(db, candidate_id)
    _require_event_team_manager(db, user, cand.run.event_id)
    return cand


def require_quarter_recorder(db: DB, user: CurrentUser, quarter_id: Annotated[int, Path()]) -> Quarter:
    """경로의 `quarter_id`(쿼터)가 속한 팀의 매니저(또는 ADMIN) · 기록원만 통과. 반환값은 그 쿼터(라인업 포함).

    기록원은 팀 배정이 확정된 일정의 쿼터만 (`_check_record_role`). 매니저만 되는 일(마지막 쿼터 삭제)은 라우터가
    `permissions.is_manager` 로 가른다.

    오류: `404 NOT_FOUND` — 쿼터 없음. `403 FORBIDDEN_ROLE` — 그 팀의 매니저 · 기록원이 아님.
    """
    q = quarter_service.get_quarter(db, quarter_id)
    if user.global_role != GlobalRole.ADMIN:
        event = db.get(Event, q.event_id)
        me = permissions.caller_player(db, user, event.team_id)
        _check_record_role(db, me.role if me is not None else None, event.id)
    return q


def require_guest_manager(db: DB, user: CurrentUser, player_id: Annotated[int, Path()]) -> Player:
    """경로의 `player_id`(게스트)가 속한 팀의 매니저(또는 ADMIN)만 통과. 반환값은 그 게스트 행.

    경로 매개변수 이름이 `guest_player_id` 인 엔드포인트(`:merge`)는 의존성으로 걸 수 없어 직접 부른다.

    오류: `404 NOT_FOUND` — 그런 사람 없음. `400 VALIDATION_ERROR` — 게스트가 아님.
    `403 FORBIDDEN_ROLE` — 그 팀의 매니저가 아님.
    """
    guest = guest_service.require_guest(db, player_id)
    if not permissions.is_manager(db, user, guest.team_id):
        raise errors.ForbiddenRole()
    return guest


RunManager = Annotated[AssignmentRun, Depends(require_run_manager)]
"""경로 `{run_id}` 배정 실행 — 그 팀의 매니저(또는 ADMIN)만. 404 / 403 FORBIDDEN_ROLE 가능."""
CandidateManager = Annotated[AssignmentCandidate, Depends(require_candidate_manager)]
"""경로 `{candidate_id}` 배정안 — 그 팀의 매니저(또는 ADMIN)만. 404 / 403 FORBIDDEN_ROLE 가능."""
QuarterRecorder = Annotated[Quarter, Depends(require_quarter_recorder)]
"""경로 `{quarter_id}` 쿼터 — 그 팀의 매니저(또는 ADMIN) · 기록원만. 404 / 403 FORBIDDEN_ROLE 가능."""
GuestManager = Annotated[Player, Depends(require_guest_manager)]
"""경로 `{player_id}` 게스트 — 그 팀의 매니저(또는 ADMIN)만. 404 / 400(게스트 아님) / 403 FORBIDDEN_ROLE 가능."""
