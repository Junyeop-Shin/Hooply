"""LLM 가드레일 (docs/07 FR-48 ~ FR-50, 명세 9절, 수용 테스트 T7 ~ T12).

CI 에는 키가 없다 (NFR-06). 성공 경로는 모델 자리에 LangChain Runnable(RunnableLambda)을 끼워 고정 결과를 돌려주고,
폴백 경로는 키가 없는 실제 설정으로 확인한다.
"""

import time

import pytest
from langchain_core.runnables import RunnableLambda
from pydantic import BaseModel
from sqlalchemy import func, select

from app.core import errors, ratelimit
from app.core.config import get_settings
from app.db.session import SessionLocal
from app.llm import llm_guard as g
from app.llm import model as llm_model
from app.models import LlmResult


class Explain(BaseModel):
    summary: str
    reasons: list[str]


class Messages(BaseModel):
    class Item(BaseModel):
        player: str
        message: str

    messages: list[Item]


@pytest.fixture
def db():
    s = SessionLocal()
    yield s
    s.close()


@pytest.fixture
def fake_model(monkeypatch):
    """모델 자리에 고정 결과를 돌려주는 Runnable 을 끼운다. calls 로 실제 호출 횟수를 센다."""
    state = {"reply": None, "calls": 0, "sleep": 0.0}

    def respond(_messages):
        state["calls"] += 1
        if state["sleep"]:
            time.sleep(state["sleep"])
        r = state["reply"]
        if isinstance(r, Exception):
            raise r
        return r

    monkeypatch.setattr(llm_model, "structured", lambda schema, **_kw: RunnableLambda(respond))
    return state


def _aliases() -> g.Aliases:
    a = g.Aliases()
    for pid, name in [(11, "허재"), (12, "강동희"), (13, "서장훈")]:
        a.player(pid, name)
    for i in range(4, 11):  # P4 … P10
        a.player(100 + i, f"선수{i}")
    a.squad(1, "블랙")
    a.squad(2, "화이트")
    return a


def _call(**over) -> g.ChainCall:
    base = {
        "chain": "A", "schema": Explain, "messages": [("human", "x")], "aliases": _aliases(),
        "payload": {"squad_avg_skill": {"A": 0.3, "B": 0.337}, "count": 6},
        "fallback": {"summary": "규칙 문장", "reasons": []}, "key_parts": {"candidate": 1, "roster": [[1, 11, "PG"]]},
    }
    base.update(over)
    return g.ChainCall(**base)


# ---------------------------------------------------------------------------
# T7 가명 복원
# ---------------------------------------------------------------------------


def test_restore_reads_whole_numbers():
    a = _aliases()
    # 조사는 실명 받침에 맞춘다 (명세 O6). 숫자로 끝나는 이름은 조사를 그대로 둔다
    assert a.restore("P1과 P10이 P3가 같은 팀") == "허재와 선수10이 서장훈이 같은 팀"
    assert a.restore("P3는 P1을 P2로") == "서장훈은 허재를 강동희로"
    assert a.restore("P1가드 역할") == "허재가드 역할"  # 뒤에 한글이 이어지면 조사가 아니다
    assert a.restore("P1와 P3와는 호흡이 좋아요") == "허재와 서장훈과는 호흡이 좋아요"  # 겹조사
    assert a.restore("P3와도 P3로는") == "서장훈과도 서장훈으로는"
    assert a.restore("A팀이 B보다") == "블랙팀이 화이트보다"
    assert a.restore("A와 B는") == "블랙과 화이트는"
    assert a.restore("PG 포지션 · APP") == "PG 포지션 · APP"  # 가명이 아닌 글자는 그대로


def test_unknown_alias_detected():
    assert g.unknown_aliases({"s": "P2와 P11"}, {"P1", "P2"}) == {"P11"}


# ---------------------------------------------------------------------------
# T8 숫자 검사
# ---------------------------------------------------------------------------


