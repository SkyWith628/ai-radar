"""저장된 보강을 현재 프롬프트 버전으로 다시 만든다.

`python -m ai_radar.reenrich [--limit N] [--concurrency 4]`
- 현재 PROMPT_VERSION 이 아닌 보강만 다시 한다(다시 돌려도 안전, 이미 끝난 항목은 건너뜀).
- 항목 상태는 그대로 둔다. 실패해도 이전 보강은 남고 error 에만 사유가 남는다.
- 끝나면 바뀐 점수로 묶음 대표·점수(INDEX)와 지식그래프 언급을 다시 계산한다.
비용: 항목 하나당 MODEL_BULK 호출 1회.
"""

import argparse
import asyncio
import logging
from collections.abc import Sequence

from sqlalchemy import select

from ai_radar.db.models import Enrichment, Item
from ai_radar.db.session import SessionLocal
from ai_radar.llm.client import LLMClient
from ai_radar.llm.prompts.enrich_v3 import PROMPT_VERSION
from ai_radar.pipeline import enrich, graph
from ai_radar.pipeline.index import index_items

log = logging.getLogger("ai_radar.reenrich")
BATCH = 100


async def _targets(limit: int | None) -> list[int]:
    async with SessionLocal() as s:
        stmt = (
            select(Enrichment.item_id)
            .where(~Enrichment.prompt_version.startswith(f"{PROMPT_VERSION}@"))
            .order_by(Enrichment.item_id.desc())
        )
        if limit:
            stmt = stmt.limit(limit)
        return list((await s.scalars(stmt)).all())


async def _one(item_id: int, llm: LLMClient, sem: asyncio.Semaphore) -> bool:
    async with sem, SessionLocal() as s:
        item = await s.get(Item, item_id)
        if item is None:
            return False
        status = item.status
        result = await enrich.enrich_item(s, item, llm)
        item.status = status  # 재보강은 파이프라인 단계를 바꾸지 않는다
        await s.commit()
        return result is not None


async def _refresh(ids: Sequence[int]) -> None:
    async with SessionLocal() as s:
        await index_items(s, list(ids))
        await graph.record_mentions(s, list(ids))
        await s.commit()


async def reenrich(limit: int | None = None, concurrency: int = 4) -> tuple[int, int]:
    ids = await _targets(limit)
    log.info("re-enrich %d items with %s", len(ids), PROMPT_VERSION)
    llm = LLMClient()
    sem = asyncio.Semaphore(concurrency)
    ok = 0
    for start in range(0, len(ids), BATCH):
        batch = ids[start : start + BATCH]
        results = await asyncio.gather(*(_one(i, llm, sem) for i in batch))
        done = [i for i, r in zip(batch, results, strict=True) if r]
        ok += len(done)
        if done:
            await _refresh(done)
        log.info("progress %d/%d (ok %d)", start + len(batch), len(ids), ok)
    return ok, len(ids)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--limit", type=int, default=None)
    p.add_argument("--concurrency", type=int, default=4)
    a = p.parse_args()
    ok, total = asyncio.run(reenrich(a.limit, a.concurrency))
    print(f"re-enriched {ok}/{total}")


if __name__ == "__main__":
    main()
