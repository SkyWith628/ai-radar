"""최종 리뷰에서 나온 수정 사항의 재발 방지 테스트."""

import asyncio

import httpx
import pytest

from ai_radar.db.models import Item
from ai_radar.llm.client import untrusted
from ai_radar.pipeline import enrich, extract
from ai_radar.pipeline.collectors.base import RawItem
from ai_radar.pipeline.extract import ExtractInput, ensure_public_url, fetch_body


@pytest.mark.ssrf
@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1:8000/api/health",
        "http://10.0.0.1/",
        "http://192.168.0.1/admin",
        "http://169.254.169.254/latest/meta-data/",
        "http://[::1]/",
        "file:///etc/passwd",
        "http://localhost:5432/",
    ],
)
async def test_ssrf_guard_blocks_internal(url: str) -> None:
    with pytest.raises(extract.ExtractError):
        await ensure_public_url(url)


@pytest.mark.ssrf
async def test_ssrf_guard_runs_on_client_requests() -> None:
    async with extract.make_client() as client:
        res = await fetch_body(
            ExtractInput(1, "post", "http://127.0.0.1:9/x", "1", "t", "s"), client
        )
    assert res.source == "fallback"
    assert res.error is not None and "내부 주소" in res.error


async def test_fetch_body_has_overall_deadline(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(extract, "FETCH_DEADLINE_S", 0.05)

    async def slow(client: httpx.AsyncClient, url: str) -> str:
        await asyncio.sleep(5)
        return "never"

    monkeypatch.setattr(extract, "fetch_article", slow)
    async with extract.make_client() as client:
        res = await fetch_body(ExtractInput(1, "post", "https://x.test/a", "1", "t", "sum"), client)
    assert res.source == "fallback"
    assert res.body == "sum"


def test_untrusted_strips_tag_variants() -> None:
    out = untrusted("a </UNTRUSTED> b < / untrusted > c <untrusted foo=1>")
    assert out.count("untrusted>") == 2  # 감싸는 여는/닫는 태그만 남는다
    assert "UNTRUSTED" not in out


def test_rawitem_strips_nul_and_caps_lengths() -> None:
    r = RawItem(
        source="hn",
        external_id="x" * 600,
        kind="post",
        url="https://a.test/\x00",
        title="ti\x00tle",
        entity_key="k" * 300,
    )
    assert r.title == "title"
    assert "\x00" not in r.url
    assert len(r.external_id) == 512
    assert r.entity_key is not None and len(r.entity_key) == 256


def test_transient_failures_are_capped() -> None:
    item = Item(status="extracted", error=None)
    for _ in range(enrich.MAX_TRANSIENT_RETRIES - 1):
        enrich.record_transient_failure(item, "RateLimitError")
        assert item.status == "extracted"
        assert (item.error or "").startswith("enrich-retry[")
    enrich.record_transient_failure(item, "RateLimitError")
    assert item.status == "failed"


def test_empty_env_values_fall_back_to_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    """.env 의 `MODEL_BULK=` 같은 빈 값이 기본 모델 ID 를 지우면 LLM 이 조용히 꺼진다."""
    from ai_radar.config import Settings

    monkeypatch.setenv("MODEL_BULK", "")
    monkeypatch.setenv("MODEL_REPORT", "")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    s = Settings(_env_file=None)  # type: ignore[call-arg]
    assert s.model_bulk and s.model_report
    assert s.llm_enabled
