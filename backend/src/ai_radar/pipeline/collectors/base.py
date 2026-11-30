from datetime import datetime
from typing import Protocol

from pydantic import BaseModel, Field

from ai_radar.topics import ItemKind, SourceId


class RawItem(BaseModel):
    """수집기가 내놓는 원본 항목. 본문 추출·LLM 보강 전 단계."""

    source: SourceId
    external_id: str  # 소스 안에서 유일한 ID (예: owner/repo, arXiv id, HN id)
    kind: ItemKind
    url: str
    title: str
    summary: str | None = None  # 소스가 주는 설명·초록
    published_at: datetime | None = None
    metrics: dict[str, float] = Field(default_factory=dict)  # stars, stars_today, points, ...
    # 누적 수치 추적 대상이면 키를 준다(예: github:owner/repo). 급상승 계산에 쓰인다.
    entity_key: str | None = None
    entity_name: str | None = None


class Collector(Protocol):
    name: SourceId

    async def collect(self) -> list[RawItem]: ...
