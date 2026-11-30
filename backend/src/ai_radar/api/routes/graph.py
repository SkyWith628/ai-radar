"""지식그래프 API: /graph, /entities/* (계약은 schemas.py 의 지식그래프 절)."""

import asyncio
import logging
from collections import defaultdict
from datetime import UTC, datetime
from typing import Annotated, cast

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import delete, literal, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar import graph_query
from ai_radar.api.deps import EmbedderDep, SessionDep
from ai_radar.api.queries import to_link
from ai_radar.db.models import Enrichment, Entity, EntityAlias, EntityMention, Item
from ai_radar.pipeline.graph import item_identity, norm_name, refresh_entities, surface_forms
from ai_radar.schemas import (
    EntityDetailOut,
    EntityKind,
    EntityOut,
    GraphOut,
    MergeIn,
    MergeSuggestionOut,
    NeighborOut,
    SplitAliasIn,
)
from ai_radar.topics import TopicId

router = APIRouter()
log = logging.getLogger("ai_radar.api.graph")

MERGE_SIMILARITY = 0.92
SUGGEST_K = 5  # 노드마다 가까운 이웃 몇 개까지 후보로 볼지
ITEMS_LIMIT = 30


async def _entity_out(session: AsyncSession, ent: Entity) -> EntityOut:
    return (await _entity_outs(session, [ent]))[ent.id]


async def _entity_outs(session: AsyncSession, ents: list[Entity]) -> dict[int, EntityOut]:
    ids = [e.id for e in ents]
    aliases: dict[int, list[str]] = defaultdict(list)
    if ids:
        rows = await session.execute(
            select(EntityAlias.entity_id, EntityAlias.alias_norm)
            .where(EntityAlias.entity_id.in_(ids))
            .order_by(EntityAlias.alias_norm)
        )
        for eid, a in rows:
            aliases[eid].append(a)
    return {
        e.id: EntityOut(
            id=e.id,
            name=e.name,
            kind=cast(EntityKind, e.kind),
            entity_key=e.entity_key,
            aliases=aliases[e.id],
            first_seen=e.first_seen,
            last_seen=e.last_seen,
            mention_count=e.mention_count,
        )
        for e in ents
    }


async def _get(session: AsyncSession, entity_id: int) -> Entity:
    ent = await session.get(Entity, entity_id, populate_existing=True)
    if ent is None:
        raise HTTPException(404, f"entity {entity_id} not found")
    return ent


@router.get("/graph", response_model=GraphOut)
async def graph(
    session: SessionDep,
    days: Annotated[int, Query(ge=1, le=90)] = 7,
    topic: TopicId | None = None,
    kind: EntityKind | None = None,
    min_npmi: Annotated[float, Query(ge=-1, le=1)] = 0.1,
    min_count: Annotated[int, Query(ge=1)] = 2,
    limit: Annotated[int, Query(ge=1, le=1000)] = 200,
    center: int | None = None,
) -> GraphOut:
    return await graph_query.build_graph(
        session,
        now=datetime.now(UTC),
        days=days,
        topic=topic,
        kind=kind,
        min_npmi=min_npmi,
        min_count=min_count,
        limit=limit,
        center=center,
    )


