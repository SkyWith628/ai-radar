"""/graph, /entities/* 라우트: 응답 계약·필터·center·merge/split 불변식과 오류 코드."""

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fakes import add_item, fake_embed
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar import embedding
from ai_radar.api.deps import get_embedder
from ai_radar.api.main import app
from ai_radar.db.models import Enrichment, Entity, EntityAlias, EntityMention, Item, MetricSnapshot
from ai_radar.pipeline.graph import record_mentions
from ai_radar.schemas import EntityDetailOut, EntityOut, GraphOut, MergeSuggestionOut

NOW = datetime.now(UTC)


@pytest.fixture(autouse=True)
def _fake_embed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(embedding, "embed", fake_embed)
    app.dependency_overrides[get_embedder] = lambda: fake_embed


async def enriched(
    s: AsyncSession, title: str, entities: list[str], labels: list[str] | None = None, **kw: Any
) -> Item:
    item = await add_item(s, title, **kw)
    s.add(
        Enrichment(
            item_id=item.id,
            summary_ko=["요약"],
            labels=labels or ["MODEL"],
            entities=entities,
            novelty=0.5,
            substance=0.5,
            relevance=0.5,
            score=0.5,
            model="m",
            prompt_version="v1",
        )
    )
    await s.flush()
    return item


async def index_all(s: AsyncSession) -> None:
    await record_mentions(s, list((await s.scalars(select(Item.id))).all()))
    await s.commit()


async def eid(s: AsyncSession, norm: str) -> int:
    found = await s.scalar(select(Entity.id).where(Entity.norm_name == norm))
    assert found is not None, norm
    return found


async def seed_graph(s: AsyncSession) -> None:
    for i in range(3):
        await enriched(s, f"agent {i}", ["LangGraph", "MCP"], labels=["AGENT"])
    await enriched(s, "agent x", ["LangGraph", "OpenAI"], labels=["AGENT"])
    for i in range(2):
        await enriched(s, f"model {i}", ["OpenAI", "GPT-5"], labels=["MODEL"])
    await enriched(
        s,
        "acme/vllm",
        ["vllm", "OpenAI"],
        labels=["SERVE"],
        source="github",
        kind="repo",
        external_id="acme/vllm",
    )
    await enriched(s, "old", ["Ancient", "MCP"], collected_at=NOW - timedelta(days=30))
    await index_all(s)


async def test_graph_contract_and_filters(client: AsyncClient, db_session: AsyncSession) -> None:
    s = db_session
    await seed_graph(s)
    s.add_all(
        [
            MetricSnapshot(
                entity_key="github:acme/vllm",
                name="acme/vllm",
                kind="repo",
                metric="stars",
                value=v,
                captured_at=NOW - timedelta(hours=h),
            )
            for v, h in ((100, 30), (160, 1))
        ]
    )
    await s.commit()

    r = await client.get("/api/graph", params={"min_count": 1, "min_npmi": -1})
    assert r.status_code == 200
    g = GraphOut.model_validate(r.json())
    names = {n.name: n for n in g.nodes}
    assert "Ancient" not in names and g.total_entities == 5
    assert names["OpenAI"].mentions == 4
    assert names["OpenAI"].topics == {"AGENT": 1, "MODEL": 2, "SERVE": 1}
    assert names["vllm"].kind == "repo" and names["vllm"].surge == 60
    assert names["MCP"].surge is None and not names["MCP"].is_new  # 30일 전 첫 언급
    assert names["LangGraph"].is_new
    ids = {n.id for n in g.nodes}
    assert all(e.source in ids and e.target in ids and e.source < e.target for e in g.edges)

    # 기본 임계값(count ≥ 2, npmi ≥ 0.1): LangGraph–MCP(3), OpenAI–GPT-5(2) 만
    g2 = GraphOut.model_validate((await client.get("/api/graph")).json())
    by_id = {n.id: n.name for n in g2.nodes}
    pairs = {frozenset((by_id[e.source], by_id[e.target])) for e in g2.edges}
    assert pairs == {frozenset({"LangGraph", "MCP"}), frozenset({"OpenAI", "GPT-5"})}
    assert all(e.count >= 2 and e.weight >= 0.1 for e in g2.edges)

    g3 = GraphOut.model_validate((await client.get("/api/graph?topic=MODEL")).json())
    assert {n.name for n in g3.nodes} == {"OpenAI", "GPT-5"}
    g4 = GraphOut.model_validate((await client.get("/api/graph?kind=repo")).json())
    assert [n.name for n in g4.nodes] == ["vllm"] and g4.edges == []
    g5 = GraphOut.model_validate((await client.get("/api/graph?limit=2")).json())
    assert [n.name for n in g5.nodes] == ["OpenAI", "LangGraph"]

    # center: 언급이 적어도 항상 들어오고 이웃이 우선
    gpt = await eid(s, "gpt 5")
    g6 = GraphOut.model_validate(
        (await client.get("/api/graph", params={"limit": 2, "center": gpt})).json()
    )
    assert [n.name for n in g6.nodes] == ["GPT-5", "OpenAI"]
    assert (await client.get("/api/graph?days=0")).status_code == 422
    assert (await client.get("/api/graph?topic=NOPE")).status_code == 422


