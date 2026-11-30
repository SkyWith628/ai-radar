"""API 계약(응답·요청 모델). api 와 web 이 공유하는 경계 — 리드만 바꾼다.

엔드포인트 (모두 /api 아래):
  GET  /health                          -> {"status": "ok"}
  GET  /stages                          -> list[str]
  GET  /items?topic=&source=&q=&limit=50&offset=0&since_hours=  -> ItemPage  (클러스터 대표 항목, 점수순)
  GET  /items/{id}                      -> ItemOut (같은 클러스터 링크 포함)
  GET  /surges?limit=12                 -> list[SurgeOut]   (24시간 증가량 순)
  GET  /trends?days=14                  -> TrendOut
  GET  /sources                         -> list[SourceStat]
  GET  /stats                           -> StatsOut
  POST /feedback                        -> 204   body: FeedbackIn
  POST /ask                             -> AskOut body: AskIn   (RAG, LLM 꺼져 있으면 503)
  GET  /events/stream?after_id=         -> text/event-stream, data: StageEventOut(JSON) — 2초 주기 폴링
"""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from ai_radar.topics import ItemKind, SourceId, TopicId


class Score(BaseModel):
    novelty: float = Field(ge=0, le=1)
    substance: float = Field(ge=0, le=1)
    relevance: float = Field(ge=0, le=1)
    overall: float = Field(ge=0, le=1)


class LinkOut(BaseModel):
    item_id: int
    source: SourceId
    title: str
    url: str


class ItemOut(BaseModel):
    id: int
    source: SourceId
    kind: ItemKind
    title: str
    url: str
    published_at: datetime | None
    collected_at: datetime
    summary_ko: list[str]  # 보강 전이면 []
    labels: list[TopicId]
    entities: list[str]
    score: Score | None  # 보강 전이면 None
    metrics: dict[str, float]
    cluster_id: int | None
    links: list[LinkOut]  # 같은 클러스터의 다른 항목
    status: str


class ItemPage(BaseModel):
    items: list[ItemOut]
    total: int


class SurgeOut(BaseModel):
    entity_key: str
    name: str
    kind: ItemKind
    metric: str
    delta: float
    total: float
    item_id: int | None


class TrendOut(BaseModel):
    days: list[str]  # YYYY-MM-DD
    series: dict[TopicId, list[int]]


class SourceStat(BaseModel):
    id: SourceId
    items_24h: int
    last_collected_at: datetime | None


class StatsOut(BaseModel):
    items_total: int
    items_24h: int
    enriched: int
    pending: int
    failed: int
    notable_24h: int  # overall >= 0.7
    llm_enabled: bool


class FeedbackIn(BaseModel):
    item_id: int
    kind: Literal["up", "down", "bookmark", "read"]


class AskIn(BaseModel):
    question: str = Field(min_length=2, max_length=500)
    days: int = Field(default=7, ge=1, le=90)


class AskOut(BaseModel):
    answer: str
    sources: list[LinkOut]


class StageEventOut(BaseModel):
    id: int
    run_id: str
    stage: str
    status: Literal["start", "progress", "done", "error"]
    item_id: int | None
    message: str | None
    data: dict[str, object]
    created_at: datetime
