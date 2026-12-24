"""프리셋 전술 22개 (docs/07 FR-42, 6절 — 1단계 8개 + O5 6개 + 지역 수비 6개 + 인바운드 2개). 이 파일이 정본이며 DB 에 두지 않는다.

좌표는 0~1 (court.py 기준: x 왼쪽→오른쪽, y 베이스라인→하프라인). 자주 쓰는 자리는 아래 상수로 모았다.
슬롯 번호는 전술 안의 자리 번호이지 포지션 번호가 아니다.

전술을 고치거나 추가하면 `PRESETS_VERSION` 을 올린다 — LLM 설명 캐시 키에 들어간다 (FR-49).
"""

from app.core.i18n import T, is_en
from app.tactics.play import Play

PRESETS_VERSION = 5  # 5: 전술마다 막혔을 때의 대안(counter). 2: 스페인 픽앤롤 · 혼즈 플레어 · 스태거 · 해머 · 아이버슨 컷 · 오버로드 (명세 O5). 3: 지역 수비 4개. 4: 지역 2개 · 인바운드 2개

# 자주 쓰는 자리 (x, y)
TOP = (0.5, 0.66)  # 탑 3점 밖
R_WING, L_WING = (0.85, 0.48), (0.15, 0.48)  # 45도 윙 3점 밖
R_CORNER, L_CORNER = (0.95, 0.05), (0.05, 0.05)  # 코너 3점
R_ELBOW, L_ELBOW = (0.66, 0.42), (0.34, 0.42)  # 자유투 라인 양 끝
R_BLOCK, L_BLOCK = (0.66, 0.16), (0.34, 0.16)  # 로우포스트
HIGH_POST = (0.5, 0.42)  # 자유투 라인 가운데
RIM = (0.52, 0.13)  # 골밑 마무리 자리 (림 바로 앞)


def _p(xy: tuple[float, float]) -> dict:
    return {"x": xy[0], "y": xy[1]}


# 프리셋 문구의 영어 — key → {"name", "summary", "captions"(단계 순서)}.
# Play 는 Pydantic 모델이라 T 로 넣어도 필드에는 한국어 str 만 남고 영어는 떨어진다. 그래서 _play 가 모델을 만들기 전에
# 영어를 여기 따로 적어 두고, 파일 끝에서 영어 사본(_EN_PLAYS)을 만든다. 응답으로 내보낼 때 localized() 가 고른다
_EN: dict[str, dict] = {}


def _en(text: str) -> str:
    return text.en if isinstance(text, T) else text


def _play(key: str, name: str, summary: str, defense: str, start: list, ball: int, roles: list, steps: list, situation: str = "half_court") -> Play:
    _EN[key] = {"name": _en(name), "summary": _en(summary), "captions": [_en(c) for c, _ in steps]}
    return Play.model_validate({
        "key": key, "name": name, "summary": summary, "defense": defense, "situation": situation,
        "start": [_p(s) for s in start], "ball": ball, "roles": roles,
        "steps": [{"caption": c, "actions": a} for c, a in steps],
    })


def _move(slot: int, to, kind: str = "move") -> dict:
    return {"type": kind, "slot": slot, "to": _p(to)}


def _screen(slot: int, to, target: int) -> dict:
    return {"type": "screen", "slot": slot, "to": _p(to), "target": target}


def _pass(slot: int, target: int, kind: str = "pass") -> dict:
    return {"type": kind, "slot": slot, "target": target}


def _shot(slot: int) -> dict:
    return {"type": "shot", "slot": slot}


