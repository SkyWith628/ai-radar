"""수집기 단위 테스트. 네트워크는 respx 로 막고 실제 응답을 줄인 픽스처를 쓴다."""

import json
from pathlib import Path

import httpx
import pytest
import respx

from ai_radar.config import settings
from ai_radar.pipeline.collectors import all_collectors, blogs, collect_all, github
from ai_radar.pipeline.collectors._util import is_ai_related
from ai_radar.pipeline.collectors.arxiv import ArxivCollector
from ai_radar.pipeline.collectors.base import RawItem
from ai_radar.pipeline.collectors.blogs import BLOG_FEEDS, BlogFeed, BlogsCollector
from ai_radar.pipeline.collectors.github import (
    RELEASE_WATCHLIST,
    GithubReleasesCollector,
    GithubSearchCollector,
    GithubTrendingCollector,
)
from ai_radar.pipeline.collectors.hackernews import HackerNewsCollector
from ai_radar.pipeline.collectors.hf import HfCollector
from ai_radar.pipeline.collectors.news import NEWS_FEEDS, KoreanNewsCollector
from ai_radar.pipeline.collectors.reddit import RedditCollector
from ai_radar.pipeline.normalize import canonical_url

FIX = Path(__file__).parent / "fixtures"


def fx(name: str) -> str:
    return (FIX / name).read_text()


# ---------- 공용 ----------


def test_ai_keyword_filter_uses_word_boundaries() -> None:
    assert is_ai_related("Claude-BugHunter agent skills")
    assert is_ai_related("new LLMs for RAG")
    assert not is_ai_related("cursor/plugins editor extensions")


def test_ai_keyword_filter_korean() -> None:
    # 한글 키워드는 조사가 붙어도 잡히고, AI 와 무관한 글은 거른다.
    assert is_ai_related("정부, 생성형 서비스 '모두의 AI' 출시")
    assert is_ai_related("인공지능이 예약까지 대신하는 비서 앱")
    assert is_ai_related("앤트로픽, 클로드에 음성 대화 도입")
    assert not is_ai_related("Xorg-Server 26.1.0 - 5년 만의 메이저 릴리스")
    assert not is_ai_related("storage and paragraph tools")


@respx.mock
async def test_failure_returns_empty_after_retries() -> None:
    route = respx.get(url__startswith="https://github.com/trending").mock(
        return_value=httpx.Response(500)
    )
    assert await GithubTrendingCollector().collect() == []
    assert route.call_count == 3  # 최초 + 재시도 2회


@respx.mock
async def test_transport_error_returns_empty() -> None:
    respx.get(url__startswith="https://export.arxiv.org/").mock(
        side_effect=httpx.ConnectError("boom")
    )
    assert await ArxivCollector().collect() == []


@respx.mock
async def test_retry_then_success() -> None:
    route = respx.get(url__startswith="https://github.com/trending").mock(
        side_effect=[httpx.Response(429), httpx.Response(200, text=fx("github_trending.html"))]
    )
    items = await GithubTrendingCollector().collect()
    assert route.call_count == 2
    assert len(items) == 3


@respx.mock
async def test_user_agent_sent() -> None:
    route = respx.get(url__startswith="https://github.com/trending").mock(
        return_value=httpx.Response(200, text="")
    )
    await GithubTrendingCollector().collect()
    assert route.calls[0].request.headers["user-agent"] == settings.http_user_agent


# ---------- GitHub ----------


@respx.mock
async def test_github_trending() -> None:
    respx.get(url__startswith="https://github.com/trending").mock(
        return_value=httpx.Response(200, text=fx("github_trending.html"))
    )
    items = await GithubTrendingCollector().collect()
    names = [i.external_id for i in items]
    assert names == ["elementalsouls/Claude-BugHunter", "obra/superpowers", "HKUDS/CLI-Anything"]
    first = items[0]
    assert (first.source, first.kind) == ("github", "repo")
    assert first.entity_key == "github:elementalsouls/Claude-BugHunter"
    assert first.url == "https://github.com/elementalsouls/Claude-BugHunter"
    assert first.metrics == {"stars": 28662.0, "stars_today": 1221.0}
    assert first.summary and first.summary.startswith("A Claude Code skill bundle")
    assert "cursor/plugins" not in names  # AI 키워드 없는 레포는 걸러진다


