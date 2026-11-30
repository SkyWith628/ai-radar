"""Hugging Face: 데일리 페이퍼 + 트렌딩 모델."""

import asyncio
import logging
from datetime import datetime
from typing import Any

from ai_radar.pipeline.collectors._http import fetch, make_client
from ai_radar.pipeline.collectors._util import BaseCollector
from ai_radar.pipeline.collectors.base import RawItem
from ai_radar.topics import SourceId

logger = logging.getLogger(__name__)

PAPERS_URL = "https://huggingface.co/api/daily_papers"
MODELS_URL = "https://huggingface.co/api/models"
PAPERS_LIMIT = 50
MODELS_LIMIT = 30


def _dt(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def parse_papers(data: list[dict[str, Any]]) -> list[RawItem]:
    items: list[RawItem] = []
    for row in data:
        paper = row.get("paper") or {}
        pid = paper.get("id")
        title = " ".join(str(row.get("title") or paper.get("title") or "").split())
        if not pid or not title:
            continue
        # external_id·URL 을 arXiv 와 같게 둬서 DEDUPE 가 같은 논문으로 묶는다.
        items.append(
            RawItem(
                source="hf",
                external_id=str(pid),
                kind="paper",
                url=f"https://arxiv.org/abs/{pid}",
                title=title,
                summary=" ".join(str(paper.get("summary") or row.get("summary") or "").split())
                or None,
                published_at=_dt(row.get("publishedAt") or paper.get("publishedAt")),
                metrics={
                    "upvotes": float(paper.get("upvotes") or 0),
                    "comments": float(row.get("numComments") or 0),
                },
            )
        )
    return items


def parse_models(data: list[dict[str, Any]]) -> list[RawItem]:
    items: list[RawItem] = []
    for row in data:
        mid = row.get("id") or row.get("modelId")
        if not mid:
            continue
        parts = [p for p in (row.get("pipeline_tag"), row.get("library_name")) if p]
        items.append(
            RawItem(
                source="hf",
                external_id=str(mid),
                kind="model",
                url=f"https://huggingface.co/{mid}",
                title=str(mid),
                summary=" · ".join(parts) or None,
                published_at=_dt(row.get("createdAt")),
                metrics={
                    "downloads": float(row.get("downloads") or 0),
                    "likes": float(row.get("likes") or 0),
                    "trending_score": float(row.get("trendingScore") or 0),
                },
                entity_key=f"hf:{mid}",
                entity_name=str(mid),
            )
        )
    return items


class HfCollector(BaseCollector):
    name: SourceId = "hf"
    label = "hf"

    async def _collect(self) -> list[RawItem]:
        out: list[RawItem] = []
        async with make_client() as client:
            # 한쪽이 실패해도 다른 쪽은 살린다.
            try:
                resp = await fetch(client, PAPERS_URL, params={"limit": PAPERS_LIMIT})
                out.extend(parse_papers(resp.json()))
            except Exception:
                self._warn("daily_papers")
            await asyncio.sleep(0.3)
            try:
                resp = await fetch(
                    client,
                    MODELS_URL,
                    params={"sort": "trendingScore", "direction": -1, "limit": MODELS_LIMIT},
                )
                out.extend(parse_models(resp.json()))
            except Exception:
                self._warn("trending_models")
        return out

    @staticmethod
    def _warn(part: str) -> None:
        logger.warning("hf %s failed", part, exc_info=True)
