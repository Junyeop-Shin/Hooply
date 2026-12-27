"""연말 리캡 서비스 (FR-70) — 팀의 한 해 요약과 부른 사람 자신의 기록. `GET /teams/{team_id}/recap`

저장해 둔 집계가 없다. 부를 때마다 그 해의 일정 · 쿼터 · 출전 · 참석 응답을 읽어 다시 센다 — 나중에 넣거나 고친 기록,
게스트 병합 · 되돌리기가 그대로 반영된다. 팀 하나의 한 해는 쿼터 200개(출전 2,000줄) 안쪽이라 쿼리 몇 번으로 통째로
읽어 파이썬에서 센다. 사람 수 · 쿼터 수가 늘어도 쿼리 수는 그대로다 (`load_season` — 사람마다 따로 읽지 않는다).

두 층으로 나눈다.
  - `Season` — 읽어 온 줄을 사람 단위로 정리하고 숫자를 낸다. DB 를 모른다 (손으로 만든 줄로 테스트한다).
  - `load_season` · `team_recap` — DB 에서 줄을 읽고, 열리는 시각에 따라 누구에게 무엇을 보일지 정한다.

세는 규칙
  - 세는 일정: 그 해(`recap_year`) 1월 1일 ~ 오늘(Asia/Seoul, 늦어도 12월 31일), 취소한 일정 제외.
  - 사람: 병합을 따라간 참가자 id — 회원과 합친 게스트는 어디서나 그 회원이다. 병합이 지난 기록을 회원 행으로 옮기지만
    (merge_records) 게스트 행으로 남은 줄이 있어도 같은 사람으로 세고, 한 쿼터에 두 행이 다 있어도 한 번만 센다.
  - 참석: 그 일정에 참석(ATTEND) 응답이 있거나, 그날 한 쿼터라도 뛰었다.
  - 편과 점수: 출전 줄의 `side` 가 BLACK 이면 첫째 칸 — 점수는 `black_score`, 선 팀은 `home_squad_no`.
    WHITE 면 둘째 칸 — `white_score`, `away_squad_no`. 3팀인 날은 쿼터마다 두 칸에 선 팀이 다르다 (quarter_service.list_quarters 와 같은 대응).
  - 승 · 무 · 패는 쿼터마다 그 사람의 편 기준.
  - 팀 요약에 이름이 오르는 사람(출전 상위 · 올해의 콤비)은 지금 팀에 있는 회원뿐이다 — 리더보드와 같은 명단.
    게스트와 팀을 나간 사람은 인원 수와 "나와 같이 뛴 사람" · 최고의 쿼터 명단에만 남는다.

남의 실력 수치 · 등급 · 잔차 · 마진은 내보내지 않는다 (설계 규칙 2). 승패 수가 여기서 내는 유일한 파생 숫자다.
"""

from __future__ import annotations

import datetime as dt
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from fractions import Fraction
from itertools import combinations
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Event, EventAttendance, Player, Quarter, QuarterLineup, Team
from app.models.enums import (
    AttendanceStatus,
    EventStatus,
    PlayerKind,
    PlayerStatus,
    Side,
    TeamRole,
)
from app.schemas.game import DEFAULT_DURATION_MIN
from app.schemas.recap import (
    RecapBestDay,
    RecapBestQuarter,
    RecapCount,
    RecapDuo,
    RecapMe,
    RecapPartner,
    RecapSquad,
    RecapTeam,
    RecapView,
)

PARTNER_MIN_TOGETHER = 8  # 최고의 파트너: 같은 편으로 이만큼은 뛰어야 후보 (한두 번 같이 이긴 사람이 뽑히지 않게)
DUO_MIN_TOGETHER = 10  # 올해의 콤비: 팀 전체에서 뽑는 것이라 조금 더 높게
BEST_DAY_MIN_QUARTERS = 3  # 최고의 날: 그날 이만큼은 뛰어야 후보
TOP_N = 3  # 출전 상위 · 같이 뛴 사람 · 올해의 콤비는 세 명(짝)까지


