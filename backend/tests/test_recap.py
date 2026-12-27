"""연말 리캡 (FR-70) — 팀의 한 해 기록 요약과 내 숫자. `GET /teams/{team_id}/recap`

- 계산(`recap_service.Season`)은 DB 를 모른다 — 손으로 만든 작은 시즌으로 숫자를 하나씩 확인한다
- 열리는 시각 전에는 매니저만 미리 보고, 팀원에게는 `team` · `me` 가 null 이다
- 합친 게스트는 그 회원으로, 3팀인 날은 쿼터마다 선 두 팀으로 센다. 취소한 일정 · 다른 해 · 아직 오지 않은 일정은 세지 않는다

DB 를 쓰는 테스트는 "지금" 을 서비스 함수의 `now` 인자로 넘기고, 화면 경로(HTTP)는 열리는 시각 설정을 바꿔서 본다 —
실제 시계가 언제든 같은 결과가 나오게.
"""

import contextlib
import datetime as dt
from zoneinfo import ZoneInfo

from sqlalchemy import event as sa_event
from sqlalchemy import select, update

from app.core.config import DEFAULT_RECAP_OPEN_AT, Settings, get_settings
from app.db.session import SessionLocal, engine
from app.models import Event, EventAttendance, Player, Quarter, QuarterLineup, Team, User
from app.models.enums import AttendanceStatus, EventStatus, GlobalRole, Side, TeamRole
from app.services import recap_service
from app.services.recap_service import EventRow, PersonRow, QuarterRow, Season
from tests.test_quarters import BOT5, TOP5, _event, _lineups
from tests.test_ranking_assignment import club  # noqa: F401 — 12명 팀 픽스처 재사용

API = "/api/v1"
KST = ZoneInfo("Asia/Seoul")
OPENING = dt.datetime(2026, 12, 27, 0, 0, tzinfo=KST)  # 기본 설정의 열리는 시각
AFTER = dt.datetime(2026, 12, 28, 12, 0, tzinfo=KST)  # 열린 다음 날 낮

# 응답 계약 — 화면(frontend/src/api/types.ts)이 이 이름 그대로 읽는다. 실력 수치 · 등급 · 마진 칸은 없다
VIEW_KEYS = {"year", "opens_at", "is_open", "closes_at", "is_closed", "show_banner", "team", "me"}
TEAM_KEYS = {
    "team_name", "first_date", "last_date", "events_total", "recorded_days", "quarters_total", "squads", "quarter_draws",
    "players_total", "guests_total", "most_quarters", "best_duos",
}
ME_KEYS = {
    "name", "attended", "attendance", "quarters", "minutes", "points_for", "quarter_wins", "quarter_draws", "quarter_losses",
    "teammates", "best_partner", "most_faced", "best_quarter", "best_day",
}


def D(day: str) -> dt.date:
    return dt.date.fromisoformat(day)


# ---------------------------------------------------------------------------
# 계산만 — DB 없이 손으로 만든 시즌
# ---------------------------------------------------------------------------

NAMES = {1: "가람", 2: "나래", 3: "다솜", 4: "라온", 5: "마루", 6: "바다", 7: "사랑", 8: "아름", 9: "자람", 10: "차오", 11: "카이"}
A, B = [1, 2, 3, 4, 5], [6, 7, 8, 9, 10]  # 늘 같이 서는 두 편


def _members() -> list[PersonRow]:
    return [PersonRow(id=i, name=n) for i, n in NAMES.items()]


def _guest(pid: int = 12, name: str = "손님", merged_into: int | None = None) -> PersonRow:
    return PersonRow(id=pid, name=name, member=False, guest=True, merged_into=merged_into)


def _q(qid, event_id, no, black, white, score, *, squads=(1, 2), minutes=8) -> QuarterRow:
    """쿼터 한 줄. `score` = (첫째 칸 득점, 둘째 칸 득점), `squads` = (첫째 칸에 선 팀, 둘째 칸에 선 팀)."""
    return QuarterRow(
        id=qid, event_id=event_id, quarter_no=no, black_score=score[0], white_score=score[1], black=tuple(black), white=tuple(white),
        home_squad_no=squads[0], away_squad_no=squads[1], duration_min=minutes,
    )


def _small_season() -> Season:
    """네 번 모여 세 번 기록한 시즌. 나는 1번(가람) — 8쿼터 4승 2무 2패."""
    events = [EventRow(1, D("2026-03-01")), EventRow(2, D("2026-03-08")), EventRow(3, D("2026-03-15")), EventRow(4, D("2026-03-22"))]
    quarters = [
        _q(101, 1, 1, A, B, (10, 6)),  # 승 +4
        _q(102, 1, 2, A, B, (5, 9)),  # 패 −4
        _q(103, 1, 3, [1, 2, 3, 4, 12], B, (7, 7), minutes=6),  # 무 — 5번 대신 게스트
        _q(201, 2, 1, [6, 2, 3, 4, 5], [1, 7, 8, 9, 10], (4, 12)),  # 나는 둘째 칸(화이트) — 승 +8
        _q(202, 2, 2, A, B, (11, 3), minutes=10),  # 승 +8 (득점은 201 보다 적다)
        _q(203, 2, 3, A, [6, 7, 8, 9, 11], (9, 8)),  # 승 +1
        _q(204, 2, 4, [11, 2, 3, 4, 5], B, (6, 6)),  # 나는 쉼
        _q(301, 3, 1, A, B, (3, 10)),  # 패 −7
        _q(302, 3, 2, [6, 7, 3, 4, 5], [1, 2, 8, 9, 10], (8, 8)),  # 나는 화이트 — 무
    ]
    # 참석 응답: 첫날은 열 명과 11번(뛰지는 않았다), 마지막 날(기록 없음)은 2 · 3번만. 나머지 날은 뛴 것으로 참석을 안다
    attended = [(1, i) for i in range(1, 12)] + [(4, 2), (4, 3)]
    return Season(events=events, people=[*_members(), _guest()], quarters=quarters, attended=attended)