def test_numbers_same_value_and_terms_allowed():
    allowed = g.input_numbers({"x": 0.3, "tags": ["180cm 이상 3명"]})
    assert g.filter_numbers("차이가 30%예요.", allowed) == "차이가 30%예요."
    assert g.filter_numbers("0.30 차이예요.", allowed) == "0.30 차이예요."
    assert g.filter_numbers("3점 슛이 좋아요.", allowed) == "3점 슛이 좋아요."
    assert g.filter_numbers("1번과 5번이 있어요. 1-3-1 지역 수비예요.", allowed) is not None
    assert g.filter_numbers("180cm 이상이 3명이에요.", allowed) is not None


def test_sentence_with_unknown_number_is_dropped():
    allowed = g.input_numbers({"x": 0.3})
    out = g.filter_numbers("차이가 30%예요. 슛 성공률 0.7 이에요. 3점 슛도 좋아요.", allowed)
    assert out == "차이가 30%예요. 3점 슛도 좋아요."
    assert g.filter_numbers("0.7 이에요.", allowed) is None


def test_rounded_numbers_allowed():
    allowed = g.input_numbers({"x": 0.337})
    assert g.filter_numbers("34% 차이", allowed) is not None
    assert g.filter_numbers("0.34 차이", allowed) is not None
    assert g.filter_numbers("0.35 차이", allowed) is None


def test_alias_digits_are_not_numbers():
    assert g.filter_numbers("P7이 뛰어요.", set()) == "P7이 뛰어요."


# ---------------------------------------------------------------------------
# 실행 경로
# ---------------------------------------------------------------------------


def test_success_restores_names_and_drops_bad_sentence(db, fake_model):
    fake_model["reply"] = Explain(summary="A팀 P1이 볼을 운반해요.", reasons=["평균 차이 30%예요.", "슛 성공률 0.9 예요.", "P3가 골밑을 맡아요."])
    out = g.run(db, _call(), user_id=1)
    assert out.fallback is False and out.cached is False
    assert out.output == {"summary": "블랙팀 허재가 볼을 운반해요.", "reasons": ["평균 차이 30%예요.", "서장훈이 골밑을 맡아요."]}
    row = db.scalar(select(LlmResult))
    assert row.chain == "A" and row.fallback is False and "허재" in row.output["summary"]


def test_unknown_alias_falls_back(db, fake_model):
    fake_model["reply"] = Explain(summary="P42가 잘해요.", reasons=[])
    out = g.run(db, _call(), user_id=1)
    assert out.fallback is True and out.fail_reason == "unknown_alias" and out.output["summary"] == "규칙 문장"


def test_all_reasons_dropped_falls_back(db, fake_model):
    fake_model["reply"] = Explain(summary="", reasons=["0.9 차이", "7점 차이"])
    out = g.run(db, _call(usable=lambda o: bool(o["reasons"])), user_id=1)
    assert out.fallback is True and out.fail_reason == "unknown_number"


def test_extra_check_rejects_unknown_play(db, fake_model):
    fake_model["reply"] = Explain(summary="nope 전술", reasons=["x"])
    out = g.run(db, _call(extra_check=lambda o: "nope" not in o["summary"]), user_id=1)
    assert out.fail_reason == "unknown_alias"


# T9 누설 검사
def test_leak_in_member_message_falls_back(db, fake_model):
    fake_model["reply"] = Messages(messages=[Messages.Item(player="P1", message="P1은 등급이 높은 편이라 공을 많이 잡아요.")])
    call = _call(chain="B", schema=Messages, leak_check=True, fallback={"messages": []})
    out = g.run(db, call, user_id=1)
    assert out.fallback is True and out.fail_reason == "leak"


