"""arXiv export API. 가이드: 3초에 1요청 이하 — 사이클당 1요청만 보낸다."""

import re

from ai_radar.pipeline.collectors._http import fetch, make_client
from ai_radar.pipeline.collectors._util import BaseCollector, raw_entries, to_datetime
from ai_radar.pipeline.collectors.base import RawItem
from ai_radar.topics import SourceId

ARXIV_API = "https://export.arxiv.org/api/query"
CATEGORIES: tuple[str, ...] = ("cs.AI", "cs.CL", "cs.LG", "cs.CV")
MAX_RESULTS = 50

_ID = re.compile(r"arxiv\.org/abs/(.+?)(?:v\d+)?$")


def parse_arxiv(xml: str) -> list[RawItem]:
    items: list[RawItem] = []
    for e in raw_entries(xml):
        m = _ID.search(str(e.get("id", "")))
        title = " ".join(str(e.get("title", "")).split())
        if not m or not title:
            continue
        arxiv_id = m.group(1)
        items.append(
            RawItem(
                source="arxiv",
                external_id=arxiv_id,
                kind="paper",
                url=f"https://arxiv.org/abs/{arxiv_id}",
                title=title,
                summary=" ".join(str(e.get("summary", "")).split()) or None,
                published_at=to_datetime(e.get("published_parsed")),
            )
        )
    return items


class ArxivCollector(BaseCollector):
    name: SourceId = "arxiv"
    label = "arxiv"

    async def _collect(self) -> list[RawItem]:
        async with make_client() as client:
            resp = await fetch(
                client,
                ARXIV_API,
                params={
                    "search_query": " OR ".join(f"cat:{c}" for c in CATEGORIES),
                    "sortBy": "submittedDate",
                    "sortOrder": "descending",
                    "max_results": MAX_RESULTS,
                },
            )
        return parse_arxiv(resp.text)