@respx.mock
async def test_github_search_dedupes_topics_and_sorts() -> None:
    route = respx.get("https://api.github.com/search/repositories").mock(
        return_value=httpx.Response(200, json=json.loads(fx("github_search.json")))
    )
    items = await GithubSearchCollector().collect()
    assert route.call_count == len(github.SEARCH_TOPICS)
    assert [i.metrics["stars"] for i in items] == [3730.0, 302.0, 212.0]
    assert items[0].external_id == "alesha-pro/llm.asm"
    assert items[0].published_at is not None
    q = route.calls[0].request.url.params
    assert q["sort"] == "stars" and q["q"].startswith("topic:llm created:>")
    assert "authorization" not in route.calls[0].request.headers


@respx.mock
async def test_github_search_uses_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "github_token", "test-token")
    route = respx.get("https://api.github.com/search/repositories").mock(
        return_value=httpx.Response(200, json={"items": []})
    )
    await GithubSearchCollector().collect()
    assert route.calls[0].request.headers["authorization"] == "Bearer test-token"


@respx.mock
async def test_github_releases_skips_failed_repo() -> None:
    bad = RELEASE_WATCHLIST[0]
    for repo in RELEASE_WATCHLIST:
        status = 404 if repo == bad else 200
        respx.get(f"https://github.com/{repo}/releases.atom").mock(
            return_value=httpx.Response(status, text=fx("github_releases.atom"))
        )
    items = await GithubReleasesCollector().collect()
    assert len(items) == 2 * (len(RELEASE_WATCHLIST) - 1)
    ids = {i.external_id for i in items}
    assert f"{RELEASE_WATCHLIST[1]}@v0.34.0" in ids
    assert all(i.kind == "release" and i.source == "github" for i in items)
    assert not any(i.external_id.startswith(bad) for i in items)


# ---------- Hacker News ----------


@respx.mock
async def test_hackernews() -> None:
    route = respx.get("https://hn.algolia.com/api/v1/search_by_date").mock(
        return_value=httpx.Response(200, json=json.loads(fx("hn.json")))
    )
    items = await HackerNewsCollector().collect()
    assert [i.external_id for i in items] == ["50681616", "50680841", "50689903"]  # points 순
    by_id = {i.external_id: i for i in items}
    assert by_id["50689903"].url == "https://arxiv.org/abs/2611.27425"
    assert by_id["50680841"].url == "https://news.ycombinator.com/item?id=50680841"
    assert by_id["50689903"].metrics == {"points": 192.0, "comments": 68.0}
    params = route.calls[0].request.url.params
    assert "points>=" in params["numericFilters"] and params["tags"] == "story"


# ---------- arXiv ----------


@respx.mock
async def test_arxiv() -> None:
    route = respx.get("https://export.arxiv.org/api/query").mock(
        return_value=httpx.Response(200, text=fx("arxiv.xml"))
    )
    items = await ArxivCollector().collect()
    assert [i.external_id for i in items] == ["2611.34942", "2611.34938", "2611.34935"]
    first = items[0]
    assert first.kind == "paper" and first.url == "https://arxiv.org/abs/2611.34942"
    assert first.summary and first.summary.startswith("End-to-end physical-layer")
    assert first.published_at is not None
    params = route.calls[0].request.url.params
    assert params["sortBy"] == "submittedDate" and "cat:cs.CV" in params["search_query"]
    assert params["max_results"] == "50"


# ---------- Hugging Face ----------


@respx.mock
async def test_hf_papers_and_models() -> None:
    respx.get("https://huggingface.co/api/daily_papers").mock(
        return_value=httpx.Response(200, json=json.loads(fx("hf_papers.json")))
    )
    models = respx.get("https://huggingface.co/api/models").mock(
        return_value=httpx.Response(200, json=json.loads(fx("hf_models.json")))
    )
    items = await HfCollector().collect()
    papers = [i for i in items if i.kind == "paper"]
    mods = [i for i in items if i.kind == "model"]
    assert [p.external_id for p in papers] == ["2611.33885", "2611.30025"]
    # arXiv 수집기와 같은 canonical URL 이어야 DEDUPE 가 묶는다.
    assert canonical_url(papers[0].url) == "https://arxiv.org/abs/2611.33885"
    assert papers[0].metrics["upvotes"] == 4.0
    assert mods[0].entity_key == "hf:thinkingmachines/Inkling-2-Mini"
    assert mods[0].metrics["downloads"] == 211843.0 and mods[0].metrics["likes"] == 6773.0
    assert models.calls[0].request.url.params["sort"] == "trendingScore"