# merge-suggestions 를 /entities/{entity_id} 보다 먼저 등록해야 경로가 겹치지 않는다.
@router.get("/entities/merge-suggestions", response_model=list[MergeSuggestionOut])
async def merge_suggestions(
    session: SessionDep, limit: Annotated[int, Query(ge=1, le=200)] = 20
) -> list[MergeSuggestionOut]:
    """이름 임베딩 코사인 유사도 ≥ 0.92 인 쌍. 서로 다른 entity_key 를 가진 쌍은 제외.

    노드마다 가까운 이웃 SUGGEST_K 개만 보는 LATERAL k-NN 이다. name_vector 에 HNSW 인덱스가
    아직 없어 지금은 노드 수 N 에 대해 O(N²) 거리 계산(개인용 규모에서는 충분).
    """
    max_dist = 1.0 - MERGE_SIMILARITY
    rows = await session.execute(
        text(
            """
            SELECT LEAST(a.id, nb.id) AS a_id, GREATEST(a.id, nb.id) AS b_id,
                   MAX(1 - nb.dist) AS sim
            FROM entities a
            CROSS JOIN LATERAL (
                SELECT b.id, b.entity_key, (b.name_vector <=> a.name_vector) AS dist
                FROM entities b
                WHERE b.id <> a.id AND b.name_vector IS NOT NULL
                ORDER BY b.name_vector <=> a.name_vector
                LIMIT :k
            ) nb
            WHERE a.name_vector IS NOT NULL
              AND nb.dist <= :max_dist
              AND NOT (a.entity_key IS NOT NULL AND nb.entity_key IS NOT NULL
                       AND a.entity_key <> nb.entity_key)
            GROUP BY 1, 2
            ORDER BY sim DESC, a_id, b_id
            LIMIT :limit
            """
        ),
        {"k": SUGGEST_K, "max_dist": max_dist, "limit": limit},
    )
    pairs = [(int(a), int(b), float(s)) for a, b, s in rows]
    ids = {i for a, b, _ in pairs for i in (a, b)}
    ents = (await session.scalars(select(Entity).where(Entity.id.in_(ids)))).all() if ids else []
    outs = await _entity_outs(session, list(ents))
    return [
        MergeSuggestionOut(a=outs[a], b=outs[b], similarity=round(min(s, 1.0), 6))
        for a, b, s in pairs
        if a in outs and b in outs
    ]


@router.get("/entities/{entity_id}", response_model=EntityDetailOut)
async def entity_detail(
    session: SessionDep,
    entity_id: int,
    days: Annotated[int, Query(ge=1, le=365)] = 30,
) -> EntityDetailOut:
    ent = await _get(session, entity_id)
    items = (
        await session.scalars(
            select(Item)
            .join(EntityMention, EntityMention.item_id == Item.id)
            .where(EntityMention.entity_id == entity_id)
            .order_by(EntityMention.seen_at.desc(), Item.id.desc())
            .limit(ITEMS_LIMIT)
        )
    ).all()
    nbrs = await graph_query.neighbors(session, entity_id, now=datetime.now(UTC), days=days)
    return EntityDetailOut(
        entity=await _entity_out(session, ent),
        items=[to_link(i) for i in items],
        neighbors=[NeighborOut(entity=n, weight=e.weight, count=e.count) for n, e in nbrs],
    )


@router.post("/entities/merge", response_model=EntityOut)
async def merge(session: SessionDep, body: MergeIn) -> EntityOut:
    """from 의 별칭(manual 로 표시)·언급을 into 로 옮기고 from 을 지운다."""
    if body.from_id == body.into_id:
        raise HTTPException(400, "cannot merge an entity into itself")
    src = await _get(session, body.from_id)
    dst = await _get(session, body.into_id)
    if src.entity_key and dst.entity_key and src.entity_key != dst.entity_key:
        raise HTTPException(409, "entities have different entity_key")

    key, kind = src.entity_key, src.kind
    await session.execute(
        update(EntityAlias)
        .where(EntityAlias.entity_id == src.id)
        .values(entity_id=dst.id, source="manual")
    )
    await session.execute(
        insert(EntityMention)
        .from_select(
            ["entity_id", "item_id", "cluster_id", "seen_at"],
            select(
                literal(dst.id).label("entity_id"),
                EntityMention.item_id,
                EntityMention.cluster_id,
                EntityMention.seen_at,
            ).where(EntityMention.entity_id == src.id),
        )
        .on_conflict_do_nothing()
    )
    first_seen = min(src.first_seen, dst.first_seen)
    await session.execute(delete(Entity).where(Entity.id == src.id))
    values: dict[str, object] = {"first_seen": first_seen}
    if dst.entity_key is None and key is not None:
        values["entity_key"] = key  # from 을 지운 뒤라 unique 충돌 없음
    if dst.kind == "unknown" and kind != "unknown":
        values["kind"] = kind
    await session.execute(update(Entity).where(Entity.id == dst.id).values(**values))
    await refresh_entities(session, [dst.id])
    await session.commit()
    return await _entity_out(session, await _get(session, dst.id))


