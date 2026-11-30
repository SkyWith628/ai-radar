"""Reddit: 서브레딧 top(day) RSS. 점수는 RSS 에 없어 metrics 는 비운다."""

import asyncio
import logging

from ai_radar.pipeline.collectors._http import fetch, make_client
from ai_radar.pipeline.collectors._util import BaseCollector, parse_feed
from ai_radar.pipeline.collectors.base import RawItem
from ai_radar.topics import SourceId

logger = logging.getLogger(__name__)

SUBREDDITS: tuple[str, ...] = ("LocalLLaMA", "MachineLearning")
FEED_URL = "https://www.reddit.com/r/{sub}/top/.rss"
PER_SUB = 25
REQUEST_DELAY_S = 2.0  # Reddit 은 공격적으로 429 를 준다. 천천히.


def parse_reddit(sub: str, xml: str) -> list[RawItem]:
    items: list[RawItem] = []
    for e in parse_feed(xml)[:PER_SUB]:
        items.append(
            RawItem(
                source="reddit",
                external_id=e.id,
                kind="post",
                url=e.link,
                title=e.title,
                summary=e.summary or None,
                published_at=e.published,
            )
        )
    return items


class RedditCollector(BaseCollector):
    name: SourceId = "reddit"
    label = "reddit"

    async def _collect(self) -> list[RawItem]:
        out: list[RawItem] = []
        async with make_client() as client:
            for i, sub in enumerate(SUBREDDITS):
                if i:
                    await asyncio.sleep(REQUEST_DELAY_S)
                try:
                    resp = await fetch(client, FEED_URL.format(sub=sub), params={"t": "day"})
                except Exception:
                    logger.warning("reddit r/%s failed", sub, exc_info=True)
                    continue
                out.extend(parse_reddit(sub, resp.text))
        return out
