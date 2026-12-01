"""지식그래프: 이름 정규화·통합 규칙(record_mentions)·NPMI 계산·노드 선택·INDEX 연동."""

import math
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fakes import add_item, fake_embed
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from ai_radar import embedding, graph_query
from ai_radar.backfill_graph import backfill
from ai_radar.db.models import Enrichment, Entity, EntityAlias, EntityMention, Item
from ai_radar.graph_query import EntityMeta, build_window, cooccurrence, keep, npmi, select_nodes
from ai_radar.pipeline import graph
from ai_radar.pipeline.graph import norm_name, record_mentions
from ai_radar.pipeline.orchestrator import CycleReport, _index
from ai_radar.pipeline.stages import Stage

NOW = datetime.now(UTC)


# ---------------------------------------------------------------- norm_name


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("Llama-3", "llama 3"),
        ("LLaMA_3", "llama 3"),
        ("  “Llama 3” ", "llama 3"),
        ("GPT-4o", "GPT4o"),
        ("gpt 4 o", "GPT4o"),
        ("Ｌｌａｍａ ３", "llama 3"),  # 전각(NFKC)
        ("llama.cpp.", "llama.cpp"),
        ("(vLLM)", "vllm"),
        ("https://github.com/ggerganov/llama.cpp", "ggerganov/llama.cpp"),
        ("https://huggingface.co/meta-llama/Llama-3.1-8B", "meta-llama/llama-3.1-8b"),
        ("meta-llama / Llama-3.1-8B", "meta-llama/Llama-3.1-8B"),
        ("Qwen2.5", "qwen 2.5"),
    ],
)
def test_norm_name_equal(a: str, b: str) -> None:
    assert norm_name(a) == norm_name(b)


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("Llama 3", "Llama 3.1"),  # 버전은 지우지 않는다
        ("Llama-3.1", "Llama 31"),
        ("Qwen2.5", "Qwen2"),
        ("a/utils", "b/utils"),  # owner 는 남긴다
        ("C++", "C"),
        ("C#", "C"),
    ],
)
def test_norm_name_different(a: str, b: str) -> None:
    assert norm_name(a) != norm_name(b)


def test_norm_name_examples() -> None:
    assert norm_name("Llama-3.1-8B") == "llama 3.1 8 b"
    assert norm_name("meta-llama/Llama-3") == "meta llama/llama 3"
    assert norm_name("  ...  ") == ""
    assert len(norm_name("x" * 400)) == 256


# ---------------------------------------------------------------- NPMI·window (DB 없음)


def test_npmi_hand_computed() -> None:
    # 사건 3개(가중치 1): E1{a,b} E2{a} E3{b,c}. P(a)=P(b)=2/3, P(c)=1/3, P(ab)=P(bc)=1/3
    rows = [
        (1, 101, None, NOW, "AGENT"),
        (2, 101, None, NOW, "AGENT"),
        (1, 102, None, NOW, "RAG"),
        (2, 103, None, NOW, "RAG"),
        (3, 103, None, NOW, "RAG"),
    ]
    win = build_window(rows, NOW, 7)
    assert win.total_weight == pytest.approx(3.0)
    edges = {(e.source, e.target): e for e in cooccurrence(win)}
    assert set(edges) == {(1, 2), (2, 3)}
    assert edges[(1, 2)].weight == pytest.approx(math.log(0.75) / math.log(3))  # ≈ -0.262
    assert edges[(2, 3)].weight == pytest.approx(math.log(1.5) / math.log(3))  # ≈ 0.369
    assert edges[(1, 2)].count == 1
    assert dict(win.entity_topics[1]) == {"AGENT": 1, "RAG": 1}
    # 임계값: npmi ≥ 0.1 이면 (2,3)만
    assert [(e.source, e.target) for e in keep(edges.values(), 1, 0.1)] == [(2, 3)]


def test_npmi_edge_cases_and_decay() -> None:
    assert npmi(1.0, 1.0, 1.0, 1.0) == 1.0  # 모든 사건에 둘 다
    assert npmi(0.0, 1.0, 1.0, 2.0) == -1.0
    assert -1.0 <= npmi(0.01, 5.0, 5.0, 5.0) <= 1.0
    # 같은 클러스터 = 사건 하나, 가중치는 가장 최근 언급 기준
    rows = [
        (1, 1, 50, NOW - timedelta(days=14), None),
        (2, 2, 50, NOW - timedelta(days=7), None),
        (1, 3, None, NOW - timedelta(days=7), None),
    ]
    win = build_window(rows, NOW, 30)
    assert win.event_weight[50] == pytest.approx(math.exp(-1))
    assert win.event_weight[-3] == pytest.approx(math.exp(-1))
    (edge,) = cooccurrence(win)
    assert edge.count == 1
    # P(ab)=1/2, P(a)=1, P(b)=1/2 → ln(1)/ln2 = 0
    assert edge.weight == pytest.approx(0.0)


