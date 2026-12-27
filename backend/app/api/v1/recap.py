"""연말 리캡 — 팀의 한 해 요약과 내 기록 (FR-70).

저장해 둔 집계 없이 부를 때마다 쿼터 기록에서 다시 센다 (`services/recap_service.py`). 집계하는 해와 팀원에게 열리는 시각은
설정(`recap_year` · `recap_open_at`)이 정한다 — 그 전에는 매니저만 미리 본다.

엔드포인트
- GET /teams/{team_id}/recap    팀 요약 + 내 기록 (구현됨)
"""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import DB, TeamMember, get_team_or_404
from app.models import Team
from app.schemas.recap import RecapView
from app.services import recap_service

router = APIRouter(tags=["경기 후 설문 · 통계"])


@router.get("/teams/{team_id}/recap", response_model=RecapView, summary="연말 리캡 (팀의 한 해 · 내 기록)")
def team_recap(db: DB, me: TeamMember, team: Annotated[Team, Depends(get_team_or_404)]):
    """팀의 한 해 요약(`team`)과 부른 사람 자신의 기록(`me`). 쿼리 파라미터는 없다 — 해는 설정이 정한다.

    - **권한:** 팀원 또는 ADMIN.
    - **처리:** 그 해 1월 1일부터 오늘(Asia/Seoul)까지의 취소하지 않은 일정과 그 쿼터 기록을 부를 때마다 다시 센다 —
      나중에 넣은 기록도 바로 반영된다. 회원과 합친 게스트는 그 회원으로 세고, 3팀인 날은 쿼터마다 선 두 팀으로 센다.
      참석은 참석 응답이 있거나 그날 한 쿼터라도 뛴 것. 최고의 파트너는 같은 편 8쿼터 이상, 최고의 듀오는 팀원끼리
      10쿼터 이상이면서 승이 패보다 많은 짝 중 (승 − 패) ÷ 함께 뛴 쿼터가 가장 높은 쪽이다.
    - **열림:** `is_open` 은 지금이 `opens_at` 이후인지. 그 전에는 매니저만 미리 보고 팀원에게는 `team` · `me` 가 null.
      `show_banner` 는 열린 뒤 이듬해 1월 3일 23:59:59(`closes_at`) 까지 true. 그 뒤에는 `is_closed` 가 true 이고 누구에게도
      `team` · `me` 를 주지 않는다 (코드는 남겨 두고 이듬해 설정만 바꿔 다시 연다).
      이 팀 소속이 아닌 전역 ADMIN 에게는 `me` 가 null.
    - **비공개:** 남의 실력 수치 · 등급 · 마진은 싣지 않는다. 쿼터 수 · 득점 · 승패뿐이다.
    - **오류:** `404 NOT_FOUND`, `403 NOT_A_MEMBER`. 기록이 없는 팀은 오류가 아니라 0 · 빈 목록 · null.
    - **상태:** `구현됨`.
    - **설계서:** FR-70.
    """
    return recap_service.team_recap(db, team, me)
