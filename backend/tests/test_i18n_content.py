"""영어 요청의 내용 문구 (docs/12) — 프리셋 전술 · 추천 · 전술판 · 직접 만든 전술 · 설문 · 배지 · 시작 안내.

오류 · 안내 문구는 test_i18n.py 가 본다. 여기서는 서버가 만들어 내보내는 "내용"이 영어 요청에서 영어로 나가는지,
한국어 요청은 그대로인지를 본다. 사람이 쓴 값(이름 · 팀 이름)은 쓴 그대로 나가므로 견줄 때 뺀다.
"""

import json
import re

import pytest
from langchain_core.runnables import RunnableLambda

from app.core.config import get_settings
from app.core.i18n import use_lang
from app.llm import model as llm_model
from app.llm.prompts import ReasonsD, SlotReasonD
from app.tactics.presets import PRESET_LIST, PRESETS, localized
from tests.test_ranking_assignment import _event_with_attendance, club  # noqa: F401
from tests.test_tactics_api import _adopted_event

API = "/api/v1"
EN = {"Accept-Language": "en"}
_HANGUL = re.compile("[가-힣]")


# 저장된 그대로 나가는 칸 — 팀(블랙 · 화이트 · 레드) 이름은 데이터라서 화면이 영어 이름으로 바꿔 보여 준다 (docs/12)
_STORED_AS_IS = {"squad_name"}


def _korean(value, skip=()) -> list[str]:
    """응답에 남은 한글 문자열. skip 은 사람이 쓴 값이라 빼고 볼 글자들. 문장 속에 섞인 팀 이름은 잡는다."""
    found: list[str] = []

    def walk(v):
        if isinstance(v, dict):
            for k, x in v.items():
                if k not in _STORED_AS_IS:
                    walk(x)
        elif isinstance(v, list):
            for x in v:
                walk(x)
        elif isinstance(v, str):
            rest = v
            for word in skip:
                rest = rest.replace(word, "")
            if _HANGUL.search(rest):
                found.append(v)

    walk(value)
    return found


def _written_by_people(value) -> set[str]:
    """응답에 든 사람 이름 · 팀 이름 — 긴 것부터 지우도록 길이 순으로 쓴다."""
    names: set[str] = set()

    def walk(v):
        if isinstance(v, dict):
            for k, x in v.items():
                if k in ("display_name", "alt_display_name", "team_name", "author_name", "updated_by_name", "created_by_name") and isinstance(x, str):
                    names.add(x)
                walk(x)
        elif isinstance(v, list):
            for x in v:
                walk(x)

    walk(value)
    return names


def _skip(value) -> list[str]:
    return sorted(_written_by_people(value), key=len, reverse=True)


def en_pnr(**over):
    """영어로 쓴 하이 픽앤롤 — 사람이 쓴 칸(이름 · 단계 설명 · 대안)까지 영어여야 응답 전체에 한글이 없다."""
    def p(x, y):
        return {"x": x, "y": y}

    body = {
        "name": "Our pick and roll", "summary": "", "defense": "man",
        "start": [p(0.5, 0.66), p(0.95, 0.05), p(0.05, 0.05), p(0.15, 0.48), p(0.66, 0.42)], "ball": 1,
        "steps": [
            {"caption": "5 screens for 1", "actions": [{"type": "screen", "slot": 5, "to": p(0.57, 0.63), "target": 1}]},
            {"caption": "1 drives, 5 rolls", "actions": [
                {"type": "dribble", "slot": 1, "to": p(0.7, 0.4)}, {"type": "cut", "slot": 5, "to": p(0.52, 0.13)},
            ]},
            {"caption": "1 passes to 5", "actions": [{"type": "pass", "slot": 1, "target": 5}]},
            {"caption": "5 finishes at the rim", "actions": [{"type": "shot", "slot": 5}]},
        ],
        "counter": "If {5} is covered, kick out to {2} in the corner",
    }
    body.update(over)
    return body


# 검증: 프리셋 22개 모두 영어 사본이 있고, 문구만 다르다(자리 · 동작 · 역할은 정본과 같다). 요청 밖에서는 정본 그대로
def test_every_preset_has_an_english_copy_with_the_same_moves():
    for play in PRESET_LIST:
        assert localized(play) is play
        with use_lang("en"):
            en = localized(play)
        assert _korean(en.model_dump()) == [], play.key
        assert en.name and en.summary and en.counter and all(s.caption for s in en.steps), play.key
        strip = {"name", "summary", "counter"}
        assert en.model_dump(exclude=strip | {"steps"}) == play.model_dump(exclude=strip | {"steps"}), play.key
        assert [s.actions for s in en.steps] == [s.actions for s in play.steps], play.key
        assert re.findall(r"\{\d\}", en.counter) and set(re.findall(r"\{\d\}", en.counter)) <= {f"{{{n}}}" for n in range(1, 6)}