# 검증: 내 기록 — 참석 목록 · 쿼터 · 시간 · 득점 · 승무패 · 같이 뛴 사람 · 가장 많이 상대한 사람 · 최고의 쿼터 · 최고의 날 · 팀 색
def test_my_numbers_for_a_small_hand_made_season():
    me = _small_season().me_view(1)
    assert set(me.model_dump()) == ME_KEYS
    assert me.name == "가람"
    assert (me.attended, me.attendance) == (3, [True, True, True, False])
    assert (me.quarters, me.minutes, me.points_for) == (8, 64, 65)
    assert (me.quarter_wins, me.quarter_draws, me.quarter_losses) == (4, 2, 2)
    # 같은 편이던 횟수 상위 3 — 같으면 이름순 (다솜 · 라온 6번씩)
    assert [(t.name, t.quarters) for t in me.teammates] == [("나래", 7), ("다솜", 6), ("라온", 6)]
    assert me.best_partner is None  # 8쿼터 이상 같이 뛴 사람이 없다
    assert (me.most_faced.name, me.most_faced.quarters) == ("바다", 8)
    # +8 이 두 번 — 우리 득점이 더 많은 쪽(12:4). 그 쿼터에 뛴 양쪽 다섯 명씩(나 포함, 이름순)
    q = me.best_quarter
    assert (q.date, q.quarter_no, q.our_score, q.their_score) == (D("2026-03-08"), 1, 12, 4)
    assert q.our_names == ["가람", "사랑", "아름", "자람", "차오"]
    assert q.their_names == ["나래", "다솜", "라온", "마루", "바다"]
    # 3쿼터 이상 뛰고 1승 이상인 날 중 가장 많이 이긴 날. 3월 15일은 두 쿼터뿐이라 후보가 아니다
    assert (me.best_day.date, me.best_day.quarters, me.best_day.wins) == (D("2026-03-08"), 3, 3)


# 검증: 팀 요약 — 일정 · 기록한 날 · 쿼터 · 팀별 득점과 이긴 쿼터 · 무승부 · 뛴 사람 · 게스트 · 출전 상위 3
def test_team_numbers_for_a_small_hand_made_season():
    team = _small_season().team_view("일요농구")
    assert set(team.model_dump()) == TEAM_KEYS
    assert (team.team_name, team.first_date, team.last_date) == ("일요농구", D("2026-03-01"), D("2026-03-22"))
    assert (team.events_total, team.recorded_days, team.quarters_total) == (4, 3, 9)
    assert [(s.squad_no, s.points, s.quarter_wins) for s in team.squads] == [(1, 63, 3), (2, 69, 3)]
    assert team.quarter_draws == 3
    assert (team.players_total, team.guests_total) == (12, 1)
    assert [(x.name, x.quarters) for x in team.most_quarters] == [("나래", 9), ("다솜", 9), ("라온", 9)]
    assert team.best_duos == []  # 10쿼터 이상 같이 뛴 짝이 없다


def _with_mates(rows) -> Season:
    """rows = (같은 편 사람, 같이 뛴 쿼터, 그중 승, 패) — 나(1)와 그 사람이 한편, 상대는 늘 9번(자람)."""
    quarters = []
    for mate, n, wins, losses in rows:
        for k in range(n):
            score = (10, 5) if k < wins else (5, 10) if k < wins + losses else (7, 7)
            quarters.append(_q(len(quarters) + 1, 1, len(quarters) + 1, [1, mate], [9], score))
    return Season(events=[EventRow(1, D("2026-05-03"))], people=_members(), quarters=quarters, attended=[])


def _partner(rows):
    p = _with_mates(rows).me_view(1).best_partner
    return p and (p.name, p.together, p.wins, p.losses)


