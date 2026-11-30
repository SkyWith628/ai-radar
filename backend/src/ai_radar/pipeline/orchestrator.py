"""한 번의 수집·처리 사이클: INGEST → DEDUPE → EXTRACT → ENTITIES·CLASSIFY·SCORE → INDEX.

이벤트 규칙(대시보드 SSE 가 읽는다):
- 단계마다 `start` 하나와 `done` 하나. `done.data` 에 처리 수치.
- `progress`: 항목/수집기 하나를 끝낼 때마다. 항목이면 item_id 를 채우고 data 에 done/total.
- `error`: 항목·수집기 하나가 실패(단계는 계속, data.fatal=False) 또는 단계 전체 실패
  (data.fatal=True, 이 경우 그 단계의 done 은 오지 않는다).

세션: 이벤트는 전용 세션(락으로 직렬화)에, 데이터는 작업 세션에 쓴다. LLM 보강은 항목마다
별도 세션을 열어 동시에 돌린다(AsyncSession 은 동시 사용 불가). 세션 팩토리는 주입 가능하다.
"""

import asyncio
import logging
import time
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from sqlalchemy import delete, exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from ai_radar.config import settings
from ai_radar.db.models import Enrichment, EntityMention, Item, MetricSnapshot, PipelineEvent
from ai_radar.llm.client import LLMClient
from ai_radar.pipeline import collectors as collectors_mod
from ai_radar.pipeline import enrich, graph, ingest
from ai_radar.pipeline.collectors.base import Collector, RawItem
from ai_radar.pipeline.dedupe import Assignment, cluster_items
from ai_radar.pipeline.events import EventStatus, emit
from ai_radar.pipeline.extract import (
    ExtractInput,
    ExtractResult,
    apply_result,
    fetch_body,
    make_client,
)
from ai_radar.pipeline.index import index_items
from ai_radar.pipeline.stages import Stage

log = logging.getLogger("ai_radar.pipeline")

SessionFactory = async_sessionmaker[AsyncSession]

COLLECT_TIMEOUT_S = 180.0  # 수집기 하나가 이보다 오래 걸리면 실패로 본다
EXTRACT_CONCURRENCY = (
    8  # 서로 다른 사이트가 대부분이라 넉넉히; README 는 GitHub 한 곳이라 이 정도가 상한
)
ENRICH_CONCURRENCY = 4  # LLM rate limit(분당 요청·토큰)을 넘지 않게 낮게
ENRICH_TIMEOUT_S = 120.0
BACKLOG_WINDOW = timedelta(hours=72)  # 지난 사이클에서 못 끝낸 항목을 다시 집는 범위
BACKLOG_LIMIT = 300
ENRICH_LIMIT = 150  # 사이클당 LLM 호출 상한(비용 상한)
EVENT_RETENTION = timedelta(days=3)
SNAPSHOT_RETENTION = timedelta(days=14)  # 급상승은 48시간만 보지만 추이 확인용으로 조금 더 둔다
LLM_STAGES = (Stage.ENTITIES, Stage.CLASSIFY, Stage.SCORE)


@dataclass
class CycleReport:
    run_id: str
    collected: int = 0  # 수집기들이 돌려준 RawItem 수
    new_items: int = 0
    clustered: int = 0
    extracted: int = 0
    enriched: int = 0
    indexed: int = 0
    llm_enabled: bool = False
    errors: list[str] = field(default_factory=list)
    duration_s: float = 0.0

    @property
    def ok(self) -> bool:
        return not self.errors


class Emitter:
    """이벤트 전용 세션. 동시에 도는 작업들이 emit 해도 세션을 겹쳐 쓰지 않게 락을 건다."""

    def __init__(self, session: AsyncSession, run_id: str) -> None:
        self._session = session
        self._lock = asyncio.Lock()
        self.run_id = run_id

    async def __call__(
        self,
        stage: Stage,
        status: EventStatus,
        *,
        item_id: int | None = None,
        message: str | None = None,
        data: dict[str, Any] | None = None,
    ) -> None:
        async with self._lock:
            try:
                await emit(
                    self._session,
                    self.run_id,
                    stage,
                    status,
                    item_id=item_id,
                    message=message,
                    data=data,
                )
            except Exception:  # 이벤트 기록 실패로 사이클이 멈추면 안 된다
                log.exception("emit failed (%s %s)", stage, status)
                await self._session.rollback()


