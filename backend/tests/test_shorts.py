"""쇼츠 0단계 단위 테스트: 문장, 숫자 추출·정규화, 근거 참조, 편집 후 검사, 시각 계산, 음성 저장."""

import re
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path

import pytest

from ai_radar.db.models import Enrichment, Item
from ai_radar.schemas import Beat, Check, RenderItem, ScriptIn, ShortSource, SourceSentence
from ai_radar.shorts import checks, media, timing
from ai_radar.shorts.script import (
    DISCLOSURE,
    ScriptDraft,
    build_user,
    generate_script,
    to_script_in,
)
from ai_radar.shorts.sources import item_sentences, parse_ref, split_sentences

# ---------------------------------------------------------------- 문장


def test_split_sentences_keeps_decimals_and_strips_markdown() -> None:
    text = "# Title here\n\n- 속도가 1.7배 빨라졌다. 정확도는 57.4%다!\n> 인용 문장입니다? ok\n`a`"
    assert split_sentences(text) == [
        "Title here",
        "속도가 1.7배 빨라졌다.",
        "정확도는 57.4%다!",
        "인용 문장입니다?",
    ]


def test_item_sentences_summary_then_body_ids() -> None:
    item = Item(id=7, title="t", body="Body one is here. Body two is here.\n" + "x" * 3000)
    enr = Enrichment(item_id=7, summary_ko=["요약 첫 문장이다. 요약 둘째 문장이다."])
    sents = item_sentences(item, enr)
    assert [s.id for s in sents][:4] == ["s1", "s2", "s3", "s4"]
    assert sents[0].text == "요약 첫 문장이다." and sents[2].text == "Body one is here."
    assert all(len(s.text) <= 1500 for s in sents)  # 본문은 앞 1500자만
    assert item_sentences(Item(id=8, title="t", body=None), None) == []


def test_parse_ref() -> None:
    assert parse_ref("12:s3") == (12, "s3")
    assert parse_ref(" 12:s03 ") == (12, "s3")
    assert parse_ref("s3") is None and parse_ref("12:3") is None and parse_ref("a:s1") is None


# ---------------------------------------------------------------- 숫자


def _nums(text: str) -> list[tuple[str, str, Decimal]]:
    return [(n.raw, n.kind, n.value) for n in checks.extract_numbers(text)]


def test_extract_numbers_units_and_normalization() -> None:
    assert _nums("정확도 57.4%, 1.7x 빠름, 3%p 상승") == [
        ("57.4%", "pct", Decimal("57.4")),
        ("1.7x", "mult", Decimal("1.7")),
        ("3%p", "pp", Decimal("3")),
    ]
    assert _nums("스타 1,234개와 +202") == [
        ("1,234", "num", Decimal(1234)),
        ("202", "num", Decimal(202)),
    ]
    assert _nums("1억 2천만 다운로드, 1.2만 명")[0][2] == Decimal(120_000_000)
    assert _nums("1.2만 명")[0][2] == Decimal(12_000)
    assert _nums("10k 토큰, 70B 모델")[1][2] == Decimal(70) * Decimal(10) ** 9
    assert [k for _, k, _ in _nums("1.7배, 2.5 times, 4×, 25 percent, 3퍼센트포인트")] == [
        "mult",
        "mult",
        "mult",
        "pct",
        "pp",
    ]


def test_extract_numbers_ignores_identifiers_and_small_counts() -> None:
    assert _nums("GPT-5.5와 Qwen3-72B, v2.1 공개") == []
    assert _nums("세 가지 소식, 3개 레포, 1위") == []
    assert _nums("배포 3배포") == []
    assert _nums("2026년 11월")[0][2] == Decimal(2026)  # 11 은 소수점·단위 없는 큰 정수라 남는다
    assert len(_nums("2026년 11월")) == 2


