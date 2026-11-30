"""EXTRACT: 네트워크 없이 respx 로 응답을 흉내 낸다."""

import httpx
import pytest
import respx

from ai_radar.config import settings
from ai_radar.db.models import Item
from ai_radar.pipeline import extract
from ai_radar.pipeline.extract import ExtractInput, extract_item, fetch_body, make_client
from ai_radar.pipeline.normalize import body_hash

ARTICLE = (
    "<html><head><title>Lab releases model</title></head><body>"
    "<nav>Home | About | Login</nav><article><h1>Lab releases a new open model</h1>"
    + "".join(
        f"<p>Paragraph {n}: the research lab today released an open-weights language model "
        "with a long context window, detailed evaluations and a permissive license for "
        "commercial use, according to the announcement.</p>"
        for n in range(8)
    )
    + "</article><footer>Copyright</footer></body></html>"
)


def inp(kind: str, url: str = "https://example.com/post", **kw: str | None) -> ExtractInput:
    return ExtractInput(
        item_id=1,
        kind=kind,
        url=url,
        external_id=kw.get("external_id") or "x",
        title="Title",
        summary=kw.get("summary", "source summary"),
    )


@respx.mock
async def test_post_html_is_extracted() -> None:
    respx.get("https://example.com/post").respond(
        200, html=ARTICLE, headers={"content-type": "text/html; charset=utf-8"}
    )
    async with make_client() as client:
        res = await fetch_body(inp("post"), client)
    assert res.error is None
    assert res.source == "fetched"
    assert "open-weights language model" in res.body
    assert "Login" not in res.body


@respx.mock
async def test_non_html_falls_back_to_summary() -> None:
    respx.get("https://example.com/post").respond(
        200, content=b"%PDF-1.7", headers={"content-type": "application/pdf"}
    )
    async with make_client() as client:
        res = await fetch_body(inp("post"), client)
    assert res.source == "fallback"
    assert res.body == "source summary"
    assert res.error is not None and "HTML" in res.error


@respx.mock
@pytest.mark.parametrize(
    "route",
    [
        lambda r: r.mock(side_effect=httpx.ConnectTimeout("slow")),
        lambda r: r.respond(503),
    ],
)
async def test_network_failure_never_raises(route: object) -> None:
    r = respx.get("https://example.com/post")
    route(r)  # type: ignore[operator]
    async with make_client() as client:
        res = await fetch_body(inp("post", summary=None), client)
    assert res.source == "fallback"
    assert res.body == "Title"  # 요약도 없으면 제목
    assert res.error


@respx.mock
async def test_download_is_size_capped(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(extract, "MAX_DOWNLOAD_BYTES", 1000)
    big = ARTICLE.encode() + b"<p>" + b"x" * 50_000 + b"</p>"
    respx.get("https://example.com/post").respond(
        200, content=big, headers={"content-type": "text/html"}
    )
    async with make_client() as client:
        html = await extract._download_html(client, "https://example.com/post")
    assert len(html) <= 1000


@respx.mock
async def test_repo_readme_uses_github_api(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "github_token", "test-token")
    monkeypatch.setattr(extract, "MAX_README_CHARS", 50)
    route = respx.get("https://api.github.com/repos/acme/agent/readme").respond(
        200, text="# Agent\n" + "long readme " * 100
    )
    async with make_client() as client:
        res = await fetch_body(
            inp("repo", "https://github.com/acme/agent", external_id="acme/agent"), client
        )
    assert route.called
    assert route.calls.last.request.headers["authorization"] == "Bearer test-token"
    assert res.source == "readme"
    assert res.body.startswith("source summary\n\n# Agent")
    assert len(res.body) <= len("source summary\n\n") + 50


@respx.mock
async def test_repo_slug_from_url_and_missing_readme() -> None:
    respx.get("https://api.github.com/repos/acme/tool/readme").respond(404)
    async with make_client() as client:
        res = await fetch_body(inp("repo", "https://github.com/acme/tool"), client)
    assert res.source == "fallback"
    assert res.error is not None and "404" in res.error


@respx.mock(assert_all_called=False)
@pytest.mark.parametrize("kind", ["paper", "model", "release"])
async def test_summary_kinds_do_not_fetch(kind: str) -> None:
    # respx.mock 은 등록 안 된 요청을 막으므로, 요청을 보냈다면 실패한다
    async with make_client() as client:
        res = await fetch_body(inp(kind), client)
    assert res.source == "summary"
    assert res.body == "source summary"
    assert res.error is None


@respx.mock
async def test_extract_item_sets_body_hash_and_status() -> None:
    respx.get("https://example.com/a").respond(500)
    item = Item(
        id=7,
        source="hn",
        external_id="1",
        kind="post",
        url="https://example.com/a",
        canonical_url="https://example.com/a",
        title="T",
        title_hash="h",
        raw_summary="summary text",
        status="collected",
    )
    async with make_client() as client:
        await extract_item(item, client)
    assert item.status == "extracted"
    assert item.body == "summary text"
    assert item.body_hash == body_hash("summary text")
    assert item.error and item.error.startswith("extract:")
