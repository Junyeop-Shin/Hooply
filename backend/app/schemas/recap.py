"""연말 리캡 스키마 — `GET /teams/{team_id}/recap` 응답 (FR-70).

팀의 한 해를 돌아보는 요약(`RecapTeam`, 팀원 모두 같은 내용)과 부른 사람 자신의 기록(`RecapMe`)이다.
저장해 둔 집계가 아니라 부를 때마다 쿼터 기록에서 다시 센다 — 나중에 넣은 기록도 그대로 반영된다.

남의 실력 수치 · 등급 · 잔차 · 마진은 싣지 않는다 (설계 규칙 2). 여기 있는 숫자는 쿼터 수 · 득점 · 승패뿐이다.
팀(squad)은 번호로만 준다 — 1 블랙 · 2 화이트 · 3 레드. 이름과 색은 화면이 입힌다.
필드 이름은 화면의 `frontend/src/api/types.ts` 와 글자 그대로 맞춘다.
"""

import datetime as dt

from pydantic import BaseModel, Field


class RecapSquad(BaseModel):
    """팀(블랙 · 화이트 · 레드) 하나의 한 해 합계."""

    squad_no: int = Field(description="팀 번호 — 1 블랙 · 2 화이트 · 3 레드")
    points: int = Field(description="그 팀이 넣은 점수의 합")
    quarter_wins: int = Field(description="그 팀이 이긴 쿼터 수")


class RecapCount(BaseModel):
    """사람 한 명과 쿼터 수 — 출전 상위, 같이 뛴 사람, 가장 많이 상대한 사람에 쓴다."""

    name: str
    quarters: int


class RecapDuo(BaseModel):
    """올해의 콤비 — 같은 편으로 10쿼터 이상 뛴 팀원 두 사람 중 (승 − 패) ÷ 함께 뛴 쿼터가 높은 짝."""

    rank: int = Field(description="순위 (1부터). 비율과 함께 뛴 쿼터가 모두 같으면 같은 순위 — 1 · 1 · 3")
    names: list[str] = Field(min_length=2, max_length=2, description="두 사람 이름 (이름순)")
    together: int = Field(description="같은 편으로 뛴 쿼터 수")
    wins: int = Field(description="그중 이긴 쿼터 수")
    losses: int = Field(description="그중 진 쿼터 수 (나머지는 무승부)")


class RecapPartner(BaseModel):
    """나의 최고의 파트너 — 같은 편으로 8쿼터 이상 뛴 사람 중 (승 − 패) ÷ 함께 뛴 쿼터가 가장 높은 사람."""

    name: str
    together: int = Field(description="같은 편으로 뛴 쿼터 수")
    wins: int = Field(description="그중 이긴 쿼터 수")
    losses: int = Field(description="그중 진 쿼터 수 (나머지는 무승부)")


class RecapBestQuarter(BaseModel):
    """내가 뛴 쿼터 중 가장 크게 이긴 쿼터."""

    date: dt.date = Field(description="그 쿼터를 뛴 날")
    quarter_no: int
    our_score: int = Field(description="그 쿼터에 내 편이 넣은 점수")
    their_score: int = Field(description="상대편이 넣은 점수")
    our_names: list[str] = Field(description="그 쿼터에 내 편으로 뛴 사람 (나 포함, 게스트 포함, 이름순)")
    their_names: list[str] = Field(description="그 쿼터에 상대편으로 뛴 사람 (이름순)")


class RecapBestDay(BaseModel):
    """3쿼터 이상 뛴 날 중 가장 많이 이긴 날."""

    date: dt.date
    quarters: int = Field(description="그날 뛴 쿼터 수")
    wins: int = Field(description="그중 이긴 쿼터 수")