PRESET_LIST: list[Play] = [
    _play(
        "high_pnr", T("하이 픽앤롤", "High pick and roll"), T("빅맨이 탑에서 스크린, 핸들러가 돌파한 뒤 롤하는 빅맨에게", "The big screens at the top; the ball handler drives and finds the rolling big"), "man",
        [TOP, R_CORNER, L_CORNER, L_WING, R_ELBOW], 1,
        ["ball_handler", "shooter", "shooter", "spacer", "screener_roll"],
        [
            (T("5번이 탑으로 올라와 1번에게 스크린", "Player 5 comes up to the top and screens for player 1"), [_screen(5, (0.57, 0.63), 1)]),
            (T("1번이 스크린을 타고 오른쪽으로 돌파, 5번은 림으로 롤", "Player 1 drives right off the screen; player 5 rolls to the rim"),
             [_move(1, (0.72, 0.4), "dribble"), _move(5, RIM, "cut"), _move(4, (0.26, 0.62))]),
            (T("1번이 롤하는 5번에게 패스 (막히면 오른쪽 코너 2번에게)", "Player 1 passes to player 5 on the roll (if covered, to player 2, right corner)"), [_pass(1, 5)]),
            (T("5번 골밑 마무리", "Player 5 finishes at the rim"), [_shot(5)]),
        ],
    ),
    _play(
        "horns", T("혼즈", "Horns"), T("양쪽 엘보에 빅맨 둘, 한 명은 롤하고 한 명은 3점으로 팝", "Two bigs at the elbows: one rolls, the other pops out for three"), "man",
        [TOP, R_CORNER, L_CORNER, L_ELBOW, R_ELBOW], 1,
        ["ball_handler", "shooter", "shooter", "screener_pop", "screener_roll"],
        [
            (T("5번이 엘보에서 올라와 1번에게 스크린", "Player 5 comes up from the elbow and screens for player 1"), [_screen(5, (0.58, 0.62), 1)]),
            (T("1번 오른쪽으로 돌파, 5번 롤, 4번은 탑 3점으로 팝", "Player 1 drives right, player 5 rolls, player 4 pops to the top for three"),
             [_move(1, (0.72, 0.42), "dribble"), _move(5, RIM, "cut"), _move(4, (0.42, 0.66))]),
            (T("1번이 팝한 4번에게 패스 (롤한 5번·코너도 선택지)", "Player 1 passes to player 4 on the pop (or to player 5 on the roll, or a corner)"), [_pass(1, 4)]),
            (T("4번 3점 슛", "Player 4 shoots the three"), [_shot(4)]),
        ],
    ),
    _play(
        "weave", T("핸드오프 위브", "Handoff weave"), T("가드·윙이 핸드오프로 공을 이어받으며 수비를 흔든다", "Guards and wings hand the ball off in turn to keep the defense moving"), "man",
        [TOP, R_WING, L_WING, L_BLOCK, R_BLOCK], 1,
        ["ball_handler", "ball_handler", "shooter", "spacer", "spacer"],
        [
            (T("1번이 오른쪽으로 드리블, 2번이 받으러 올라온다", "Player 1 dribbles right; player 2 comes up to take the handoff"),
             [_move(1, (0.7, 0.6), "dribble"), _move(2, (0.76, 0.57))]),
            (T("1번이 2번에게 핸드오프", "Player 1 hands off to player 2"), [_pass(1, 2, "handoff")]),
            (T("2번이 가운데로 드리블, 1번은 오른쪽 윙으로, 3번이 받으러 온다", "Player 2 dribbles middle; player 1 goes to the right wing; player 3 comes up"),
             [_move(2, (0.42, 0.62), "dribble"), _move(1, R_WING), _move(3, (0.34, 0.58))]),
            (T("2번이 3번에게 핸드오프", "Player 2 hands off to player 3"), [_pass(2, 3, "handoff")]),
            (T("3번이 왼쪽으로 돌파, 2번은 탑으로 빠진다", "Player 3 drives left; player 2 moves out to the top"),
             [_move(3, (0.3, 0.3), "dribble"), _move(2, TOP)]),
            (T("수비가 몰리면 3번이 오른쪽 윙 1번에게 킥아웃 → 3점", "If the defense collapses, player 3 kicks out to player 1 on the wing → three"), [_pass(3, 1)]),
        ],
    ),
    _play(
        "pistol", T("피스톨(21)", "Pistol (21)"), T("속공 뒤 바로 이어지는 윙 핸드오프와 픽앤롤", "A wing handoff into a pick and roll, straight out of the fast break"), "man",
        [(0.72, 0.85), R_CORNER, L_CORNER, L_WING, (0.5, 0.8)], 1,
        ["shooter", "ball_handler", "spacer", "spacer", "screener_roll"],
        [
            (T("1번이 오른쪽 윙으로 드리블, 2번이 코너에서 올라온다", "Player 1 dribbles to the right wing; player 2 comes up from the corner"),
             [_move(1, (0.8, 0.6), "dribble"), _move(2, (0.84, 0.52)), _move(5, (0.55, 0.7))]),
            (T("1번이 2번에게 핸드오프", "Player 1 hands off to player 2"), [_pass(1, 2, "handoff")]),
            (T("5번이 2번에게 스크린, 1번은 오른쪽 코너로", "Player 5 screens for player 2; player 1 goes to the right corner"),
             [_screen(5, (0.72, 0.56), 2), _move(1, R_CORNER)]),
            (T("2번 가운데로 돌파, 5번 롤", "Player 2 drives to the middle; player 5 rolls"), [_move(2, (0.6, 0.38), "dribble"), _move(5, (0.46, 0.14), "cut")]),
            (T("2번이 롤하는 5번에게 패스 (막히면 코너 1번에게)", "Player 2 passes to player 5 on the roll (if covered, to player 1 in the corner)"), [_pass(2, 5)]),
            (T("5번 골밑 마무리", "Player 5 finishes at the rim"), [_shot(5)]),
        ],
    ),
    _play(
        "floppy", T("플로피", "Floppy"), T("슈터가 골밑에서 빅맨 스크린을 돌아 나와 캐치앤슛", "The shooter comes off a big's screen from under the basket to catch and shoot"), "man",
        [TOP, (0.5, 0.08), L_WING, L_BLOCK, R_BLOCK], 1,
        ["ball_handler", "shooter", "spacer", "screener_pop", "screener_pop"],
        [
            (T("4번·5번이 양쪽 블록에서 대기, 5번이 2번에게 스크린", "Players 4 and 5 wait on the blocks; player 5 screens for player 2"), [_screen(5, (0.63, 0.19), 2)]),
            (T("2번이 스크린을 돌아 오른쪽 윙으로, 5번은 미드레인지로 팝", "Player 2 curls off the screen to the right wing; player 5 pops to the midrange"),
             [_move(2, (0.85, 0.45), "cut"), _move(5, (0.7, 0.32))]),
            (T("1번이 2번에게 패스", "Player 1 passes to player 2"), [_pass(1, 2)]),
            (T("2번 캐치앤슛 3점", "Player 2 catches and shoots the three"), [_shot(2)]),
        ],
    ),
    _play(
        "ucla", T("UCLA 컷", "UCLA cut"), T("패스한 가드가 하이포스트 스크린을 스쳐 림으로 컷", "The guard passes, then cuts to the rim off a high post screen"), "man",
        [TOP, R_WING, L_WING, L_CORNER, HIGH_POST], 1,
        ["cutter", "ball_handler", "spacer", "spacer", "screener_pop"],
        [
            (T("1번이 오른쪽 윙 2번에게 패스", "Player 1 passes to player 2 on the right wing"), [_pass(1, 2)]),
            (T("5번이 하이포스트에서 1번에게 스크린", "Player 5 screens for player 1 at the high post"), [_screen(5, (0.55, 0.52), 1)]),
            (T("1번이 스크린을 스쳐 림으로 컷, 5번은 탑으로 팝", "Player 1 cuts to the rim off the screen; player 5 pops to the top"),
             [_move(1, RIM, "cut"), _move(5, TOP)]),
            (T("2번이 컷하는 1번에게 패스 (막히면 탑의 5번에게)", "Player 2 passes to player 1 on the cut (if covered, to player 5 at the top)"), [_pass(2, 1)]),
            (T("1번 골밑 레이업", "Player 1 finishes with a layup"), [_shot(1)]),
        ],
    ),
    _play(
        "post_split", T("포스트 엔트리 + 스플릿", "Post entry + split"), T("포스트에 공을 넣고, 넣은 두 사람이 엇갈려 컷", "Feed the post, then the two players who fed it cut across each other"), "any",
        [TOP, R_WING, L_WING, R_BLOCK, L_CORNER], 1,
        ["cutter", "cutter", "spacer", "post", "spacer"],
        [
            (T("1번이 오른쪽 윙 2번에게 패스", "Player 1 passes to player 2 on the right wing"), [_pass(1, 2)]),
            (T("2번이 로우포스트 4번에게 투입", "Player 2 feeds player 4 in the low post"), [_pass(2, 4)]),
            (T("2번이 올라가 1번에게 스크린", "Player 2 goes up and screens for player 1"), [_screen(2, (0.64, 0.6), 1)]),
            (T("1번은 스크린을 타고 오른쪽 윙으로, 2번은 림으로 컷 (스플릿)", "Player 1 uses the screen to the right wing; player 2 cuts to the rim (split)"),
             [_move(1, R_WING), _move(2, RIM, "cut")]),
            (T("4번이 컷하는 2번에게 패스 (막히면 포스트업 슛)", "Player 4 passes to player 2 on the cut (if covered, a post-up shot)"), [_pass(4, 2)]),
            (T("2번 골밑 마무리", "Player 2 finishes at the rim"), [_shot(2)]),
        ],
    ),
    _play(
        "zone_131", T("1-3-1 지역 공격", "1-3-1 zone offense"), T("자유투 라인에 공을 넣어 지역 수비 가운데를 가른다", "Get the ball to the free throw line to split the middle of the zone"), "zone",
        [TOP, R_WING, L_WING, (0.64, 0.04), HIGH_POST], 1,
        ["ball_handler", "shooter", "shooter", "cutter", "post"],
        [
            (T("1번이 자유투 라인 5번에게 패스", "Player 1 passes to player 5 at the free throw line"), [_pass(1, 5)]),
            (T("4번이 베이스라인을 따라 반대편 골밑으로", "Player 4 runs the baseline to the far side of the basket"), [_move(4, (0.4, 0.12), "cut")]),
            (T("5번이 골밑 4번에게 패스 (막히면 양쪽 윙으로 킥아웃)", "Player 5 passes to player 4 under the basket (if covered, kicks out to a wing)"), [_pass(5, 4)]),
            (T("4번 골밑 슛", "Player 4 shoots at the rim"), [_shot(4)]),
        ],
    ),
]