# ---------------------------------------------------------------------------
# 읽어 온 줄 — DB 를 모르는 계산의 입력
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class EventRow:
    """세는 일정 하나."""

    id: int
    event_date: dt.date


@dataclass(frozen=True)
class PersonRow:
    """팀의 참가자 행 하나 (회원 · 게스트, 나갔거나 합친 행 포함)."""

    id: int
    name: str
    member: bool = True  # 지금 팀에 있는 회원 (kind MEMBER · status ACTIVE) — 팀 요약에 이름이 오를 수 있는 사람
    guest: bool = False  # 게스트 행 (kind GUEST)
    merged_into: int | None = None  # 게스트를 합친 회원 행. 이 값이 있으면 그 회원으로 센다


@dataclass(frozen=True)
class QuarterRow:
    """쿼터 하나와 그 쿼터의 출전 명단 (참가자 id 그대로 — 병합은 `Season` 이 따라간다)."""

    id: int
    event_id: int
    quarter_no: int
    black_score: int  # 첫째 칸(BLACK) 득점
    white_score: int  # 둘째 칸(WHITE) 득점
    black: tuple[int, ...]  # 첫째 칸에 선 사람
    white: tuple[int, ...]  # 둘째 칸에 선 사람
    home_squad_no: int = 1  # 첫째 칸에 선 팀 (1 블랙 · 2 화이트 · 3 레드)
    away_squad_no: int = 2  # 둘째 칸에 선 팀
    duration_min: int | None = DEFAULT_DURATION_MIN


# ---------------------------------------------------------------------------
# 계산
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class _Side:
    """한 쿼터의 한 편."""

    squad_no: int
    score: int  # 이 편의 득점
    other: int  # 상대편의 득점
    people: tuple[int, ...]  # 병합을 따라간 사람 id

    @property
    def margin(self) -> int:
        return self.score - self.other


@dataclass(frozen=True)
class _Game:
    """쿼터 하나를 사람 단위로 정리한 것."""

    date: dt.date
    quarter_no: int
    minutes: int
    sides: tuple[_Side, _Side]


@dataclass
class _Record:
    """누군가와(또는 어느 날) 뛴 쿼터의 합계."""

    quarters: int = 0
    wins: int = 0
    losses: int = 0
    margin: int = 0  # 득실 합 — 최고의 날의 동점 가르기에만 쓴다. 응답에는 싣지 않는다

    def add(self, margin: int) -> None:
        self.quarters += 1
        self.wins += margin > 0
        self.losses += margin < 0
        self.margin += margin


def _ranked_pairings(
    records: Iterable[tuple[tuple[str, ...], _Record]], min_together: int, limit: int,
) -> list[tuple[int, tuple[str, ...], _Record]]:
    """`min_together` 쿼터 이상 같이 뛰고 승이 패보다 많은 기록을 (승 − 패) ÷ 함께 뛴 쿼터가 높은 순으로 `limit` 개까지.

    같으면 더 많이 같이 뛴 쪽, 그것도 같으면 이름순. 비율과 함께 뛴 쿼터가 모두 같으면 같은 순위다 (1 · 1 · 3).
    조건을 채운 기록이 없으면 빈 목록 — 지는 기록은 뽑지 않는다.
    비율은 분수로 견준다 (소수로 바꾸면 5/15 와 4/12 가 어긋날 수 있다).
    """
    ok = [(names, r) for names, r in records if r.quarters >= min_together and r.wins > r.losses]
    ok.sort(key=lambda x: (-Fraction(x[1].wins - x[1].losses, x[1].quarters), -x[1].quarters, x[0]))
    ranked: list[tuple[int, tuple[str, ...], _Record]] = []
    for i, (names, r) in enumerate(ok[:limit]):
        prev = ranked[-1] if ranked else None
        same = prev is not None and (Fraction(prev[2].wins - prev[2].losses, prev[2].quarters), prev[2].quarters) == (
            Fraction(r.wins - r.losses, r.quarters), r.quarters,
        )
        ranked.append((prev[0] if same else i + 1, names, r))
    return ranked


