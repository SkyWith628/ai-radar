"""DEDUPE 단계: 같은 사건을 다룬 항목을 한 Cluster 로 묶는다.

1) 정확 일치: canonical_url 또는 title_hash 가 같은 기존 항목이 있으면 그 클러스터.
2) 근접 일치: 제목+요약 임베딩(fastembed, 배치)을 저장하고, 최근 72시간 항목 중
   코사인 최근접 이웃의 유사도가 NEAR_DUP_THRESHOLD 이상이면 그 클러스터.
3) 아니면 새 Cluster.

항목을 하나씩 순서대로 처리하고 flush 해서, 같은 배치 안의 중복끼리도 묶인다.
커밋은 호출자가 한다.
"""

import asyncio
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar import embedding
from ai_radar.config import settings
from ai_radar.db.models import Cluster, Embedding, Item

# 유사도(1 - 코사인 거리) 기준. paraphrase-multilingual-MiniLM-L12-v2 에서 같은 사건을 다른
# 말로 쓴 제목+요약은 대개 0.85 이상, 주제만 같은 별개 AI 뉴스는 0.55~0.75 에 몰린다(모든 항목이
# "AI" 라 바닥 유사도가 높다). 레이더에서는 잘못 합쳐 기사를 숨기는 쪽이 카드가 하나 더 뜨는 쪽보다
# 나쁘므로 보수적으로 0.82 를 쓴다. 실제 데이터로 오병합/미병합 사례를 보고 조정한다.
NEAR_DUP_THRESHOLD = 0.82
WINDOW = timedelta(hours=72)
EMBED_BATCH = 64
SUMMARY_CHARS = 600  # 임베딩 입력에 넣는 요약 길이(MiniLM 은 128 토큰 정도만 본다)

Method = Literal["exact", "near", "new"]


@dataclass(frozen=True)
class Assignment:
    item_id: int
    cluster_id: int
    method: Method
    similarity: float | None = None
    matched_item_id: int | None = None


OnAssign = Callable[[Assignment], Awaitable[None]]


def embed_text(item: Item) -> str:
    summary = (item.raw_summary or "").strip()[:SUMMARY_CHARS]
    return f"{item.title}\n{summary}" if summary else item.title


async def embed_items(session: AsyncSession, items: Sequence[Item]) -> dict[int, list[float]]:
    """임베딩이 없는 항목만 배치로 만들어 저장하고, 전부의 벡터를 돌려준다."""
    ids = [i.id for i in items]
    existing = await session.execute(
        select(Embedding.item_id, Embedding.vector).where(Embedding.item_id.in_(ids))
    )
    vectors: dict[int, list[float]] = {iid: list(vec) for iid, vec in existing.all()}
    missing = [i for i in items if i.id not in vectors]
    for start in range(0, len(missing), EMBED_BATCH):
        batch = missing[start : start + EMBED_BATCH]
        vecs = await asyncio.to_thread(embedding.embed, [embed_text(i) for i in batch])
        for item, vec in zip(batch, vecs, strict=True):
            vectors[item.id] = vec
            session.add(Embedding(item_id=item.id, vector=vec, model=settings.embed_model))
    await session.flush()
    return vectors


async def _exact_match(session: AsyncSession, item: Item, since: datetime) -> Item | None:
    # URL 이 같으면 기간과 무관하게 같은 것. 제목만 같으면("v1.0 released" 등) 최근 것만 묶는다.
    stmt = (
        select(Item)
        .where(
            Item.id != item.id,
            Item.cluster_id.is_not(None),
            or_(
                Item.canonical_url == item.canonical_url,
                and_(Item.title_hash == item.title_hash, Item.collected_at >= since),
            ),
        )
        .order_by(Item.collected_at.desc(), Item.id.desc())
        .limit(1)
    )
    return (await session.scalars(stmt)).first()


async def _nearest(
    session: AsyncSession, item: Item, vector: list[float], since: datetime
) -> tuple[Item, float] | None:
    distance = Embedding.vector.cosine_distance(vector).label("distance")
    stmt = (
        select(Item, distance)
        .join(Embedding, Embedding.item_id == Item.id)
        .where(Item.id != item.id, Item.cluster_id.is_not(None), Item.collected_at >= since)
        .order_by(distance)
        .limit(1)
    )
    row = (await session.execute(stmt)).first()
    if row is None:
        return None
    return row[0], 1.0 - float(row[1])


async def cluster_items(
    session: AsyncSession,
    items: Sequence[Item],
    *,
    threshold: float = NEAR_DUP_THRESHOLD,
    on_assign: OnAssign | None = None,
    now: datetime | None = None,
) -> list[Assignment]:
    """cluster_id 가 없는 항목을 클러스터에 넣는다. 이미 있는 항목은 건너뛴다."""
    pending = sorted((i for i in items if i.cluster_id is None), key=lambda i: i.id)
    if not pending:
        return []
    vectors = await embed_items(session, pending)
    since = (now or datetime.now(UTC)) - WINDOW
    out: list[Assignment] = []
    for item in pending:
        exact = await _exact_match(session, item, since)
        if exact is not None and exact.cluster_id is not None:
            result = Assignment(item.id, exact.cluster_id, "exact", 1.0, exact.id)
        else:
            near = await _nearest(session, item, vectors[item.id], since)
            if near is not None and near[1] >= threshold and near[0].cluster_id is not None:
                result = Assignment(item.id, near[0].cluster_id, "near", near[1], near[0].id)
            else:
                cluster = Cluster(title=item.title)
                session.add(cluster)
                await session.flush()
                sim = near[1] if near is not None else None
                result = Assignment(item.id, cluster.id, "new", sim)
        item.cluster_id = result.cluster_id
        await session.flush()
        out.append(result)
        if on_assign is not None:
            await on_assign(result)
    return out