# --- O5 에서 더한 6개 ---
PRESET_LIST += [
    _play(
        "spain_pnr", T("스페인 픽앤롤", "Spain pick and roll"), T("픽앤롤에 슈터의 백스크린을 더해 롤하는 빅맨을 풀어 준다", "A pick and roll plus a shooter's back screen that frees the rolling big"), "man",
        [TOP, R_CORNER, L_CORNER, L_WING, R_ELBOW], 1,
        ["ball_handler", "shooter", "spacer", "spacer", "screener_roll"],
        [
            (T("5번이 탑으로 올라와 1번에게 스크린, 2번은 코너에서 페인트로 올라온다", "Player 5 screens for player 1 up top; player 2 goes from the corner to the paint"),
             [_screen(5, (0.57, 0.62), 1), _move(2, (0.56, 0.36))]),
            (T("1번 오른쪽 돌파, 5번 롤, 2번이 롤하는 5번을 위해 백스크린", "Player 1 drives right, player 5 rolls, player 2 sets a back screen for player 5"),
             [_move(1, (0.74, 0.44), "dribble"), _move(5, RIM, "cut"), _screen(2, (0.55, 0.28), 5)]),
            (T("2번은 탑 3점으로 팝, 1번이 롤한 5번에게 패스 (막히면 팝한 2번에게)", "Player 2 pops to the top; player 1 passes to player 5 (if covered, to player 2)"),
             [_move(2, (0.42, 0.66)), _pass(1, 5)]),
            (T("5번 골밑 마무리", "Player 5 finishes at the rim"), [_shot(5)]),
        ],
    ),
    _play(
        "horns_flare", T("혼즈 플레어", "Horns flare"), T("혼즈에서 엘보로 공을 넣고, 반대편 슈터를 플레어 스크린으로 풀어 3점", "From horns, hit the elbow, then a flare screen frees the far shooter for three"), "man",
        [TOP, R_CORNER, L_CORNER, L_ELBOW, R_ELBOW], 1,
        ["ball_handler", "shooter", "spacer", "post", "screener_pop"],
        [
            (T("1번이 왼쪽 엘보 4번에게 패스", "Player 1 passes to player 4 at the left elbow"), [_pass(1, 4)]),
            (T("2번이 코너에서 올라오고, 5번이 2번에게 플레어 스크린", "Player 2 comes up from the corner; player 5 sets a flare screen for player 2"),
             [_move(2, (0.8, 0.28)), _screen(5, (0.74, 0.36), 2)]),
            (T("2번이 스크린 반대쪽 오른쪽 윙 3점으로 빠진다", "Player 2 fades off the screen to the right wing for three"), [_move(2, (0.9, 0.44))]),
            (T("4번이 2번에게 크로스코트 패스", "Player 4 throws a cross-court pass to player 2"), [_pass(4, 2)]),
            (T("2번 3점 슛", "Player 2 shoots the three"), [_shot(2)]),
        ],
    ),
    _play(
        "stagger", T("스태거", "Stagger"), T("빅맨 둘이 연달아 스크린, 슈터가 두 스크린을 타고 윙에서 캐치앤슛", "Two bigs screen in a row; the shooter uses both to catch and shoot on the wing"), "man",
        [TOP, (0.2, 0.07), R_WING, (0.4, 0.22), L_ELBOW], 1,
        ["ball_handler", "shooter", "spacer", "screener_pop", "screener_roll"],
        [
            (T("4번이 베이스라인의 2번에게 첫 번째 스크린", "Player 4 sets the first screen for player 2 on the baseline"), [_screen(4, (0.29, 0.18), 2)]),
            (T("5번이 두 번째 스크린, 2번은 두 스크린을 타고 왼쪽 윙으로", "Player 5 sets the second screen; player 2 runs off both to the left wing"),
             [_screen(5, (0.25, 0.33), 2), _move(2, (0.13, 0.5), "cut")]),
            (T("1번이 2번에게 패스", "Player 1 passes to player 2"), [_pass(1, 2)]),
            (T("2번 캐치앤슛 3점", "Player 2 catches and shoots the three"), [_shot(2)]),
        ],
    ),
    _play(
        "hammer", T("해머", "Hammer"), T("베이스라인 돌파에 맞춰 반대편 슈터를 코너로 빼 주는 킥아웃 3점", "On a baseline drive, the far shooter slips to the corner for a kick-out three"), "man",
        [R_WING, L_WING, R_CORNER, L_BLOCK, HIGH_POST], 1,
        ["ball_handler", "shooter", "spacer", "screener_pop", "post"],
        [
            (T("1번이 오른쪽 윙에서 베이스라인 쪽으로 돌파", "Player 1 drives from the right wing toward the baseline"), [_move(1, (0.75, 0.2), "dribble")]),
            (T("4번이 2번에게 해머 스크린, 2번은 왼쪽 코너로", "Player 4 sets a hammer screen for player 2; player 2 goes to the left corner"),
             [_screen(4, (0.2, 0.22), 2), _move(2, L_CORNER)]),
            (T("1번이 코너의 2번에게 킥아웃", "Player 1 kicks out to player 2 in the corner"), [_pass(1, 2)]),
            (T("2번 코너 3점", "Player 2 shoots the corner three"), [_shot(2)]),
        ],
    ),
    _play(
        "iverson_cut", T("아이버슨 컷", "Iverson cut"), T("득점원이 양쪽 엘보 스크린을 차례로 스치며 탑을 가로질러 공을 받는다", "The scorer cuts across the top off both elbow screens in turn to catch the ball"), "man",
        [TOP, R_WING, L_CORNER, L_ELBOW, R_ELBOW], 1,
        ["ball_handler", "cutter", "spacer", "screener_pop", "screener_roll"],
        [
            (T("1번이 왼쪽으로 드리블해 자리를 비운다", "Player 1 dribbles left to clear space"), [_move(1, (0.3, 0.68), "dribble")]),
            (T("5번·4번 엘보 스크린, 2번이 두 스크린을 스치며 왼쪽 윙으로", "Players 5 and 4 screen at the elbows; player 2 cuts off both to the left wing"),
             [_screen(5, (0.62, 0.48), 2), _screen(4, (0.4, 0.48), 2), _move(2, (0.16, 0.46), "cut")]),
            (T("1번이 2번에게 패스", "Player 1 passes to player 2"), [_pass(1, 2)]),
            (T("2번이 가운데로 돌파", "Player 2 drives to the middle"), [_move(2, (0.42, 0.3), "dribble")]),
            (T("2번 돌파 마무리", "Player 2 finishes the drive"), [_shot(2)]),
        ],
    ),
    _play(
        "overload", T("오버로드", "Overload"), T("한쪽에 셋을 모아 지역 수비를 한쪽으로 끌고 짧은 코너에서 마무리", "Load three on one side to pull the zone over, then finish from the short corner"), "zone",
        [TOP, R_WING, L_WING, HIGH_POST, R_BLOCK], 1,
        ["ball_handler", "shooter", "shooter", "post", "screener_pop"],
        [
            (T("3번이 반대편 오른쪽 코너로 옮겨 가고, 5번은 짧은 코너로 내려간다", "Player 3 crosses over to the right corner; player 5 drops to the short corner"),
             [_move(3, R_CORNER, "cut"), _move(5, (0.8, 0.18))]),
            (T("1번이 오른쪽 윙 2번에게 패스", "Player 1 passes to player 2 on the right wing"), [_pass(1, 2)]),
            (T("2번이 코너 3번에게 패스, 지역 수비가 코너로 끌려 나온다", "Player 2 passes to player 3 in the corner, pulling the zone out to the corner"), [_pass(2, 3)]),
            (T("3번이 짧은 코너 5번에게 패스", "Player 3 passes to player 5 in the short corner"), [_pass(3, 5)]),
            (T("5번 베이스라인 점퍼 (막히면 하이포스트 4번에게)", "Player 5 shoots a baseline jumper (if covered, to player 4 at the high post)"), [_shot(5)]),
        ],
    ),
]

