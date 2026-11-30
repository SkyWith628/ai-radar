"""GitHub 수집기 3종: 트렌딩(페이지 파싱), 검색 API, 릴리스 Atom."""

import asyncio
import logging
import re
from datetime import UTC, datetime, timedelta
from typing import Any

from selectolax.lexbor import LexborHTMLParser

from ai_radar.config import settings
from ai_radar.pipeline.collectors._http import fetch, make_client
from ai_radar.pipeline.collectors._util import BaseCollector, is_ai_related, parse_feed
from ai_radar.pipeline.collectors.base import RawItem
from ai_radar.topics import SourceId

logger = logging.getLogger(__name__)

TRENDING_URL = "https://github.com/trending"
SEARCH_URL = "https://api.github.com/search/repositories"
SEARCH_TOPICS: tuple[str, ...] = ("llm", "ai", "machine-learning", "ai-agents", "rag")
SEARCH_DAYS = 7
SEARCH_PER_TOPIC = 30
SEARCH_DELAY_S = 1.0  # 토픽별 요청 사이 간격

RELEASE_WATCHLIST: tuple[str, ...] = (
    "vllm-project/vllm",
    "huggingface/transformers",
    "ollama/ollama",
    "ggml-org/llama.cpp",
    "langchain-ai/langgraph",
    "run-llama/llama_index",
    "modelcontextprotocol/python-sdk",
    "anthropics/anthropic-sdk-python",
)
RELEASES_PER_REPO = 5
RELEASE_DELAY_S = 0.5

_NUM = re.compile(r"[\d,]+")
_STARS_TODAY = re.compile(r"([\d,]+)\s+stars?\s+today", re.I)


def _to_int(text: str) -> int | None:
    m = _NUM.search(text)
    return int(m.group().replace(",", "")) if m else None


def _repo_item(
    full_name: str,
    description: str | None,
    metrics: dict[str, float],
    published_at: datetime | None = None,
) -> RawItem:
    return RawItem(
        source="github",
        external_id=full_name,
        kind="repo",
        url=f"https://github.com/{full_name}",
        title=full_name,
        summary=description or None,
        published_at=published_at,
        metrics=metrics,
        entity_key=f"github:{full_name}",
        entity_name=full_name,
    )


def parse_trending(html: str) -> list[RawItem]:
    items: list[RawItem] = []
    for art in LexborHTMLParser(html).css("article.Box-row"):
        link = art.css_first("h2 a")
        href = (link.attributes.get("href") or "") if link else ""
        full_name = href.strip("/")
        if full_name.count("/") != 1:
            continue
        desc_node = art.css_first("p")
        desc = " ".join(desc_node.text().split()) if desc_node else ""
        if not is_ai_related(f"{full_name} {desc}"):
            continue
        metrics: dict[str, float] = {}
        stars_node = art.css_first(f'a[href="/{full_name}/stargazers"]')
        if stars_node and (stars := _to_int(stars_node.text())) is not None:
            metrics["stars"] = float(stars)
        m = _STARS_TODAY.search(art.text())
        if m:
            metrics["stars_today"] = float(m.group(1).replace(",", ""))
        items.append(_repo_item(full_name, desc, metrics))
    return items


class GithubTrendingCollector(BaseCollector):
    name: SourceId = "github"
    label = "github_trending"

    async def _collect(self) -> list[RawItem]:
        async with make_client() as client:
            resp = await fetch(client, TRENDING_URL, params={"since": "daily"})
        return parse_trending(resp.text)


def parse_search(data: dict[str, Any]) -> list[RawItem]:
    items: list[RawItem] = []
    for repo in data.get("items", []):
        full_name = repo.get("full_name")
        if not full_name:
            continue
        created = repo.get("created_at")
        items.append(
            _repo_item(
                full_name,
                repo.get("description"),
                {
                    "stars": float(repo.get("stargazers_count", 0)),
                    "forks": float(repo.get("forks_count", 0)),
                },
                datetime.fromisoformat(created) if created else None,
            )
        )
    return items