class RecapTeam(BaseModel):
    """팀의 한 해 — 팀원 모두에게 같은 내용."""

    team_name: str
    first_date: dt.date | None = Field(description="그 해 첫 일정의 날짜. 일정이 없으면 null")
    last_date: dt.date | None = Field(description="그 해 마지막(오늘까지) 일정의 날짜")
    events_total: int = Field(description="그 해 일정 수 — 오늘(Asia/Seoul)까지, 취소한 일정 제외")
    recorded_days: int = Field(description="그중 쿼터 기록이 하나라도 있는 일정 수")
    quarters_total: int = Field(description="기록한 쿼터 수")
    squads: list[RecapSquad] = Field(description="팀 번호 오름차순. 기록한 쿼터에 선 팀만")
    quarter_draws: int = Field(description="비긴 쿼터 수")
    players_total: int = Field(description="한 쿼터라도 뛴 사람 수 (게스트 포함, 회원과 합친 게스트는 그 회원으로 한 번)")
    guests_total: int = Field(description="그중 아직 게스트인 사람 수 (회원과 합치지 않은 게스트)")
    most_quarters: list[RecapCount] = Field(description="출전 쿼터가 많은 팀원 3명")
    best_duos: list[RecapDuo] = Field(description="올해의 콤비 세 짝까지 (순위순). 조건을 채운 짝이 없으면 빈 목록")


class RecapMe(BaseModel):
    """부른 사람 자신의 한 해. 게스트 시절 기록을 합친 회원이면 그 기록까지."""

    name: str
    attended: int = Field(description="참석한 일정 수 — 참석 응답이거나 그날 한 쿼터라도 뛰었으면 참석")
    attendance: list[bool] = Field(description="센 일정마다 하나씩(날짜순), 참석이면 true. 길이 = `team.events_total`")
    quarters: int = Field(description="뛴 쿼터 수")
    minutes: int = Field(description="뛴 쿼터 길이의 합(분)")
    points_for: int = Field(description="내가 뛴 쿼터에서 내 편이 넣은 점수의 합")
    quarter_wins: int
    quarter_draws: int
    quarter_losses: int
    teammates: list[RecapCount] = Field(description="같은 편으로 가장 많이 뛴 3명 (게스트 포함)")
    best_partner: RecapPartner | None = Field(description="최고의 파트너. 조건을 채운 사람이 없으면 null")
    most_faced: RecapCount | None = Field(description="상대편으로 가장 많이 만난 사람")
    best_quarter: RecapBestQuarter | None = Field(description="가장 크게 이긴 쿼터. 이긴 쿼터가 없으면 null")
    best_day: RecapBestDay | None = Field(description="3쿼터 이상 뛰고 1승 이상인 날 중 가장 많이 이긴 날")


class RecapView(BaseModel):
    """`GET /teams/{team_id}/recap` 응답.

    열리는 시각 전에는 매니저만 미리 본다 — 팀원에게는 `team` · `me` 가 null 이고 화면은 `opens_at` 으로 안내한다.
    닫는 시각(`closes_at`) 뒤에는 누구에게도 `team` · `me` 를 주지 않는다 — 코드는 남겨 두고 이듬해 설정만 바꿔 다시 연다.
    """

    year: int = Field(description="집계하는 해 (설정 `recap_year`)")
    opens_at: dt.datetime = Field(description="팀원에게 열리는 시각 (설정 `recap_open_at`, 시간대 포함)")
    is_open: bool = Field(description="지금이 `opens_at` 이후인지")
    closes_at: dt.datetime = Field(description="닫는 시각 — 이듬해 1월 3일 23:59:59 (Asia/Seoul). 홈 띠도 이때까지")
    is_closed: bool = Field(description="지금이 `closes_at` 뒤인지. 그러면 `team` · `me` 가 null 이고 `show_banner` 는 false")
    show_banner: bool = Field(description="홈 띠를 보일지 — 열린 뒤 이듬해 1월 3일 23:59:59 (Asia/Seoul) 까지, 기록한 쿼터가 있는 팀만")
    team: RecapTeam | None = Field(description="팀 요약. 열리기 전의 팀원, 그리고 닫은 뒤에는 모두에게 null")
    me: RecapMe | None = Field(description="내 기록. 열리기 전의 팀원, 이 팀 소속이 아닌 전역 ADMIN, 그리고 닫은 뒤에는 모두에게 null")
