"""기존 보강 결과로 지식그래프(노드·별칭·언급)를 채운다. 재실행 안전.

    uv --directory backend run python -m ai_radar.backfill_graph [--days N] [--batch 200]

--days 를 주지 않으면 모든 보강 항목을 처리한다. 배치마다 커밋하므로 중간에 멈춰도 다시 돌리면 된다.
"""

import argparse
import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from ai_radar.db.models import Enrichment, Item
from ai_radar.pipeline import graph

log = logging.getLogger("ai_radar.backfill_graph")


async def backfill(
    factory: async_sessionmaker[AsyncSession], *, days: int | None = None, batch: int = 200
) -> dict[str, int]:
    """보강된 항목을 id 순 배치로 record_mentions 한다. {"items", "mentions", "vectors"}."""
    since = datetime.now(UTC) - timedelta(days=days) if days is not None else None
    totals = {"items": 0, "mentions": 0, "vectors": 0}
    last_id = 0
    while True:
        async with factory() as s:
            stmt = (
                select(Item.id)
                .join(Enrichment, Enrichment.item_id == Item.id)
                .where(Item.id > last_id)
                .order_by(Item.id)
                .limit(batch)
            )
            if since is not None:
                stmt = stmt.where(Item.collected_at >= since)
            ids = list((await s.scalars(stmt)).all())
            if not ids:
                break
            totals["mentions"] += await graph.record_mentions(s, ids)
            await s.commit()
        totals["items"] += len(ids)
        last_id = ids[-1]
        log.info("backfill: %d items, %d new mentions", totals["items"], totals["mentions"])
    async with factory() as s:  # 지난 실행에서 임베딩이 실패해 비어 있는 이름 벡터
        totals["vectors"] = await graph.fill_name_vectors(s)
        await s.commit()
    return totals


def main() -> None:
    parser = argparse.ArgumentParser(description="기존 보강 결과로 지식그래프를 채운다")
    parser.add_argument("--days", type=int, default=None, help="최근 N일 수집분만(기본: 전체)")
    parser.add_argument("--batch", type=int, default=200)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    from ai_radar.db.session import SessionLocal

    totals = asyncio.run(backfill(SessionLocal, days=args.days, batch=args.batch))
    print(f"items={totals['items']} new_mentions={totals['mentions']} vectors={totals['vectors']}")


if __name__ == "__main__":
    main()