class GithubSearchCollector(BaseCollector):
    name: SourceId = "github"
    label = "github_search"

    async def _collect(self) -> list[RawItem]:
        since = (datetime.now(UTC) - timedelta(days=SEARCH_DAYS)).date().isoformat()
        headers = {"Accept": "application/vnd.github+json"}
        if settings.github_token:
            headers["Authorization"] = f"Bearer {settings.github_token}"
        seen: dict[str, RawItem] = {}
        async with make_client() as client:
            for i, topic in enumerate(SEARCH_TOPICS):
                if i:
                    await asyncio.sleep(SEARCH_DELAY_S)
                resp = await fetch(
                    client,
                    SEARCH_URL,
                    params={
                        "q": f"topic:{topic} created:>{since}",
                        "sort": "stars",
                        "order": "desc",
                        "per_page": SEARCH_PER_TOPIC,
                    },
                    headers=headers,
                )
                for item in parse_search(resp.json()):
                    seen.setdefault(item.external_id, item)
        kept = drop_spam_campaigns(list(seen.values()))
        return sorted(kept, key=lambda it: it.metrics.get("stars", 0), reverse=True)


# 스팸 캠페인: 여러 계정이 같은 이름 접두어로 키워드만 채운 레포를 대량으로 만든다
# (예: 15개 계정의 coregold-usdt-vcc-*). 스타도 사들여서 스타 수로는 못 거른다.
CAMPAIGN_PREFIX_TOKENS = 2
CAMPAIGN_MIN_OWNERS = 4


def _name_prefix(external_id: str) -> str | None:
    tokens = [t for t in re.split(r"[-_.]+", external_id.rsplit("/", 1)[-1].lower()) if t]
    return (
        "-".join(tokens[:CAMPAIGN_PREFIX_TOKENS]) if len(tokens) > CAMPAIGN_PREFIX_TOKENS else None
    )


def drop_spam_campaigns(items: list[RawItem]) -> list[RawItem]:
    """같은 이름 접두어(앞 2단어)를 서로 다른 소유자 4명 이상이 쓰면 그 묶음을 통째로 뺀다."""
    owners: dict[str, set[str]] = {}
    for it in items:
        prefix = _name_prefix(it.external_id)
        if prefix:
            owners.setdefault(prefix, set()).add(it.external_id.split("/", 1)[0].lower())
    spam = {p for p, o in owners.items() if len(o) >= CAMPAIGN_MIN_OWNERS}
    if spam:
        logger.info("github_search: dropped spam campaigns %s", sorted(spam))
    return [it for it in items if _name_prefix(it.external_id) not in spam]


def parse_releases(repo: str, atom: str) -> list[RawItem]:
    items: list[RawItem] = []
    for e in parse_feed(atom)[:RELEASES_PER_REPO]:
        _, sep, tag = e.link.partition("/releases/tag/")
        if not sep or not tag:
            continue
        items.append(
            RawItem(
                source="github",
                external_id=f"{repo}@{tag}",
                kind="release",
                url=e.link,
                title=f"{repo} {e.title}",
                summary=e.summary or None,
                published_at=e.published,
            )
        )
    return items


class GithubReleasesCollector(BaseCollector):
    name: SourceId = "github"
    label = "github_releases"

    async def _collect(self) -> list[RawItem]:
        out: list[RawItem] = []
        async with make_client() as client:
            for i, repo in enumerate(RELEASE_WATCHLIST):
                if i:
                    await asyncio.sleep(RELEASE_DELAY_S)
                try:
                    resp = await fetch(client, f"https://github.com/{repo}/releases.atom")
                except Exception:  # 레포 하나 실패가 나머지를 막지 않게
                    self._log_skip(repo)
                    continue
                out.extend(parse_releases(repo, resp.text))
        return out

    @staticmethod
    def _log_skip(repo: str) -> None:
        logger.warning("releases feed failed: %s", repo, exc_info=True)