# 검증: 최고의 파트너 — 같은 편 8쿼터 이상 · 승이 패보다 많은 사람 중 (승 − 패) ÷ 함께가 가장 높은 사람
def test_best_partner_needs_eight_quarters_and_a_winning_record():
    # 7쿼터 전승은 모자라고, 9쿼터 3승 5패(1무)는 지는 기록 — 8쿼터 5승 3패가 뽑힌다
    assert _partner([(2, 7, 7, 0), (3, 8, 5, 3), (4, 9, 3, 5)]) == ("다솜", 8, 5, 3)
    # 한 쿼터 더 같이 뛰어 8쿼터가 되면 전승인 사람이 앞선다
    assert _partner([(2, 8, 8, 0), (3, 8, 5, 3), (4, 9, 3, 5)]) == ("나래", 8, 8, 0)
    # 지는 기록 · 승패가 같은 기록뿐이면 없다
    assert _partner([(4, 9, 3, 5), (5, 10, 4, 4)]) is None
    # 비율이 같으면 더 많이 같이 뛴 사람, 그것도 같으면 이름순
    assert _partner([(2, 8, 6, 2), (3, 16, 12, 4)]) == ("다솜", 16, 12, 4)
    assert _partner([(3, 8, 6, 2), (2, 8, 6, 2)]) == ("나래", 8, 6, 2)
    # 상대편으로 가장 많이 만난 사람은 승패와 상관없다
    faced = _with_mates([(2, 7, 7, 0), (3, 8, 5, 3)]).me_view(1).most_faced
    assert (faced.name, faced.quarters) == ("자람", 15)


def _blocks(people, blocks) -> Season:
    """blocks = (한편, 상대편, 쿼터 수, 한편이 이긴 수) — 나머지 쿼터는 상대편이 이긴다."""
    quarters = []
    for ours, theirs, n, wins in blocks:
        for k in range(n):
            quarters.append(_q(len(quarters) + 1, 1, len(quarters) + 1, ours, theirs, (10, 5) if k < wins else (5, 10)))
    return Season(events=[EventRow(1, D("2026-05-03"))], people=people, quarters=quarters, attended=[])


def _duos(team) -> list[tuple]:
    return [(d.rank, d.names, d.together, d.wins, d.losses) for d in team.best_duos]


# 검증: 올해의 콤비 — 둘 다 팀원이고 같은 편 10쿼터 이상. 게스트는 회원과 합친 뒤에야 낀다
def test_best_duo_needs_ten_quarters_and_two_members():
    blocks = [
        ([1, 2], [8, 9], 10, 7),  # 가람 · 나래 10쿼터 7승 3패. 상대(아름 · 자람)는 3승 7패 — 지는 기록
        ([3, 4], [10, 11], 9, 9),  # 9쿼터 전승이지만 한 쿼터 모자란다
        ([5, 12], [6, 7], 12, 12),  # 12쿼터 전승 — 한 명이 게스트
    ]
    assert _duos(_blocks([*_members(), _guest()], blocks).team_view("팀")) == [(1, ["가람", "나래"], 10, 7, 3)]

    # 그 게스트를 회원(하늘)과 합치면 그 회원의 기록이 된다
    merged = _blocks([*_members(), PersonRow(id=13, name="하늘"), _guest(merged_into=13)], blocks).team_view("팀")
    assert _duos(merged) == [(1, ["마루", "하늘"], 12, 12, 0), (2, ["가람", "나래"], 10, 7, 3)]
    assert (merged.players_total, merged.guests_total) == (12, 0)

    # 팀을 나간 사람(나래)은 팀 요약에 이름을 올리지 않는다 — 인원 수와, 같이 뛴 사람의 내 기록에는 남는다
    gone = _blocks([PersonRow(id=i, name=n, member=i != 2) for i, n in NAMES.items()], blocks[:1])
    left = gone.team_view("팀")
    assert left.best_duos == [] and left.players_total == 4
    assert [(x.name, x.quarters) for x in left.most_quarters] == [("가람", 10), ("아름", 10), ("자람", 10)]
    partner = gone.me_view(1).best_partner
    assert (partner.name, partner.together, partner.wins, partner.losses) == ("나래", 10, 7, 3)


# 검증: 올해의 콤비는 세 짝까지 — (승 − 패) ÷ 함께 → 더 많이 함께 → 이름순. 비율과 함께 뛴 쿼터가 모두 같으면 같은 순위 (1 · 1 · 3)
def test_best_duos_are_the_top_three_with_shared_ranks():
    blocks = [
        ([1, 2], [8, 9], 10, 7),  # 가람 · 나래 10쿼터 7승 3패 (0.4) — 네 번째라 빠진다
        ([3, 4], [10, 11], 10, 8),  # 다솜 · 라온 10쿼터 8승 2패 (0.6)
        ([1, 3], [9, 10], 10, 8),  # 가람 · 다솜 10쿼터 8승 2패 (0.6) — 다솜 · 라온과 같은 순위, 이름순으로 앞
        ([5, 6], [7, 8], 20, 14),  # 마루 · 바다 20쿼터 14승 6패 (0.4) — 가람 · 나래와 비율은 같지만 더 많이 같이 뛰었다
    ]
    assert _duos(_blocks(_members(), blocks).team_view("팀")) == [
        (1, ["가람", "다솜"], 10, 8, 2),
        (1, ["다솜", "라온"], 10, 8, 2),
        (3, ["마루", "바다"], 20, 14, 6),
    ]