# --- 지역 수비(2-3 · 3-2) 공략 4개 ---
PRESET_LIST += [
    _play(
        "baseline_runner", T("베이스라인 러너", "Baseline runner"), T("슈터가 지역 수비 뒤 베이스라인을 따라 반대편 코너로 달려 3점", "The shooter runs the baseline behind the zone to the far corner for three"), "zone",
        [TOP, L_CORNER, R_WING, HIGH_POST, R_BLOCK], 1,
        ["ball_handler", "shooter", "spacer", "post", "screener_roll"],
        [
            (T("1번이 오른쪽 윙 3번에게 패스, 지역 수비가 오른쪽으로 움직인다", "Player 1 passes to player 3 on the right wing; the zone shifts right"), [_pass(1, 3)]),
            (T("2번이 베이스라인을 따라 오른쪽 코너로 달리고, 5번이 뒷줄 수비를 막아 준다", "Player 2 runs the baseline to the right corner; player 5 screens the back line"),
             [_move(2, R_CORNER, "cut"), _screen(5, (0.8, 0.12), 2)]),
            (T("3번이 코너의 2번에게 패스", "Player 3 passes to player 2 in the corner"), [_pass(3, 2)]),
            (T("2번 코너 3점", "Player 2 shoots the corner three"), [_shot(2)]),
        ],
    ),
    _play(
        "skip_reversal", T("스킵 패스 전환", "Skip pass reversal"), T("한쪽으로 수비를 몰아 놓고 반대편 윙으로 한 번에 넘겨 3점", "Pull the defense to one side, then skip the ball to the far wing for three"), "zone",
        [TOP, R_WING, L_WING, L_BLOCK, R_BLOCK], 1,
        ["ball_handler", "ball_handler", "shooter", "post", "screener_pop"],
        [
            (T("1번이 오른쪽 윙 2번에게 패스, 지역 수비가 오른쪽으로 쏠린다", "Player 1 passes to player 2 on the right wing; the zone gets pulled right"), [_pass(1, 2)]),
            (T("5번이 짧은 코너로 내려가 수비를 더 끌고, 3번은 왼쪽 윙에서 넓게 선다", "Player 5 drops to the short corner to pull the zone; player 3 stays wide left"),
             [_move(5, (0.8, 0.18)), _move(3, (0.12, 0.4))]),
            (T("2번이 반대편 3번에게 스킵 패스", "Player 2 throws a skip pass to player 3 on the far side"), [_pass(2, 3)]),
            (T("3번 3점 슛 (수비가 달려 나오면 골밑 4번에게)", "Player 3 shoots the three (if a defender closes out, to player 4 inside)"), [_shot(3)]),
        ],
    ),
    _play(
        "gap_attack", T("갭 돌파 킥아웃", "Gap drive and kick"), T("앞줄 수비 두 명 사이로 파고들어 둘을 끌어들인 뒤 윙으로 빼 준다", "Drive between the two front defenders to draw both, then kick out to the wing"), "zone",
        [TOP, R_WING, L_WING, L_BLOCK, R_BLOCK], 1,
        ["ball_handler", "shooter", "spacer", "post", "screener_roll"],
        [
            (T("1번이 앞줄 두 수비 사이(가운데)로 드리블 돌파", "Player 1 drives the gap between the two front defenders (the middle)"), [_move(1, (0.5, 0.46), "dribble")]),
            (T("두 수비가 몰리면 2번은 윙에서 넓게 서고, 5번은 골밑으로", "If both defenders collapse, player 2 stays wide on the wing; player 5 cuts in"),
             [_move(2, (0.88, 0.42)), _move(5, (0.6, 0.12), "cut")]),
            (T("1번이 오른쪽 윙 2번에게 킥아웃", "Player 1 kicks out to player 2 on the right wing"), [_pass(1, 2)]),
            (T("2번 3점 슛 (막히면 골밑 5번에게)", "Player 2 shoots the three (if covered, to player 5 under the basket)"), [_shot(2)]),
        ],
    ),
    _play(
        "high_low", T("하이-로우", "High-low"), T("빅맨이 자유투 라인으로 올라와 받고, 골밑의 빅맨에게 내려 준다", "A big catches at the free throw line, then feeds the other big under the basket"), "zone",
        [TOP, R_WING, L_WING, L_BLOCK, R_BLOCK], 1,
        ["ball_handler", "shooter", "shooter", "post", "post"],
        [
            (T("4번이 골밑에서 자유투 라인으로 올라온다 (플래시)", "Player 4 comes up from under the basket to the free throw line (flash)"), [_move(4, HIGH_POST, "cut")]),
            (T("1번이 자유투 라인 4번에게 패스, 5번은 골밑에서 수비를 등지고 자리 잡는다", "Player 1 passes to player 4 at the free throw line; player 5 posts up inside"),
             [_pass(1, 4), _move(5, (0.58, 0.15))]),
            (T("4번이 골밑 5번에게 내려 주는 패스", "Player 4 drops a pass down to player 5 under the basket"), [_pass(4, 5)]),
            (T("5번 골밑 슛", "Player 5 shoots at the rim"), [_shot(5)]),
        ],
    ),
]