class Season:
    """한 팀의 한 해 기록을 사람 단위로 정리한 것. DB 를 모른다.

    `events` 는 세는 일정만 넘긴다(해 · 오늘까지 · 취소 제외는 읽는 쪽이 거른다). 그 일정에 속하지 않은 쿼터 · 참석 응답은 버린다.
    `attended` 는 (일정 id, 참가자 id) — 참석(ATTEND) 응답이 있는 줄.
    """

    def __init__(
        self, *, events: Iterable[EventRow], people: Iterable[PersonRow], quarters: Iterable[QuarterRow],
        attended: Iterable[tuple[int, int]],
    ) -> None:
        self.events: list[EventRow] = sorted(events, key=lambda e: (e.event_date, e.id))
        self._people: dict[int, PersonRow] = {p.id: p for p in people}
        self._canon: dict[int, int] = {pid: self._follow(pid) for pid in self._people}
        dates = {e.id: e.event_date for e in self.events}

        self._attended: dict[int, set[int]] = defaultdict(set)  # 사람 → 참석한 일정
        for event_id, player_id in attended:
            if event_id in dates:
                self._attended[self._person(player_id)].add(event_id)

        self.recorded_events: set[int] = set()  # 쿼터 기록이 있는 일정
        self._games: list[_Game] = []
        counted = (q for q in quarters if q.event_id in dates)
        for q in sorted(counted, key=lambda q: (dates[q.event_id], q.event_id, q.quarter_no, q.id)):
            seen: set[int] = set()  # 같은 사람이 게스트 행 · 회원 행으로 두 번 들어 있어도 한 번만 (먼저 나온 쪽)
            sides = []
            for ids, squad_no, score, other in (
                (q.black, q.home_squad_no, q.black_score, q.white_score),
                (q.white, q.away_squad_no, q.white_score, q.black_score),
            ):
                who = []
                for pid in ids:
                    person = self._person(pid)
                    if person not in seen:
                        seen.add(person)
                        who.append(person)
                sides.append(_Side(squad_no=squad_no, score=score, other=other, people=tuple(who)))
            for person in seen:  # 응답과 상관없이 뛴 사람은 참석
                self._attended[person].add(q.event_id)
            self.recorded_events.add(q.event_id)
            self._games.append(_Game(
                date=dates[q.event_id], quarter_no=q.quarter_no, minutes=q.duration_min or DEFAULT_DURATION_MIN,
                sides=(sides[0], sides[1]),
            ))

    # --- 사람 ---

    def _follow(self, pid: int) -> int:
        """병합된 게스트는 회원 행으로 (포인터를 따라간다, 순환 방지)."""
        seen: set[int] = set()
        while pid in self._people and self._people[pid].merged_into is not None and pid not in seen:
            seen.add(pid)
            pid = self._people[pid].merged_into
        return pid

    def _person(self, pid: int) -> int:
        return self._canon.get(pid, pid)

    def _name(self, person: int) -> str:
        row = self._people.get(person)
        return row.name if row else "?"

    def _is_member(self, person: int) -> bool:
        row = self._people.get(person)
        return row is not None and row.member

    def _is_guest(self, person: int) -> bool:
        row = self._people.get(person)
        return row is not None and row.guest

    # --- 팀 요약 ---

    def team_view(self, team_name: str) -> RecapTeam:
        points: dict[int, int] = defaultdict(int)
        wins: dict[int, int] = defaultdict(int)
        played: Counter[int] = Counter()  # 사람 → 뛴 쿼터 수
        duos: dict[tuple[int, int], _Record] = defaultdict(_Record)  # 같은 편이던 팀원 두 사람
        draws = 0
        for g in self._games:
            draws += g.sides[0].margin == 0
            for s in g.sides:
                points[s.squad_no] += s.score
                wins[s.squad_no] += s.margin > 0
                played.update(s.people)
                for pair in combinations(sorted(p for p in s.people if self._is_member(p)), 2):
                    duos[pair].add(s.margin)

        top = sorted(((n, self._name(p), p) for p, n in played.items() if self._is_member(p)), key=lambda x: (-x[0], x[1], x[2]))
        best_duos = _ranked_pairings(
            ((tuple(sorted((self._name(a), self._name(b)))), r) for (a, b), r in duos.items()), DUO_MIN_TOGETHER, TOP_N
        )
        return RecapTeam(
            team_name=team_name,
            first_date=self.events[0].event_date if self.events else None,
            last_date=self.events[-1].event_date if self.events else None,
            events_total=len(self.events),
            recorded_days=len(self.recorded_events),
            quarters_total=len(self._games),
            squads=[RecapSquad(squad_no=no, points=points[no], quarter_wins=wins[no]) for no in sorted(points)],
            quarter_draws=draws,
            players_total=len(played),
            guests_total=sum(1 for p in played if self._is_guest(p)),
            most_quarters=[RecapCount(name=name, quarters=n) for n, name, _ in top[:TOP_N]],
            best_duos=[
                RecapDuo(rank=rank, names=list(names), together=r.quarters, wins=r.wins, losses=r.losses) for rank, names, r in best_duos
            ],
        )

    # --- 내 기록 ---

    def me_view(self, player_id: int) -> RecapMe:
        me = self._person(player_id)
        total = _Record()
        minutes = points_for = 0
        mates: dict[int, _Record] = defaultdict(_Record)  # 같은 편이던 사람
        faced: Counter[int] = Counter()  # 상대편이던 사람
        days: dict[dt.date, _Record] = defaultdict(_Record)
        best_quarter: tuple[int, int, dt.date, int, int] | None = None  # (점수 차, 우리 득점, 날짜, 쿼터 번호, 상대 득점)
        best_sides: tuple[_Side, _Side] | None = None  # 그 쿼터의 (내 편, 상대편)
        for g in self._games:
            mine = next((s for s in g.sides if me in s.people), None)
            if mine is None:
                continue
            theirs = g.sides[1] if mine is g.sides[0] else g.sides[0]
            total.add(mine.margin)
            days[g.date].add(mine.margin)
            minutes += g.minutes
            points_for += mine.score
            for p in mine.people:
                if p != me:
                    mates[p].add(mine.margin)
            faced.update(theirs.people)
            if mine.margin > 0:
                # 가장 크게 이긴 쿼터 — 같으면 우리 득점이 많은 쪽, 그다음 늦은 날짜(같은 날이면 뒤 쿼터)
                key = (mine.margin, mine.score, g.date, g.quarter_no, mine.other)
                if best_quarter is None or key > best_quarter:
                    best_quarter, best_sides = key, (mine, theirs)

        came = self._attended.get(me, set())
        attendance = [e.id in came for e in self.events]
        teammates = sorted(((r.quarters, self._name(p), p) for p, r in mates.items()), key=lambda x: (-x[0], x[1], x[2]))
        partners = _ranked_pairings((((self._name(p),), r) for p, r in mates.items()), PARTNER_MIN_TOGETHER, 1)
        partner = partners[0][1:] if partners else None
        most_faced = min(((-n, self._name(p), p) for p, n in faced.items()), default=None)
        # 3쿼터 이상 뛰고 1승 이상인 날 중 가장 많이 이긴 날 — 같으면 (승 − 패), 득실 합, 늦은 날짜 순
        good_days = [(r.wins, r.wins - r.losses, r.margin, day, r) for day, r in days.items() if r.quarters >= BEST_DAY_MIN_QUARTERS and r.wins >= 1]
        best_day = max(good_days, key=lambda x: x[:4], default=None)
        return RecapMe(
            name=self._name(me),
            attended=sum(attendance),
            attendance=attendance,
            quarters=total.quarters,
            minutes=minutes,
            points_for=points_for,
            quarter_wins=total.wins,
            quarter_draws=total.quarters - total.wins - total.losses,
            quarter_losses=total.losses,
            teammates=[RecapCount(name=name, quarters=n) for n, name, _ in teammates[:TOP_N]],
            best_partner=(
                RecapPartner(name=partner[0][0], together=partner[1].quarters, wins=partner[1].wins, losses=partner[1].losses)
                if partner else None
            ),
            most_faced=RecapCount(name=most_faced[1], quarters=-most_faced[0]) if most_faced else None,
            best_quarter=(
                RecapBestQuarter(
                    date=best_quarter[2], quarter_no=best_quarter[3], our_score=best_quarter[1], their_score=best_quarter[4],
                    our_names=sorted(self._name(p) for p in best_sides[0].people),
                    their_names=sorted(self._name(p) for p in best_sides[1].people),
                )
                if best_quarter and best_sides else None
            ),
            best_day=RecapBestDay(date=best_day[3], quarters=best_day[4].quarters, wins=best_day[0]) if best_day else None,
        )