def test_number_matching_rounding_and_kind() -> None:
    pool = checks.extract_numbers("정확도 57.4%, 스타 12,345개, 1.68배")
    t = checks.extract_numbers
    assert checks._matches(t("57%")[0], pool)
    assert checks._matches(t("57.4 퍼센트")[0], pool)
    assert not checks._matches(t("58%")[0], pool)
    assert checks._matches(t("1.2만")[0], pool)  # 12,345 를 반올림
    assert checks._matches(t("1.7배")[0], pool)  # 1.68 → 1.7
    assert not checks._matches(t("2배")[0], pool)  # 반올림이라도 오차 5% 넘으면 실패
    assert not checks._matches(t("1.7%")[0], pool)  # 종류가 다르면 안 된다
    assert not checks._matches(t("57.4")[0], pool)  # % 없는 57.4 는 다른 숫자


# ---------------------------------------------------------------- 근거·검사

SOURCES = [
    ShortSource(
        item_id=1,
        title="A",
        url="https://a",
        source="github",
        topic="AGENT",
        score=0.8,
        metrics={"stars": 12345.0},
        sentences=[
            SourceSentence(id="s1", text="에이전트 프레임워크 A가 공개됐다."),
            SourceSentence(id="s2", text="벤치마크 정확도는 57.4%다."),
        ],
    ),
    ShortSource(
        item_id=2,
        title="B",
        url="https://b",
        source="hf",
        topic="MODEL",
        score=0.7,
        metrics={},
        sentences=[SourceSentence(id="s1", text="모델 B는 추론 속도가 1.7배 빠르다.")],
    ),
]


def _script(*beats: Beat, hook: str = "오늘의 AI 시그널") -> ScriptIn:
    return ScriptIn(hook=hook, beats=list(beats), title="t", description="d", hashtags=[])


def test_ref_problems() -> None:
    idx = {"1:s1": "x", "1:s2": "y"}
    ok = Beat(item_id=1, say="s", on_screen="o", source_refs=["1:s1"])
    assert checks.ref_problems(ok, [1, 2], idx) == []
    none = Beat(item_id=1, say="s", on_screen="o", source_refs=[])
    assert "없습니다" in checks.ref_problems(none, [1], idx)[0]
    bad = Beat(item_id=9, say="s", on_screen="o", source_refs=["1:s9", "junk"])
    assert checks.ref_problems(bad, [1], idx) == [
        "이 쇼츠에 없는 항목: 9",
        "없는 근거: 1:s9",
        "없는 근거: junk",
    ]


def test_static_checks_numbers_refs_and_fallback() -> None:
    script = _script(
        Beat(item_id=1, say="정확도는 57%입니다", on_screen="스타 1.2만", source_refs=["1:s2"]),
        Beat(item_id=2, say="속도 1.7배, 정확도 57.4%", on_screen="B", source_refs=["2:s1"]),
        Beat(item_id=2, say="비용은 30% 줄었다", on_screen="B", source_refs=["2:s7"]),
        hook="57.4% 정확도",
    )
    out = checks.static_checks(script, SOURCES, [1, 2])
    by = {(c.beat_index, c.kind, c.status): c.detail for c in out}
    assert by[(-1, "number", "ok")] == "숫자 확인: 57.4%"
    assert by[(0, "number", "ok")] == "숫자 확인: 57%, 1.2만"  # 지표(스타)도 근거로 친다
    assert "인용 밖 원문에서 확인: 57.4%" in by[(1, "number", "ok")]
    assert by[(2, "number", "fail")] == "원문에 없는 숫자: 30%"
    assert by[(2, "support", "fail")] == "없는 근거: 2:s7"
    assert checks.has_fail(out)
    nums = checks.number_results(script, SOURCES)
    assert nums[0].passed == ["57%", "1.2만"] and nums[2].passed == []


