from typing import Any, Literal

from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.db.models import PipelineEvent
from ai_radar.pipeline.stages import Stage

EventStatus = Literal["start", "progress", "done", "error"]


async def emit(
    session: AsyncSession,
    run_id: str,
    stage: Stage,
    status: EventStatus,
    *,
    item_id: int | None = None,
    message: str | None = None,
    data: dict[str, Any] | None = None,
) -> None:
    """진행 이벤트를 기록하고 바로 커밋한다(SSE가 곧바로 읽을 수 있게)."""
    session.add(
        PipelineEvent(
            run_id=run_id,
            stage=stage.value,
            status=status,
            item_id=item_id,
            message=message,
            data=data or {},
        )
    )
    await session.commit()
