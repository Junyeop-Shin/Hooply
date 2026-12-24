"""온보딩 설문 v1 시드 데이터 (설문 설계 · 설계서 8.3절 14문항).

문항·선택지는 코드가 아니라 **데이터**다 (앵커 재보정으로 배점이 바뀌기 때문). 그래서 마이그레이션
`0002` 가 이 모듈의 `seed_survey_v1(conn)` 를 불러 `survey_templates / questions / options` 에 넣는다.
테스트(conftest)도 테이블을 비운 뒤 같은 함수로 되살린다.

ORM 모델을 import 하지 않고 `sa.table()` 로 컬럼만 선언한 이유: 마이그레이션은 "그 시점의 스키마" 에
묶여야 하는데, ORM 모델은 앞으로 계속 바뀐다. 컬럼 목록을 여기 고정해 두면 모델이 바뀌어도 이
시드는 그대로 돌아간다.

`code` 는 서비스(`survey_service`) 가 문항·선택지를 찾는 열쇠이므로 바꾸면 안 된다. 문구(label)는
자유롭게 고쳐도 된다.
"""

from __future__ import annotations

from typing import Any

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from app.core.i18n import T

templates_t = sa.table(
    "survey_templates",
    sa.column("id", sa.BigInteger),
    sa.column("version", sa.Integer),
    sa.column("name", sa.String),
    sa.column("is_active", sa.Boolean),
)
questions_t = sa.table(
    "survey_questions",
    sa.column("id", sa.BigInteger),
    sa.column("template_id", sa.BigInteger),
    sa.column("section", sa.String),
    sa.column("code", sa.String),
    sa.column("question_text", sa.Text),
    sa.column("answer_type", sa.String),
    sa.column("display_order", sa.SmallInteger),
    sa.column("prior_weight", sa.Numeric),
    sa.column("help_text", sa.Text),
    sa.column("group_label", sa.String),
)
options_t = sa.table(
    "survey_options",
    sa.column("question_id", sa.BigInteger),
    sa.column("code", sa.String),
    sa.column("option_order", sa.SmallInteger),
    sa.column("label", sa.Text),
    sa.column("score_value", sa.Numeric),
)


# 영어 (docs/12) — 문구는 아래에 T("한국어", "English") 로 적지만 DB 에는 지금까지와 똑같은 한국어만 들어간다.
# _ko · _plain 이 T 를 보통 str 로 바꿔 시드 구조(SURVEY_V1 · SURVEY_V2 · TRIO_OPTS)에 넣고, 영어 짝은 SEED_EN 에 모은다.
# 설문을 읽어 내보낼 때 survey_service.template_view 가 SEED_EN 으로 바꾼다 — 표에 없는 문구(운영에서 고친 문구)는 한국어 그대로 나간다.
# 문구를 고치거나 더할 때도 T 로 적는다. 시드 · 버전 로직은 이 표를 보지 않는다
SEED_EN: dict[str, str] = {}


def _ko(text: str) -> str:
    """T 면 영어 짝을 SEED_EN 에 적어 두고 한국어를 보통 str 로 돌려준다. T 가 아니면 그대로."""
    if isinstance(text, T):
        SEED_EN[str(text)] = text.en
        return str(text)
    return text


