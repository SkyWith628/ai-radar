"""DEDUPE·INDEX: 정확 중복·근접 중복 묶기와 대표 항목 선정 (Postgres + pgvector 필요)."""

from datetime import UTC, datetime, timedelta

import pytest
from fakes import add_item, fake_embed
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar import embedding
from ai_radar.db.models import Cluster, Embedding, Enrichment, Item
from ai_radar.pipeline import dedupe
from ai_radar.pipeline.dedupe import cluster_items
from ai_radar.pipeline.index import index_items, pick_lead


@pytest.fixture(autouse=True)
def _no_model(monkeypatch: pytest.MonkeyPatch) -> list[int]:
    calls: list[int] = []

    def emb(texts: list[str]) -> list[list[float]]:
        calls.append(len(texts))
        return fake_embed(texts)

    monkeypatch.setattr(embedding, "embed", emb)
    return calls


async def test_exact_duplicate_by_url_and_title(db_session: AsyncSession) -> None:
    a = await add_item(
        db_session, "Big Lab ships thing", url="https://news.example.com/x?utm_source=hn"
    )
    [first] = await cluster_items(db_session, [a])
    assert first.method == "new"

    # 같은 URL(추적 파라미터만 다름), 다른 소스
    b = await add_item(
        db_session,
        "Totally different headline",
        url="https://www.news.example.com/x/",
        source="reddit",
    )
    # 같은 제목(구두점·대소문자만 다름), 다른 URL
    c = await add_item(db_session, "big lab ships THING!", url="https://blog.example.org/post")
    res = await cluster_items(db_session, [b, c])
    assert [r.method for r in res] == ["exact", "exact"]
    assert {r.cluster_id for r in res} == {first.cluster_id}
    assert await db_session.scalar(select(func.count()).select_from(Cluster)) == 1


async def test_near_duplicate_joins_cluster_and_unrelated_does_not(
    db_session: AsyncSession, _no_model: list[int]
) -> None:
    a = await add_item(db_session, "OpenAI announces GPT9", summary="a new frontier model")
    b = await add_item(db_session, "GPT9 is here: what we know", summary="hands-on")
    c = await add_item(db_session, "Robot arm learns to fold laundry")
    d = await add_item(db_session, "Unrelated database release")
    res = {r.item_id: r for r in await cluster_items(db_session, [a, b, c, d])}

    assert _no_model == [4]  # 한 번의 배치 호출
    assert res[a.id].method == "new"
    assert res[b.id].method == "near"
    assert res[b.id].cluster_id == res[a.id].cluster_id
    assert res[b.id].similarity is not None and res[b.id].similarity >= dedupe.NEAR_DUP_THRESHOLD
    assert res[c.id].method == "new" and res[d.id].method == "new"
    assert len({r.cluster_id for r in res.values()}) == 3
    assert await db_session.scalar(select(func.count()).select_from(Embedding)) == 4


async def test_near_duplicate_ignores_items_older_than_window(db_session: AsyncSession) -> None:
    old = await add_item(
        db_session, "Llama7 weights leaked", collected_at=datetime.now(UTC) - timedelta(hours=100)
    )
    await cluster_items(db_session, [old])
    new = await add_item(db_session, "Meta confirms Llama7 release")
    [r] = await cluster_items(db_session, [new])
    assert r.method == "new"
    assert r.cluster_id != old.cluster_id


async def test_already_clustered_items_are_skipped(db_session: AsyncSession) -> None:
    a = await add_item(db_session, "Diffusion model beats GANs")
    await cluster_items(db_session, [a])
    assert await cluster_items(db_session, [a]) == []


def _enr(item: Item, score: float) -> Enrichment:
    return Enrichment(
        item_id=item.id,
        summary_ko=["요약"],
        labels=["llm"],
        entities=[],
        novelty=0.5,
        substance=0.5,
        relevance=0.5,
        score=score,
        model="fake",
        prompt_version="t1",
    )


async def test_index_picks_highest_score_then_metrics(db_session: AsyncSession) -> None:
    a = await add_item(db_session, "AgentKit v1", metrics={"stars": 10})
    b = await add_item(db_session, "AgentKit launches", metrics={"points": 900, "comments": 300})
    c = await add_item(db_session, "AgentKit deep dive")
    await cluster_items(db_session, [a, b, c])
    assert a.cluster_id == b.cluster_id == c.cluster_id

    # 보강 전: 수치가 큰 항목
    await index_items(db_session, [a.id, b.id, c.id])
    cluster = await db_session.get(Cluster, a.cluster_id)
    assert cluster is not None
    assert cluster.lead_item_id == b.id
    assert cluster.title == "AgentKit launches"
    assert cluster.score == 0.0
    assert {a.status, b.status, c.status} == {"indexed"}

    # 보강 후: 점수가 가장 높은 항목
    c_id, cid = c.id, a.cluster_id
    db_session.add_all([_enr(a, 0.4), _enr(c, 0.9)])
    await db_session.flush()
    db_session.expire_all()
    await index_items(db_session, [c_id])
    cluster = await db_session.get(Cluster, cid)
    assert cluster is not None
    assert cluster.lead_item_id == c_id
    assert cluster.score == pytest.approx(0.9)


def test_pick_lead_empty() -> None:
    assert pick_lead([]) is None