# 검증: 프리셋 목록은 요청 언어를 따른다. 언어가 달라도 키 · 순서는 같다
def test_presets_endpoint_follows_the_language(client, signup):
    h = signup("t@t.com")
    ko = client.get(f"{API}/tactics/presets", headers=h).json()["items"]
    en = client.get(f"{API}/tactics/presets", headers={**h, **EN}).json()["items"]
    assert [it["key"] for it in en] == [it["key"] for it in ko]
    assert _korean(en) == []
    assert ko[0]["name"] == PRESETS[ko[0]["key"]].name and _HANGUL.search(ko[0]["name"])


# 검증: 추천 목록과 전술판이 영어 요청에서 영어로 — 막혔을 때의 대안에 든 선수 이름만 쓴 그대로다
def test_recommendation_and_board_are_english_for_english_requests(client, club, monkeypatch):
    from app.services import tactic_service

    monkeypatch.setattr(tactic_service, "FIT_MIN", 55.0)
    m = {**club["manager"], **EN}
    eid, _guests, _squads = _adopted_event(client, club)
    r = client.get(f"{API}/events/{eid}/tactics/recommend", headers=m)
    assert r.status_code == 200, r.text
    body = r.json()
    assert any(sq["items"] for sq in body["squads"])
    assert _korean(body, _skip(body)) == []

    board = client.get(f"{API}/events/{eid}/tactics/preset:horns", headers=m)
    assert board.status_code == 200, board.text
    assert _korean(board.json(), _skip(board.json())) == []
    # 팀원이 봐도 같다 (점수는 빠지지만 문구는 영어)
    member = client.get(f"{API}/events/{eid}/tactics/recommend", headers={**club["members"][2], **EN}).json()
    assert _korean(member, _skip(member)) == []
    # 한국어 요청은 그대로
    ko = client.get(f"{API}/events/{eid}/tactics/preset:horns", headers=club["manager"]).json()
    assert ko["play"]["name"] == PRESETS["horns"].name


# 검증: 직접 만든 전술의 규칙 판정(역할 근거 · 자리 이름)이 영어로 나가고, 비워 둔 한 줄 설명은 쓴 사람의 언어로 채워 저장된다
def test_team_play_check_and_default_summary_follow_the_language(client, club):
    m, tid = club["manager"], club["team_id"]
    checked = client.post(f"{API}/teams/{tid}/plays:check", json=en_pnr(), headers={**m, **EN})
    assert checked.status_code == 200, checked.text
    assert _korean(checked.json()) == []

    saved = client.post(f"{API}/teams/{tid}/plays", json=en_pnr(), headers={**m, **EN})
    assert saved.status_code == 201, saved.text
    assert saved.json()["play"]["summary"] == "A play made by our team"
    ko = client.post(f"{API}/teams/{tid}/plays", json=en_pnr(name="Second play"), headers=m)
    assert ko.json()["play"]["summary"] == "우리 팀이 만든 전술"


# 검증: AI 역할 설명(체인 D)에 보내는 자료가 영어 요청에서는 영어다 — 자리 이름 · 동작 · 규칙 근거. 키가 없을 때의 규칙 문장도 영어
def test_ai_roles_payload_and_fallback_are_english(client, club, monkeypatch):
    sent: list[str] = []

    def structured(schema, **_kw):
        def respond(messages):
            human = dict(messages)["human"]
            sent.append(human)
            return ReasonsD(slots=[SlotReasonD(slot=s["slot"], reason=f"Reads the play from spot {s['slot']}") for s in json.loads(human)["slots"]])
        return RunnableLambda(respond)

    monkeypatch.setattr(llm_model, "structured", structured)
    m, tid = {**club["manager"], **EN}, club["team_id"]
    r = client.post(f"{API}/teams/{tid}/plays:ai-roles", json=en_pnr(), headers=m)
    assert r.status_code == 200, r.text
    assert r.json()["source"] == "AI" and _korean(r.json()) == []
    assert len(sent) == 1 and not _HANGUL.search(sent[0])