def test_schema_error_and_timeout_fall_back(db, fake_model, monkeypatch):
    from langchain_core.exceptions import OutputParserException

    fake_model["reply"] = OutputParserException("bad json")
    assert g.run(db, _call(key_parts={"k": 1}), user_id=1).fail_reason == "schema"
    fake_model["reply"] = {"summary": 3}  # dict 가 스키마를 어김
    assert g.run(db, _call(key_parts={"k": 2}), user_id=1).fail_reason == "schema"
    monkeypatch.setattr(get_settings(), "llm_timeout_seconds", 0.05)
    fake_model["reply"], fake_model["sleep"] = Explain(summary="늦음", reasons=[]), 0.3
    out = g.run(db, _call(key_parts={"k": 3}), user_id=1)
    assert out.fallback is True and out.fail_reason == "timeout"


def test_long_text_is_truncated(db, fake_model):
    fake_model["reply"] = Explain(summary="가" * 500, reasons=["나"])
    out = g.run(db, _call(max_chars=50), user_id=1)
    assert len(out.output["summary"]) == 50


# T10 키 없음
def test_no_key_returns_fallback_without_error(db, monkeypatch):
    monkeypatch.setattr(get_settings(), "llm_api_key", "")
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    assert llm_model.chat_model() is None and llm_model.structured(Explain) is None
    out = g.run(db, _call(), user_id=1)
    assert out.fallback is True and out.fail_reason == "disabled" and out.output["summary"] == "규칙 문장"
    assert db.scalar(select(func.count()).select_from(LlmResult)) == 0  # 키를 넣으면 바로 부르도록 남기지 않는다
    monkeypatch.setattr(get_settings(), "llm_api_key", "k")
    monkeypatch.setattr(get_settings(), "llm_enabled", False)
    assert llm_model.chat_model() is None


# T11 캐시
def test_same_input_is_cached_and_changed_roster_calls_again(db, fake_model):
    fake_model["reply"] = Explain(summary="P1 좋아요.", reasons=["x"])
    first = g.run(db, _call(), user_id=1)
    second = g.run(db, _call(), user_id=1)
    assert fake_model["calls"] == 1 and first.cached is False and second.cached is True
    assert second.output == first.output
    # 게스트가 추가돼 명단이 바뀌면 새 키
    g.run(db, _call(key_parts={"candidate": 1, "roster": [[1, 11, "PG"], [1, 99, None]]}), user_id=1)
    assert fake_model["calls"] == 2


def test_fallback_result_is_retried_after_a_while(db, fake_model):
    fake_model["reply"] = Explain(summary="P77", reasons=[])
    assert g.run(db, _call(), user_id=1).fallback is True
    fake_model["reply"] = Explain(summary="P1 좋아요.", reasons=["x"])
    assert g.run(db, _call(), user_id=1).cached is True  # 곧바로는 다시 부르지 않는다
    row = db.scalar(select(LlmResult))
    row.created_at = row.created_at - g.RETRY_AFTER
    db.commit()
    out = g.run(db, _call(), user_id=1)
    assert out.fallback is False and fake_model["calls"] == 2


# T12 사용자당 분당 제한
def test_rate_limit_per_user(db, fake_model, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)
    ratelimit.reset()
    fake_model["reply"] = Explain(summary="P1 좋아요.", reasons=["x"])
    try:
        for i in range(get_settings().llm_rate_per_minute):
            g.run(db, _call(key_parts={"n": i}), user_id=7)
        g.run(db, _call(key_parts={"n": 0}), user_id=7)  # 캐시 적중은 세지 않는다
        with pytest.raises(errors.RateLimited):
            g.run(db, _call(key_parts={"n": 99}), user_id=7)
        g.run(db, _call(key_parts={"n": 100}), user_id=8)  # 다른 사람은 괜찮다
    finally:
        ratelimit.reset()