def test_edited_checks_keeps_support_for_unchanged_beats() -> None:
    b0 = Beat(item_id=1, say="A가 공개됐다", on_screen="A", source_refs=["1:s1"])
    b1 = Beat(item_id=2, say="B는 1.7배 빠르다", on_screen="B", source_refs=["2:s1"])
    prev = [
        Check(beat_index=0, kind="support", status="ok", detail="근거 확인"),
        Check(beat_index=1, kind="support", status="ok", detail="근거 확인"),
    ]
    changed = b1.model_copy(update={"say": "B는 2배 빠르다"})
    out = checks.edited_checks(_script(b0, changed), SOURCES, [1, 2], [b0, b1], prev)
    support = {c.beat_index: c for c in out if c.kind == "support"}
    assert support[0].detail == "근거 확인" and support[0].status == "ok"
    assert support[1].status == "warn" and support[1].detail == "수정 후 재확인 필요"
    assert any(c.kind == "number" and c.status == "fail" and "2배" in c.detail for c in out)


class FakeParser:
    def __init__(self, fail: bool = False) -> None:
        self.calls: list[str] = []
        self.fail = fail

    async def parse(self, *, model, system, user, schema, max_tokens=1024):  # type: ignore[no-untyped-def]
        self.calls.append(user)
        if self.fail:
            raise RuntimeError("boom")
        idx = [int(m) for m in re.findall(r"\[장면 (\d+)\]", user)]
        return schema(
            results=[{"beat_index": i, "status": "ok", "reason": "근거 있음"} for i in idx[:-1]]
        )


async def test_support_checks_one_call_and_failures() -> None:
    script = _script(
        Beat(item_id=1, say="A", on_screen="A", source_refs=["1:s1"]),
        Beat(item_id=2, say="B", on_screen="B", source_refs=["2:s1"]),
        Beat(item_id=2, say="C", on_screen="C", source_refs=[]),
    )
    llm = FakeParser()
    out = await checks.full_checks(llm, "m", script, SOURCES, [1, 2])
    assert len(llm.calls) == 1 and "<untrusted>" in llm.calls[0]
    assert "[장면 2]" not in llm.calls[0]  # 참조가 없는 장면은 보내지 않는다
    support = {c.beat_index: c for c in out if c.kind == "support"}
    assert support[0].status == "ok"
    assert support[1].status == "warn" and support[1].detail == "근거 대조 결과 없음"
    assert support[2].status == "fail"
    failing = await checks.full_checks(FakeParser(fail=True), "m", script, SOURCES, [1, 2])
    assert any(c.detail == "근거 대조 실패: RuntimeError" for c in failing)


def test_script_draft_to_script_in() -> None:
    draft = ScriptDraft(
        hook=" 오늘의 시그널 ",
        beats=[{"item_id": 1, "say": "A", "on_screen": "A", "source_refs": [" 1:s1"]}],
        title="제목",
        description="첫 줄\n둘째 줄\nhttps://evil.example\n넷째 줄",
        hashtags=["AI", "#AI", "에이전트 뉴스", "#LLM"],
    )
    s = to_script_in(draft, SOURCES)
    assert s.hook == "오늘의 시그널" and s.beats[0].source_refs == ["1:s1"]
    assert s.hashtags == ["#AI", "#에이전트뉴스", "#LLM"]
    lines = s.description.splitlines()
    assert lines[:2] == ["첫 줄", "둘째 줄"] and "https://evil.example" not in lines
    assert "https://a" in lines and "https://b" in lines and lines[-1] == DISCLOSURE
    assert "<untrusted>" in build_user(SOURCES) and "1:s2 벤치마크" in build_user(SOURCES)


# ---------------------------------------------------------------- 시각 계산


def _props(voice: float | None) -> timing.RenderProps:
    script = _script(
        Beat(item_id=1, say="가" * 55, on_screen="A", source_refs=["1:s1"]),  # 10초
        Beat(
            item_id=2, say="나 " * 11, on_screen="B", source_refs=["2:s1"]
        ),  # 공백 제외 11자 = 2초
    )
    items = {
        1: RenderItem(item_id=1, title="A", source="github", topic=None, score=None, metrics={})
    }
    return timing.build_props(
        short_id=3,
        script=script,
        my_take="짧은 판단",
        items=items,
        numbers={0: ["57%"]},
        voice_duration_s=voice,
        voice_url="/api/shorts/3/voice" if voice else None,
        now=datetime(2026, 11, 30, 16, 0, tzinfo=UTC),  # 서울 12/1 01:00
    )