# 검증: 3팀인 날 — 쿼터마다 첫째 칸 · 둘째 칸에 선 팀이 다르다. 득점 · 승패 · 내 팀 색은 그 쿼터의 대진을 따른다
def test_three_squad_day_follows_the_matchup_of_each_quarter():
    quarters = [
        _q(1, 1, 1, [1, 2], [3, 4], (10, 8), squads=(1, 2)),  # 블랙 10 : 화이트 8
        _q(2, 1, 2, [3, 4], [5, 6], (6, 9), squads=(2, 3)),  # 화이트 6 : 레드 9
        _q(3, 1, 3, [5, 6], [1, 2], (7, 7), squads=(3, 1)),  # 레드 7 : 블랙 7 — 나는 둘째 칸이지만 블랙
        _q(4, 1, 4, [1, 5], [3, 4], (12, 5), squads=(3, 2)),  # 레드 12 : 화이트 5 — 이 쿼터는 레드로 뛰었다
    ]
    s = Season(events=[EventRow(1, D("2026-06-07"))], people=_members(), quarters=quarters, attended=[])
    team = s.team_view("팀")
    assert [(x.squad_no, x.points, x.quarter_wins) for x in team.squads] == [(1, 17, 1), (2, 19, 0), (3, 28, 2)]
    assert (team.quarter_draws, team.quarters_total, team.players_total) == (1, 4, 6)
    me = s.me_view(1)
    assert (me.quarters, me.minutes, me.points_for) == (3, 24, 29)
    assert (me.quarter_wins, me.quarter_draws, me.quarter_losses) == (2, 1, 0)
    assert (me.best_quarter.quarter_no, me.best_quarter.our_score, me.best_quarter.their_score) == (4, 12, 5)
    assert (me.best_quarter.our_names, me.best_quarter.their_names) == (["가람", "마루"], ["다솜", "라온"])
    assert (me.best_day.date, me.best_day.quarters, me.best_day.wins) == (D("2026-06-07"), 3, 2)
    assert [(t.name, t.quarters) for t in me.teammates] == [("나래", 2), ("마루", 1)]
    assert (me.most_faced.name, me.most_faced.quarters) == ("다솜", 2)  # 다솜 · 라온 두 번씩 — 이름순


# 검증: 합친 게스트는 어디서나 그 회원 — 게스트 행으로 남은 기록도, 두 행이 한 쿼터에 같이 있어도 한 사람으로
def test_merged_guest_is_the_member_everywhere():
    quarters = [
        _q(1, 1, 1, [12, 2], [6, 7], (9, 4)),  # 게스트 행으로 남아 있는 지난 기록
        _q(2, 1, 2, [5, 2], [6, 7], (3, 8)),  # 합친 뒤 회원 이름으로 남긴 기록
        _q(3, 1, 3, [5, 12, 2], [6, 7], (5, 5)),  # 같은 사람이 두 행 — 한 번만 센다
    ]
    s = Season(events=[EventRow(1, D("2026-04-05"))], people=[*_members(), _guest(merged_into=5)], quarters=quarters, attended=[(1, 12)])
    me = s.me_view(5)
    assert (me.name, me.quarters, me.attended, me.attendance) == ("마루", 3, 1, [True])
    assert (me.quarter_wins, me.quarter_draws, me.quarter_losses, me.points_for) == (1, 1, 1, 17)
    assert [(t.name, t.quarters) for t in me.teammates] == [("나래", 3)]
    assert s.me_view(12).quarters == 3  # 게스트 id 로 물어도 같은 사람
    team = s.team_view("팀")
    assert (team.players_total, team.guests_total) == (4, 0)
    assert [(x.name, x.quarters) for x in team.most_quarters] == [("나래", 3), ("마루", 3), ("바다", 3)]


# 검증: 기록이 없는 팀 — 오류가 아니라 0 · 빈 목록 · null
def test_season_without_records_is_zeros_and_nulls():
    s = Season(events=[], people=[PersonRow(id=1, name="가람")], quarters=[], attended=[])
    assert s.team_view("새 팀").model_dump() == {
        "team_name": "새 팀", "first_date": None, "last_date": None, "events_total": 0, "recorded_days": 0, "quarters_total": 0,
        "squads": [], "quarter_draws": 0, "players_total": 0, "guests_total": 0, "most_quarters": [], "best_duos": [],
    }
    assert s.me_view(1).model_dump() == {
        "name": "가람", "attended": 0, "attendance": [], "quarters": 0, "minutes": 0, "points_for": 0, "quarter_wins": 0,
        "quarter_draws": 0, "quarter_losses": 0, "teammates": [], "best_partner": None, "most_faced": None, "best_quarter": None,
        "best_day": None,
    }


# 검증: 기록 없이 참석 응답만 있어도 참석으로 센다
def test_attendance_counts_responses_without_records():
    days = [EventRow(1, D("2026-02-01")), EventRow(2, D("2026-02-08")), EventRow(3, D("2026-02-15"))]
    came = [(e, p) for e in (1, 2, 3) for p in (1, 2)]
    three = Season(events=days, people=_members(), quarters=[], attended=came[:-1])  # 2번은 마지막 날 빠졌다
    view = three.team_view("팀")
    assert (view.events_total, view.recorded_days) == (3, 0)
    assert three.me_view(1).attendance == [True, True, True] and three.me_view(2).attendance == [True, True, False]


