"""INDEX 단계: 손댄 클러스터의 대표 항목·점수·제목을 정하고 항목을 indexed 로 표시한다.

대표 항목: LLM 점수가 가장 높은 항목. 보강된 항목이 없으면 수치(스타·포인트 등)가 가장 큰 항목,
그것도 같으면 먼저 들어온 항목. 커밋은 호출자가 한다.
"""

import math
from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from ai_radar.db.models import Cluster, Item

_FINAL = {"failed", "skipped"}


def metric_weight(item: Item) -> float:
    """단위가 다른 수치를 log1p 로 눌러 합한다(스타 10만 하나가 모든 걸 덮지 않게)."""
    total = 0.0
    for value in (item.metrics or {}).values():
        if isinstance(value, int | float) and not isinstance(value, bool) and value > 0:
            total += math.log1p(float(value))
    return total


def _rank(item: Item) -> tuple[int, float, float, int]:
    enr = item.enrichment
    return (
        1 if enr is not None else 0,
        enr.score if enr is not None else 0.0,
        metric_weight(item),
        -item.id,
    )


def pick_lead(items: Iterable[Item]) -> Item | None:
    return max(items, key=_rank, default=None)


async def index_items(session: AsyncSession, item_ids: Iterable[int]) -> list[int]:
    """item_ids 가 속한 클러스터를 갱신하고 그 항목을 indexed 로 바꾼다. 갱신한 클러스터 id 목록."""
    ids = sorted(set(item_ids))
    if not ids:
        return []
    items = (await session.scalars(select(Item).where(Item.id.in_(ids)))).all()
    for item in items:
        if item.status not in _FINAL:
            item.status = "indexed"
    cluster_ids = sorted({i.cluster_id for i in items if i.cluster_id is not None})
    if not cluster_ids:
        await session.flush()
        return []
    clusters = (
        await session.scalars(
            select(Cluster)
            .where(Cluster.id.in_(cluster_ids))
            .options(selectinload(Cluster.items).selectinload(Item.enrichment))
        )
    ).all()
    for cluster in clusters:
        members = [i for i in cluster.items if i.status not in _FINAL] or list(cluster.items)
        lead = pick_lead(members)
        if lead is None:
            continue
        cluster.lead_item_id = lead.id
        cluster.title = lead.title
        scores = [i.enrichment.score for i in members if i.enrichment is not None]
        cluster.score = max(scores) if scores else 0.0
    await session.flush()
    return [c.id for c in clusters]
