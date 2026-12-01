"""여러 라우터가 공유하는 조회 헬퍼. 클러스터 링크는 배치 쿼리 한 번으로 모은다."""

from collections.abc import Sequence
from datetime import datetime
from typing import Any, cast

from pydantic import BaseModel, ValidationError
from sqlalchemy import Select, select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.db.models import Enrichment, Item
from ai_radar.schemas import Evidence, ItemOut, LinkOut, RejectedTopic, Score
from ai_radar.topics import ItemKind, SourceId, TopicId


def to_link(item: Item) -> LinkOut:
    return LinkOut(
        item_id=item.id, source=cast(SourceId, item.source), title=item.title, url=item.url
    )


def _metrics(raw: dict[str, Any] | None) -> dict[str, float]:
    return {
        k: float(v)
        for k, v in (raw or {}).items()
        if isinstance(v, int | float) and not isinstance(v, bool)
    }


def _valid[M: BaseModel](model: type[M], rows: object) -> list[M]:
    """저장된 JSON 목록에서 계약에 맞는 것만(예전 형식·손상 행은 조용히 뺀다)."""
    out: list[M] = []
    for row in rows if isinstance(rows, list) else []:
        try:
            out.append(model.model_validate(row))
        except ValidationError:
            continue
    return out


def to_item_out(item: Item, enr: Enrichment | None, links: list[LinkOut]) -> ItemOut:
    score = (
        Score(
            novelty=enr.novelty,
            substance=enr.substance,
            relevance=enr.relevance,
            overall=enr.score,
        )
        if enr
        else None
    )
    return ItemOut(
        id=item.id,
        source=cast(SourceId, item.source),
        kind=cast(ItemKind, item.kind),
        title=item.title,
        url=item.url,
        published_at=item.published_at,
        collected_at=item.collected_at,
        summary_ko=list(enr.summary_ko) if enr else [],
        labels=cast(list[TopicId], list(enr.labels)) if enr else [],
        off_topic=bool(enr.off_topic) if enr else False,
        entities=list(enr.entities) if enr else [],
        score=score,
        metrics=_metrics(item.metrics),
        cluster_id=item.cluster_id,
        links=links,
        status=item.status,
        evidence=_valid(Evidence, enr.evidence) if enr else [],
        rejected=_valid(RejectedTopic, enr.rejected) if enr else [],
    )


async def build_items(
    session: AsyncSession, rows: Sequence[tuple[Item, Enrichment | None]]
) -> list[ItemOut]:
    """(Item, Enrichment) 목록 -> ItemOut. 같은 클러스터의 다른 항목을 한 번에 가져온다."""
    cluster_ids = {item.cluster_id for item, _ in rows if item.cluster_id is not None}
    by_cluster: dict[int, list[Item]] = {}
    if cluster_ids:
        res = await session.scalars(
            select(Item).where(Item.cluster_id.in_(cluster_ids)).order_by(Item.id)
        )
        for other in res:
            if other.cluster_id is not None:
                by_cluster.setdefault(other.cluster_id, []).append(other)
    out: list[ItemOut] = []
    for item, enr in rows:
        links = [to_link(o) for o in by_cluster.get(item.cluster_id or -1, []) if o.id != item.id]
        out.append(to_item_out(item, enr, links))
    return out


def item_with_enrichment() -> Select[Item, Enrichment | None]:
    stmt = select(Item, Enrichment).outerjoin(Enrichment, Enrichment.item_id == Item.id)
    return cast("Select[Item, Enrichment | None]", stmt)


def hours_ago(now: datetime, hours: float) -> datetime:
    from datetime import timedelta

    return now - timedelta(hours=hours)