# --- 지역 수비 2개 더 (존 스크린 · 3-2 공략) ---
PRESET_LIST += [
    _play(
        "zone_screen_flare", T("존 스크린 플레어", "Zone screen flare"), T("빅맨 둘이 탑으로 올라오고, 한 명이 가드 쪽 수비를 막아 가드가 윙으로 빠져 3점", "Two bigs come up top; one screens so the guard can fade to the wing for three"), "zone",
        [TOP, R_CORNER, L_WING, L_BLOCK, R_BLOCK], 1,
        ["shooter", "spacer", "spacer", "post", "screener_pop"],
        [
            (T("4번·5번이 골밑에서 탑 양쪽으로 올라온다", "Players 4 and 5 come up from under the basket to either side of the top"), [_move(4, (0.4, 0.58)), _move(5, (0.6, 0.58))]),
            (T("1번이 4번에게 패스", "Player 1 passes to player 4"), [_pass(1, 4)]),
            (T("5번이 1번 쪽 수비를 막는 스크린, 1번은 오른쪽 윙으로 빠진다", "Player 5 screens player 1's defender; player 1 fades to the right wing"),
             [_screen(5, (0.6, 0.64), 1), _move(1, (0.86, 0.52))]),
            (T("4번이 오른쪽 윙 1번에게 스킵 패스", "Player 4 throws a skip pass to player 1 on the right wing"), [_pass(4, 1)]),
            (T("1번 3점 슛", "Player 1 shoots the three"), [_shot(1)]),
        ],
    ),
    _play(
        "corner_entry_212", T("2-1-2 코너 엔트리", "2-1-2 corner entry"), T("3-2 지역 수비 공략 — 코너로 공을 넣고, 넣은 사람이 짧은 코너로 파고든다", "Beats a 3-2 zone — pass to the corner, then the passer cuts to the short corner"), "zone",
        [(0.34, 0.66), (0.66, 0.66), L_CORNER, R_CORNER, HIGH_POST], 1,
        ["cutter", "spacer", "shooter", "spacer", "post"],
        [
            (T("1번이 왼쪽 코너 3번에게 패스", "Player 1 passes to player 3 in the left corner"), [_pass(1, 3)]),
            (T("1번은 왼쪽 짧은 코너로 파고들고, 2번은 1번 자리로, 4번은 오른쪽 윙으로", "Player 1 cuts to the left short corner; player 2 fills in; player 4 goes right"),
             [_move(1, (0.22, 0.16), "cut"), _move(2, (0.34, 0.66)), _move(4, (0.82, 0.46))]),
            (T("3번이 짧은 코너의 1번에게 패스", "Player 3 passes to player 1 in the short corner"), [_pass(3, 1)]),
            (T("1번 짧은 코너 슛 (막히면 골밑으로 내려오는 5번에게)", "Player 1 shoots from the short corner (if covered, to player 5 diving inside)"), [_shot(1)]),
        ],
    ),
]

