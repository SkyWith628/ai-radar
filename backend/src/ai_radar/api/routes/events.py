import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Annotated

from fastapi import APIRouter, Header, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.api.deps import SessionDep, SessionFactoryDep
from ai_radar.db.models import PipelineEvent
from ai_radar.schemas import StageEventOut

router = APIRouter()

POLL_SECONDS = 2.0
HEARTBEAT_SECONDS = 15.0

Fetch = Callable[[int], Awaitable[list[StageEventOut]]]


def to_event_out(e: PipelineEvent) -> StageEventOut:
    return StageEventOut.model_validate(
        {
            "id": e.id,
            "run_id": e.run_id,
            "stage": e.stage,
            "status": e.status,
            "item_id": e.item_id,
            "message": e.message,
            "data": e.data or {},
            "created_at": e.created_at,
        }
    )


async def fetch_after(
    session: AsyncSession, after_id: int, limit: int = 200
) -> list[StageEventOut]:
    res = await session.scalars(
        select(PipelineEvent)
        .where(PipelineEvent.id > after_id)
        .order_by(PipelineEvent.id)
        .limit(limit)
    )
    return [to_event_out(e) for e in res]


async def event_stream(
    fetch: Fetch,
    is_disconnected: Callable[[], Awaitable[bool]],
    after_id: int,
    poll_seconds: float = POLL_SECONDS,
    heartbeat_seconds: float = HEARTBEAT_SECONDS,
    max_polls: int | None = None,
) -> AsyncIterator[str]:
    """SSE 프레임을 내는 폴링 루프. max_polls 는 테스트에서 종료시키기 위한 장치."""
    last_id = after_id
    idle = 0.0
    polls = 0
    yield "retry: 3000\n\n"
    while not await is_disconnected():
        events = await fetch(last_id)
        for ev in events:
            last_id = ev.id
            yield f"id: {ev.id}\ndata: {ev.model_dump_json()}\n\n"
        idle = 0.0 if events else idle + poll_seconds
        if idle >= heartbeat_seconds:
            yield ": heartbeat\n\n"
            idle = 0.0
        polls += 1
        if max_polls is not None and polls >= max_polls:
            return
        await asyncio.sleep(poll_seconds)


@router.get("/events/recent", response_model=list[StageEventOut])
async def recent_events(
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=500)] = 50,
) -> list[StageEventOut]:
    """초기 화면용: 최근 이벤트를 오래된 순으로."""
    res = await session.scalars(
        select(PipelineEvent).order_by(PipelineEvent.id.desc()).limit(limit)
    )
    return [to_event_out(e) for e in reversed(list(res))]


@router.get("/events/stream")
async def stream(
    request: Request,
    factory: SessionFactoryDep,
    after_id: Annotated[int | None, Query(ge=0)] = None,
    last_event_id: Annotated[str | None, Header()] = None,
) -> StreamingResponse:
    """after_id(없으면 Last-Event-ID, 그것도 없으면 현재 마지막 id) 이후 이벤트만 보낸다."""
    start = after_id
    if start is None and last_event_id and last_event_id.isdigit():
        start = int(last_event_id)
    if start is None:
        async with factory() as s:
            start = (await s.scalar(select(func.max(PipelineEvent.id)))) or 0

    async def fetch(last: int) -> list[StageEventOut]:
        async with factory() as s:
            return await fetch_after(s, last)

    return StreamingResponse(
        event_stream(fetch, request.is_disconnected, start),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
