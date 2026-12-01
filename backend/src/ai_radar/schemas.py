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
       since·until(ISO 시각)을 주면 수집 시각 대신 글이 올라온 시각 기준 [since, until) 구간만 쓴다(타임바)
  GET  /graph/timeline?days=7&tz_offset_min=0 -> TimelineOut  (올라온 날짜별 글 수, 오늘 포함 days 칸)
  GET  /entities/{id}?days=30           -> EntityDetailOut
  GET  /entities/merge-suggestions?limit=20 -> list[MergeSuggestionOut]   (이름 임베딩 유사도 ≥ 0.92, 자동 병합 안 함)
  POST /entities/merge                  -> EntityOut  body: MergeIn   (from 의 별칭·언급을 into 로 옮기고 from 삭제)
  POST /entities/{id}/split-alias       -> EntityOut  body: SplitAliasIn (별칭을 새 노드로 떼어 냄, 관련 언급도 이동)

쇼츠 0단계 (형식: signal3 = 오늘의 시그널 3, signal1 = 한 편에 시그널 1건 + 실물 화면):
  GET   /shorts/candidates?limit=5      -> list[CandidateOut]  (후보 점수순, 이미 쓴 엔티티·주제 밖 제외)
  GET   /shorts?status=                 -> list[ShortOut]
  POST  /shorts                         -> ShortDetailOut  body: ShortCreateIn  (status=approved)
  GET   /shorts/{id}                    -> ShortDetailOut  (최신 대본 + 원문 문장 s1..)
  POST  /shorts/{id}/script             -> ShortDetailOut  (LLM 대본 생성 + 사실 확인, LLM 꺼짐 503)
  PUT   /shorts/{id}/script             -> ShortDetailOut  body: ScriptIn (사람 편집 = 새 버전, 숫자 대조만 다시)
  POST  /shorts/{id}/check              -> ShortDetailOut  (숫자 대조 + LLM 근거 대조 다시)
  PATCH /shorts/{id}                    -> ShortOut  body: ShortPatchIn (상태 전환 규칙은 ShortStatus 주석)
  POST  /shorts/{id}/voice              -> ShortOut  multipart file + duration_s(브라우저가 잰 길이, 초)
  GET   /shorts/{id}/voice              -> audio 파일
  GET   /shorts/{id}/props              -> RenderProps  (Remotion 입력, 장면 시각 계산 포함)
  GET   /shorts/{id}/visuals            -> list[VisualOut]  (실물 화면 이미지, 올린 순서)
  POST  /shorts/{id}/visuals            -> list[VisualOut]  multipart file(png·jpg·webp, 8MB, 최대 4장)
  GET   /shorts/{id}/visuals/{name}     -> image 파일
  DELETE /shorts/{id}/visuals/{name}    -> list[VisualOut]
  GET   /shorts/{id}/views              -> list[ViewSnapshotOut]  (조회수 기록, 오래된 순)
  POST  /shorts/{id}/views              -> list[ViewSnapshotOut]  body: ViewsIn (published 만, 아니면 409)
  GET   /shorts/compare                 -> CompareOut  (게시한 쇼츠의 게시 후 N일 조회수, 형식별 중앙값)