# --- 인바운드 (골밑 베이스라인에서 공을 넣을 때) — 오늘 추천에는 넣지 않고 목록에서 따로 보여 준다 ---
INBOUNDER = (0.62, -0.05)  # 베이스라인 뒤, 림 오른쪽
PRESET_LIST += [
    _play(
        "box_inbound", T("박스 인바운드", "Box inbound"), T("페인트 네 귀퉁이에서 시작 — 스크린을 걸어 준 사람에게 다시 스크린을 걸어 골밑 슛", "Start in a box around the paint — screen the screener for a shot at the rim"), "any",
        [INBOUNDER, L_ELBOW, R_ELBOW, L_BLOCK, R_BLOCK], 1,
        ["ball_handler", "shooter", "spacer", "cutter", "screener_roll"],
        [
            (T("4번이 2번에게 다운스크린, 2번은 왼쪽 코너로 빠진다", "Player 4 sets a down screen for player 2; player 2 moves out to the left corner"),
             [_screen(4, (0.34, 0.3), 2), _move(2, L_CORNER)]),
            (T("5번이 스크린을 건 4번에게 다시 스크린, 4번은 골밑으로 컷, 3번은 탑으로 빠진다", "Player 5 screens the screener; player 4 cuts to the rim; player 3 goes up top"),
             [_screen(5, (0.44, 0.24), 4), _move(4, (0.5, 0.12), "cut"), _move(3, (0.62, 0.68))]),
            (T("1번이 골밑 4번에게 패스 (막히면 코너 2번이나 탑 3번에게)", "Player 1 passes to player 4 at the rim (if covered, to player 2 or player 3)"), [_pass(1, 4)]),
            (T("4번 골밑 마무리", "Player 4 finishes at the rim"), [_shot(4)]),
        ],
        situation="inbound",
    ),
    _play(
        "stack_slip", T("스택 슬립", "Stack slip"), T("한 줄로 서 있다가 앞의 둘이 양쪽으로 갈라지면 셋째가 빈자리로 들어가 레이업", "From a stack, the front two split wide and the third slips through for a layup"), "any",
        [INBOUNDER, (0.5, 0.26), (0.5, 0.36), (0.5, 0.46), (0.5, 0.56)], 1,
        ["ball_handler", "shooter", "shooter", "cutter", "spacer"],
        [
            (T("앞의 2번·3번이 양쪽 코너로 갈라지고, 5번은 탑으로 올라간다", "Players 2 and 3 in front split to the corners; player 5 goes up to the top"),
             [_move(2, (0.08, 0.12)), _move(3, (0.92, 0.12)), _move(5, (0.5, 0.7))]),
            (T("4번이 빈자리로 미끄러져 골밑으로", "Player 4 slips through the gap to the rim"), [_move(4, (0.5, 0.12), "cut")]),
            (T("1번이 4번에게 패스 (막히면 코너 2번·3번에게)", "Player 1 passes to player 4 (if covered, to player 2 or player 3 in the corners)"), [_pass(1, 4)]),
            (T("4번 레이업", "Player 4 lays it up"), [_shot(4)]),
        ],
        situation="inbound",
    ),
]