# 팀마다 하루 상한 — 내용을 조금씩 바꿔 가며 종일 부르는 것을 막는다. 넘으면 오류가 아니라 규칙 문장이 나온다 (화면은 그대로 동작)
def test_team_daily_cap_falls_back_to_rule_sentence(db, fake_model, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)
    monkeypatch.setattr(get_settings(), "llm_daily_per_team", 2)
    ratelimit.reset()
    fake_model["reply"] = Explain(summary="P1 좋아요.", reasons=["x"])
    try:
        # 사람을 바꿔 가며 불러도 팀으로 센다
        assert g.run(db, _call(key_parts={"n": 1}), user_id=1, team_id=5).fallback is False
        assert g.run(db, _call(key_parts={"n": 2}), user_id=2, team_id=5).fallback is False
        assert g.run(db, _call(key_parts={"n": 1}), user_id=3, team_id=5).cached is True  # 저장해 둔 답은 세지 않는다
        over = g.run(db, _call(key_parts={"n": 3}), user_id=3, team_id=5)
        assert over.fallback is True and over.fail_reason == "daily_limit"
        assert over.output == {"summary": "규칙 문장", "reasons": []}
        assert fake_model["calls"] == 2  # 모델은 부르지 않았다
        assert g.run(db, _call(key_parts={"n": 4}), user_id=1, team_id=6).fallback is False  # 다른 팀은 괜찮다

        # 상한 때문에 낸 규칙 문장은 저장하지 않는다 — 다음 날에는 같은 내용도 AI 가 다시 쓴다
        ratelimit.reset()
        again = g.run(db, _call(key_parts={"n": 3}), user_id=3, team_id=5)
        assert again.fallback is False and again.cached is False
    finally:
        ratelimit.reset()


def test_cache_key_is_order_independent():
    assert g.cache_key("A", {"a": 1, "b": 2}) == g.cache_key("A", {"b": 2, "a": 1})
    assert g.cache_key("A", {"a": 1}) != g.cache_key("B", {"a": 1})


def test_model_factory_builds_langchain_model_from_settings(monkeypatch):
    """키만 있으면 LLM_MODEL 문자열로 LangChain 채팅 모델을 만든다 (네트워크 호출 없음). 공급자는 문자열 앞부분이 정한다."""
    monkeypatch.setattr(get_settings(), "llm_api_key", "test-key")
    monkeypatch.setattr(get_settings(), "llm_model", "google_genai:gemini-flash-latest")
    llm_model._build.cache_clear()
    m = llm_model.chat_model()
    assert type(m).__name__ == "ChatGoogleGenerativeAI"
    assert m.temperature == llm_model.TEMPERATURE and m.max_retries == 0 and m.timeout >= llm_model.MIN_PROVIDER_DEADLINE
    assert llm_model.structured(Explain) is not None
    assert llm_model.provider_of("openai:gpt-5-mini") == "openai"
    monkeypatch.setattr(get_settings(), "llm_fallback_model", "google_genai:gemini-flash-latest")
    assert llm_model.chat_model(fallback=True).model == "gemini-flash-latest"
    monkeypatch.setattr(get_settings(), "llm_fallback_model", "")
    assert llm_model.model_name(fallback=True) == get_settings().llm_model  # 비우면 같은 모델
    llm_model._build.cache_clear()


def test_provider_error_reason_keeps_type_and_status(db, fake_model):
    class ClientError(Exception):
        code = 404

    fake_model["reply"] = ClientError("models/x is not found")
    out = g.run(db, _call(), user_id=1)
    assert out.fallback is True and out.fail_reason == "error:ClientError:404"
    assert "_error" not in out.output  # 응답에는 싣지 않고
    assert db.scalar(select(LlmResult)).output["_error"] == "models/x is not found"  # DB 에만 남긴다
    assert "_error" not in g.run(db, _call(), user_id=1).output  # 캐시에서 꺼낼 때도 뺀다