def _err(exc: BaseException) -> str:
    return (f"{type(exc).__name__}: {exc}" if str(exc) else type(exc).__name__)[:500]


def _default_factory() -> SessionFactory:
    from ai_radar.db.session import SessionLocal

    return SessionLocal


# ---------------------------------------------------------------- INGEST


async def _collect_one(c: Collector) -> list[RawItem]:
    return await asyncio.wait_for(c.collect(), COLLECT_TIMEOUT_S)


async def _ingest(
    ev: Emitter, work: AsyncSession, cols: Sequence[Collector], rep: CycleReport
) -> list[int]:
    await ev(Stage.INGEST, "start", data={"collectors": [c.name for c in cols]})
    raw: list[RawItem] = []
    failed: list[str] = []

    async def run(c: Collector) -> tuple[Collector, list[RawItem] | BaseException]:
        try:
            return c, await _collect_one(c)
        except Exception as exc:
            return c, exc

    tasks = [asyncio.create_task(run(c)) for c in cols]
    for fut in asyncio.as_completed(tasks):
        col, res = await fut
        if isinstance(res, BaseException):
            failed.append(col.name)
            rep.errors.append(f"INGEST {col.name}: {_err(res)}")
            log.warning("collector %s failed: %s", col.name, _err(res))
            await ev(
                Stage.INGEST,
                "error",
                message=f"{col.name} 수집 실패: {_err(res)}",
                data={"collector": col.name, "fatal": False},
            )
            continue
        raw.extend(res)
        await ev(
            Stage.INGEST,
            "progress",
            message=f"{col.name} {len(res)}건",
            data={"collector": col.name, "count": len(res), "total": len(raw)},
        )
    rep.collected = len(raw)
    try:
        new_ids = await ingest.upsert_raw_items(work, raw) if raw else []
        await work.commit()
    except Exception as exc:
        await work.rollback()
        rep.errors.append(f"INGEST upsert: {_err(exc)}")
        log.exception("upsert failed")
        await ev(Stage.INGEST, "error", message=f"저장 실패: {_err(exc)}", data={"fatal": True})
        return []
    rep.new_items = len(new_ids)
    await ev(
        Stage.INGEST,
        "done",
        message=f"{len(raw)}건 수집, 신규 {len(new_ids)}건",
        data={"collected": len(raw), "new": len(new_ids), "failed_collectors": failed},
    )
    return list(new_ids)


async def _work_set(work: AsyncSession, new_ids: Sequence[int], now: datetime) -> list[Item]:
    """이번에 새로 들어온 항목 + 지난 사이클에서 끝내지 못한 최근 항목."""
    stmt = (
        select(Item)
        .where(
            or_(
                Item.id.in_(list(new_ids)),
                (Item.collected_at >= now - BACKLOG_WINDOW)
                & or_(Item.status == "collected", Item.cluster_id.is_(None))
                & Item.status.not_in(["failed", "skipped"]),
            )
        )
        .order_by(Item.id.desc())  # 새 항목이 먼저 들어가게
        .limit(BACKLOG_LIMIT + len(new_ids))
    )
    return sorted((await work.scalars(stmt)).all(), key=lambda i: i.id)


async def _load(work: AsyncSession, ids: Sequence[int]) -> list[Item]:
    """id 로 다시 읽는다. 앞 단계가 rollback 하면 세션의 객체가 모두 만료되므로
    단계 사이에는 ORM 객체 대신 id 를 넘기고 여기서 새로 조회한다."""
    if not ids:
        return []
    rows = await work.scalars(select(Item).where(Item.id.in_(list(ids))))
    return sorted(rows.all(), key=lambda i: i.id)


# ---------------------------------------------------------------- DEDUPE