def _plain(questions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """문항 dict 의 문구(T)를 보통 str 로. 선택지 목록은 _opts 가 이미 바꿔 둔 것이라 같은 객체를 그대로 둔다."""
    return [{k: _ko(v) if isinstance(v, str) else v for k, v in q.items()} for q in questions]


def _opts(*pairs: tuple[str, str], scores: list[float] | None = None) -> list[dict[str, Any]]:
    """(code, label) 목록 → 선택지 dict 목록. scores 를 주지 않으면 순서대로 0,1,2,… 균등 배점."""
    return [
        {"code": code, "label": _ko(label), "score_value": (scores[i] if scores else float(i))}
        for i, (code, label) in enumerate(pairs)
    ]


# 템플릿 이름 (survey_templates.name) — 화면에는 나오지 않지만 응답에 실려서 영어 짝을 둔다
NAME_V1 = _ko(T("온보딩 v1", "Sign-up survey v1"))
NAME_V2 = _ko(T("온보딩 v2", "Sign-up survey v2"))


POSITIONS = [("PG", T("PG (1번)", "PG (the 1)")), ("SG", T("SG (2번)", "SG (the 2)")), ("SF", T("SF (3번)", "SF (the 3)")), ("PF", T("PF (4번)", "PF (the 4)")), ("C", T("C (5번)", "C (the 5)"))]
TRIO_OPTS = _opts(
    ("CAN_PREFER", T("가능하고 선호함", "Can play it and prefer it")), ("CAN_NO_PREFER", T("가능하지만 선호하지 않음", "Can play it but don't prefer it")), ("CANNOT", T("불가", "Can't play it")),
    scores=[1.0, 0.5, 0.0],
)

# 표시 순서대로. prior_weight 는 스펙 5절 가중치를 문항 단위로 나눈 참고값이다.
SURVEY_V1: list[dict[str, Any]] = _plain([
    # ── 섹션 A 기본 ──
    {"section": "A", "code": "A1", "answer_type": "STEPPER", "question_text": T("키가 몇 cm인가요?", "How tall are you in cm?"),
     "help_text": T("골밑 능력 계산에만 쓰이고 다른 팀원에게 보이지 않아요.", "Only used to estimate inside play. Other members can't see it."), "options": []},
    {"section": "A", "code": "A2", "answer_type": "ANCHOR_4", "prior_weight": 0.10,
     "question_text": T("농구를 해온 기간은 얼마나 되나요?", "How long have you been playing basketball?"),
     "options": _opts(("LT_1Y", T("1년 미만", "Less than 1 year")), ("Y1_3", T("1~3년", "1–3 years")), ("Y3_7", T("3~7년", "3–7 years")), ("GT_7Y", T("7년 이상", "7 years or more")))},
    {"section": "A", "code": "A3", "answer_type": "ANCHOR_4", "prior_weight": 0.10,
     "question_text": T("경험한 가장 높은 경기 수준은?", "What's the highest level you've played at?"),
     "options": _opts(("PE", T("체육시간·친구들끼리", "PE class or with friends")), ("CLUB", T("동호회·아마추어", "Club or amateur")),
                      ("SCHOOL", T("학교 대표·클럽팀", "School team or club team")), ("PRO", T("선수 출신", "Former elite player")))},
    # ── 섹션 B 공격 ──
    {"section": "B", "code": "B1", "answer_type": "MULTI_CHIP", "prior_weight": 0.10,
     "question_text": T("실제 경기에서 자주 쓰는 공격 옵션을 모두 고르세요", "Select all the offensive moves you often use in real games"),
     "help_text": T("고른 개수와 조합이 공격 다재다능성과 포지션 프로파일이 돼요.", "How many you pick, and which ones, shape your offensive versatility and position profile."),
     "options": _opts(("CATCH_SHOOT", T("캐치앤슛 3점", "Catch-and-shoot threes")), ("PULLUP", T("풀업·미들 점퍼", "Pull-up or midrange jumpers")),
                      ("DRIVE_FINISH", T("드라이브 후 마무리", "Driving and finishing")), ("PNR_HANDLER", T("픽앤롤 핸들러", "Pick and roll ball handler")),
                      ("PNR_ROLL_POP", T("픽앤롤 롤·팝", "Pick and roll screener (roll/pop)")), ("POST_UP", T("포스트업", "Post-ups")),
                      ("OFFBALL_CUT", T("오프볼 컷인", "Off-ball cuts")), ("PUTBACK", T("공격 리바운드 풋백", "Putbacks off offensive rebounds")),
                      scores=[1.0] * 8)},
    {"section": "B", "code": "B2", "answer_type": "ORDINAL_5", "prior_weight": 0.10,
     "question_text": T("경기에서 안정적으로 넣을 수 있는 최대 거리는?", "What's the farthest you can score from reliably in a game?"),
     "options": _opts(("LAYUP", T("골밑 레이업", "Layups at the rim")), ("FLOATER", T("페인트존 훅·플로터", "Hooks or floaters in the paint")), ("FT_LINE", T("자유투 라인", "Free throw line")),
                      ("THREE", T("3점 라인", "Three-point line")), ("DEEP_THREE", T("3점 라인 밖", "Beyond the three-point line")))},
    {"section": "B", "code": "B3", "answer_type": "ANCHOR_4", "prior_weight": 0.15,
     "question_text": T("볼 운반과 돌파는 어느 정도인가요?", "How well do you bring the ball up and drive?"),
     "options": _opts(("NO_DRIVE", T("드리블 돌파를 시도하지 않음", "I don't try to drive off the dribble")), ("LIGHT_PRESS", T("가벼운 압박은 벗겨냄", "I can get past light pressure")),
                      ("HALF_COURT", T("하프코트 압박에서도 볼을 운반함", "I can bring the ball up against half-court pressure")),
                      ("FULL_COURT", T("풀코트 압박에서도 안정적으로 가져감", "I can bring it up steadily even against a full-court press")))},
    # ── 섹션 C 수비 ──
    {"section": "C", "code": "C1", "answer_type": "ANCHOR_4", "prior_weight": 0.075,
     "question_text": T("상대가 스크린을 걸었을 때 나는", "What do you do when the other team sets a screen?"),
     "options": _opts(("UNAWARE", T("스크린이 뭔지 잘 모르거나 그냥 따라간다", "I don't really know what a screen is, or I just follow my player")),
                      ("CHASE", T("피해서 따라가려 하지만 자주 놓친다", "I try to get around it but often lose my player")),
                      ("SWITCH", T("스위치를 부르고 바꿔 막는다", "I call a switch and swap")),
                      ("READ", T("상황에 따라 스위치·헤지·언더를 구분해서 쓴다", "I read the play and choose between switching, hedging and going under")))},
    {"section": "C", "code": "C2", "answer_type": "ANCHOR_4", "prior_weight": 0.075,
     "question_text": T("동료 매치업이 뚫렸을 때 나는", "What do you do when a teammate gets beaten by their player?"),
     "options": _opts(("OWN_ONLY", T("내 사람만 본다", "I only watch my own player")),
                      ("HELP_NO_RECOVER", T("헬프는 가지만 이후 내 자리로 못 돌아온다", "I go to help but can't get back to my spot")),
                      ("HELP_RECOVER", T("헬프 후 내 매치업으로 복귀한다", "I help, then recover to my own player")),
                      ("ROTATE_EARLY", T("헬프 사이드까지 읽고 미리 로테이션을 돈다", "I read the help side and rotate early")))},
    # ── 섹션 D 포지션 ──
    {"section": "D", "code": "D1", "answer_type": "MULTI_CHIP",
     "question_text": T("수행 가능한 포지션을 모두 고르세요", "Select every position you can play"),
     "options": _opts(*POSITIONS, scores=[0.0] * 5)},
    {"section": "D", "code": "D2", "answer_type": "SINGLE_CHOICE",
     "question_text": T("가장 선호하는 포지션은?", "Which position do you prefer most?"),
     "options": _opts(*POSITIONS, scores=[0.0] * 5)},
    {"section": "D", "code": "D3A", "answer_type": "TRIO", "group_label": T("희소 자원 확인", "Hard-to-fill positions"),
     "question_text": T("1번(볼 운반)을 맡을 수 있나요?", "Can you play the 1 (bring the ball up)?"),
     "help_text": T("1번·5번은 팀당 최소 1명이 필요해서 따로 여쭤봐요.", "Every squad needs at least one player at the 1 and one at the 5, so we ask about them separately."), "options": TRIO_OPTS},
    {"section": "D", "code": "D3B", "answer_type": "TRIO", "group_label": T("희소 자원 확인", "Hard-to-fill positions"),
     "question_text": T("5번(골밑)을 맡을 수 있나요?", "Can you play the 5 (play inside)?"), "options": TRIO_OPTS},
    # ── 섹션 E 성향·상대평가 ──
    {"section": "E", "code": "E1", "answer_type": "ANCHOR_4",
     "question_text": T("플레이 성향은 어느 쪽에 가깝나요?", "Which is closer to your play style?"),
     "help_text": T("온볼 = 내가 만들어감, 오프볼 = 움직여서 받음", "On-ball = I create, off-ball = I move to get the ball"),
     "options": _opts(("ONBALL", T("온볼 — 내가 볼을 잡고 만들어간다", "On-ball — I hold the ball and create")), ("MOSTLY_ONBALL", T("온볼에 가깝다", "Closer to on-ball")),
                      ("MOSTLY_OFFBALL", T("오프볼에 가깝다", "Closer to off-ball")), ("OFFBALL", T("오프볼 — 움직여서 받는다", "Off-ball — I move to get the ball")))},
    {"section": "E", "code": "E2", "answer_type": "ANCHOR_4",
     "question_text": T("체력은 어느 정도인가요?", "How is your stamina?"),
     "options": _opts(("Q1", T("1쿼터도 벅참", "Even 1 quarter is tough")), ("Q2", T("2쿼터", "2 quarters")), ("Q3_4", T("3~4쿼터", "3–4 quarters")),
                      ("FULL", T("계속 뛰어도 페이스 유지", "I keep my pace however long I play")))},
    {"section": "E", "code": "E3", "answer_type": "ORDINAL_5", "prior_weight": 0.30,
     "question_text": T("이 동호회에서 본인의 실력 위치는?", "What's your skill level on this team?"),
     "help_text": T("절대 점수가 아니라 클럽 안에서의 위치예요. 가장 중요한 문항이에요.", "It's not an absolute score, but where you stand within the team. This is the most important question."),
     "options": _opts(("TOP10", T("상위 10%", "Top 10%")), ("TOP30", T("상위 30%", "Top 30%")), ("MID", T("중간", "Middle")),
                      ("BOT30", T("하위 30%", "Bottom 30%")), ("BOT10", T("하위 10%", "Bottom 10%")), scores=[4, 3, 2, 1, 0])},
])


# ---------------------------------------------------------------------------
# v2 — 사용자 피드백 반영 (2026-09-08)
#   · 키(A1) 삭제: 가입 시 받는 users.height_cm 을 쓴다
#   · A3 경기 수준 5단계로 세분화 (ORDINAL_5)
#   · D2 삭제, D1 을 "선호하는 순서대로" 고르는 순서 있는 다중선택으로 (선택 순서 = preference_rank)
#   · E1 성향·E2 체력 문구를 구체적·통일된 형식으로
#   · E3(동호회 내 상대 위치) 설문에서 제거 → 팀 가입 후 팀별로 묻는다 (player_profiles.self_rank_level)
# ---------------------------------------------------------------------------

SURVEY_V2: list[dict[str, Any]] = _plain([
    # ── 섹션 A 기본 ──
    {"section": "A", "code": "A2", "answer_type": "ANCHOR_4", "prior_weight": 0.10,
     "question_text": T("농구를 해온 기간은 얼마나 되나요?", "How long have you been playing basketball?"),
     "options": _opts(("LT_1Y", T("1년 미만", "Less than 1 year")), ("Y1_3", T("1~3년", "1–3 years")), ("Y3_7", T("3~7년", "3–7 years")), ("GT_7Y", T("7년 이상", "7 years or more")))},
    {"section": "A", "code": "A3", "answer_type": "ORDINAL_5", "prior_weight": 0.10,
     "question_text": T("경험한 가장 높은 경기 수준은?", "What's the highest level you've played at?"),
     "options": _opts(("PE", T("체육시간", "PE class")), ("STREET", T("동네 야외 농구장", "Pickup games at outdoor courts")), ("CLUB", T("동호회 혹은 동아리", "Amateur club or school club")),
                      ("AMATEUR", T("아마추어 대회", "Amateur tournaments")), ("PRO", T("선수 출신", "Former elite player")))},
    # ── 섹션 B 공격 ──
    {"section": "B", "code": "B1", "answer_type": "MULTI_CHIP", "prior_weight": 0.10,
     "question_text": T("실제 경기에서 자주 쓰는 공격 옵션을 모두 고르세요", "Select all the offensive moves you often use in real games"),
     "help_text": T("고른 개수와 조합이 공격 다재다능성과 포지션 프로파일이 돼요.", "How many you pick, and which ones, shape your offensive versatility and position profile."),
     "options": _opts(("CATCH_SHOOT", T("캐치앤슛 3점", "Catch-and-shoot threes")), ("PULLUP", T("풀업·미들 점퍼", "Pull-up or midrange jumpers")),
                      ("DRIVE_FINISH", T("드라이브 후 마무리", "Driving and finishing")), ("PNR_HANDLER", T("픽앤롤 핸들러", "Pick and roll ball handler")),
                      ("PNR_ROLL_POP", T("픽앤롤 롤·팝", "Pick and roll screener (roll/pop)")), ("POST_UP", T("포스트업", "Post-ups")),
                      ("OFFBALL_CUT", T("오프볼 컷인", "Off-ball cuts")), ("PUTBACK", T("공격 리바운드 풋백", "Putbacks off offensive rebounds")),
                      scores=[1.0] * 8)},
    {"section": "B", "code": "B2", "answer_type": "ORDINAL_5", "prior_weight": 0.10,
     "question_text": T("경기에서 안정적으로 넣을 수 있는 최대 거리는?", "What's the farthest you can score from reliably in a game?"),
     "options": _opts(("LAYUP", T("골밑 레이업", "Layups at the rim")), ("FLOATER", T("페인트존 훅·플로터", "Hooks or floaters in the paint")), ("FT_LINE", T("자유투 라인", "Free throw line")),
                      ("THREE", T("3점 라인", "Three-point line")), ("DEEP_THREE", T("3점 라인 밖", "Beyond the three-point line")))},
    {"section": "B", "code": "B3", "answer_type": "ANCHOR_4", "prior_weight": 0.15,
     "question_text": T("볼 운반과 돌파는 어느 정도인가요?", "How well do you bring the ball up and drive?"),
     "options": _opts(("NO_DRIVE", T("드리블 돌파를 시도하지 않음", "I don't try to drive off the dribble")), ("LIGHT_PRESS", T("가벼운 압박은 벗겨냄", "I can get past light pressure")),
                      ("HALF_COURT", T("하프코트 압박에서도 볼을 운반함", "I can bring the ball up against half-court pressure")),
                      ("FULL_COURT", T("풀코트 압박에서도 안정적으로 가져감", "I can bring it up steadily even against a full-court press")))},
    # ── 섹션 C 수비 ──
    {"section": "C", "code": "C1", "answer_type": "ANCHOR_4", "prior_weight": 0.075,
     "question_text": T("상대가 스크린을 걸었을 때 나는", "What do you do when the other team sets a screen?"),
     "options": _opts(("UNAWARE", T("스크린이 뭔지 잘 모르거나 그냥 따라간다", "I don't really know what a screen is, or I just follow my player")),
                      ("CHASE", T("피해서 따라가려 하지만 자주 놓친다", "I try to get around it but often lose my player")),
                      ("SWITCH", T("스위치를 부르고 바꿔 막는다", "I call a switch and swap")),
                      ("READ", T("상황에 따라 스위치·헤지·언더를 구분해서 쓴다", "I read the play and choose between switching, hedging and going under")))},
    {"section": "C", "code": "C2", "answer_type": "ANCHOR_4", "prior_weight": 0.075,
     "question_text": T("동료 매치업이 뚫렸을 때 나는", "What do you do when a teammate gets beaten by their player?"),
     "options": _opts(("OWN_ONLY", T("내 사람만 본다", "I only watch my own player")),
                      ("HELP_NO_RECOVER", T("헬프는 가지만 이후 내 자리로 못 돌아온다", "I go to help but can't get back to my spot")),
                      ("HELP_RECOVER", T("헬프 후 내 매치업으로 복귀한다", "I help, then recover to my own player")),
                      ("ROTATE_EARLY", T("헬프 사이드까지 읽고 미리 로테이션을 돈다", "I read the help side and rotate early")))},
    # ── 섹션 D 포지션 ──
    {"section": "D", "code": "D1", "answer_type": "MULTI_CHIP",
     "question_text": T("수행 가능한 포지션을 선호하는 순서대로 고르세요", "Select the positions you can play, in order of preference"),
     "help_text": T("먼저 고른 포지션이 가장 선호하는 포지션이 돼요. 나중에 프로필에서 바꿀 수 있어요.", "The first one you pick becomes your preferred position. You can change it later in your profile."),
     "options": _opts(*POSITIONS, scores=[0.0] * 5)},
    {"section": "D", "code": "D3A", "answer_type": "TRIO", "group_label": T("희소 자원 확인", "Hard-to-fill positions"),
     "question_text": T("1번(볼 운반)을 맡을 수 있나요?", "Can you play the 1 (bring the ball up)?"),
     "help_text": T("1번·5번은 팀당 최소 1명이 필요해서 따로 여쭤봐요.", "Every squad needs at least one player at the 1 and one at the 5, so we ask about them separately."), "options": TRIO_OPTS},
    {"section": "D", "code": "D3B", "answer_type": "TRIO", "group_label": T("희소 자원 확인", "Hard-to-fill positions"),
     "question_text": T("5번(골밑)을 맡을 수 있나요?", "Can you play the 5 (play inside)?"), "options": TRIO_OPTS},
    # ── 섹션 E 성향 ──
    {"section": "E", "code": "E1", "answer_type": "ANCHOR_4",
     "question_text": T("경기 중 공격에는 주로 어떻게 참여하나요?", "How do you mostly take part in the offense during games?"),
     "options": _opts(("ONBALL", T("내가 공을 잡고 드리블·패스로 공격을 만들어간다", "I hold the ball and create with dribbles and passes")),
                      ("MOSTLY_ONBALL", T("공을 자주 잡지만, 동료가 만들어 준 기회도 많이 쓴다", "I handle the ball often, but also use chances my teammates create")),
                      ("MOSTLY_OFFBALL", T("공 없이 움직이다 패스를 받아 슛이나 돌파로 마무리한다", "I move without the ball, then catch a pass and finish with a shot or a drive")),
                      ("OFFBALL", T("거의 공 없이 움직이며, 받으면 바로 던지거나 마무리한다", "I mostly move without the ball and shoot or finish right when I catch it")))},
    {"section": "E", "code": "E2", "answer_type": "ANCHOR_4",
     "question_text": T("체력은 어느 정도인가요?", "How is your stamina?"),
     "options": _opts(("Q1", T("1쿼터를 뛰면 힘들다", "I'm tired after 1 quarter")), ("Q2", T("2쿼터까지는 페이스를 유지한다", "I keep my pace for 2 quarters")),
                      ("Q3_4", T("3~4쿼터까지 페이스를 유지한다", "I keep my pace for 3–4 quarters")), ("FULL", T("경기 내내 페이스를 유지한다", "I keep my pace the whole game")))},
])


def _seed_template(conn: Connection, version: int, name: str, questions: list[dict[str, Any]]) -> int:
    existing = conn.execute(sa.select(templates_t.c.id).where(templates_t.c.version == version)).scalar()
    if existing:
        return int(existing)
    template_id = conn.execute(
        sa.insert(templates_t).values(version=version, name=name, is_active=False).returning(templates_t.c.id)
    ).scalar_one()
    for order, q in enumerate(questions, start=1):
        qid = conn.execute(
            sa.insert(questions_t).values(
                template_id=template_id, section=q["section"], code=q["code"],
                question_text=q["question_text"], answer_type=q["answer_type"], display_order=order,
                prior_weight=q.get("prior_weight"), help_text=q.get("help_text"),
                group_label=q.get("group_label"),
            ).returning(questions_t.c.id)
        ).scalar_one()
        for i, o in enumerate(q["options"]):
            conn.execute(sa.insert(options_t).values(question_id=qid, option_order=i, **o))
    return int(template_id)


def _activate(conn: Connection, template_id: int) -> None:
    conn.execute(sa.update(templates_t).values(is_active=False))
    conn.execute(sa.update(templates_t).where(templates_t.c.id == template_id).values(is_active=True))


def seed_survey_v2(conn: Connection) -> int:
    """v2 템플릿을 넣고 활성화한다 (v1 은 비활성). 이미 있으면 활성화만 보장."""
    tid = _seed_template(conn, 2, NAME_V2, SURVEY_V2)
    _activate(conn, tid)
    return tid


def seed_active_survey(conn: Connection) -> int:
    """현재 최신 버전(v2)을 시드·활성화한다. conftest 와 앞으로의 시드 진입점."""
    return seed_survey_v2(conn)


def seed_survey_v1(conn: Connection) -> int:
    """v1 템플릿이 없으면 넣고 활성화한다. 이미 있으면 아무것도 하지 않는다. 반환: template_id."""
    existing = conn.execute(sa.select(templates_t.c.id).where(templates_t.c.version == 1)).scalar()
    if existing:
        return int(existing)
    template_id = conn.execute(
        sa.insert(templates_t).values(version=1, name=NAME_V1, is_active=True).returning(templates_t.c.id)
    ).scalar_one()
    for order, q in enumerate(SURVEY_V1, start=1):
        qid = conn.execute(
            sa.insert(questions_t).values(
                template_id=template_id, section=q["section"], code=q["code"],
                question_text=q["question_text"], answer_type=q["answer_type"], display_order=order,
                prior_weight=q.get("prior_weight"), help_text=q.get("help_text"),
                group_label=q.get("group_label"),
            ).returning(questions_t.c.id)
        ).scalar_one()
        for i, o in enumerate(q["options"]):
            conn.execute(sa.insert(options_t).values(question_id=qid, option_order=i, **o))
    return int(template_id)
