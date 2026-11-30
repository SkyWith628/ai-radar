from datetime import datetime
from typing import Protocol

from pydantic import BaseModel, HttpUrl


class RawItem(BaseModel):
    """수집기가 내놓는 원본 항목. 본문 추출·LLM 보강 전 단계."""

    source: str
    external_id: str
    url: HttpUrl
    title: str
    summary: str | None = None
    published_at: datetime | None = None
    metrics: dict[str, float] = {}  # 예: stars, stars_today, points, comments


class Collector(Protocol):
    name: str

    async def collect(self) -> list[RawItem]: ...