async def _dedupe(ev: Emitter, work: AsyncSession, items: list[Item], rep: CycleReport) -> None:
    pending = [i for i in items if i.cluster_id is None]
    await ev(Stage.DEDUPE, "start", data={"total": len(pending)})
    counts = {"exact": 0, "near": 0, "new": 0}

    async def on_assign(a: Assignment) -> None:
        counts[a.method] += 1
        n = sum(counts.values())
        await ev(
            Stage.DEDUPE,
            "progress",
            item_id=a.item_id,
            data={
                "done": n,
                "total": len(pending),
                "method": a.method,
                "cluster_id": a.cluster_id,
                "similarity": None if a.similarity is None else round(a.similarity, 4),
            },
        )

    try:
        result = await cluster_items(work, pending, on_assign=on_assign)
        await work.commit()
    except Exception as exc:
        await work.rollback()
        rep.errors.append(f"DEDUPE: {_err(exc)}")
        log.exception("dedupe failed")
        await ev(Stage.DEDUPE, "error", message=_err(exc), data={"fatal": True})
        return
    rep.clustered = len(result)
    await ev(
        Stage.DEDUPE,
        "done",
        message=(
            f"{len(result)}건 → 기존 묶음 {counts['exact'] + counts['near']}, "
            f"새 묶음 {counts['new']}"
        ),
        data={"total": len(result), **counts},
    )


# ---------------------------------------------------------------- EXTRACT


async def _extract(
    ev: Emitter,
    work: AsyncSession,
    items: list[Item],
    client: httpx.AsyncClient,
    rep: CycleReport,
) -> None:
    todo = [i for i in items if i.status == "collected" or i.body is None]
    by_id = {i.id: i for i in todo}
    await ev(Stage.EXTRACT, "start", data={"total": len(todo)})
    sem = asyncio.Semaphore(EXTRACT_CONCURRENCY)
    inputs = [ExtractInput.of(i) for i in todo]

    async def run(inp: ExtractInput) -> ExtractResult:
        async with sem:
            return await fetch_body(inp, client)

    fallback = 0
    done = 0
    for fut in asyncio.as_completed([asyncio.create_task(run(i)) for i in inputs]):
        res = await fut
        apply_result(by_id[res.item_id], res)
        done += 1
        if res.error:
            fallback += 1
            await ev(
                Stage.EXTRACT,
                "error",
                item_id=res.item_id,
                message=res.error,
                data={"fatal": False, "done": done, "total": len(todo)},
            )
        await ev(
            Stage.EXTRACT,
            "progress",
            item_id=res.item_id,
            data={"done": done, "total": len(todo), "source": res.source, "chars": len(res.body)},
        )
    try:
        await work.commit()
    except Exception as exc:
        await work.rollback()
        rep.errors.append(f"EXTRACT commit: {_err(exc)}")
        await ev(Stage.EXTRACT, "error", message=_err(exc), data={"fatal": True})
        return
    rep.extracted = done
    await ev(
        Stage.EXTRACT,
        "done",
        message=f"{done}건 본문 확보(요약 대체 {fallback})",
        data={"total": done, "fallback": fallback},
    )


# ---------------------------------------------------------------- ENTITIES · CLASSIFY · SCORE


async def _enrich_candidates(work: AsyncSession, now: datetime) -> list[int]:
    stmt = (
        select(Item.id)
        .outerjoin(Enrichment, Enrichment.item_id == Item.id)
        .where(
            Enrichment.item_id.is_(None),
            Item.body.is_not(None),
            Item.collected_at >= now - BACKLOG_WINDOW,
            Item.status.not_in(["failed", "skipped", "collected"]),
        )
        .order_by(Item.id.desc())
        .limit(ENRICH_LIMIT)
    )
    return list((await work.scalars(stmt)).all())