# ---------------------------------------------------------------------------
# DB 에서 읽기 · 열림 판단
# ---------------------------------------------------------------------------


def banner_end(year: int, tz: dt.tzinfo) -> dt.datetime:
    """리캡을 닫는 시각 — 리캡 이듬해 1월 3일 23:59:59 (서비스 시간대). 홈 띠도 이때 내려간다.
    처음에는 띠만 내리고 팀 화면의 "다시 보기" 줄로 계속 보게 했다가, 2026-12-28 에 "다음 주까지만 보여 주기로" 해서 함께 닫는다.
    코드는 남겨 둔다 — 이듬해에 설정(`recap_year` · `recap_open_at`)만 바꾸면 다시 열린다."""
    return dt.datetime(year + 1, 1, 3, 23, 59, 59, tzinfo=tz)


def load_season(db: Session, team_id: int, year: int, today: dt.date) -> Season:
    """그 해의 세는 일정과 그 일정의 쿼터 · 출전 · 참석 응답을 읽는다. 쿼리는 일정이 있으면 5번, 없으면 2번 — 사람 · 쿼터 수와 무관."""
    events = [
        EventRow(id=event_id, event_date=event_date)
        for event_id, event_date in db.execute(
            select(Event.id, Event.event_date).where(
                Event.team_id == team_id, Event.status != EventStatus.CANCELED,
                Event.event_date >= dt.date(year, 1, 1), Event.event_date <= min(today, dt.date(year, 12, 31)),
            )
        ).all()
    ]
    # 병합 관계까지 알아야 게스트 시절 기록을 회원 쪽으로 합칠 수 있으므로 팀의 모든 참가자 행을 읽는다 (나갔거나 합친 행 포함)
    people = [
        PersonRow(
            id=pid, name=name, member=kind == PlayerKind.MEMBER and status == PlayerStatus.ACTIVE,
            guest=kind == PlayerKind.GUEST, merged_into=into,
        )
        for pid, name, kind, status, into in db.execute(
            select(Player.id, Player.display_name, Player.kind, Player.status, Player.merged_into_player_id)
            .where(Player.team_id == team_id)
        ).all()
    ]
    event_ids = [e.id for e in events]
    if not event_ids:
        return Season(events=events, people=people, quarters=[], attended=[])

    lineups: dict[int, dict[Side, list[int]]] = defaultdict(lambda: {Side.BLACK: [], Side.WHITE: []})
    for quarter_id, player_id, side in db.execute(
        select(QuarterLineup.quarter_id, QuarterLineup.player_id, QuarterLineup.side)
        .join(Quarter, Quarter.id == QuarterLineup.quarter_id)
        .where(Quarter.event_id.in_(event_ids))
        .order_by(QuarterLineup.id)
    ).all():
        lineups[quarter_id][side].append(player_id)
    quarters = [
        QuarterRow(
            id=qid, event_id=event_id, quarter_no=no, black_score=black_score, white_score=white_score,
            black=tuple(lineups[qid][Side.BLACK]), white=tuple(lineups[qid][Side.WHITE]),
            home_squad_no=home, away_squad_no=away, duration_min=duration,
        )
        for qid, event_id, no, black_score, white_score, home, away, duration in db.execute(
            select(
                Quarter.id, Quarter.event_id, Quarter.quarter_no, Quarter.black_score, Quarter.white_score,
                Quarter.home_squad_no, Quarter.away_squad_no, Quarter.duration_min,
            ).where(Quarter.event_id.in_(event_ids))
        ).all()
    ]
    attended = [
        (event_id, player_id)
        for event_id, player_id in db.execute(
            select(EventAttendance.event_id, EventAttendance.player_id)
            .where(EventAttendance.event_id.in_(event_ids), EventAttendance.status == AttendanceStatus.ATTEND)
        ).all()
    ]
    return Season(events=events, people=people, quarters=quarters, attended=attended)


