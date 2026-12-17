import asyncio

from ai_radar.pipeline.collectors.arxiv import ArxivCollector
from ai_radar.pipeline.collectors.base import Collector, RawItem
from ai_radar.pipeline.collectors.blogs import BlogsCollector
from ai_radar.pipeline.collectors.github import (
    GithubReleasesCollector,
    GithubSearchCollector,
    GithubTrendingCollector,
)
from ai_radar.pipeline.collectors.hackernews import HackerNewsCollector
from ai_radar.pipeline.collectors.hf import HfCollector
from ai_radar.pipeline.collectors.news import KoreanNewsCollector
from ai_radar.pipeline.collectors.reddit import RedditCollector


def all_collectors() -> list[Collector]:
    """활성 수집기 목록."""
    return [
        GithubTrendingCollector(),
        GithubSearchCollector(),
        GithubReleasesCollector(),
        HackerNewsCollector(),
        ArxivCollector(),
        HfCollector(),
        RedditCollector(),
        BlogsCollector(),
        KoreanNewsCollector(),
    ]


async def collect_all(collectors: list[Collector] | None = None) -> list[RawItem]:
    """수집기를 동시에 돌린다. 각 수집기는 자기 오류를 삼키고 []를 돌려준다."""
    results = await asyncio.gather(*(c.collect() for c in collectors or all_collectors()))
    return [item for batch in results for item in batch]


__all__ = ["Collector", "RawItem", "all_collectors", "collect_all"]