# 검증: 최고의 쿼터 · 최고의 날의 동점 규칙 — 쿼터는 점수 차 → 우리 득점 → 늦은 날짜, 날은 승 → (승 − 패) → 득실 → 늦은 날짜
def test_best_quarter_and_best_day_tie_breaks():
    def season(plan):
        """plan = 날짜마다 내(1) 편 기준 (우리 득점, 상대 득점) 목록."""
        events = [EventRow(i + 1, D(day)) for i, (day, _) in enumerate(plan)]
        quarters = [
            _q(i * 10 + k, i + 1, k + 1, [1, 2], [6, 7], score)
            for i, (_, scores) in enumerate(plan) for k, score in enumerate(scores)
        ]
        return Season(events=events, people=_members(), quarters=quarters, attended=[]).me_view(1)

    # 한 번도 못 이겼으면 최고의 쿼터도, 최고의 날도 없다
    none = season([("2026-07-05", [(5, 5), (4, 6), (3, 9)])])
    assert none.best_quarter is None and none.best_day is None
    # 점수 차 · 우리 득점까지 같으면 늦은 날짜
    late = season([("2026-07-05", [(9, 6), (2, 8)]), ("2026-07-12", [(9, 6)])])
    assert (late.best_quarter.date, late.best_quarter.our_score, late.best_quarter.their_score) == (D("2026-07-12"), 9, 6)
    assert late.best_day is None  # 세 쿼터 뛴 날이 없다
    # 2승인 날이 둘 — (승 − 패)가 큰 날: 2승 1무 > 2승 1패 (2승 2패인 날은 쿼터가 더 많아도 밀린다)
    day = season([
        ("2026-07-05", [(9, 6), (9, 6), (0, 20)]),
        ("2026-07-12", [(7, 6), (7, 6), (5, 5)]),
        ("2026-07-19", [(9, 0), (9, 0), (0, 9), (0, 9)]),
    ])
    assert (day.best_day.date, day.best_day.quarters, day.best_day.wins) == (D("2026-07-12"), 3, 2)
    # 승 · (승 − 패)까지 같으면 득실 합이 큰 날, 그것도 같으면 늦은 날
    margin = season([("2026-07-05", [(8, 6), (5, 5), (5, 5)]), ("2026-07-12", [(9, 6), (5, 5), (5, 5)]), ("2026-07-19", [(9, 6), (4, 4), (6, 6)])])
    assert margin.best_day.date == D("2026-07-19")


# 검증: 설정 — 기본은 2026년 · 12월 27일 0시(Asia/Seoul).
# 홈 띠는 이듬해 1월 3일 23:59:59 까지. 시간대 없이 적어도 서비스 시간대로 읽어 시간대가 붙는다
def test_recap_settings_default_and_naive_value():
    s = Settings(_env_file=None, jwt_secret_key="j" * 40)
    assert s.recap_year == 2026 and s.recap_open_at == OPENING == DEFAULT_RECAP_OPEN_AT
    assert OPENING == dt.datetime(2026, 12, 27, 0, 0, tzinfo=KST)
    naive = Settings(_env_file=None, jwt_secret_key="j" * 40, recap_open_at="2026-12-20T09:30:00")
    assert naive.recap_open_at.tzinfo is not None and naive.recap_open_at == dt.datetime(2026, 12, 20, 9, 30, tzinfo=KST)
    assert recap_service.banner_end(2026, KST) == dt.datetime(2027, 1, 3, 23, 59, 59, tzinfo=KST)


# ---------------------------------------------------------------------------
# DB · API
# ---------------------------------------------------------------------------


def _open_at(monkeypatch, when: dt.datetime, year: int = 2026) -> None:
    """리캡 설정을 이 테스트 동안만 바꾼다 — 환경 변수 · 실제 시계와 상관없이 돌게."""
    monkeypatch.setattr(get_settings(), "recap_year", year)
    monkeypatch.setattr(get_settings(), "recap_open_at", when)


@contextlib.contextmanager
def _sql_count():
    """`with _sql_count() as n:` 뒤 `n[0]` 이 그 블록에서 실행된 SQL 문 수."""
    box = [0]

    def _tick(conn, cursor, statement, parameters, context, executemany):
        box[0] += 1

    sa_event.listen(engine, "before_cursor_execute", _tick)
    try:
        yield box
    finally:
        sa_event.remove(engine, "before_cursor_execute", _tick)


def _recap(team_id: int, player_id: int, now: dt.datetime):
    """서비스 함수를 `now` 를 정해 부른다. 돌려주는 값: (응답, 그 호출이 실행한 SQL 문 수)."""
    with SessionLocal() as db:
        team, me = db.get(Team, team_id), db.get(Player, player_id)
        with _sql_count() as n:
            view = recap_service.team_recap(db, team, me, now=now)
    return view, n[0]


def _make_admin(client, signup):
    headers = signup("admin@example.com", name="관리자")
    uid = client.get(f"{API}/me", headers=headers).json()["id"]
    with SessionLocal() as db:
        db.execute(update(User).where(User.id == uid).values(global_role=GlobalRole.ADMIN))
        db.commit()
    return headers