def team_recap(db: Session, team: Team, me: Player, now: dt.datetime | None = None) -> RecapView:
    """팀의 연말 리캡. 열리는 시각(`recap_open_at`) 전에는 매니저만 미리 보고, 팀원에게는 `team` · `me` 를 비워 준다.
    닫는 시각(`banner_end`) 뒤에는 매니저에게도 비워 준다(기록도 읽지 않는다).

    `me` 는 이 팀에서의 호출자 행. 전역 ADMIN 이 소속이 아닌 팀을 보면 id 가 없는 가상 매니저가 오므로 팀 요약만 준다.
    `now` 는 테스트가 열리기 전 · 후를 시계를 건드리지 않고 보려고 받는다 — 라우터는 넘기지 않는다(지금 시각).
    읽기만 한다 (commit 없음).
    """
    settings = get_settings()
    tz = ZoneInfo(settings.timezone)
    if now is None:
        now = dt.datetime.now(dt.UTC)
    elif now.tzinfo is None:
        now = now.replace(tzinfo=tz)  # 시간대 없는 값은 서비스 시간대의 벽시계로
    opens_at = settings.recap_open_at
    if opens_at.tzinfo is None:  # 설정 검증이 시간대를 붙이지만, 코드에서 값을 바꿔 넣은 경우에도 비교가 깨지지 않게
        opens_at = opens_at.replace(tzinfo=tz)
    year = settings.recap_year
    is_open = now >= opens_at
    closes_at = banner_end(year, tz)
    is_closed = now > closes_at

    team_view: RecapTeam | None = None
    me_view: RecapMe | None = None
    if not is_closed and (is_open or me.role == TeamRole.MANAGER):  # 열리기 전의 팀원 · 닫은 뒤의 요청은 기록을 읽지 않는다
        season = load_season(db, team.id, year, now.astimezone(tz).date())
        team_view = season.team_view(team.name)
        if me.id is not None:  # 가상 매니저(소속이 아닌 팀을 보는 전역 ADMIN)에게는 본인 기록이 없다
            me_view = season.me_view(me.id)
    # 홈의 띠: 열린 때부터 닫을 때(이듬해 1월 3일)까지, 그리고 기록한 쿼터가 있을 때만 — 보여 줄 것이 없는 팀에는 띄우지 않는다
    show_banner = is_open and team_view is not None and team_view.quarters_total > 0
    return RecapView(
        year=year, opens_at=opens_at, is_open=is_open, closes_at=closes_at, is_closed=is_closed, show_banner=show_banner,
        team=team_view, me=me_view,
    )
