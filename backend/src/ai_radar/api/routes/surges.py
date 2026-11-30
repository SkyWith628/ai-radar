from datetime import UTC, datetime, timedelta
from typing import Annotated, cast

from fastapi import APIRouter, Query
from sqlalchemy import ColumnElement, and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.api.deps import SessionDep
from ai_radar.db.models import Item, MetricSnapshot
from ai_radar.schemas import SurgeOut
from ai_radar.topics import ItemKind

router = APIRouter()

Key = tuple[str, str]


async def _per_key(
    session: AsyncSession, *, where: ColumnElement[bool] | None, newest: bool
) -> dict[Key, MetricSnapshot]:
    key = (MetricSnapshot.entity_key, MetricSnapshot.metric)
    order = MetricSnapshot.captured_at.desc() if newest else MetricSnapshot.captured_at.asc()
    stmt = select(MetricSnapshot).distinct(*key).order_by(*key, order)
    if where is not None:
        stmt = stmt.where(where)
    return {(s.entity_key, s.metric): s for s in await session.scalars(stmt)}


@router.get("/surges", response_model=list[SurgeOut])
async def surges(
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 12,
) -> list[SurgeOut]:
    """(entity_key, metric)별 최신 값 - 약 24시간 전 값. 24시간 전 스냅샷이 없으면
    최근 24시간 창 안의 가장 오래된 스냅샷을 기준으로 삼는다. 스냅샷이 1개뿐이면 제외."""
    now = datetime.now(UTC)
    cutoff = now - timedelta(hours=24)
    # 스캔 범위를 최근 48시간으로 제한한다(스냅샷은 계속 쌓인다)
    latest = await _per_key(session, where=MetricSnapshot.captured_at > cutoff, newest=True)
    older = await _per_key(
        session,
        where=and_(
            MetricSnapshot.captured_at <= cutoff,
            MetricSnapshot.captured_at > now - timedelta(hours=48),
        ),
        newest=True,
    )
    in_window = await _per_key(session, where=MetricSnapshot.captured_at > cutoff, newest=False)

    ranked: list[tuple[float, MetricSnapshot]] = []
    for k, cur in latest.items():
        base = older.get(k) or in_window.get(k)
        if base is None or base.id == cur.id:
            continue
        ranked.append((cur.value - base.value, cur))
    ranked.sort(key=lambda t: t[0], reverse=True)
    ranked = ranked[:limit]

    # 항목 연결: entity_key 는 "<source>:<external_id>" 규약(RawItem.entity_key).
    # external_id 가 전체 키와 같은 경우도 허용. 가장 최근에 수집된 항목을 고른다.
    conds: list[ColumnElement[bool]] = []
    for _, snap in ranked:
        src, _, ext = snap.entity_key.partition(":")
        conds.append(and_(Item.source == src, Item.external_id == ext))
        conds.append(Item.external_id == snap.entity_key)
    item_ids: dict[str, int] = {}
    if conds:
        found = await session.scalars(
            select(Item).where(or_(*conds)).order_by(Item.collected_at, Item.id)
        )
        for it in found:  # 늦게 수집된 항목이 덮어쓴다
            item_ids[f"{it.source}:{it.external_id}"] = it.id
            item_ids[it.external_id] = it.id

    return [
        SurgeOut(
            entity_key=snap.entity_key,
            name=snap.name,
            kind=cast(ItemKind, snap.kind),
            metric=snap.metric,
            delta=delta,
            total=snap.value,
            item_id=item_ids.get(snap.entity_key),
        )
        for delta, snap in ranked
    ]