def test_transient_error_is_retried_once(db, fake_model, monkeypatch):
    """공급자 과부하(503)면 한 번 더 부른다. 두 번째가 되면 AI 결과."""

    class ServerError(Exception):
        code = 503

    monkeypatch.setattr(g, "RETRY_WAIT", 0.01)
    replies = [ServerError("high demand"), Explain(summary="P1 좋아요.", reasons=["x"])]

    def respond(_messages):
        r = replies.pop(0)
        if isinstance(r, Exception):
            raise r
        return r

    asked = []

    def structured(schema, fallback=False):
        asked.append(fallback)
        return RunnableLambda(respond)

    monkeypatch.setattr(llm_model, "structured", structured)
    out = g.run(db, _call(), user_id=1)
    assert out.fallback is False and out.output["summary"] == "허재 좋아요."
    assert asked == [False, True]  # 두 번째 시도는 예비 모델


def test_transient_fallback_retried_sooner(db, fake_model):
    class ServerError(Exception):
        code = 503

    fake_model["reply"] = ServerError("high demand")
    g.RETRY_WAIT, saved = 0.01, g.RETRY_WAIT
    try:
        assert g.run(db, _call(), user_id=1).fail_reason == "error:ServerError:503"
    finally:
        g.RETRY_WAIT = saved
    assert fake_model["calls"] == 2  # 한 번 더 시도했다
    row = db.scalar(select(LlmResult))
    row.created_at = row.created_at - g.TRANSIENT_RETRY_AFTER  # 1분 지난 것으로
    db.commit()
    fake_model["reply"] = Explain(summary="P1 좋아요.", reasons=["x"])
    assert g.run(db, _call(), user_id=1).fallback is False  # 10분을 기다리지 않는다


def test_is_transient():
    assert g.is_transient("timeout") and g.is_transient("error:GoogleAPIError:503") and g.is_transient("error:X:429")
    assert not g.is_transient("error:GoogleInvalidRequestError") and not g.is_transient("leak") and not g.is_transient(None)


def test_raw_response_records_actual_model_version(db, monkeypatch):
    """include_raw 응답이면 파싱 결과를 쓰고, 별칭이 가리킨 실제 모델 버전을 기록한다."""
    from langchain_core.messages import AIMessage

    raw = AIMessage(content="{}", response_metadata={"model_name": "gemini-9-flash-lite"})
    reply = {"raw": raw, "parsed": Explain(summary="P1 좋아요.", reasons=["x"]), "parsing_error": None}
    monkeypatch.setattr(llm_model, "structured", lambda schema, **_kw: RunnableLambda(lambda _m: reply))
    out = g.run(db, _call(), user_id=1)
    assert out.fallback is False and out.output["summary"] == "허재 좋아요."
    assert db.scalar(select(LlmResult)).model == "gemini-9-flash-lite"
    bad = {"raw": raw, "parsed": None, "parsing_error": ValueError("bad")}
    monkeypatch.setattr(llm_model, "structured", lambda schema, **_kw: RunnableLambda(lambda _m: bad))
    assert g.run(db, _call(key_parts={"z": 1}), user_id=1).fail_reason == "schema"


def test_third_squad_alias_skips_c_so_center_position_is_not_replaced():
    """3팀 가명은 A · B · D — C 는 포지션 C(센터)와 겹친다. 복원할 때 "C 자리" 는 그대로 남아야 한다."""
    al = g.Aliases()
    assert [al.squad(1, "블랙"), al.squad(2, "화이트"), al.squad(3, "레드")] == ["A", "B", "D"]
    assert al.restore("D는 C 자리가 비어요. A와 D가 붙어요") == "레드는 C 자리가 비어요. 블랙과 레드가 붙어요"


# ---------------------------------------------------------------------------
# 동시성 · 보관 (C3 · D5)
# ---------------------------------------------------------------------------