"""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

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


class TimelineDay(BaseModel):
    day: date  # 현지 날짜(tz_offset_min 기준)
    items: int  # 그날 올라온 글 중 엔티티가 언급된 글 수


class TimelineOut(BaseModel):
    days: list[TimelineDay]  # 오래된 날부터, 오늘 포함. 빈 날은 items = 0
    tz_offset_min: int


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


# ---------------------------------------------------------------- shorts (0단계)

# signal3: 항목 1~3개 묶음(인트로·마무리 있음) / signal1: 항목 1개, 실물 화면 중심(인트로·마무리 없음)
ShortFormat = Literal["signal3", "signal1"]
# approved → scripted(대본 있음) → reviewed(사람 확인 + my_take, fail 검사 없음) → voiced(음성 있음)
# → rendered(render_path 있음) → ready(체크리스트 완료) → published(published_url 있음)
# 뒤로 가는 전환은 언제나 허용(다시 고치기). 앞으로는 한 단계씩, 조건을 만족할 때만(409).
ShortStatus = Literal[
    "approved", "scripted", "reviewed", "voiced", "rendered", "ready", "published"
]


class SourceSentence(BaseModel):
    id: str  # s1, s2 ... (항목마다 1부터)
    text: str


class ShortSource(BaseModel):
    item_id: int
    title: str
    url: str
    source: SourceId
    topic: TopicId | None
    score: float | None
    metrics: dict[str, float]
    sentences: list[SourceSentence]  # summary_ko + 본문 앞부분을 문장 단위로


class Beat(BaseModel):
    item_id: int | None  # 어느 항목에 대한 장면인지(훅·마무리는 None)
    say: str = Field(min_length=1, max_length=300)  # 읽는 문장
    on_screen: str = Field(max_length=40)  # 화면 문구
    source_refs: list[str]  # "<item_id>:s3" 형식, 근거 문장


class Check(BaseModel):
    beat_index: int  # -1 = 훅
    kind: Literal["number", "support"]
    status: Literal["ok", "warn", "fail"]
    detail: str


class ScriptOut(BaseModel):
    version: int
    hook: str
    beats: list[Beat]
    title: str
    description: str
    hashtags: list[str]
    checks: list[Check]
    edited: bool
    model: str | None
    created_at: datetime


class ScriptIn(BaseModel):
    hook: str = Field(min_length=1, max_length=60)
    beats: list[Beat] = Field(min_length=1, max_length=12)
    title: str = Field(min_length=1, max_length=100)
    description: str = Field(max_length=5000)
    hashtags: list[str] = Field(max_length=15)


class ShortOut(BaseModel):
    id: int
    format: ShortFormat
    status: ShortStatus
    item_ids: list[int]
    title: str | None
    my_take: str | None
    has_voice: bool
    voice_duration_s: float | None
    render_path: str | None
    published_url: str | None
    published_at: datetime | None  # 처음 게시한 시각(조회수 비교 기준, 주소가 바뀌면 다시 찍는다)
    ai_disclosed: bool
    created_at: datetime
    updated_at: datetime


class ShortDetailOut(BaseModel):
    short: ShortOut
    script: ScriptOut | None
    sources: list[ShortSource]
    blocking: list[str]  # 다음 단계로 못 가는 이유(한국어), 없으면 []


class ShortCreateIn(BaseModel):
    format: ShortFormat = "signal3"
    item_ids: list[int] = Field(min_length=1, max_length=3)

    @model_validator(mode="after")
    def _one_item_for_signal1(self) -> "ShortCreateIn":
        if self.format == "signal1" and len(set(self.item_ids)) != 1:
            raise ValueError("signal1 은 항목 1개만 다룹니다.")
        return self


class VisualOut(BaseModel):
    name: str  # 서버가 붙인 파일 이름(올린 순서대로 정렬된다)
    url: str  # 같은 서버 기준 상대 경로 /api/shorts/{id}/visuals/{name}


class ShortPatchIn(BaseModel):
    status: ShortStatus | None = None
    my_take: str | None = Field(default=None, max_length=120)
    title: str | None = Field(default=None, max_length=100)
    render_path: str | None = None
    # 화면이 <a href> 로 그리므로 http(s) 만 받는다(javascript: 등 차단)
    published_url: str | None = Field(default=None, max_length=500, pattern=r"^https?://\S+$")
    ai_disclosed: bool | None = None


class ViewsIn(BaseModel):
    views: int = Field(ge=0, le=2_000_000_000)
    likes: int | None = Field(default=None, ge=0, le=2_000_000_000)
    checked_at: datetime | None = None  # 비우면 지금. 지난 기록을 나중에 적을 때만 쓴다


class ViewSnapshotOut(BaseModel):
    views: int
    likes: int | None
    checked_at: datetime
    age_days: float  # 게시 후 경과 일수


class CompareRow(BaseModel):
    short_id: int
    format: ShortFormat
    title: str | None
    published_url: str | None
    published_at: datetime
    age_days: float  # 지금 기준 게시 후 경과 일수
    latest_views: int | None
    views_at: dict[str, int | None]  # "d1"·"d2"·"d7" → 그 날짜 ±창 안 기록 중 가장 가까운 값


class CompareFormat(BaseModel):
    format: ShortFormat
    count: int  # 게시한 편 수
    median_at: dict[str, float | None]  # "d1"·"d2"·"d7" 중앙값(기록 있는 편만)


class CompareOut(BaseModel):
    rows: list[CompareRow]
    formats: list[CompareFormat]
    note: str  # 해석 주의(표본 수 등)


class CandidateOut(BaseModel):
    item: ItemOut
    candidate_score: float  # 0..1
    suggested_format: ShortFormat
    reasons: list[str]  # 한국어 짧은 근거(예: "주목 0.75", "스타 +202")


class RenderItem(BaseModel):
    item_id: int
    title: str
    source: SourceId
    topic: TopicId | None
    score: float | None
    metrics: dict[str, float]


class RenderBeat(BaseModel):
    kind: Literal["hook", "item", "take", "outro"]
    say: str
    on_screen: str
    start_s: float
    end_s: float
    item: RenderItem | None
    numbers: list[str]  # 화면에서 강조할 숫자(원문에 있는 것만)


class RenderProps(BaseModel):
    """Remotion 입력. 장면 시각은 음성 길이(있으면)에 맞춰 글자 수 비례로 나눈다."""

    short_id: int
    format: ShortFormat
    fps: int  # 30
    width: int  # 1080
    height: int  # 1920
    duration_s: float
    beats: list[RenderBeat]
    my_take: str
    voice_url: str | None  # 같은 서버 기준 상대 경로 /api/shorts/{id}/voice
    visuals: list[str] = []  # 실물 화면 이미지 상대 경로(signal1). 장면 순서대로 돌려 쓴다
    date_label: str  # "2026.11.30"