def _meta(*specs: tuple[int, str]) -> dict[int, EntityMeta]:
    return {i: EntityMeta(i, f"e{i}", k, None, NOW - timedelta(days=10)) for i, k in specs}


def test_select_nodes_filters_and_center() -> None:
    rows: list[tuple[int, int, int | None, datetime, str | None]] = []
    # 1 은 사건 5개(가장 많음), 2·3 은 3개, 4 는 1개(repo, CV). 4 는 2 와 한 사건을 같이 탄다.
    for i in range(5):
        rows.append((1, 10 + i, None, NOW, "AGENT"))
    for i in range(3):
        rows.append((2, 20 + i, None, NOW, "MODEL"))
        rows.append((3, 30 + i, None, NOW, "MODEL"))
    rows.append((4, 20, None, NOW, "CV"))
    win = build_window(rows, NOW, 7)
    meta = _meta((1, "unknown"), (2, "model"), (3, "model"), (4, "repo"))
    kw: dict[str, Any] = {"min_count": 1, "min_npmi": -1.0}

    assert select_nodes(win, meta, topic=None, kind=None, limit=2, center=None, **kw) == [1, 2]
    assert select_nodes(win, meta, topic="MODEL", kind=None, limit=10, center=None, **kw) == [2, 3]
    assert select_nodes(win, meta, topic=None, kind="repo", limit=10, center=None, **kw) == [4]
    # center=4: 항상 포함, 이웃 2 가 다음, 나머지는 언급순
    assert select_nodes(win, meta, topic=None, kind=None, limit=3, center=4, **kw) == [4, 2, 1]
    # 모르는 center 는 무시
    assert select_nodes(win, meta, topic=None, kind=None, limit=1, center=99, **kw) == [1]


# ---------------------------------------------------------------- record_mentions (DB)


@pytest.fixture(autouse=True)
def _fake_embed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(embedding, "embed", fake_embed)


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


async def entities(s: AsyncSession) -> list[Entity]:
    return list((await s.scalars(select(Entity).order_by(Entity.id))).all())


async def mentions(s: AsyncSession) -> set[tuple[int, int]]:
    rows = await s.execute(select(EntityMention.entity_id, EntityMention.item_id))
    return {(e, i) for e, i in rows}


async def test_alias_reuse_versions_and_idempotency(db_session: AsyncSession) -> None:
    s = db_session
    a = await enriched(s, "post a", ["Llama-3", "OpenAI", "llama 3"])
    b = await enriched(s, "post b", ["LLaMA 3", "Llama 3.1", "", 42])  # type: ignore[list-item]
    added = await record_mentions(s, [a.id, b.id])
    await s.commit()
    ents = {e.norm_name: e for e in await entities(s)}
    assert set(ents) == {"llama 3", "openai", "llama 3.1"}
    assert added == 4  # a: llama3, openai / b: llama3, llama3.1
    assert ents["llama 3"].mention_count == 2
    assert ents["llama 3"].kind == "unknown"
    assert all(e.name_vector is not None for e in ents.values())
    # 표시 이름 = 가장 많이 쓰인 표기(동률이면 먼저 나온 것)
    assert ents["llama 3"].name in {"Llama-3", "LLaMA 3"}

    assert await record_mentions(s, [a.id, b.id]) == 0
    await s.commit()
    assert len(await entities(s)) == 3
    assert await s.scalar(select(func.count()).select_from(EntityAlias)) == 3
    assert len(await mentions(s)) == 4


async def test_entity_key_wins_and_short_alias(db_session: AsyncSession) -> None:
    s = db_session
    # HN 글이 먼저 "llama.cpp" 를 언급 → 키 없는 노드
    hn = await enriched(s, "hn post", ["llama.cpp", "ggerganov/llama.cpp"])
    await record_mentions(s, [hn.id])
    await s.commit()
    before = {e.norm_name: e.id for e in await entities(s)}
    # 레포 항목: 자기 이름 엔티티는 entity_key 노드로(같은 owner/name 노드를 승격)
    repo = await enriched(
        s,
        "ggerganov/llama.cpp",
        ["llama.cpp", "GGML"],
        source="github",
        kind="repo",
        external_id="ggerganov/llama.cpp",
    )
    rel = await enriched(
        s,
        "ggerganov/llama.cpp b1234",
        ["ggerganov/llama.cpp"],
        source="github",
        kind="release",
        external_id="ggerganov/llama.cpp@b1234",
    )
    await record_mentions(s, [repo.id, rel.id])
    await s.commit()
    s.expunge_all()
    keyed = await s.scalar(select(Entity).where(Entity.entity_key == "github:ggerganov/llama.cpp"))
    assert keyed is not None and keyed.kind == "repo"
    assert keyed.id == before["ggerganov/llama.cpp"]  # 승격(새 노드 아님)
    got = await mentions(s)
    assert (keyed.id, repo.id) in got and (keyed.id, rel.id) in got
    assert (keyed.id, hn.id) in got
    # 짧은 이름은 이미 다른 노드의 별칭이라 빼앗지 않는다 → HN 의 "llama.cpp" 노드는 그대로
    assert (before["llama.cpp"], hn.id) in got
    alias_owner = await s.scalar(
        select(EntityAlias.entity_id).where(EntityAlias.alias_norm == "llama.cpp")
    )
    assert alias_owner == before["llama.cpp"]


