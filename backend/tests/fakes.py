"""파이프라인 테스트용 가짜 임베딩·항목 생성기(모델 다운로드·네트워크 없음)."""

import hashlib
import math
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.config import settings
from ai_radar.db.models import Item
from ai_radar.pipeline.normalize import canonical_url, title_hash

# 같은 키워드를 가진 텍스트는 거의 같은 벡터가 된다(근접 중복 흉내).
TOPICS = ["gpt9", "llama7", "diffusion", "robot", "agentkit"]


def _idx(token: str) -> int:
    return int(hashlib.sha1(token.encode()).hexdigest(), 16) % settings.embed_dim


def fake_embed(texts: list[str]) -> list[list[float]]:
    out: list[list[float]] = []
    for text in texts:
        low = text.lower()
        vec = [0.0] * settings.embed_dim
        hit = [t for t in TOPICS if t in low]
        for t in hit:
            vec[_idx("topic:" + t)] += 1.0
        # 텍스트 고유의 작은 잡음: 주제가 같으면 유사도 ≈ 0.99, 없으면 서로 거의 직교
        vec[_idx("text:" + low)] += 0.1 if hit else 1.0
        norm = math.sqrt(sum(v * v for v in vec))
        out.append([v / norm for v in vec])
    return out


async def add_item(
    session: AsyncSession,
    title: str,
    *,
    url: str | None = None,
    source: str = "hn",
    kind: str = "paper",
    summary: str | None = None,
    metrics: dict[str, Any] | None = None,
    collected_at: datetime | None = None,
    **kw: Any,
) -> Item:
    url = url or f"https://example.com/{hashlib.sha1(title.encode()).hexdigest()[:10]}"
    item = Item(
        source=source,
        external_id=kw.pop("external_id", url),
        kind=kind,
        url=url,
        canonical_url=canonical_url(url),
        title=title,
        title_hash=title_hash(title),
        raw_summary=summary,
        metrics=metrics or {},
        collected_at=collected_at or datetime.now(UTC),
        status=kw.pop("status", "collected"),
        **kw,
    )
    session.add(item)
    await session.flush()
    return item