# 막혔을 때의 대안 — 자리는 {n}. 첫 선택지가 막히면 다음 선택지, 그래도 안 되면 다시 시작할 곳까지
COUNTERS: dict[str, str] = {
    "high_pnr": T("{5}의 롤이 막히면 오른쪽 코너 {2}에게 킥아웃, 그것도 막히면 {4}에게 돌려 다시 시작해요", "If {5}'s roll is covered, kick out to {2} in the right corner; if that's covered too, swing it to {4} and reset"),
    "horns": T("{4}의 팝이 막히면 롤하는 {5}나 코너 {2}에게, 둘 다 막히면 {1}이 직접 돌파해요", "If {4}'s pop is covered, go to {5} on the roll or {2} in the corner; if both are covered, {1} drives"),
    "weave": T("핸드오프 때 수비가 앞을 막으면 {3}이 바로 골밑으로 컷하고, {1}은 윙에서 받을 준비를 해요", "If the defense jumps the handoff, {3} cuts straight to the rim and {1} gets ready to catch on the wing"),
    "pistol": T("{5}의 롤이 막히면 코너 {1}에게, 스크린이 늦으면 {2}가 그대로 돌파해요", "If {5}'s roll is covered, go to {1} in the corner; if the screen is late, {2} keeps driving"),
    "floppy": T("{2}가 막히면 반대쪽 {4}의 스크린으로 방향을 바꾸고, 그래도 안 되면 팝한 {5}에게 줘요", "If {2} is covered, {2} turns back off {4}'s screen on the other side; if that fails, pass to {5} on the pop"),
    "ucla": T("{1}의 컷이 막히면 탑으로 팝한 {5}에게, {5}는 반대편 {3}에게 넘겨 다시 시작해요", "If {1}'s cut is covered, go to {5} popping to the top; {5} swings it to {3} on the far side to reset"),
    "post_split": T("{4}가 등을 지고 막히면 컷하는 {1}·{2}에게, 둘 다 막히면 반대편 {3}에게 빼 줘요", "If {4} is covered in the post, go to {1} or {2} on the cut; if both are covered, kick out to {3} on the far side"),
    "zone_131": T("{4}가 골밑에서 막히면 {5}가 양쪽 윙 {2}·{3}에게 킥아웃해요", "If {4} is covered under the basket, {5} kicks out to {2} or {3} on the wings"),
    "spain_pnr": T("{5}의 롤이 막히면 탑으로 팝한 {2}에게, {2}도 막히면 왼쪽 {4}에게 돌려요", "If {5}'s roll is covered, go to {2} popping to the top; if {2} is covered too, swing it left to {4}"),
    "horns_flare": T("{2}가 막히면 {4}가 {5}에게 넘기거나 {1}에게 돌려 반대로 다시 시작해요", "If {2} is covered, {4} passes to {5} or swings it back to {1} to reset on the other side"),
    "stagger": T("{2}가 첫 스크린에서 막히면 골밑으로 컷하고, {4}는 탑으로 올라와 받을 준비를 해요", "If {2} is covered on the first screen, {2} cuts to the rim and {4} comes up to the top ready to catch"),
    "hammer": T("코너 {2}가 막히면 골밑으로 들어오는 {5}에게, 둘 다 막히면 {1}이 직접 마무리해요", "If {2} in the corner is covered, go to {5} diving to the rim; if both are covered, {1} finishes"),
    "iverson_cut": T("{2}가 받기 어려우면 {5}가 {1}에게 픽앤롤을 걸고, 막히면 {3}에게 빼 줘요", "If {2} can't get open, {5} runs a pick and roll with {1}; if that's covered, kick out to {3}"),
    "overload": T("짧은 코너 {5}가 막히면 하이포스트 {4}에게, 수비가 다 쏠리면 반대편 {1}에게 넘겨요", "If {5} in the short corner is covered, go to {4} at the high post; if the zone overloads, skip it to {1} on the far side"),
    "baseline_runner": T("코너 {2}가 막히면 {5}가 골밑으로 들어가 받고, 아니면 {3}이 탑의 {1}에게 돌려요", "If {2} in the corner is covered, {5} dives to the rim to catch; otherwise {3} swings it back to {1} at the top"),
    "skip_reversal": T("{3}에게 수비가 달려 나오면 골밑 {4}에게, 막히면 탑 {1}에게 돌려 반대로 다시 시작해요", "If a defender closes out on {3}, go to {4} inside; if covered, swing it to {1} at the top and reset on the other side"),
    "gap_attack": T("윙 {2}가 막히면 골밑 {5}에게, 두 수비가 안 몰리면 {1}이 그대로 풀업을 쏴요", "If {2} on the wing is covered, go to {5} under the basket; if the two defenders don't collapse, {1} pulls up and shoots"),
    "high_low": T("골밑 {5}가 막히면 {4}가 자유투 라인에서 직접 쏘거나 윙 {2}·{3}에게 빼 줘요", "If {5} under the basket is covered, {4} shoots from the free throw line or kicks out to {2} or {3} on the wings"),
    "zone_screen_flare": T("{1}이 막히면 스크린을 건 {5}가 골밑으로 들어가고, {4}는 반대편 {3}에게 넘겨요", "If {1} is covered, {5} dives to the rim after the screen and {4} swings it to {3} on the far side"),
    "corner_entry_212": T("짧은 코너 {1}이 막히면 골밑으로 내려오는 {5}에게, 둘 다 막히면 {3}이 {2}에게 돌려요", "If {1} in the short corner is covered, go to {5} diving to the rim; if both are covered, {3} swings it back to {2}"),
    "box_inbound": T("{4}가 막히면 코너로 빠진 {2}에게, 그것도 막히면 탑으로 빠진 {3}에게 안전하게 넣어요", "If {4} is covered, go to {2} in the corner; if that's covered too, make the safe pass to {3} at the top"),
    "stack_slip": T("{4}가 막히면 양쪽 코너 {2}·{3}에게, 다 막히면 탑으로 올라간 {5}에게 안전하게 넣어요", "If {4} is covered, go to {2} or {3} in the corners; if everyone is covered, make the safe pass to {5} at the top"),
}
# 이 전술이 가정한 상대 수비의 스크린 대응 (전술판 수비 움직임이 이대로 고정된다, docs/07 D17).
# 기본은 스테이(스크린을 돌아 따라옴). 아래는 스위치를 깨려고 만든 전술이라 스위치를 가정한다
SWITCH_PLAYS = {
    "spain_pnr",  # 롤하는 빅맨의 수비에게 백스크린 — 스위치로 막으면 롤맨이 빈다
    "post_split",  # 포스트 투입 뒤 두 사람이 엇갈려 컷 — 스위치 혼선을 노린다
    "box_inbound",  # 스크린을 건 사람에게 다시 스크린(스크린 더 스크리너) — 스위치를 깬다
}
# counter 는 str() 로 — model_copy 는 검증하지 않아 T 를 그대로 넣으면 모델 안에 T 가 남는다 (정본에는 한국어 str 만 둔다)
PRESET_LIST = [
    p.model_copy(update={"counter": str(COUNTERS.get(p.key, "")), "screen_call": "switch" if p.key in SWITCH_PLAYS else "stay"})
    for p in PRESET_LIST
]