@router.post("/entities/{entity_id}/split-alias", response_model=EntityOut)
async def split_alias(
    session: SessionDep, entity_id: int, body: SplitAliasIn, embed: EmbedderDep
) -> EntityOut:
    """별칭 하나를 새 노드(manual)로 떼어 낸다. 그 별칭을 entities 에 가진 항목의 언급이 따라간다
    (그 항목에 원래 노드의 다른 별칭·entity_key 근거가 남아 있으면 원래 노드 언급도 유지)."""
    ent = await _get(session, entity_id)
    alias = norm_name(body.alias)
    row = await session.get(EntityAlias, alias) if alias else None
    if row is None or row.entity_id != ent.id:
        raise HTTPException(404, "alias does not belong to this entity")
    remaining = set(
        (
            await session.scalars(
                select(EntityAlias.alias_norm).where(
                    EntityAlias.entity_id == ent.id, EntityAlias.alias_norm != alias
                )
            )
        ).all()
    )
    if not remaining:
        raise HTTPException(400, "cannot split the last alias")

    if ent.norm_name == alias:  # norm_name 은 고유하고 자기 별칭이어야 한다(불변식)
        await session.execute(
            update(Entity).where(Entity.id == ent.id).values(norm_name=min(remaining))
        )
    surface = " ".join(body.alias.split())[:256]
    new_id = (
        await session.execute(
            insert(Entity)
            .values(name=surface, norm_name=alias, kind="unknown", mention_count=0)
            .returning(Entity.id)
        )
    ).scalar_one()
    await session.execute(
        update(EntityAlias)
        .where(EntityAlias.alias_norm == alias)
        .values(entity_id=new_id, source="manual")
    )

    rows = await session.execute(
        select(Item, Enrichment.entities, EntityMention.cluster_id, EntityMention.seen_at)
        .join(EntityMention, EntityMention.item_id == Item.id)
        .join(Enrichment, Enrichment.item_id == Item.id)
        .where(EntityMention.entity_id == ent.id)
    )
    move: list[dict[str, object]] = []
    drop: list[int] = []
    for item, ents, cluster_id, seen_at in rows:
        norms = {n for n, _ in surface_forms(ents or [])}
        if alias not in norms:
            continue
        move.append(
            {"entity_id": new_id, "item_id": item.id, "cluster_id": cluster_id, "seen_at": seen_at}
        )
        ident = item_identity(item)
        keyed = (
            ent.entity_key is not None
            and ident is not None
            and ident.entity_key == ent.entity_key
            and any(ident.matches(n) for n in norms if n != alias)
        )
        if not (norms & remaining) and not keyed:
            drop.append(item.id)
    if move:
        await session.execute(insert(EntityMention).values(move).on_conflict_do_nothing())
    if drop:
        await session.execute(
            delete(EntityMention).where(
                EntityMention.entity_id == ent.id, EntityMention.item_id.in_(drop)
            )
        )
    await refresh_entities(session, [ent.id, new_id])
    try:
        vectors = await asyncio.to_thread(embed, [surface])
    except Exception:  # 벡터는 합치기 제안용일 뿐: 비워 두면 backfill 이 채운다
        log.exception("name embedding failed for split entity %s", new_id)
        vectors = []
    if vectors:
        await session.execute(
            update(Entity).where(Entity.id == new_id).values(name_vector=vectors[0])
        )
    await session.commit()
    return await _entity_out(session, await _get(session, new_id))
