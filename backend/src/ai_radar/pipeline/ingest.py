"""INGEST 단계: RawItem 을 items 에 upsert 하고 누적 수치 스냅샷을 남긴다. (수집기 담당)"""

from sqlalchemy import select, tuple_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.db.models import Item, MetricSnapshot
from ai_radar.pipeline.collectors.base import RawItem
from ai_radar.pipeline.normalize import canonical_url, title_hash

# 급상승 계산용으로 시계열을 남기는 누적 수치.
TRACKED_METRICS: tuple[str, ...] = ("stars", "downloads", "likes")


def _dedupe(items: list[RawItem]) -> list[RawItem]:
    """같은 (source, external_id) 가 한 배치에 여러 번 오면 마지막 값 + metrics 병합."""
    merged: dict[tuple[str, str], RawItem] = {}
    for it in items:
        key = (it.source, it.external_id)
        prev = merged.get(key)
        if prev is None:
            merged[key] = it
        else:
            merged[key] = it.model_copy(update={"metrics": {**prev.metrics, **it.metrics}})
    return list(merged.values())


async def upsert_raw_items(session: AsyncSession, items: list[RawItem]) -> list[int]:
    """새로 들어온 항목의 id 목록을 돌려준다. 이미 있던 항목은 metrics 만 갱신한다."""
    batch = _dedupe(items)
    if not batch:
        return []

    keys = [(it.source, it.external_id) for it in batch]
    existing = {
        (row.source, row.external_id): row
        for row in await session.scalars(
            select(Item).where(tuple_(Item.source, Item.external_id).in_(keys))
        )
    }

    new_rows: list[dict[str, object]] = []
    for it in batch:
        row = existing.get((it.source, it.external_id))
        if row is not None:
            row.metrics = {**(row.metrics or {}), **it.metrics}
            row.title = it.title
            row.title_hash = title_hash(it.title)
            continue
        new_rows.append(
            {
                "source": it.source,
                "external_id": it.external_id,
                "kind": it.kind,
                "url": it.url,
                "canonical_url": canonical_url(it.url),
                "title": it.title,
                "title_hash": title_hash(it.title),
                "raw_summary": it.summary,
                "published_at": it.published_at,
                "metrics": it.metrics,
                "status": "collected",
            }
        )

    new_ids: list[int] = []
    if new_rows:
        stmt = (
            insert(Item)
            .values(new_rows)
            .on_conflict_do_nothing(constraint="uq_items_source_ext")
            .returning(Item.id)
        )
        new_ids = list((await session.scalars(stmt)).all())

    snapshots = [
        MetricSnapshot(
            entity_key=it.entity_key,
            name=it.entity_name or it.title,
            kind=it.kind,
            metric=metric,
            value=it.metrics[metric],
        )
        for it in batch
        if it.entity_key
        for metric in TRACKED_METRICS
        if metric in it.metrics
    ]
    session.add_all(snapshots)
    await session.commit()
    return new_ids