PRESETS: dict[str, Play] = {p.key: p for p in PRESET_LIST}
# 영어 사본 — 이름 · 설명 · 단계 설명 · 대안만 영어이고 나머지는 정본과 같다. model_validate 를 거치므로 영어 문구가
# 길이 제한(이름 30 · 설명 80 · 단계 설명 80 · 대안 120자)을 넘으면 불러올 때 바로 드러난다
_EN_PLAYS: dict[str, Play] = {
    p.key: Play.model_validate({
        **p.model_dump(), "name": _EN[p.key]["name"], "summary": _EN[p.key]["summary"], "counter": _en(COUNTERS.get(p.key, "")),
        "steps": [{**s.model_dump(), "caption": c} for s, c in zip(p.steps, _EN[p.key]["captions"], strict=True)],
    })
    for p in PRESET_LIST
}
PLAY_KEY_PREFIX = "preset:"
TEAM_KEY_PREFIX = "team:"  # 팀이 직접 만든 전술 — Play.key 는 "team_<id>", play_key 는 "team:<id>" (team_plays)


def play_key(play: Play) -> str:
    if play.key.startswith("team_"):
        return f"{TEAM_KEY_PREFIX}{play.key.removeprefix('team_')}"
    return f"{PLAY_KEY_PREFIX}{play.key}"


def team_play_id(key: str) -> int | None:
    """"team:12" → 12 (team_plays.id). 프리셋 키나 형식이 어긋나면 None — 댓글 · 별표 · 자리 배치의 team_play_id FK 값."""
    if not key.startswith(TEAM_KEY_PREFIX):
        return None
    raw = key.removeprefix(TEAM_KEY_PREFIX)
    return int(raw) if raw.isdigit() else None


def get_play(key: str) -> Play | None:
    """"preset:high_pnr" 또는 "high_pnr" → Play. 없으면 None."""
    return PRESETS.get(key.removeprefix(PLAY_KEY_PREFIX))


def localized(play: Play) -> Play:
    """응답으로 내보낼 전술 — 영어 요청이고 프리셋이면 영어 사본, 그 밖에는 받은 것 그대로.

    PRESET_LIST · PRESETS · get_play 는 늘 한국어 정본을 돌려준다. 프리셋의 이름 · 설명 · 단계 설명 · 대안을 응답에 실을 때
    이 함수를 거친다 (tactic_service). 팀이 만든 전술은 쓴 사람의 말 그대로 둔다.
    """
    if is_en() and PRESETS.get(play.key) is play:
        return _EN_PLAYS[play.key]
    return play
