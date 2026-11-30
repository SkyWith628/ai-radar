"""INGEST 단계: RawItem 을 items 에 upsert 하고 누적 수치 스냅샷을 남긴다. (수집기 담당)"""

from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.pipeline.collectors.base import RawItem


async def upsert_raw_items(session: AsyncSession, items: list[RawItem]) -> list[int]:
    """새로 들어온 항목의 id 목록을 돌려준다. 이미 있던 항목은 metrics 만 갱신한다."""
    raise NotImplementedError