def _add_event(team_id: int, day: str, by_user_id: int, *, status: EventStatus = EventStatus.OPEN, attend=()) -> int:
    """일정을 DB 에 바로 넣는다 (참석 응답 포함) — 취소 · 다른 해 · 3팀 대진처럼 화면 흐름으로 만들기 번거로운 것."""
    with SessionLocal() as db:
        ev = Event(team_id=team_id, event_date=D(day), status=status, created_by=by_user_id)
        ev.attendances = [EventAttendance(player_id=p, status=AttendanceStatus.ATTEND) for p in attend]
        db.add(ev)
        db.commit()
        return ev.id


def _add_quarter(event_id: int, no: int, by_user_id: int, black, white, score, *, squads=(1, 2), minutes=8) -> None:
    """쿼터를 DB 에 바로 넣는다. `score` = (첫째 칸, 둘째 칸), `squads` = (첫째 칸에 선 팀, 둘째 칸에 선 팀)."""
    with SessionLocal() as db:
        q = Quarter(
            event_id=event_id, quarter_no=no, black_score=score[0], white_score=score[1],
            home_squad_no=squads[0], away_squad_no=squads[1], duration_min=minutes, recorded_by=by_user_id,
        )
        q.lineups = [
            QuarterLineup(player_id=p, side=side, raw_margin=0, normalized_margin=0)
            for side, ids in ((Side.BLACK, black), (Side.WHITE, white)) for p in ids
        ]
        db.add(q)
        db.commit()


# 검증: 열리기 전 팀원은 틀만 받고 매니저는 미리 본다. 열린 뒤에는 팀원도 전부. 다른 팀 403 · 비로그인 401 · 없는 팀 404,
# 소속이 아닌 팀을 보는 전역 ADMIN(가상 매니저)은 팀 요약만. 응답에는 실력 수치 · 등급 · 마진이 없다
def test_recap_opens_for_members_and_previews_for_managers(client, signup, club, monkeypatch):
    m, member, tid = club["manager"], club["members"][1], club["team_id"]  # members[1] = 이정현 (팀원)
    url = f"{API}/teams/{tid}/recap"
    eid = _event(client, club, "2026-09-06")
    quarter = {"quarter_no": 1, "black_score": 10, "white_score": 8, "lineups": _lineups(club, TOP5, BOT5)}
    assert client.post(f"{API}/events/{eid}/quarters", json=quarter, headers=m).status_code == 201

    # 열리기 전
    far = dt.datetime(2999, 1, 1, tzinfo=dt.UTC)
    _open_at(monkeypatch, far)
    r = client.get(url, headers=member)
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == VIEW_KEYS
    assert (body["year"], body["is_open"], body["show_banner"], body["team"], body["me"]) == (2026, False, False, None, None)
    assert dt.datetime.fromisoformat(body["opens_at"]) == far
    preview = client.get(url, headers=m).json()
    assert preview["is_open"] is False and preview["show_banner"] is False
    assert preview["team"]["quarters_total"] == 1 and (preview["me"]["name"], preview["me"]["quarters"]) == ("최준용", 1)

    # 전역 ADMIN — 이 팀 소속이 아니다. 열리기 전에도 팀 요약은 보지만(매니저 대우) 내 기록은 없다
    ghost = client.get(url, headers=_make_admin(client, signup))
    assert ghost.status_code == 200, ghost.text
    assert ghost.json()["team"]["team_name"] == "일요농구" and ghost.json()["me"] is None

    # 다른 팀 사람 · 로그인하지 않은 사람 · 없는 팀
    outsider = signup("out@other.com", name="남의팀")
    other_tid = client.post(f"{API}/teams", json={"name": "수요농구"}, headers=outsider).json()["id"]
    r = client.get(url, headers=outsider)
    assert r.status_code == 403 and r.json()["code"] == "NOT_A_MEMBER"
    assert client.get(url).status_code == 401
    assert client.get(f"{API}/teams/999999/recap", headers=m).status_code == 404
    # 기록이 하나도 없는 팀 — 오류 없이 0 과 빈 목록 (팀을 만든 사람은 매니저라 미리 본다)
    empty = client.get(f"{API}/teams/{other_tid}/recap", headers=outsider)
    assert empty.status_code == 200, empty.text
    assert empty.json()["team"] == {
        "team_name": "수요농구", "first_date": None, "last_date": None, "events_total": 0, "recorded_days": 0, "quarters_total": 0,
        "squads": [], "quarter_draws": 0, "players_total": 0, "guests_total": 0, "most_quarters": [], "best_duos": [],
    }
    assert empty.json()["me"] == {
        "name": "남의팀", "attended": 0, "attendance": [], "quarters": 0, "minutes": 0, "points_for": 0, "quarter_wins": 0,
        "quarter_draws": 0, "quarter_losses": 0, "teammates": [], "best_partner": None, "most_faced": None, "best_quarter": None,
        "best_day": None,
    }

    # 열린 뒤 — 팀원도 팀 요약과 자기 기록을 본다
    _open_at(monkeypatch, dt.datetime(2000, 1, 1, tzinfo=dt.UTC))
    r = client.get(url, headers=member)
    body = r.json()
    assert r.status_code == 200 and body["is_open"] is True
    assert set(body["team"]) == TEAM_KEYS and set(body["me"]) == ME_KEYS
    assert (body["me"]["name"], body["me"]["quarters"], body["me"]["attendance"]) == ("이정현", 1, [True])
    assert body["team"]["quarters_total"] == 1 and body["team"]["squads"] == [
        {"squad_no": 1, "points": 10, "quarter_wins": 1}, {"squad_no": 2, "points": 8, "quarter_wins": 0},
    ]
    for word in ("skill", "grade", "residual", "margin", "prior"):  # 설계 규칙 2 — 남의 실력 수치는 응답에 없다
        assert word not in r.text

    # 경계 — 열리는 그 순간부터 열리고, 이듬해 1월 3일 23:59:59 (Asia/Seoul) 까지 띠와 내용이 보인다
    _open_at(monkeypatch, DEFAULT_RECAP_OPEN_AT)
    pid = club["pid"]["이정현"]
    before, n = _recap(tid, pid, OPENING - dt.timedelta(seconds=1))
    assert (before.is_open, before.show_banner, before.team, before.me, before.is_closed) == (False, False, None, None, False)
    assert before.opens_at == OPENING and n == 0  # 열리기 전 팀원 요청은 기록을 읽지 않는다
    at, _ = _recap(tid, pid, OPENING)
    assert at.is_open and at.show_banner and at.team.quarters_total == 1 and at.me.quarters == 1 and not at.is_closed
    last, _ = _recap(tid, pid, dt.datetime(2027, 1, 3, 23, 59, 59, tzinfo=KST))
    assert last.is_open and last.show_banner and last.team is not None and not last.is_closed
    assert last.closes_at == dt.datetime(2027, 1, 3, 23, 59, 59, tzinfo=KST)
    # 그 뒤에는 닫는다 (2026-12-28 사용자: "다음주까지만 보여주기로 했으니까") — 팀원도 매니저도 내용을 받지 않고 기록도 읽지 않는다.
    # 코드는 그대로 두어 이듬해에 설정(RECAP_YEAR · RECAP_OPEN_AT)만 바꿔 다시 연다
    with SessionLocal() as db:
        mgr = db.scalar(select(Player.id).where(Player.team_id == tid, Player.role == TeamRole.MANAGER))
    for who in (pid, mgr):
        gone, n = _recap(tid, who, dt.datetime(2027, 1, 4, 0, 0, 0, tzinfo=KST))
        assert (gone.is_closed, gone.show_banner, gone.team, gone.me, n) == (True, False, None, None, 0)


