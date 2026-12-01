from datetime import UTC, datetime, timedelta
from typing import get_args

from fastapi import APIRouter
from sqlalchemy import func, select

from ai_radar.api.deps import SessionDep, SettingsDep
from ai_radar.db.models import Enrichment, Item
from ai_radar.llm.prompts.enrich_v3 import PROMPT_VERSION
from ai_radar.pipeline.score import (
    NOTABLE_PERCENTILE,
    NOTABLE_WINDOW_DAYS,
    notable_threshold,
)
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
    now = datetime.now(UTC)
    since = now - timedelta(hours=24)
    row = (
        await session.execute(
            select(
                func.count(),
                func.count().filter(Item.collected_at >= since),
                func.count().filter(Item.status == "failed"),
            )
        )
    ).one()
    enriched = await session.scalar(select(func.count()).select_from(Enrichment)) or 0
    pending = await session.scalar(
        select(func.count())
        .select_from(Item)
        .outerjoin(Enrichment, Enrichment.item_id == Item.id)
        .where(Enrichment.item_id.is_(None), Item.status != "failed")
    )
    window = (
        await session.execute(
            select(
                func.percentile_cont(NOTABLE_PERCENTILE).within_group(Enrichment.score),
                func.count(),
            )
            .select_from(Enrichment)
            .join(Item, Item.id == Enrichment.item_id)
            .where(Item.collected_at >= now - timedelta(days=NOTABLE_WINDOW_DAYS))
        )
    ).one()
    threshold = notable_threshold(window[0], window[1])
    notable = await session.scalar(
        select(func.count())
        .select_from(Enrichment)
        .join(Item, Item.id == Enrichment.item_id)
        .where(Item.collected_at >= since, Enrichment.score >= threshold)
    )
    off_topic = await session.scalar(
        select(func.count()).select_from(Enrichment).where(Enrichment.off_topic.is_(True))
    )
    return StatsOut(
        items_total=row[0],
        items_24h=row[1],
        enriched=enriched,
        pending=pending or 0,
        failed=row[2],
        notable_24h=notable or 0,
        notable_threshold=threshold,
        off_topic=off_topic or 0,
        llm_enabled=cfg.llm_enabled,
        collect_interval_min=cfg.collect_interval_min,
        model_bulk=cfg.model_bulk if cfg.llm_enabled else "",
        prompt_version=PROMPT_VERSION,
    )