async def test_entity_detail(client: AsyncClient, db_session: AsyncSession) -> None:
    s = db_session
    await seed_graph(s)
    oid = await eid(s, "openai")
    r = await client.get(f"/api/entities/{oid}")
    assert r.status_code == 200
    d = EntityDetailOut.model_validate(r.json())
    assert d.entity.name == "OpenAI" and d.entity.aliases == ["openai"]
    assert d.entity.mention_count == 4 and len(d.items) == 4
    item_ids = [i.item_id for i in d.items]
    assert item_ids == sorted(item_ids, reverse=True)  # 같은 시각이면 id 역순
    nbr = {n.entity.name: n for n in d.neighbors}
    assert set(nbr) == {"LangGraph", "GPT-5", "vllm"}
    assert nbr["GPT-5"].count == 2
    ws = [n.weight for n in d.neighbors]
    assert ws == sorted(ws, reverse=True)
    assert (await client.get("/api/entities/99999")).status_code == 404


async def test_merge_suggestions(client: AsyncClient, db_session: AsyncSession) -> None:
    s = db_session
    # fake_embed: 같은 키워드(gpt9) 를 가진 이름은 거의 같은 벡터
    await enriched(s, "a", ["GPT9", "GPT9 model"])
    await enriched(s, "b", ["robot"])
    await enriched(s, "x/gpt9", ["x/gpt9"], source="github", kind="repo", external_id="x/gpt9")
    await enriched(s, "y/gpt9", ["y/gpt9"], source="github", kind="repo", external_id="y/gpt9")
    await index_all(s)
    r = await client.get("/api/entities/merge-suggestions")
    assert r.status_code == 200
    sug = [MergeSuggestionOut.model_validate(x) for x in r.json()]
    pairs = {frozenset((x.a.name, x.b.name)) for x in sug}
    assert frozenset({"GPT9", "GPT9 model"}) in pairs
    assert frozenset({"x/gpt9", "y/gpt9"}) not in pairs  # 서로 다른 entity_key
    assert all(x.similarity >= 0.92 for x in sug)
    assert all("robot" not in (x.a.name, x.b.name) for x in sug)
    for x in sug:
        assert not (x.a.entity_key and x.b.entity_key and x.a.entity_key != x.b.entity_key)


async def test_merge(client: AsyncClient, db_session: AsyncSession) -> None:
    s = db_session
    i1 = await enriched(s, "a", ["GPT-5", "OpenAI"])
    await enriched(s, "b", ["GPT5", "OpenAI"])  # 같은 norm("gpt 5")
    await enriched(s, "c", ["ChatGPT 5", "GPT-5"])
    await enriched(s, "r1", ["a/r"], source="github", kind="repo", external_id="a/r")
    await enriched(s, "r2", ["b/r"], source="github", kind="repo", external_id="b/r")
    await index_all(s)
    gpt, chat = await eid(s, "gpt 5"), await eid(s, "chatgpt 5")

    assert (
        await client.post("/api/entities/merge", json={"from_id": gpt, "into_id": gpt})
    ).status_code == 400
    assert (
        await client.post("/api/entities/merge", json={"from_id": gpt, "into_id": 999})
    ).status_code == 404
    ra, rb = await eid(s, "a/r"), await eid(s, "b/r")
    assert (
        await client.post("/api/entities/merge", json={"from_id": ra, "into_id": rb})
    ).status_code == 409

    r = await client.post("/api/entities/merge", json={"from_id": chat, "into_id": gpt})
    assert r.status_code == 200
    out = EntityOut.model_validate(r.json())
    assert out.id == gpt and sorted(out.aliases) == ["chatgpt 5", "gpt 5"]
    assert out.mention_count == 3  # 항목 c 는 두 이름이 모두 있어 중복 제거
    s.expunge_all()
    assert await s.get(Entity, chat) is None
    alias = await s.get(EntityAlias, "chatgpt 5")
    assert alias is not None and alias.entity_id == gpt and alias.source == "manual"
    n = await s.scalar(
        select(func.count()).select_from(EntityMention).where(EntityMention.entity_id == gpt)
    )
    assert n == 3
    # 다시 수집해도 사람이 내린 결정(별칭)이 유지된다
    await record_mentions(s, [i1.id])
    await s.commit()
    assert await s.scalar(select(func.count()).select_from(Entity).where(Entity.id == chat)) == 0

    # 키 있는 노드를 키 없는 노드로 합치면 키가 따라간다
    plain = await eid(s, "openai")
    r = await client.post("/api/entities/merge", json={"from_id": ra, "into_id": plain})
    assert r.status_code == 200 and r.json()["entity_key"] == "github:a/r"
    assert r.json()["kind"] == "repo"