# 검증: 키가 없어 AI 를 부르지 못하면 규칙 문장이 그대로 나가는데, 그 문장도 영어 요청에서는 영어다
def test_ai_roles_rule_fallback_is_english(client, club, monkeypatch):
    monkeypatch.setattr(get_settings(), "llm_api_key", "")
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    m, tid = {**club["manager"], **EN}, club["team_id"]
    rule = client.post(f"{API}/teams/{tid}/plays:ai-roles", json=en_pnr(), headers=m).json()
    assert rule["source"] == "RULE" and all(rule["reasons"]) and _korean(rule) == []


# 검증: 설문 문항 · 보기는 읽을 때 영어로 덮어쓴다 — 문항 ID · 순서 · 보기 수는 같아서 답을 그대로 낼 수 있다
def test_survey_template_follows_the_language(client, signup):
    h = signup("s@t.com")
    ko = client.get(f"{API}/surveys/onboarding", headers=h).json()
    en = client.get(f"{API}/surveys/onboarding", headers={**h, **EN}).json()
    assert _korean(en) == []
    assert _korean(ko) != []
    assert [(q["id"], len(q["options"])) for q in en["questions"]] == [(q["id"], len(q["options"])) for q in ko["questions"]]
    assert [[o["id"] for o in q["options"]] for q in en["questions"]] == [[o["id"] for o in q["options"]] for q in ko["questions"]]


# 검증: 배지 이름 · 설명과 시작 안내 체크리스트가 영어로 나간다 (팀이 없는 새 계정 · 팀이 있는 매니저 둘 다)
@pytest.mark.parametrize("who", ["new", "manager"])
def test_badges_and_tutorial_follow_the_language(client, signup, club, who):
    h = signup("b@t.com") if who == "new" else club["manager"]
    # 체크리스트는 안내를 켜고 길(선수 · 매니저)을 고른 뒤에 채워진다
    client.put(f"{API}/me/tutorial", json={"state": "ACTIVE"}, headers=h)
    started = client.put(f"{API}/me/tutorial", json={"path": "PLAYER" if who == "new" else "MANAGER"}, headers=h)
    assert started.status_code == 200 and started.json()["steps"]
    for path in ("/me/badges", "/me/tutorial"):
        r = client.get(f"{API}{path}", headers={**h, **EN})
        assert r.status_code == 200, r.text
        assert _korean(r.json(), _skip(r.json())) == [], path
        assert _korean(client.get(f"{API}{path}", headers=h).json()) != [], path


# 검증: 배정 설명은 만든 사람이 아니라 읽는 사람의 언어를 따른다 — 한국어로 쓰는 매니저가 만든 배정을 영어로 보는 팀원은 영어로 읽는다.
# 직접 고친 편성 · 확정한 편성도 같다. 영어 사본은 응답의 지표(metrics)에 싣지 않는다
@pytest.mark.parametrize("writer", ["ko", "en"])
def test_assignment_explanation_follows_the_reader_not_the_writer(client, club, writer):
    m, member = club["manager"], club["members"][2]
    wm = {**m, **EN} if writer == "en" else m
    eid, _guests = _event_with_attendance(client, club)
    run = client.post(f"{API}/events/{eid}/assignments", json={"team_count": 2}, headers=wm).json()
    cand = run["candidates"][0]
    names = [mb["display_name"] for sq in cand["squads"] for mb in sq["members"]]  # 설명에 섞이는 게스트 이름은 쓴 그대로다

    def english(text) -> bool:
        return bool(text) and _korean(text, names) == []

    def manager_reads(headers):
        got = next(c for c in client.get(f"{API}/assignments/runs/{run['id']}", headers=headers).json()["candidates"] if c["id"] == cand["id"])
        assert "en" not in got["metrics"]
        return got["explanation"]

    assert not english(manager_reads(m)) and english(manager_reads({**m, **EN}))

    # 두 사람을 맞바꿔 고친 편성 — 다시 쓴 설명도 두 말로
    black, white = cand["squads"][0]["members"], cand["squads"][1]["members"]
    r = client.patch(f"{API}/assignments/candidates/{cand['id']}", json={"swaps": [{"player_id_a": black[0]["id"], "player_id_b": white[0]["id"]}]}, headers=wm)
    assert r.status_code == 200, r.text
    assert "직접 수정" in manager_reads(m) and "Edited by a manager" in manager_reads({**m, **EN})

    assert client.post(f"{API}/assignments/candidates/{cand['id']}:adopt", headers=wm).status_code == 200
    ko = client.get(f"{API}/events/{eid}/assignment/adopted", headers=member).json()["explanation"]
    en = client.get(f"{API}/events/{eid}/assignment/adopted", headers={**member, **EN}).json()["explanation"]
    assert ko and not english(ko) and english(en)
