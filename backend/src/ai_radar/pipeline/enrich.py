"""ENTITIES·CLASSIFY·SCORE 단계: LLM 으로 요약·분류·엔티티·점수를 매긴다. (LLM 담당)"""

from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.db.models import Enrichment, Item
from ai_radar.llm.client import LLMClient


async def enrich_item(session: AsyncSession, item: Item, llm: LLMClient) -> Enrichment | None:
    """item 에 Enrichment 를 만들어 session 에 add 하고 돌려준다(커밋은 호출자).

    같은 body_hash·prompt_version 으로 이미 보강된 항목이면 None.
    """
    raise NotImplementedError