async def test_hf_model_and_paper_kind(db_session: AsyncSession) -> None:
    s = db_session
    model = await enriched(
        s,
        "Qwen/Qwen2.5-7B",
        ["Qwen2.5-7B", "Alibaba"],
        source="hf",
        kind="model",
        external_id="Qwen/Qwen2.5-7B",
    )
    paper = await enriched(s, "Attention Is All You Need", ["attention is all you need"])
    later = await enriched(s, "blog", ["Qwen2.5 7B"])  # 짧은 별칭으로 같은 노드
    await record_mentions(s, [model.id, paper.id, later.id])
    await s.commit()
    by_norm = {e.norm_name: e for e in await entities(s)}
    m = by_norm["qwen/qwen 2.5 7 b"]
    assert m.entity_key == "hf:Qwen/Qwen2.5-7B" and m.kind == "model"
    assert m.mention_count == 2
    assert by_norm["attention is all you need"].kind == "paper"
    assert by_norm["alibaba"].kind == "unknown"


async def test_reenrichment_removes_stale_mentions_and_tracks_cluster(
    db_session: AsyncSession,
) -> None:
    s = db_session
    item = await enriched(s, "post", ["A", "B"])
    await record_mentions(s, [item.id])
    enr = await s.get(Enrichment, item.id)
    assert enr is not None
    enr.entities = ["B", "C"]
    await s.flush()
    assert await record_mentions(s, [item.id]) == 1
    await s.commit()
    names = {e.id: e.norm_name for e in await entities(s)}
    assert {names[e] for e, _ in await mentions(s)} == {"b", "c"}
    a = next(e for e in await entities(s) if e.norm_name == "a")
    assert a.mention_count == 0


async def test_backfill_is_idempotent(db_session: AsyncSession) -> None:
    s = db_session
    for i in range(5):
        await enriched(s, f"post {i}", ["Shared", f"Only{i}"])
    await add_item(s, "not enriched")
    await s.commit()
    factory = async_sessionmaker(s.bind, expire_on_commit=False)
    first = await backfill(factory, batch=2)
    assert first["items"] == 5 and first["mentions"] == 10
    again = await backfill(factory, days=30, batch=2)
    assert again["mentions"] == 0


async def test_build_graph_from_db(db_session: AsyncSession) -> None:
    s = db_session
    for i in range(3):
        await enriched(s, f"p{i}", ["Alpha", "Beta"], labels=["AGENT"])
    await enriched(s, "p3", ["Alpha", "Gamma"], labels=["RAG"])
    await enriched(s, "old", ["Old"], collected_at=NOW - timedelta(days=20))
    ids = list((await s.scalars(select(Item.id))).all())
    await record_mentions(s, ids)
    await s.commit()
    out = await graph_query.build_graph(s, now=NOW, days=7, min_count=2, min_npmi=-1)
    names = {n.name: n for n in out.nodes}
    assert set(names) == {"Alpha", "Beta", "Gamma"}
    assert out.total_entities == 3
    assert names["Alpha"].mentions == 4 and names["Alpha"].topics == {"AGENT": 3, "RAG": 1}
    assert names["Alpha"].is_new and names["Alpha"].surge is None
    assert [(e.count) for e in out.edges] == [3]  # Alpha–Gamma 는 count 1 < 2


def test_bucket_days_local_dates() -> None:
    now = datetime(2026, 12, 1, 3, 0, tzinfo=UTC)  # KST 12-01 12:00
    kst = 540
    times = [
        datetime(2026, 11, 30, 14, 59, tzinfo=UTC),  # KST 11-30 23:59
        datetime(2026, 11, 30, 15, 0, tzinfo=UTC),  # KST 12-01 00:00
        datetime(2026, 12, 1, 2, 0, tzinfo=UTC),  # KST 12-01 11:00
        datetime(2026, 11, 20, 0, 0, tzinfo=UTC),  # 범위 밖
    ]
    out = graph_query.bucket_days(times, now=now, days=3, tz_offset_min=kst)
    assert [(d.isoformat(), n) for d, n in out] == [
        ("2026-11-29", 0),
        ("2026-11-30", 1),
        ("2026-12-01", 2),
    ]
    # 같은 시각이라도 UTC 로 보면 날짜가 달라진다
    utc = graph_query.bucket_days(times, now=now, days=2, tz_offset_min=0)
    assert [n for _, n in utc] == [2, 1]