async def _enrich(
    ev: Emitter,
    factory: SessionFactory,
    ids: list[int],
    llm: LLMClient,
    rep: CycleReport,
) -> list[int]:
    for st in LLM_STAGES:
        await ev(st, "start", data={"total": len(ids)})
    sem = asyncio.Semaphore(ENRICH_CONCURRENCY)
    enriched: list[int] = []
    counter = {"done": 0, "skipped": 0, "failed": 0}

    async def run(item_id: int) -> None:
        async with sem:
            await ev(
                Stage.ENTITIES,
                "progress",
                item_id=item_id,
                message="읽는 중",
                data={"phase": "reading", "done": counter["done"], "total": len(ids)},
            )
            try:
                async with factory() as s:
                    item = await s.get(Item, item_id)
                    if item is None:
                        return
                    enr = await asyncio.wait_for(enrich.enrich_item(s, item, llm), ENRICH_TIMEOUT_S)
                    failed_now = enr is None and (item.error or "").startswith("enrich")
                    if enr is not None:
                        item.status = "enriched"
                        if item.error and item.error.startswith("enrich:"):
                            item.error = None  # 지난 실패 기록만 지운다(추출 사유는 남김)
                    labels, score = (list(enr.labels), enr.score) if enr is not None else ([], None)
                    await s.commit()
            except Exception as exc:
                counter["failed"] += 1
                rep.errors.append(f"ENRICH item {item_id}: {_err(exc)}")
                log.warning("enrich %s failed: %s", item_id, _err(exc))
                await _record_item_error(factory, item_id, _err(exc))
                await ev(
                    Stage.ENTITIES,
                    "error",
                    item_id=item_id,
                    message=_err(exc),
                    data={"fatal": False},
                )
                return
            counter["done"] += 1
            if enr is None:
                # enrich_item 은 LLM 실패도 None 으로 돌려준다(item.error 에 enrich 사유)
                counter["failed" if failed_now else "skipped"] += 1
                return
            enriched.append(item_id)
            prog = {"done": counter["done"], "total": len(ids)}
            await ev(Stage.CLASSIFY, "progress", item_id=item_id, data={**prog, "labels": labels})
            await ev(Stage.SCORE, "progress", item_id=item_id, data={**prog, "score": score})

    await asyncio.gather(*(run(i) for i in ids))
    rep.enriched = len(enriched)
    summary = {"total": len(ids), "enriched": len(enriched), **counter}
    for st in LLM_STAGES:
        await ev(st, "done", message=f"{len(enriched)}/{len(ids)}건 보강", data=summary)
    return enriched


async def _record_item_error(factory: SessionFactory, item_id: int, msg: str) -> None:
    """보강 밖에서 난 실패(시간 초과·DB 오류). 일시 오류로 세어 재시도 상한을 적용한다."""
    try:
        async with factory() as s:
            item = await s.get(Item, item_id)
            if item is not None:
                enrich.record_transient_failure(item, msg)
                await s.commit()
    except Exception:
        log.exception("could not record error for item %s", item_id)


async def _llm_off(ev: Emitter, pending: int) -> None:
    for st in LLM_STAGES:
        await ev(st, "start", data={"total": 0, "llm_enabled": False})
        await ev(
            st,
            "done",
            message="LLM 꺼짐(ANTHROPIC_API_KEY·MODEL_BULK 미설정): 보강 건너뜀",
            data={"total": 0, "skipped": pending, "llm_enabled": False},
        )


# ---------------------------------------------------------------- INDEX


GRAPH_RETRY_LIMIT = 500


async def _missing_mentions(work: AsyncSession, *, exclude: Sequence[int]) -> list[int]:
    """보강돼 엔티티가 있는데 언급이 하나도 없는 최근 항목."""
    stmt = (
        select(Item.id)
        .join(Enrichment, Enrichment.item_id == Item.id)
        .where(
            Item.collected_at >= datetime.now(UTC) - BACKLOG_WINDOW,
            func.jsonb_array_length(Enrichment.entities) > 0,
            ~exists().where(EntityMention.item_id == Item.id),
        )
        .order_by(Item.id.desc())
        .limit(GRAPH_RETRY_LIMIT)
    )
    if exclude:
        stmt = stmt.where(Item.id.not_in(list(exclude)))
    return list((await work.scalars(stmt)).all())


