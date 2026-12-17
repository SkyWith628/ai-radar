"""AI 랩·엔지니어링 블로그 RSS/Atom. 모두 2026-11-30 에 실제 요청으로 확인한 피드만 둔다.

확인했지만 제외: Anthropic(rss.xml 404, 공식 피드 없음), Meta AI(404).
"""

import asyncio
import logging
from dataclasses import dataclass

from ai_radar.pipeline.collectors._http import fetch, make_client
from ai_radar.pipeline.collectors._util import BaseCollector, is_ai_related, parse_feed
from ai_radar.pipeline.collectors.base import RawItem
from ai_radar.topics import SourceId

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class BlogFeed:
    name: str
    url: str
    ai_only: bool = False  # AI 와 무관한 글이 섞인 범용 블로그는 키워드로 거른다


BLOG_FEEDS: tuple[BlogFeed, ...] = (
    BlogFeed("Hugging Face", "https://huggingface.co/blog/feed.xml"),
    BlogFeed("Google DeepMind", "https://deepmind.google/blog/rss.xml"),
    BlogFeed("OpenAI", "https://openai.com/news/rss.xml"),
    BlogFeed("Google Research", "https://research.google/blog/rss/"),
    BlogFeed("Simon Willison", "https://simonwillison.net/atom/everything/"),
    BlogFeed("AWS Machine Learning", "https://aws.amazon.com/blogs/machine-learning/feed/"),
    BlogFeed("NVIDIA Technical Blog", "https://developer.nvidia.com/blog/feed/", ai_only=True),
)
PER_FEED = 20
REQUEST_DELAY_S = 0.5


def parse_blog(feed: BlogFeed, xml: str | bytes, source: SourceId = "blog") -> list[RawItem]:
    items: list[RawItem] = []
    for e in parse_feed(xml)[:PER_FEED]:
        if feed.ai_only and not is_ai_related(f"{e.title} {e.summary}"):
            continue
        items.append(
            RawItem(
                source=source,
                external_id=e.id,
                kind="post",
                url=e.link,
                title=e.title,
                summary=e.summary or None,
                published_at=e.published,
            )
        )
    return items


class BlogsCollector(BaseCollector):
    name: SourceId = "blog"
    label = "blogs"
    feeds: tuple[BlogFeed, ...] = BLOG_FEEDS

    async def _collect(self) -> list[RawItem]:
        out: list[RawItem] = []
        async with make_client() as client:
            for i, feed in enumerate(self.feeds):
                if i:
                    await asyncio.sleep(REQUEST_DELAY_S)
                try:
                    resp = await fetch(client, feed.url)
                except Exception:
                    logger.warning("%s feed failed: %s", self.label, feed.name, exc_info=True)
                    continue
                out.extend(parse_blog(feed, resp.content, self.name))
        return out
