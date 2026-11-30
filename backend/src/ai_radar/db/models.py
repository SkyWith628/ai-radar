"""DB 스키마. 변경은 리드만 하고 Alembic 마이그레이션을 같이 만든다."""

from datetime import datetime
from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    JSON,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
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
