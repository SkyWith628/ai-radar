"""상시 worker: 시작하자마자 사이클 한 번, 이후 collect_interval_min 마다 반복.

- 겹침 방지: APScheduler max_instances=1 + coalesce, 그리고 안쪽 Lock 으로 한 번 더 막는다.
- 종료: SIGTERM/SIGINT 를 받으면 새 사이클을 막고,
  도는 사이클은 SHUTDOWN_GRACE_S 까지 기다린 뒤 취소한다.
"""

import asyncio
import logging
import signal
from datetime import UTC, datetime

from apscheduler.schedulers.asyncio import AsyncIOScheduler  # type: ignore[import-untyped]
from apscheduler.triggers.interval import IntervalTrigger  # type: ignore[import-untyped]

from ai_radar.config import settings
from ai_radar.pipeline.orchestrator import CycleReport, run_cycle

log = logging.getLogger("ai_radar.worker")

SHUTDOWN_GRACE_S = 60.0
JOB_ID = "cycle"


class Worker:
    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._current: asyncio.Task[CycleReport] | None = None
        self._stopping = False

    async def run_once(self) -> CycleReport | None:
        """사이클 한 번. 이미 돌고 있거나 종료 중이면 건너뛴다. 예외를 밖으로 내지 않는다."""
        if self._stopping or self._lock.locked():
            log.warning("previous cycle still running; skipping this tick")
            return None
        async with self._lock:
            task = asyncio.create_task(run_cycle())
            self._current = task
            try:
                # shield: 스케줄러가 job 을 취소해도 사이클은 끝까지 돈다(stop 이 기다린다)
                return await asyncio.shield(task)
            except asyncio.CancelledError:
                log.warning("cycle job cancelled; the cycle keeps running until stop()")
                raise
            except Exception:
                log.exception("cycle crashed")
                return None
            finally:
                if task.done():
                    self._current = None

    async def stop(self) -> None:
        """새 사이클을 막고, 도는 사이클을 SHUTDOWN_GRACE_S 까지 기다린 뒤 취소한다."""
        self._stopping = True
        task = self._current
        if task is None or task.done():
            return
        log.info("waiting up to %.0fs for the running cycle", SHUTDOWN_GRACE_S)
        try:
            await asyncio.wait_for(asyncio.shield(task), SHUTDOWN_GRACE_S)
        except TimeoutError:
            log.warning("cycle did not finish in time; cancelling")
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        except Exception:
            pass  # 사이클 예외는 run_once 쪽에서 이미 로그를 남겼다


async def serve() -> None:
    worker = Worker()
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, stop.set)

    scheduler = AsyncIOScheduler(timezone=UTC)
    scheduler.add_job(
        worker.run_once,
        IntervalTrigger(minutes=settings.collect_interval_min),
        id=JOB_ID,
        next_run_time=datetime.now(UTC),  # 시작하자마자 한 번
        max_instances=1,
        coalesce=True,
        # tick 이 조금씩 더 늦게 깨어나 지연이 60초를 넘으면 60초 유예로는 모든 회차가
        # "missed" 로 버려져 수집이 멈춘다(2026-12-16 실제 발생).
        # 한 주기 안에만 돌면 늦어도 실행한다.
        misfire_grace_time=settings.collect_interval_min * 60,
    )
    scheduler.start()
    log.info(
        "worker started: every %d min, llm=%s", settings.collect_interval_min, settings.llm_enabled
    )
    try:
        await stop.wait()
    finally:
        log.info("shutdown requested")
        scheduler.pause()  # 새 tick 금지
        await worker.stop()
        scheduler.shutdown(wait=False)
        from ai_radar.db.session import engine

        await engine.dispose()
        log.info("worker stopped")


def main() -> None:
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)
    asyncio.run(serve())