async def test_build_graph_window_uses_published_time(db_session: AsyncSession) -> None:
    s = db_session
    old = NOW - timedelta(days=3)
    for i in range(2):
        await enriched(s, f"old{i}", ["Alpha", "Beta"], published_at=old)
    await enriched(s, "new0", ["Alpha", "Gamma"], published_at=NOW - timedelta(hours=1))
    ids = list((await s.scalars(select(Item.id))).all())
    await record_mentions(s, ids)
    await s.commit()

    kw: dict[str, Any] = {"now": NOW, "days": 7, "min_count": 1, "min_npmi": -1}
    whole = await graph_query.build_graph(s, **kw)
    assert {n.name for n in whole.nodes} == {"Alpha", "Beta", "Gamma"}

    # 3일 전 하루만: 방금 수집했어도 올라온 시각으로 자른다
    day = await graph_query.build_graph(
        s, since=old - timedelta(hours=12), until=old + timedelta(hours=12), **kw
    )
    assert {n.name: n.mentions for n in day.nodes} == {"Alpha": 2, "Beta": 2}
    assert day.total_entities == 2 and [e.count for e in day.edges] == [2]

    recent = await graph_query.build_graph(s, since=NOW - timedelta(days=1), **kw)
    assert {n.name for n in recent.nodes} == {"Alpha", "Gamma"}

    rows = await graph_query.timeline(s, now=NOW, days=5, tz_offset_min=0)
    assert len(rows) == 5 and sum(n for _, n in rows) == 3
    assert dict(rows)[old.date()] == 2


# ---------------------------------------------------------------- orchestrator INDEX


class FakeEmitter:
    def __init__(self) -> None:
        self.calls: list[tuple[Stage, str, dict[str, Any]]] = []

    async def __call__(self, stage: Stage, status: str, **kw: Any) -> None:
        self.calls.append((stage, status, kw.get("data") or {}))


async def test_index_commits_when_record_mentions_fails(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    s = db_session
    item = await enriched(s, "post", ["Alpha"], status="enriched")
    await s.commit()

    async def boom(session: AsyncSession, ids: Any) -> int:
        session.add(Entity(name="half", norm_name="half", kind="unknown", mention_count=0))
        await session.flush()  # savepoint 안의 쓰기는 되돌아가야 한다
        raise RuntimeError("graph broke")

    monkeypatch.setattr(graph, "record_mentions", boom)
    ev = FakeEmitter()
    rep = CycleReport(run_id="r")
    await _index(ev, s, [item.id], rep)  # type: ignore[arg-type]

    s.expunge_all()
    assert (await s.get(Item, item.id)).status == "indexed"  # type: ignore[union-attr]
    assert await s.scalar(select(func.count()).select_from(Entity)) == 0
    assert any("graph" in e for e in rep.errors) and rep.indexed == 1
    statuses = [(st, status) for st, status, _ in ev.calls]
    assert statuses == [
        (Stage.INDEX, "start"),
        (Stage.INDEX, "error"),
        (Stage.INDEX, "done"),
    ]
    assert ev.calls[1][2]["fatal"] is False
    assert ev.calls[-1][2]["mentions"] == 0


async def test_index_reports_mentions(db_session: AsyncSession) -> None:
    s = db_session
    item = await enriched(s, "post", ["Alpha", "Beta"], status="enriched")
    await s.commit()
    ev = FakeEmitter()
    rep = CycleReport(run_id="r")
    await _index(ev, s, [item.id], rep)  # type: ignore[arg-type]
    assert ev.calls[-1][2]["mentions"] == 2 and not rep.errors


async def test_index_retries_items_missing_mentions(db_session: AsyncSession) -> None:
    """지난 사이클에 그래프 기록이 빠진(보강됐는데 언급 없는) 항목을 다음 INDEX 가 채운다."""
    s = db_session
    missed = await enriched(s, "missed earlier", ["vLLM", "PagedAttention"])
    await s.commit()
    rep = CycleReport(run_id="t")

    async def ev(*a: Any, **k: Any) -> None:
        return None

    await _index(ev, s, [], rep)  # type: ignore[arg-type]
    got = await mentions(s)
    assert {item for _, item in got} == {missed.id}