async def _index(ev: Emitter, work: AsyncSession, ids: list[int], rep: CycleReport) -> None:
    await ev(Stage.INDEX, "start", data={"total": len(ids)})
    mentions = 0
    graph_error: str | None = None
    try:
        clusters = await index_items(work, ids)
        # 지식그래프 언급 기록은 savepoint 안에서: 실패해도 INDEX 결과는 커밋한다
        try:
            async with work.begin_nested():
                # 지난 사이클에 그래프 기록이 실패해 빠진 항목도 함께(실패가 영구 누락이 되지 않게)
                retry = await _missing_mentions(work, exclude=ids)
                mentions = await graph.record_mentions(work, [*ids, *retry])
        except Exception as exc:
            graph_error = _err(exc)
            log.exception("graph record_mentions failed")
        await work.commit()
    except Exception as exc:
        await work.rollback()
        rep.errors.append(f"INDEX: {_err(exc)}")
        log.exception("index failed")
        await ev(Stage.INDEX, "error", message=_err(exc), data={"fatal": True})
        return
    if graph_error is not None:
        rep.errors.append(f"INDEX graph: {graph_error}")
        await ev(
            Stage.INDEX,
            "error",
            message=f"지식그래프 갱신 실패: {graph_error}",
            data={"fatal": False, "graph": True},
        )
    rep.indexed = len(ids)
    await ev(
        Stage.INDEX,
        "done",
        message=f"항목 {len(ids)}건, 묶음 {len(clusters)}개 갱신, 언급 {mentions}건",
        data={"items": len(ids), "clusters": len(clusters), "mentions": mentions},
    )


async def cleanup_events(session: AsyncSession, now: datetime | None = None) -> int:
    at = now or datetime.now(UTC)
    result = await session.execute(
        delete(PipelineEvent).where(PipelineEvent.created_at < at - EVENT_RETENTION)
    )
    await session.execute(
        delete(MetricSnapshot).where(MetricSnapshot.captured_at < at - SNAPSHOT_RETENTION)
    )
    await session.commit()
    return int(getattr(result, "rowcount", 0) or 0)


# ---------------------------------------------------------------- cycle


async def run_cycle(
    run_id: str | None = None,
    *,
    session_factory: SessionFactory | None = None,
    collectors: Sequence[Collector] | None = None,
    http_client: httpx.AsyncClient | None = None,
    llm: LLMClient | None = None,
    llm_enabled: bool | None = None,
) -> CycleReport:
    """사이클 한 번. 단계·항목 실패는 report.errors 와 error 이벤트로 남기고 끝까지 간다."""
    run_id = run_id or f"run-{datetime.now(UTC):%Y%m%dT%H%M%S}-{uuid.uuid4().hex[:6]}"
    factory = session_factory or _default_factory()
    cols = list(collectors) if collectors is not None else collectors_mod.all_collectors()
    use_llm = settings.llm_enabled if llm_enabled is None else llm_enabled
    rep = CycleReport(run_id=run_id, llm_enabled=use_llm)
    started = time.monotonic()
    now = datetime.now(UTC)
    own_client = http_client is None
    client = http_client or make_client()
    log.info("cycle %s start (%d collectors, llm=%s)", run_id, len(cols), use_llm)
    try:
        async with factory() as ev_session, factory() as work:
            ev = Emitter(ev_session, run_id)
            new_ids = await _ingest(ev, work, cols, rep)
            work_ids = [i.id for i in await _work_set(work, new_ids, now)]
            await _dedupe(ev, work, await _load(work, work_ids), rep)
            await _extract(ev, work, await _load(work, work_ids), client, rep)
            touched = set(work_ids)
            if use_llm:
                ids = await _enrich_candidates(work, now)
                await _enrich(ev, factory, ids, llm or LLMClient(), rep)
                touched.update(ids)
                work.expire_all()  # 보강은 다른 세션에서 했다
            else:
                await _llm_off(ev, len(work_ids))
            await _index(ev, work, sorted(touched), rep)
            try:
                removed = await cleanup_events(work)
                if removed:
                    log.info("removed %d old pipeline events", removed)
            except Exception as exc:
                await work.rollback()
                log.warning("event cleanup failed: %s", _err(exc))
    finally:
        if own_client:
            await client.aclose()
    rep.duration_s = round(time.monotonic() - started, 2)
    log.info(
        "cycle %s done in %.1fs: collected=%d new=%d clustered=%d extracted=%d enriched=%d "
        "indexed=%d errors=%d",
        run_id,
        rep.duration_s,
        rep.collected,
        rep.new_items,
        rep.clustered,
        rep.extracted,
        rep.enriched,
        rep.indexed,
        len(rep.errors),
    )
    return rep