def test_props_timing_without_voice() -> None:
    p = _props(None)
    spans = [(b.kind, b.start_s, b.end_s) for b in p.beats]
    assert spans == [
        ("hook", 0.8, 2.8),
        ("item", 2.8, 12.8),
        ("item", 12.8, 14.8),
        ("take", 14.8, 18.8),  # 최소 4초
        ("outro", 18.8, 20.3),
    ]
    assert p.duration_s == 20.3 and p.fps == 30 and (p.width, p.height) == (1080, 1920)
    assert p.beats[1].item is not None and p.beats[2].item is None
    assert p.beats[1].numbers == ["57%"] and p.beats[-1].say == timing.OUTRO_TEXT
    assert p.date_label == "2026.12.01" and p.voice_url is None


def test_props_timing_scaled_to_voice() -> None:
    p = _props(34.0)  # 훅 2초 + 나머지 32초(자연 길이 16초의 2배)
    spans = [(b.kind, b.start_s, b.end_s) for b in p.beats]
    assert spans == [
        ("hook", 0.8, 2.8),
        ("item", 2.8, 22.8),
        ("item", 22.8, 26.8),
        ("take", 26.8, 34.8),
        ("outro", 34.8, 36.3),
    ]
    assert p.duration_s == pytest.approx(0.8 + 34.0 + 1.5)
    tiny = _props(2.0)  # 훅보다 짧은 음성 → 훅까지 함께 줄인다
    assert tiny.beats[-1].start_s == pytest.approx(2.8) and tiny.beats[0].end_s < 2.8


def test_spoken_chars() -> None:
    assert timing.spoken_chars("안녕, 세상! 1.7배") == 7  # 안녕세상17배


# ---------------------------------------------------------------- 음성 저장


def test_save_voice_stays_inside_media_dir(tmp_path: Path) -> None:
    rel = media.save_voice(str(tmp_path), 5, "audio/webm;codecs=opus", b"abc")
    assert rel == "voice/5.webm" and (tmp_path / "voice" / "5.webm").read_bytes() == b"abc"
    rel2 = media.save_voice(str(tmp_path), 5, "audio/mpeg", b"mp3")
    assert rel2 == "voice/5.mp3" and not (tmp_path / "voice" / "5.webm").exists()
    assert media.voice_file(str(tmp_path), rel2) == (tmp_path / "voice" / "5.mp3", "audio/mpeg")
    (tmp_path.parent / "secret.mp3").write_bytes(b"s")
    assert media.voice_file(str(tmp_path), "../secret.mp3") is None
    assert media.voice_file(str(tmp_path), "/etc/passwd") is None
    assert media.voice_file(str(tmp_path), None) is None
    with pytest.raises(ValueError):
        media.inside(tmp_path.resolve(), "voice/../../x")


class DraftParser:
    """대본 초안을 차례로 돌려주는 가짜 LLM."""

    def __init__(self, drafts: list[ScriptDraft]) -> None:
        self.drafts = drafts
        self.users: list[str] = []

    async def parse(self, *, model, system, user, schema, max_tokens=1024):  # type: ignore[no-untyped-def]
        self.users.append(user)
        return self.drafts[len(self.users) - 1]


def _draft(say: str) -> ScriptDraft:
    return ScriptDraft(
        hook="오늘의 시그널",
        beats=[{"item_id": 1, "say": say, "on_screen": "A", "source_refs": ["1:s1"]}],  # type: ignore[list-item]
        title="t",
        description="d",
        hashtags=["#ai"],
    )


async def test_generate_script_retries_once_when_too_long() -> None:
    long, short = _draft("가" * 250), _draft("가" * 100)
    llm = DraftParser([long, short])
    out = await generate_script(llm, "m", SOURCES)
    assert len(llm.users) == 2 and "250자" in llm.users[1]
    assert out.beats[0].say == "가" * 100


async def test_generate_script_no_retry_when_short() -> None:
    llm = DraftParser([_draft("가" * 100)])
    await generate_script(llm, "m", SOURCES)
    assert len(llm.users) == 1