# 검증: DB 에서 읽은 기록으로 — 세는 일정(그 해 · 오늘까지 · 취소 제외), 합친 게스트는 회원으로, 3팀 대진, 응답 없이 뛴 사람의 참석,
# 그리고 기록이 늘어도 쿼리 수는 그대로
def test_recap_counts_recorded_quarters_from_db(client, signup, club, monkeypatch):
    _open_at(monkeypatch, DEFAULT_RECAP_OPEN_AT)
    m, tid, pid = club["manager"], club["team_id"], club["pid"]
    me = pid["최준용"]
    uid = client.get(f"{API}/me", headers=m).json()["id"]

    # 일정이 하나도 없을 때
    view, _ = _recap(tid, me, AFTER)
    assert (view.team.events_total, view.team.first_date, view.team.squads) == (0, None, [])
    assert view.is_open and view.show_banner is False  # 기록한 쿼터가 없으면 열려 있어도 홈에 띠를 띄우지 않는다 — 보여 줄 것이 없다
    assert (view.me.name, view.me.quarters, view.me.attendance) == ("최준용", 0, [])

    # 9월 6일 — 12명 전원 참석, 게스트 한 명. 블랙(상위 5명) 대 화이트(하위 4명 + 게스트) 두 쿼터: 10:8, 6:6(6분)
    e1 = _event(client, club, "2026-09-06")
    gid = client.post(f"{API}/events/{e1}/guests", json={"display_name": "최단골", "skill_grade": 3, "playable_positions": ["SF"]}, headers=m).json()["player"]["id"]
    lineups = _lineups(club, TOP5, BOT5[:-1]) + [{"player_id": gid, "side": "WHITE"}]
    r = client.put(f"{API}/events/{e1}/quarters", json={"quarters": [
        {"quarter_no": 1, "black_score": 10, "white_score": 8, "lineups": lineups},
        {"quarter_no": 2, "black_score": 6, "white_score": 6, "duration_min": 6, "lineups": lineups},
    ]}, headers=m)
    assert r.status_code == 200, r.text
    view, n_small = _recap(tid, me, AFTER)
    assert (view.team.events_total, view.team.quarters_total, view.team.players_total, view.team.guests_total) == (1, 2, 10, 1)
    assert view.show_banner is True  # 쿼터를 기록하면 띠가 뜬다
    assert (view.me.most_faced.name, view.me.most_faced.quarters) == ("김단비", 2)

    # 그 게스트가 가입해 매니저가 기록을 합친다 → 그 회원의 기록
    newbie = signup("choi@club.com", name="최단골")
    code = client.get(f"{API}/teams/{tid}", headers=m).json()["team_code"]
    assert client.post(f"{API}/teams/join", json={"team_code": code}, headers=newbie).status_code == 200
    new_pid = client.get(f"{API}/teams/{tid}", headers=newbie).json()["my_player_id"]
    assert client.post(f"{API}/players/{gid}:merge", json={"into_player_id": new_pid}, headers=m).status_code == 200

    # 8월 30일 — 참석 응답만 있고 기록은 없다
    _add_event(tid, "2026-08-30", uid, attend=[pid["최준용"], pid["이정현"]])
    # 9월 13일 — 3팀인 날. 참석 응답 없이 뛴 사람도 참석으로 센다. 화이트 7 : 레드 9, 레드 5 : 블랙 5(10분)
    e2 = _add_event(tid, "2026-09-13", uid)
    _add_quarter(e2, 1, uid, [pid["변기훈"], pid["정영삼"]], [pid["박지수"], pid["최준용"]], (7, 9), squads=(2, 3))
    _add_quarter(e2, 2, uid, [pid["박지수"], pid["최준용"]], [pid["이정현"], pid["함지훈"]], (5, 5), squads=(3, 1), minutes=10)
    # 세지 않는 일정 — 취소한 날(기록이 남아 있어도), 아직 오지 않은 날(12월 30일), 작년
    canceled = _add_event(tid, "2026-09-20", uid, status=EventStatus.CANCELED, attend=list(pid.values()))
    _add_quarter(canceled, 1, uid, [pid["최준용"]], [pid["이정현"]], (20, 0))
    _add_event(tid, "2026-12-30", uid, attend=[pid["최준용"]])
    last_year = _add_event(tid, "2025-12-28", uid, attend=[pid["최준용"]])
    _add_quarter(last_year, 1, uid, [pid["최준용"]], [pid["이정현"]], (20, 0))

    view, n_full = _recap(tid, me, AFTER)
    team, mine = view.team, view.me
    assert (team.events_total, team.recorded_days, team.quarters_total) == (3, 2, 4)
    assert (team.first_date, team.last_date) == (D("2026-08-30"), D("2026-09-13"))
    assert [(s.squad_no, s.points, s.quarter_wins) for s in team.squads] == [(1, 21, 1), (2, 21, 0), (3, 14, 1)]
    assert team.quarter_draws == 2
    assert (team.players_total, team.guests_total) == (13, 0)  # 게스트는 합친 회원으로 한 번만
    assert [(x.name, x.quarters) for x in team.most_quarters] == [("최준용", 4), ("이정현", 3), ("함지훈", 3)]
    assert team.best_duos == []

    assert (mine.attended, mine.attendance) == (3, [True, True, True])
    assert (mine.quarters, mine.minutes, mine.points_for) == (4, 32, 30)
    assert (mine.quarter_wins, mine.quarter_draws, mine.quarter_losses) == (2, 2, 0)
    assert [(t.name, t.quarters) for t in mine.teammates] == [("박지수", 2), ("양희승", 2), ("이규섭", 2)]
    assert (mine.most_faced.name, mine.most_faced.quarters) == ("김단비", 2)
    assert (mine.best_quarter.date, mine.best_quarter.quarter_no, mine.best_quarter.our_score, mine.best_quarter.their_score) == (D("2026-09-06"), 1, 10, 8)
    assert mine.best_day is None and mine.best_partner is None

    # 합친 회원 본인이 보면 게스트 시절 기록이 자기 것
    view, _ = _recap(tid, new_pid, AFTER)
    assert (view.me.name, view.me.quarters, view.me.minutes, view.me.points_for) == ("최단골", 2, 14, 14)
    assert (view.me.quarter_wins, view.me.quarter_draws, view.me.quarter_losses) == (0, 1, 1)
    assert (view.me.attended, view.me.attendance) == (1, [False, True, False])
    assert [(t.name, t.quarters) for t in view.me.teammates] == [("김단비", 2), ("김진", 2), ("라건아", 2)]
    assert (view.me.most_faced.name, view.me.most_faced.quarters) == ("양희승", 2)
    assert view.me.best_quarter is None and view.me.best_day is None

    # 그날(9월 13일) 낮에 보면 그날 일정까지, 전날 보면 그 전까지만 — "오늘" 은 Asia/Seoul 날짜
    view, _ = _recap(tid, me, dt.datetime(2026, 9, 12, 23, 30, tzinfo=KST))
    assert (view.team.events_total, view.team.quarters_total, view.team.last_date) == (2, 2, D("2026-09-06"))
    view, _ = _recap(tid, me, dt.datetime(2026, 9, 12, 15, 30, tzinfo=dt.UTC))  # 서울은 이미 13일 00:30
    assert (view.team.events_total, view.team.quarters_total) == (3, 4)

    # 일정 · 쿼터 · 사람이 늘어도 읽는 횟수는 그대로다 (사람마다 따로 읽지 않는다)
    assert n_small == n_full <= 5