# 검증: 같은 입력이 동시에 캐시를 놓치면 모델은 한 번만 부르고, 나머지는 저장된 결과를 읽는다 (single-flight)
def test_concurrent_identical_misses_call_model_once(fake_model):
    import threading

    fake_model["reply"] = Explain(summary="P1 좋아요.", reasons=["x"])
    fake_model["sleep"] = 0.3
    outs: list = []

    def worker():
        with SessionLocal() as s:
            outs.append(g.run(s, _call(), user_id=1))

    threads = [threading.Thread(target=worker) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert fake_model["calls"] == 1
    assert len(outs) == 4 and all(not o.fallback and o.output["summary"] == outs[0].output["summary"] for o in outs)
    assert sum(o.cached for o in outs) == 3


# 검증: 성공한 결과는 나중에 저장되는 폴백이 덮어쓰지 않는다 (폴백은 폴백을, 성공은 무엇이든 덮어쓴다)
def test_store_never_overwrites_success_with_fallback(db):
    call = _call()
    key = g.cache_key(call.chain, call.key_parts)
    g._store(db, call, key, g.GuardOutcome(output={"summary": "성공"}, fallback=False), "m")
    g._store(db, call, key, g.GuardOutcome(output={"summary": "폴백"}, fallback=True, fail_reason="timeout"), "m")
    row = db.scalar(select(LlmResult).where(LlmResult.cache_key == key))
    db.refresh(row)
    assert row.fallback is False and row.output["summary"] == "성공"
    other = g.cache_key(call.chain, {"x": 1})
    g._store(db, call, other, g.GuardOutcome(output={"summary": "폴백"}, fallback=True, fail_reason="timeout"), "m")
    g._store(db, call, other, g.GuardOutcome(output={"summary": "성공"}, fallback=False), "m")
    row = db.scalar(select(LlmResult).where(LlmResult.cache_key == other))
    db.refresh(row)
    assert row.fallback is False and row.output["summary"] == "성공"


# 검증: 마감은 작업자가 일을 집어 든 순간부터 잰다 — 풀이 앞 작업으로 차 있어도 기다린 시간 때문에 시간 초과가 나지 않는다
def test_timeout_starts_when_worker_picks_up(db, fake_model, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor

    fake_model["reply"] = Explain(summary="P1 좋아요.", reasons=["x"])
    fake_model["sleep"] = 0.2
    monkeypatch.setattr(get_settings(), "llm_timeout_seconds", 0.5)
    pool = ThreadPoolExecutor(max_workers=1)
    monkeypatch.setattr(g, "_pool", pool)
    blocker = pool.submit(time.sleep, 0.4)  # 큐 앞에서 0.4초를 잡아먹는 작업
    out = g.run(db, _call(), user_id=1)  # 시작까지 0.4 + 실행 0.2 = 0.6초 > 0.5초지만 실행만 보면 마감 안
    blocker.result()
    pool.shutdown()
    assert out.fallback is False, out.fail_reason


# 검증: 60일 지난 캐시 행은 청소된다
def test_cleanup_old_results(db):
    from datetime import UTC, datetime, timedelta

    call = _call()
    for i, age in enumerate((61, 1)):
        db.add(LlmResult(chain="A", cache_key=f"k{i}", output={}, fallback=False, created_at=datetime.now(UTC) - timedelta(days=age)))
    db.commit()
    assert g.cleanup_old_results(db) == 1
    assert db.scalars(select(LlmResult.cache_key)).all() == ["k1"]
    assert call.chain == "A"


# ---------------------------------------------------------------------------
# 영어 (docs/12) — 영어 화면의 요청은 가명 · 숫자 · 누설 검사도 영어 문장에 맞춘다
# ---------------------------------------------------------------------------


def _aliases_en() -> g.Aliases:
    a = g.Aliases(en=True)
    for pid, name in [(11, "허재"), (12, "강동희"), (13, "서장훈")]:
        a.player(pid, name)
    a.squad(1, "Black")
    a.squad(2, "White")
    return a


# 검증: 영어에서는 팀 가명이 낱말(Alpha · Bravo · Charlie)이다 — 관사 "A" 나 포지션 "C" 가 팀 이름으로 바뀌지 않는다
def test_english_squad_aliases_do_not_collide_with_the_article_a():
    al = g.Aliases(en=True)
    assert [al.squad(1, "Black"), al.squad(2, "White"), al.squad(3, "Red")] == ["Alpha", "Bravo", "Charlie"]
    al.player(13, "서장훈")
    al.player(11, "허재")
    text = "A strong inside group for Alpha. P1's screens free up P2, and Bravo runs. Charlie rests while B and C wait."
    assert al.restore(text) == "A strong inside group for Black. 서장훈's screens free up 허재, and White runs. Red rests while B and C wait."
    # 한국어 가명은 그대로다
    ko = g.Aliases()
    assert [ko.squad(1, "블랙"), ko.squad(2, "화이트"), ko.squad(3, "레드")] == ["A", "B", "D"]


# 검증: 영어 농구 용어의 숫자는 입력에 없어도 남긴다. 그 밖의 숫자는 문장째 버린다
def test_english_terms_are_allowed_and_unknown_numbers_dropped():
    allowed = g.input_numbers({"x": 0.3})
    for ok in (
        "He hits the 3-pointer.", "A 3-point threat from the corner.", "Works against a 2-3 zone.",
        "Wins 1-on-1 matchups.", "Player 5 screens for player 1.", "The 2nd option is the corner.",
    ):
        assert g.filter_numbers(ok, allowed, en=True) == ok
    assert g.filter_numbers("Shoots 70% from deep. Spaces the floor.", allowed, en=True) == "Spaces the floor."
    assert g.filter_numbers("The gap is 30%.", allowed, en=True) == "The gap is 30%."
    # 한국어 검사는 영어 용어를 봐주지 않는다 (예전 그대로)
    assert g.filter_numbers("He hits the 3-pointer.", allowed) is None


# 검증: 영어 누설 검사 — 등급 · 평점 · 순위 · 실력 비교는 막고, 농구에서 흔한 "score"(득점하다)는 막지 않는다
def test_english_leak_words():
    for bad in (
        "P1 has a high grade.", "You are the top-ranked guard.", "Your rating is strong.", "P2 is more skilled than P3.",
        "Your skill level is high.", "You're in the top tier.", "P1 is a stronger player.", "Your score is the highest.",
    ):
        assert g.has_leak({"m": bad}, en=True), bad
    for fine in ("Look to score off the roll.", "Screen and dive to the rim.", "A great scoring option inside.", "Upgrade the spacing from the corner."):
        assert not g.has_leak({"m": fine}, en=True), fine
    assert not g.has_leak({"m": "Your rating is strong."})  # 한국어 검사는 한국어 낱말만 본다


# 검증: 영어 호출(en=True)은 영어 규칙으로 검증하고 실명 · 팀 이름을 되돌린다. 누설이면 통째로 버린다
def test_english_call_restores_names_and_checks_leaks(db, fake_model):
    fake_model["reply"] = Explain(summary="Alpha is strong inside, and Bravo shoots the 3-pointer.", reasons=["P3 screens for P1. P2 scores 99 a game."])
    call = _call(aliases=_aliases_en(), en=True, key_parts={"candidate": 1, "lang": "en"})
    out = g.run(db, call, user_id=1)
    assert out.fallback is False
    assert out.output == {"summary": "Black is strong inside, and White shoots the 3-pointer.", "reasons": ["서장훈 screens for 허재."]}
    fake_model["reply"] = Messages(messages=[Messages.Item(player="P1", message="P1 has the highest grade on the squad.")])
    leak = _call(
        chain="B", schema=Messages, aliases=_aliases_en(), en=True, leak_check=True,
        fallback={"messages": []}, key_parts={"candidate": 2, "lang": "en"},
    )
    out = g.run(db, leak, user_id=1)
    assert out.fallback is True and out.fail_reason == "leak"
