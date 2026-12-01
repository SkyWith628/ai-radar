"""DB 스키마. 변경은 리드만 하고 Alembic 마이그레이션을 같이 만든다."""

from datetime import datetime
from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    false,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from ai_radar.config import settings

JsonB = JSON().with_variant(JSONB(), "postgresql")


class Base(DeclarativeBase):
    pass


class Item(Base):
    """수집한 항목 하나(레포·모델·논문·글·릴리스)."""

    __tablename__ = "items"
    __table_args__ = (
        UniqueConstraint("source", "external_id", name="uq_items_source_ext"),
        Index("ix_items_collected_at", "collected_at"),
        Index("ix_items_status", "status"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    source: Mapped[str] = mapped_column(String(16))  # topics.SourceId
    external_id: Mapped[str] = mapped_column(String(512))
    kind: Mapped[str] = mapped_column(String(16))  # topics.ItemKind
    url: Mapped[str] = mapped_column(Text)
    canonical_url: Mapped[str] = mapped_column(Text, index=True)
    title: Mapped[str] = mapped_column(Text)
    title_hash: Mapped[str] = mapped_column(String(64), index=True)
    raw_summary: Mapped[str | None] = mapped_column(Text)
    body: Mapped[str | None] = mapped_column(Text)
    body_hash: Mapped[str | None] = mapped_column(String(64), index=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    collected_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    metrics: Mapped[dict[str, Any]] = mapped_column(JsonB, default=dict)
    # collected → extracted → enriched → indexed | failed | skipped
    status: Mapped[str] = mapped_column(String(16), default="collected")
    error: Mapped[str | None] = mapped_column(Text)
    cluster_id: Mapped[int | None] = mapped_column(
        ForeignKey("clusters.id", ondelete="SET NULL"), index=True
    )

    cluster: Mapped["Cluster | None"] = relationship(back_populates="items")
    enrichment: Mapped["Enrichment | None"] = relationship(back_populates="item", uselist=False)


class Cluster(Base):
    """같은 사건을 다룬 항목 묶음. 대시보드 카드 하나가 클러스터 하나."""

    __tablename__ = "clusters"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(Text)
    lead_item_id: Mapped[int | None] = mapped_column(Integer)  # FK 순환 방지로 제약 없이 둔다
    score: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    items: Mapped[list[Item]] = relationship(back_populates="cluster")


class Enrichment(Base):
    """LLM 보강 결과. model·prompt_version 으로 재처리 대상을 고른다."""

    __tablename__ = "enrichments"

    item_id: Mapped[int] = mapped_column(
        ForeignKey("items.id", ondelete="CASCADE"), primary_key=True
    )
    summary_ko: Mapped[list[str]] = mapped_column(JsonB)  # 1~4문장
    labels: Mapped[list[str]] = mapped_column(JsonB)  # topics.TopicId 목록, 첫 번째가 주 주제
    entities: Mapped[list[str]] = mapped_column(JsonB)
    novelty: Mapped[float] = mapped_column(Float)
    substance: Mapped[float] = mapped_column(Float)
    relevance: Mapped[float] = mapped_column(Float)
    score: Mapped[float] = mapped_column(Float, index=True)
    # AI·ML 기술과 무관(프롬프트 v2 판단). 목록·추이·그래프에서 뺀다. labels 는 [].
    off_topic: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    model: Mapped[str] = mapped_column(String(128))
    prompt_version: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    item: Mapped[Item] = relationship(back_populates="enrichment")


class Embedding(Base):
    __tablename__ = "embeddings"
    __table_args__ = (
        Index(
            "ix_embeddings_vector_hnsw",
            "vector",
            postgresql_using="hnsw",
            postgresql_ops={"vector": "vector_cosine_ops"},
        ),
    )

    item_id: Mapped[int] = mapped_column(
        ForeignKey("items.id", ondelete="CASCADE"), primary_key=True
    )
    vector: Mapped[list[float]] = mapped_column(Vector(settings.embed_dim))
    model: Mapped[str] = mapped_column(String(128))


class MetricSnapshot(Base):
    """스타·다운로드 같은 누적 수치 스냅샷. 급상승 = 최근 24시간 증가량."""

    __tablename__ = "metric_snapshots"
    __table_args__ = (Index("ix_metric_key_metric_time", "entity_key", "metric", "captured_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    entity_key: Mapped[str] = mapped_column(String(256))  # 예: github:owner/repo, hf:org/model
    name: Mapped[str] = mapped_column(String(256))
    kind: Mapped[str] = mapped_column(String(16))
    metric: Mapped[str] = mapped_column(String(32))  # stars | downloads | likes | points
    value: Mapped[float] = mapped_column(Float)
    captured_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class Feedback(Base):
    __tablename__ = "feedback"

    id: Mapped[int] = mapped_column(primary_key=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("items.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(16))  # up | down | bookmark | read
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PipelineEvent(Base):
    """worker 가 쓰고 api 의 SSE 가 읽는 진행 이벤트. 프로세스 사이 유일한 통로."""

    __tablename__ = "pipeline_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[str] = mapped_column(String(64), index=True)
    stage: Mapped[str] = mapped_column(String(16))  # pipeline.stages.Stage
    status: Mapped[str] = mapped_column(String(16))  # start | progress | done | error
    item_id: Mapped[int | None] = mapped_column(Integer)
    message: Mapped[str | None] = mapped_column(Text)
    data: Mapped[dict[str, Any]] = mapped_column(JsonB, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# ---------------------------------------------------------------- knowledge graph (1단계)


class Entity(Base):
    """그래프 노드. 레포·모델·회사·논문 등. 이름 통합 규칙은 pipeline/graph.py."""

    __tablename__ = "entities"
    __table_args__ = (
        Index(
            "ix_entities_name_vector_hnsw",
            "name_vector",
            postgresql_using="hnsw",
            postgresql_ops={"name_vector": "vector_cosine_ops"},
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(256))  # 표시용(가장 많이 쓰인 표기)
    norm_name: Mapped[str] = mapped_column(String(256), unique=True)
    # repo | model | paper | unknown  (2단계에서 org·product·person 등 LLM 분류 추가)
    kind: Mapped[str] = mapped_column(String(16), default="unknown")
    entity_key: Mapped[str | None] = mapped_column(String(256), unique=True)
    first_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    mention_count: Mapped[int] = mapped_column(Integer, default=0)
    # 이름 임베딩: 합치기 후보 제안용(자동 병합에는 쓰지 않는다)
    name_vector: Mapped[list[float] | None] = mapped_column(Vector(settings.embed_dim))


class EntityAlias(Base):
    """정규화한 별칭 → 노드. 사람이 합치기·떼기 한 결정도 여기 남아 이후 수집에 계속 적용된다."""

    __tablename__ = "entity_aliases"

    alias_norm: Mapped[str] = mapped_column(String(256), primary_key=True)
    entity_id: Mapped[int] = mapped_column(
        ForeignKey("entities.id", ondelete="CASCADE"), index=True
    )
    source: Mapped[str] = mapped_column(String(16), default="auto")  # auto | manual


class EntityMention(Base):
    """어떤 항목(과 그 사건 묶음)에 어떤 노드가 언급됐나. 연결선은 조회 때 이걸로 계산한다."""

    __tablename__ = "entity_mentions"
    __table_args__ = (
        Index("ix_mentions_seen", "seen_at"),
        Index("ix_mentions_cluster", "cluster_id"),
    )

    entity_id: Mapped[int] = mapped_column(
        ForeignKey("entities.id", ondelete="CASCADE"), primary_key=True
    )
    item_id: Mapped[int] = mapped_column(
        ForeignKey("items.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    cluster_id: Mapped[int | None] = mapped_column(Integer)  # 없으면 item 단독 사건
    seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


# ---------------------------------------------------------------- shorts (0단계)


class Short(Base):
    """쇼츠 한 편. 상태: candidate→approved→scripted→reviewed→voiced→rendered→ready→published."""

    __tablename__ = "shorts"

    id: Mapped[int] = mapped_column(primary_key=True)
    format: Mapped[str] = mapped_column(String(32), default="signal3")  # signal3 | signal1
    status: Mapped[str] = mapped_column(String(16), default="approved", index=True)
    item_ids: Mapped[list[int]] = mapped_column(JsonB)  # 다루는 항목(순서대로)
    title: Mapped[str | None] = mapped_column(Text)
    my_take: Mapped[str | None] = mapped_column(Text)  # 사람의 한 줄 판단(없으면 렌더 불가)
    voice_path: Mapped[str | None] = mapped_column(Text)  # settings.shorts_media_dir 기준 상대 경로
    voice_duration_s: Mapped[float | None] = mapped_column(Float)
    render_path: Mapped[str | None] = mapped_column(Text)
    published_url: Mapped[str | None] = mapped_column(Text)
    # 처음 published 로 들어간 시각(조회수 비교 기준점). published_url 이 바뀌면 비운다.
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ai_disclosed: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class ShortScript(Base):
    """대본 버전. 생성(LLM)·사람 편집 모두 새 버전으로 쌓는다(최신 = version 최대)."""

    __tablename__ = "short_scripts"
    __table_args__ = (UniqueConstraint("short_id", "version", name="uq_short_script_version"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    short_id: Mapped[int] = mapped_column(ForeignKey("shorts.id", ondelete="CASCADE"), index=True)
    version: Mapped[int] = mapped_column(Integer)
    hook: Mapped[str] = mapped_column(Text)
    beats: Mapped[list[dict[str, Any]]] = mapped_column(JsonB)  # schemas.Beat
    title: Mapped[str] = mapped_column(Text)
    description: Mapped[str] = mapped_column(Text)
    hashtags: Mapped[list[str]] = mapped_column(JsonB)
    checks: Mapped[list[dict[str, Any]]] = mapped_column(JsonB, default=list)  # schemas.Check
    edited: Mapped[bool] = mapped_column(Boolean, default=False)  # 사람이 고친 버전
    model: Mapped[str | None] = mapped_column(String(128))
    prompt_version: Mapped[str | None] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ShortViewSnapshot(Base):
    """게시한 쇼츠의 조회수 기록(사람이 YouTube Studio 에서 보고 적는다). 형식 비교용."""

    __tablename__ = "short_view_snapshots"

    id: Mapped[int] = mapped_column(primary_key=True)
    short_id: Mapped[int] = mapped_column(ForeignKey("shorts.id", ondelete="CASCADE"), index=True)
    views: Mapped[int] = mapped_column(Integer)
    likes: Mapped[int | None] = mapped_column(Integer)
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
