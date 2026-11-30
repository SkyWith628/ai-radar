from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import Text, and_, cast, func, or_, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import aliased

from ai_radar.api.deps import SessionDep
from ai_radar.api.queries import build_items, hours_ago, item_with_enrichment
from ai_radar.db.models import Cluster, Enrichment, Item
from ai_radar.schemas import ItemOut, ItemPage

router = APIRouter()


@router.get("/items", response_model=ItemPage)
async def list_items(
    session: SessionDep,
    topic: str | None = None,
    source: str | None = None,
    q: str | None = None,
    since_hours: Annotated[float | None, Query(gt=0)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    include_off_topic: bool = False,
    only_off_topic: bool = False,
) -> ItemPage:
    sibling = aliased(Item)
    # 클러스터당 대표 1건: lead_item_id, 없으면 가장 작은 id. 클러스터 없는 항목은 자기 자신.
    first_in_cluster = (
        select(func.min(sibling.id)).where(sibling.cluster_id == Item.cluster_id).scalar_subquery()
    )
    is_rep = or_(
        Item.cluster_id.is_(None),
        Cluster.lead_item_id == Item.id,
        and_(Cluster.id.is_not(None), Cluster.lead_item_id.is_(None), Item.id == first_in_cluster),
    )
    conds = [is_rep]
    if only_off_topic:
        conds.append(Enrichment.off_topic.is_(True))
    elif not include_off_topic:
        conds.append(or_(Enrichment.off_topic.is_(None), Enrichment.off_topic.is_(False)))
    if topic:
        conds.append(cast(Enrichment.labels, JSONB).contains([topic]))
    if source:
        conds.append(Item.source == source)
    if q:
        like = f"%{q}%"
        summary_text = cast(Enrichment.summary_ko, Text)
        conds.append(or_(Item.title.ilike(like), summary_text.ilike(like)))
    if since_hours is not None:
        conds.append(Item.collected_at >= hours_ago(datetime.now(UTC), since_hours))

    base = item_with_enrichment().outerjoin(Cluster, Cluster.id == Item.cluster_id).where(*conds)
    total = await session.scalar(
        select(func.count()).select_from(base.with_only_columns(Item.id).subquery())
    )
    stmt = (
        base.order_by(Enrichment.score.desc().nulls_last(), Item.collected_at.desc(), Item.id)
        .limit(limit)
        .offset(offset)
    )
    rows = [(r[0], r[1]) for r in (await session.execute(stmt)).all()]
    return ItemPage(items=await build_items(session, rows), total=total or 0)


@router.get("/items/{item_id}", response_model=ItemOut)
async def get_item(item_id: int, session: SessionDep) -> ItemOut:
    row = (await session.execute(item_with_enrichment().where(Item.id == item_id))).first()
    if row is None:
        raise HTTPException(status_code=404, detail="항목을 찾을 수 없습니다.")
    return (await build_items(session, [(row[0], row[1])]))[0]
