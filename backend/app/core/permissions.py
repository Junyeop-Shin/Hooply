"""팀 단위 권한 판단 — "이 사용자가 이 팀에서 무엇을 할 수 있는가" (3.1절 액터 정의, 3.3절 권한 매트릭스).

읽기만 하는 순수 판단 함수만 둔다. 예외를 던지지 않고 참/거짓(또는 행)만 돌려주므로, 어떤 오류 코드로
막을지는 부르는 쪽이 정한다.

- HTTP 진입점은 `app.api.deps` 의 의존성(`TeamManager` · `EventManager` · `RunManager` …)이 이 함수들로 검사한다.
- 서비스가 "매니저면 더 보여 준다 / 마감 뒤에도 된다" 처럼 분기할 때도 여기 것을 쓴다
  (`guest_service.is_manager` 등 예전 이름은 `guest_service` 가 그대로 재노출한다).

이 모듈은 `app.models` 만 import 한다 — `app.services` · `app.api` 를 import 하면 순환이 생긴다.
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AssignmentCandidate, AssignmentRun, Player, User
from app.models.enums import GlobalRole, PlayerStatus, TeamRole


def caller_player(db: Session, user: User, team_id: int) -> Player | None:
    """호출자의 이 팀 players 행 (ACTIVE). 없으면 None — 탈퇴(LEFT)·제외(REMOVED)도 None."""
    return db.scalar(
        select(Player).where(Player.team_id == team_id, Player.user_id == user.id, Player.status == PlayerStatus.ACTIVE)
    )


def is_manager(db: Session, user: User, team_id: int) -> bool:
    """이 팀의 매니저이거나 전역 ADMIN 인가. ADMIN 이면 팀 소속을 조회하지 않는다 (쿼리 0번)."""
    if user.global_role == GlobalRole.ADMIN:
        return True
    me = caller_player(db, user, team_id)
    return me is not None and me.role == TeamRole.MANAGER


def has_adopted_assignment(db: Session, event_id: int) -> bool:
    """이 일정에 확정된 팀 배정이 있는가 — 기록원이 기록할 수 있는 일정의 조건."""
    return db.scalar(
        select(AssignmentCandidate.id)
        .join(AssignmentRun, AssignmentRun.id == AssignmentCandidate.run_id)
        .where(AssignmentRun.event_id == event_id, AssignmentCandidate.is_adopted.is_(True))
        .limit(1)
    ) is not None


def can_manage_guest(db: Session, user: User, guest: Player) -> bool:
    """스펙 3절: (지금도 팀에 있는 등록자 본인) OR (팀 매니저) OR ADMIN. 팀을 나간 등록자는 고칠 수 없다."""
    if guest.created_by == user.id and caller_player(db, user, guest.team_id) is not None:
        return True
    return is_manager(db, user, guest.team_id)
