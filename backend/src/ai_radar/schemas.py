"""API 계약(응답·요청 모델). api 와 web 이 공유하는 경계 — 리드만 바꾼다.

엔드포인트 (모두 /api 아래):
  GET  /health                          -> {"status": "ok"}
  GET  /stages                          -> list[str]
  GET  /items?topic=&source=&q=&limit=50&offset=0&since_hours=&include_off_topic=false&only_off_topic=false  -> ItemPage  (클러스터 대표 항목, 점수순, 주제 밖 항목은 기본 제외)
  GET  /items/{id}                      -> ItemOut (같은 클러스터 링크 포함)
  GET  /surges?limit=12                 -> list[SurgeOut]   (24시간 증가량 순)
  GET  /trends?days=14                  -> TrendOut
  GET  /sources                         -> list[SourceStat]
  GET  /stats                           -> StatsOut
  POST /feedback                        -> 204   body: FeedbackIn
  POST /ask                             -> AskOut body: AskIn   (RAG, LLM 꺼져 있으면 503)
  GET  /events/stream?after_id=         -> text/event-stream, data: StageEventOut(JSON) — 2초 주기 폴링

지식그래프 (1단계: 동시 언급 그래프):
  GET  /graph?days=7&topic=&kind=&min_npmi=0.1&min_count=2&limit=200&center=  -> GraphOut
       노드 = 기간 안에 언급된 엔티티(언급 수 상위 limit, center 가 있으면 그 노드와 이웃 우선)
       연결선 = 같은 사건(cluster, 없으면 item)에 함께 나온 쌍. weight = NPMI(시간 가중), count = 함께 나온 사건 수
  GET  /entities/{id}?days=30           -> EntityDetailOut
  GET  /entities/merge-suggestions?limit=20 -> list[MergeSuggestionOut]   (이름 임베딩 유사도 ≥ 0.92, 자동 병합 안 함)
  POST /entities/merge                  -> EntityOut  body: MergeIn   (from 의 별칭·언급을 into 로 옮기고 from 삭제)
  POST /entities/{id}/split-alias       -> EntityOut  body: SplitAliasIn (별칭을 새 노드로 떼어 냄, 관련 언급도 이동)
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
    off_topic: bool  # AI·ML 기술과 무관하다고 판단된 항목(labels 는 [])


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
    pending: int  # 아직 보강되지 않은 항목(실패 제외)
    failed: int
    notable_24h: int  # overall >= notable_threshold
    notable_threshold: float  # 최근 7일 점수 상위 15% 경계(표본 20건 미만이면 0.7)
    off_topic: int  # 주제 밖으로 판단된 항목 수(목록·그래프에서 제외)
    llm_enabled: bool
    # 상태 바용 런타임 정보
    collect_interval_min: int
    model_bulk: str
    prompt_version: str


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


# ---------------------------------------------------------------- knowledge graph

EntityKind = Literal["repo", "model", "paper", "unknown"]


class GraphNode(BaseModel):
    id: int
    name: str
    kind: EntityKind
    mentions: int  # 기간 안 언급 사건 수
    topics: dict[TopicId, int]  # 언급된 항목들의 주 주제 분포
    is_new: bool  # first_seen 이 48시간 이내
    surge: float | None  # entity_key 가 있으면 24시간 증가량(스타·다운로드), 없으면 None


class GraphEdge(BaseModel):
    source: int
    target: int
    weight: float = Field(ge=-1, le=1)  # 시간 가중 NPMI
    count: int  # 함께 나온 사건 수


class GraphOut(BaseModel):
    nodes: list[GraphNode]
    edges: list[GraphEdge]
    days: int
    total_entities: int  # 필터 전 기간 안 엔티티 수


class EntityOut(BaseModel):
    id: int
    name: str
    kind: EntityKind
    entity_key: str | None
    aliases: list[str]
    first_seen: datetime
    last_seen: datetime
    mention_count: int


class NeighborOut(BaseModel):
    entity: GraphNode
    weight: float
    count: int


class EntityDetailOut(BaseModel):
    entity: EntityOut
    items: list[LinkOut]  # 최근 언급 항목(최신순, 최대 30)
    neighbors: list[NeighborOut]  # 강도순 최대 20


class MergeSuggestionOut(BaseModel):
    a: EntityOut
    b: EntityOut
    similarity: float


class MergeIn(BaseModel):
    from_id: int
    into_id: int


class SplitAliasIn(BaseModel):
    alias: str = Field(min_length=1, max_length=256)