@respx.mock
async def test_hf_models_failure_keeps_papers() -> None:
    respx.get("https://huggingface.co/api/daily_papers").mock(
        return_value=httpx.Response(200, json=json.loads(fx("hf_papers.json")))
    )
    respx.get("https://huggingface.co/api/models").mock(return_value=httpx.Response(503))
    items = await HfCollector().collect()
    assert {i.kind for i in items} == {"paper"}


# ---------- Reddit ----------


@respx.mock
async def test_reddit() -> None:
    respx.get(url__startswith="https://www.reddit.com/r/LocalLLaMA/").mock(
        return_value=httpx.Response(200, text=fx("reddit_localllama.atom"))
    )
    respx.get(url__startswith="https://www.reddit.com/r/MachineLearning/").mock(
        return_value=httpx.Response(429)
    )
    items = await RedditCollector().collect()  # 한 서브레딧이 막혀도 나머지는 온다
    assert [i.external_id for i in items] == ["t3_1abcdef", "t3_1ghijkl"]
    first = items[0]
    assert first.source == "reddit" and first.kind == "post"
    assert first.title.startswith("Benchmarks for the new 27B")
    assert first.summary and "<" not in first.summary
    assert first.published_at is not None


# ---------- 국내 AI 뉴스 ----------


@respx.mock
async def test_korean_news_collects_ai_outlets_and_filters_community() -> None:
    files = {"AI타임스": "news_aitimes.xml", "GeekNews": "news_geeknews.atom"}
    for feed in NEWS_FEEDS:
        if feed.name in files:
            respx.get(feed.url).mock(
                return_value=httpx.Response(200, content=(FIX / files[feed.name]).read_bytes())
            )
        else:
            respx.get(feed.url).mock(return_value=httpx.Response(503))
    items = await KoreanNewsCollector().collect()
    assert {i.source for i in items} == {"news"}
    # AI타임스는 전문지라 전부(3건), GeekNews 는 AI 글 2건만(무관한 2건은 거른다)
    assert len(items) == 5
    titles = [i.title for i in items]
    assert any("모두의 AI" in t for t in titles)
    assert not any("Xorg" in t for t in titles)
    assert all(i.published_at is not None for i in items)


# ---------- 블로그 ----------


@respx.mock
async def test_blogs_skips_dead_feeds() -> None:
    files = {
        "Hugging Face": "blog_hf.xml",
        "OpenAI": "blog_openai.xml",
        "Simon Willison": "blog_simon.xml",
        "NVIDIA Technical Blog": "blog_nvidia.xml",
    }
    for feed in BLOG_FEEDS:
        if feed.name in files:
            respx.get(feed.url).mock(
                return_value=httpx.Response(200, content=(FIX / files[feed.name]).read_bytes())
            )
        else:
            respx.get(feed.url).mock(return_value=httpx.Response(404))
    items = await BlogsCollector().collect()
    assert len(items) == 7
    assert {i.source for i in items} == {"blog"}
    assert all(i.kind == "post" and i.url.startswith("https://") for i in items)
    assert any(i.external_id.endswith("/lennys-podcast/") for i in items)


def test_blog_ai_only_filter() -> None:
    xml = """<rss version="2.0"><channel><title>x</title>
    <item><title>Quarterly earnings</title><link>https://e.com/1</link></item>
    <item><title>Fine-tuning LLMs on RTX</title><link>https://e.com/2</link></item>
    </channel></rss>"""
    feed = BlogFeed("x", "https://e.com/feed", ai_only=True)
    assert [i.url for i in blogs.parse_blog(feed, xml)] == ["https://e.com/2"]
    open_feed = BlogFeed("y", "https://e.com/feed")
    assert len(blogs.parse_blog(open_feed, xml)) == 2


# ---------- 레지스트리 ----------


def test_registry_covers_all_sources() -> None:
    cols = all_collectors()
    assert {c.name for c in cols} == {"github", "hf", "arxiv", "hn", "reddit", "blog", "news"}
    assert len(cols) == 9


async def test_collect_all_merges_results() -> None:
    class Empty:
        name = "hn"

        async def collect(self) -> list[RawItem]:
            return []

    class One:
        name = "arxiv"

        async def collect(self) -> list[RawItem]:
            return [
                RawItem(source="arxiv", external_id="1", kind="paper", url="https://a/1", title="t")
            ]

    items = await collect_all([Empty(), One()])  # type: ignore[list-item]
    assert [i.external_id for i in items] == ["1"]
