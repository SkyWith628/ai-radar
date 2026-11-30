import asyncio
import logging

from ai_radar.config import settings

log = logging.getLogger("ai_radar.worker")


async def run_once() -> None:
    """한 번의 수집·처리 사이클. 수집기 구현 후 채운다."""
    log.info("cycle start (interval=%s min)", settings.collect_interval_min)


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    asyncio.run(run_once())
