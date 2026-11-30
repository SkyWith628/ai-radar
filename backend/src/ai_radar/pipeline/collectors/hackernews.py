"""Hacker News: Algolia 검색 API, 최근 24시간 AI 키워드 + 최소 포인트."""

import asyncio
import time
from datetime import UTC, datetime
from typing import Any

from ai_radar.pipeline.collectors._http import fetch, make_client
from ai_radar.pipeline.collectors._util import BaseCollector
from ai_radar.pipeline.collectors.base import RawItem
from ai_radar.topics import SourceId

HN_SEARCH_URL = "https://hn.algolia.com/api/v1/search_by_date"
HN_ITEM_URL = "https://news.ycombinator.com/item?id="
HN_QUERIES: tuple[str, ...] = (
    "AI",
    "LLM",
    "GPT",
    "Claude",
    "OpenAI",
    "machine learning",
    "agent",
    "neural network",
    "diffusion",
)
MIN_POINTS = 50
WINDOW_S = 24 * 3600
QUERY_DELAY_S = 0.3


def parse_hits(data: dict[str, Any]) -> list[RawItem]:
    items: list[RawItem] = []
    for hit in data.get("hits", []):
        oid, title = hit.get("objectID"), hit.get("title")
        if not oid or not title:
            continue
        created = hit.get("created_at_i")
        items.append(
            RawItem(
                source="hn",
                external_id=str(oid),
                kind="post",
                url=hit.get("url") or f"{HN_ITEM_URL}{oid}",
                title=title,
                published_at=datetime.fromtimestamp(created, UTC) if created else None,
                metrics={
                    "points": float(hit.get("points") or 0),
                    "comments": float(hit.get("num_comments") or 0),
                },
            )
        )
    return items


class HackerNewsCollector(BaseCollector):
    name: SourceId = "hn"
    label = "hackernews"

    async def _collect(self) -> list[RawItem]:
        cutoff = int(time.time()) - WINDOW_S
        seen: dict[str, RawItem] = {}
        async with make_client() as client:
            for i, query in enumerate(HN_QUERIES):
                if i:
                    await asyncio.sleep(QUERY_DELAY_S)
                resp = await fetch(
                    client,
                    HN_SEARCH_URL,
                    params={
                        "query": query,
                        "tags": "story",
                        "restrictSearchableAttributes": "title",
                        "numericFilters": f"points>={MIN_POINTS},created_at_i>{cutoff}",
                        "hitsPerPage": 50,
                    },
                )
                for item in parse_hits(resp.json()):
                    seen.setdefault(item.external_id, item)
        return sorted(seen.values(), key=lambda it: it.metrics["points"], reverse=True)