async def test_split_alias(client: AsyncClient, db_session: AsyncSession) -> None:
    s = db_session
    a = await enriched(s, "a", ["GPT-5"])
    b = await enriched(s, "b", ["ChatGPT"])
    c = await enriched(s, "c", ["ChatGPT", "GPT-5"])
    await index_all(s)
    gpt, chat = await eid(s, "gpt 5"), await eid(s, "chatgpt")
    assert (
        await client.post("/api/entities/merge", json={"from_id": chat, "into_id": gpt})
    ).status_code == 200

    url = f"/api/entities/{gpt}/split-alias"
    assert (await client.post(url, json={"alias": "nope"})).status_code == 404
    assert (
        await client.post("/api/entities/999/split-alias", json={"alias": "x"})
    ).status_code == 404
    r = await client.post(url, json={"alias": "ChatGPT"})
    assert r.status_code == 200
    new = EntityOut.model_validate(r.json())
    assert new.id != gpt and new.aliases == ["chatgpt"] and new.name == "ChatGPT"
    assert new.mention_count == 2
    s.expunge_all()
    got = {
        (e, i) for e, i in await s.execute(select(EntityMention.entity_id, EntityMention.item_id))
    }
    assert got == {(gpt, a.id), (gpt, c.id), (new.id, b.id), (new.id, c.id)}
    old = await s.get(Entity, gpt)
    assert old is not None and old.mention_count == 2
    vec = await s.scalar(select(Entity.name_vector).where(Entity.id == new.id))
    assert vec is not None
    alias = await s.get(EntityAlias, "chatgpt")
    assert alias is not None and alias.source == "manual"
    # 마지막 별칭은 뗄 수 없다
    assert (await client.post(url, json={"alias": "GPT-5"})).status_code == 400


async def test_split_alias_that_is_norm_name(client: AsyncClient, db_session: AsyncSession) -> None:
    s = db_session
    await enriched(s, "a", ["Gemini"])
    await enriched(s, "b", ["Bard"])
    await index_all(s)
    gem, bard = await eid(s, "gemini"), await eid(s, "bard")
    await client.post("/api/entities/merge", json={"from_id": bard, "into_id": gem})
    # 노드의 norm_name 인 별칭을 떼면 원래 노드는 남은 별칭으로 norm_name 을 바꾼다
    r = await client.post(f"/api/entities/{gem}/split-alias", json={"alias": "Gemini"})
    assert r.status_code == 200
    s.expunge_all()
    old = await s.get(Entity, gem)
    assert old is not None and old.norm_name == "bard" and old.name == "Bard"
    assert r.json()["aliases"] == ["gemini"]


# ---------------------------------------------------------------- 리뷰 수정 재발 방지


async def test_manual_merge_survives_later_keyed_item(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """사람이 합친 별칭(openai/whisper → Whisper)을 키 있는 레포 항목이 존중해야 한다."""
    s = db_session
    await enriched(s, "post a", ["openai/whisper"])
    await enriched(s, "post b", ["Whisper"])
    await index_all(s)
    src, dst = await eid(s, "openai/whisper"), await eid(s, "whisper")
    r = await client.post("/api/entities/merge", json={"from_id": src, "into_id": dst})
    assert r.status_code == 200
    repo = await enriched(
        s,
        "openai/whisper",
        ["openai/whisper"],
        source="github",
        kind="repo",
        external_id="openai/whisper",
    )
    await record_mentions(s, [repo.id])
    await s.commit()
    s.expunge_all()
    keyed = await s.scalar(select(Entity).where(Entity.entity_key == "github:openai/whisper"))
    assert keyed is not None and keyed.id == dst  # 새 노드로 갈라지지 않고 합친 노드가 승격
    assert await s.scalar(select(func.count()).select_from(Entity)) == 1


async def test_split_rejects_key_own_name_and_name_clash(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    s = db_session
    repo = await enriched(
        s,
        "huggingface/transformers",
        ["huggingface/transformers", "HF Transformers"],
        source="github",
        kind="repo",
        external_id="huggingface/transformers",
    )
    await record_mentions(s, [repo.id])
    await s.commit()
    keyed = await s.scalar(select(Entity.id).where(Entity.entity_key.is_not(None)))
    assert keyed is not None
    r = await client.post(f"/api/entities/{keyed}/split-alias", json={"alias": "transformers"})
    assert r.status_code == 400  # 규칙 1 때문에 떼어도 다시 붙는 이름


async def test_merge_suggestions_skip_version_pairs(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    from ai_radar.api.routes import graph as routes

    assert routes._numbers("Llama 3") != routes._numbers("Llama 3.1")
    assert routes._numbers("GPT-4o") == routes._numbers("gpt4o")
