from datetime import UTC, datetime, timedelta
from typing import Annotated, get_args

from fastapi import APIRouter, Query
from sqlalchemy import func, select

from ai_radar.api.deps import SessionDep
from ai_radar.db.models import Enrichment, Item
from ai_radar.schemas import TrendOut
from ai_radar.topics import TopicId

router = APIRouter()


@router.get("/trends", response_model=TrendOut)
async def trends(
    session: SessionDep,
    days: Annotated[int, Query(ge=1, le=90)] = 14,
) -> TrendOut:
    """UTC 일자별(collected_at), 주 라벨(labels[0]) 기준 보강된 항목 수. 7개 주제 0 채움."""
    today = datetime.now(UTC).date()
    day_list = [today - timedelta(days=n) for n in range(days - 1, -1, -1)]
    start = datetime.combine(day_list[0], datetime.min.time(), tzinfo=UTC)

    day = func.date(func.timezone("UTC", Item.collected_at)).label("day")
    primary = Enrichment.labels[0].as_string().label("primary")
    rows = await session.execute(
        select(day, primary, func.count())
        .select_from(Enrichment)
        .join(Item, Item.id == Enrichment.item_id)
        .where(Item.collected_at >= start)
        .group_by(day, primary)
    )
    index = {d: i for i, d in enumerate(day_list)}
    series: dict[TopicId, list[int]] = {t: [0] * days for t in get_args(TopicId)}
    for d, label, n in rows:
        if d in index and label in series:
            series[label][index[d]] += n
    return TrendOut(days=[d.isoformat() for d in day_list], series=series)
