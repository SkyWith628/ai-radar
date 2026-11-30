from datetime import UTC, datetime, timedelta
from typing import get_args

from fastapi import APIRouter
from sqlalchemy import func, select

from ai_radar.api.deps import SessionDep, SettingsDep
from ai_radar.db.models import Enrichment, Item
from ai_radar.schemas import SourceStat, StatsOut
from ai_radar.topics import SourceId

router = APIRouter()


@router.get("/sources", response_model=list[SourceStat])
async def sources(session: SessionDep) -> list[SourceStat]:
    since = datetime.now(UTC) - timedelta(hours=24)
    rows = await session.execute(
        select(
            Item.source,
            func.count().filter(Item.collected_at >= since),
            func.max(Item.collected_at),
        ).group_by(Item.source)
    )
    found = {src: (n, last) for src, n, last in rows}
    out: list[SourceStat] = []
    for s in get_args(SourceId):
        n, last = found.get(s, (0, None))
        out.append(SourceStat(id=s, items_24h=n, last_collected_at=last))
    return out


@router.get("/stats", response_model=StatsOut)
async def stats(
    session: SessionDep,
    cfg: SettingsDep,
) -> StatsOut:
    since = datetime.now(UTC) - timedelta(hours=24)
    row = (
        await session.execute(
            select(
                func.count(),
                func.count().filter(Item.collected_at >= since),
                func.count().filter(Item.status.in_(["collected", "extracted"])),
                func.count().filter(Item.status == "failed"),
            )
        )
    ).one()
    enriched = await session.scalar(select(func.count()).select_from(Enrichment))
    notable = await session.scalar(
        select(func.count())
        .select_from(Enrichment)
        .join(Item, Item.id == Enrichment.item_id)
        .where(Item.collected_at >= since, Enrichment.score >= 0.7)
    )
    return StatsOut(
        items_total=row[0],
        items_24h=row[1],
        enriched=enriched or 0,
        pending=row[2],
        failed=row[3],
        notable_24h=notable or 0,
        llm_enabled=cfg.llm_enabled,
    )
