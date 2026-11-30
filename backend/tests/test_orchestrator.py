"""run_cycle 전체: 가짜 수집기·upsert·enrich, respx HTTP, 가짜 임베딩으로 테스트 DB 위에서 돈다."""

import asyncio
from collections import defaultdict
from datetime import UTC, datetime, timedelta

import pytest
import respx
from fakes import fake_embed
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from ai_radar import embedding
from ai_radar import worker as worker_mod
from ai_radar.db.models import Cluster, Enrichment, Item, PipelineEvent
from ai_radar.llm.client import LLMClient
from ai_radar.pipeline import enrich, ingest
from ai_radar.pipeline.collectors.base import RawItem
from ai_radar.pipeline.extract import make_client
from ai_radar.pipeline.normalize import canonical_url, title_hash
from ai_radar.pipeline.orchestrator import CycleReport, cleanup_events, run_cycle
from ai_radar.pipeline.stages import STAGES, Stage
from ai_radar.topics import SourceId

HTML = "<html><body><article>" + "<p>The GPT9 launch post explains the model.</p>" * 20
HTML += "</article></body></html>"


class FakeCollector:
    def __init__(self, name: SourceId, items: list[RawItem] | Exception) -> None:
        self.name: SourceId = name
        self._items = items

    async def collect(self) -> list[RawItem]:
        if isinstance(self._items, Exception):
            raise self._items
        return self._items


def raw(source: SourceId, ext: str, kind: str, url: str, title: str, **kw: object) -> RawItem:
    return RawItem.model_validate(
        {"source": source, "external_id": ext, "kind": kind, "url": url, "title": title, **kw}
    )


async def fake_upsert(session: AsyncSession, items: list[RawItem]) -> list[int]:
    ids: list[int] = []
    for r in items:
        found = await session.scalar(
            select(Item).where(Item.source == r.source, Item.external_id == r.external_id)
        )
        if found is not None:
            found.metrics = dict(r.metrics)
            continue
        item = Item(
            source=r.source,
            external_id=r.external_id,
            kind=r.kind,
            url=r.url,
            canonical_url=canonical_url(r.url),
            title=r.title,
            title_hash=title_hash(r.title),
            raw_summary=r.summary,
            metrics=dict(r.metrics),
        )
        session.add(item)
        await session.flush()
        ids.append(item.id)
    return ids


async def fake_enrich(session: AsyncSession, item: Item, llm: LLMClient) -> Enrichment | None:
    if "poison" in item.title.lower():
        raise RuntimeError("model said no")
    enr = Enrichment(
        item_id=item.id,
        summary_ko=["요약"],
        labels=["llm"],
        entities=["GPT9"],
        novelty=0.5,
        substance=0.5,
        relevance=0.5,
        score=0.3 if item.kind == "post" else 0.8,
        model="fake",
        prompt_version="t1",
    )
    session.add(enr)
    return enr


@pytest.fixture
def factory(db_session: AsyncSession) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(db_session.bind, expire_on_commit=False)


@pytest.fixture(autouse=True)
def _fakes(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(embedding, "embed", fake_embed)
    monkeypatch.setattr(ingest, "upsert_raw_items", fake_upsert)
    monkeypatch.setattr(enrich, "enrich_item", fake_enrich)


def collectors() -> list[FakeCollector]:
    return [
        FakeCollector(
            "hn",
            [
                raw(
                    "hn",
                    "1",
                    "post",
                    "https://blog.example.com/gpt9",
                    "GPT9 launch post",
                    metrics={"points": 500},
                ),
                raw("hn", "2", "post", "https://down.example.com/x", "Robot startup raises"),
                raw("hn", "3", "post", "https://blog.example.com/poison", "Poison pill article"),
            ],
        ),
        FakeCollector(
            "arxiv",
            [
                raw(
                    "arxiv",
                    "2611.00001",
                    "paper",
                    "https://arxiv.org/abs/2611.00001v2",
                    "GPT9 technical report",
                    summary="GPT9 architecture details",
                ),
            ],
        ),
        FakeCollector("github", RuntimeError("trending page changed")),
    ]


def mock_http() -> None:
    respx.get("https://blog.example.com/gpt9").respond(
        200, html=HTML, headers={"content-type": "text/html"}
    )
    respx.get("https://down.example.com/x").respond(502)
    respx.get("https://blog.example.com/poison").respond(
        200, html=HTML, headers={"content-type": "text/html"}
    )


async def events(session: AsyncSession, run_id: str) -> list[PipelineEvent]:
    return list(
        (
            await session.scalars(
                select(PipelineEvent)
                .where(PipelineEvent.run_id == run_id)
                .order_by(PipelineEvent.id)
            )
        ).all()
    )


def by_stage(evs: list[PipelineEvent]) -> dict[str, list[PipelineEvent]]:
    out: dict[str, list[PipelineEvent]] = defaultdict(list)
    for e in evs:
        out[e.stage].append(e)
    return out


@respx.mock
async def test_full_cycle_with_llm(
    db_session: AsyncSession, factory: async_sessionmaker[AsyncSession]
) -> None:
    mock_http()
    async with make_client() as client:
        rep = await run_cycle(
            "run-a",
            session_factory=factory,
            collectors=collectors(),
            http_client=client,
            llm=object(),  # type: ignore[arg-type]
            llm_enabled=True,
        )

    assert rep.collected == 4 and rep.new_items == 4
    assert rep.clustered == 4 and rep.extracted == 4
    assert rep.enriched == 3  # poison 실패
    assert any("github" in e for e in rep.errors)
    assert any("ENRICH" in e for e in rep.errors)

    evs = await events(db_session, "run-a")
    grouped = by_stage(evs)
    # 모든 단계가 start 로 시작해 done 으로 끝나고, 단계 순서가 지켜진다
    for st in STAGES:
        seq = [e.status for e in grouped[st.value]]
        assert seq[0] == "start" and seq[-1] == "done", (st, seq)
    first = [min(e.id for e in grouped[s.value]) for s in STAGES]
    assert first == sorted(first)

    ingest_err = [e for e in grouped["INGEST"] if e.status == "error"]
    assert ingest_err and ingest_err[0].data == {"collector": "github", "fatal": False}
    # 항목 단위 진행 이벤트에는 item_id 가 있다
    for st in (Stage.DEDUPE, Stage.EXTRACT, Stage.ENTITIES, Stage.CLASSIFY, Stage.SCORE):
        prog = [e for e in grouped[st.value] if e.status == "progress"]
        assert prog and all(e.item_id is not None for e in prog), st
    assert len([e for e in grouped["DEDUPE"] if e.status == "progress"]) == 4
    assert grouped["ENTITIES"][-1].data["failed"] == 1

    db_session.expire_all()
    items = {i.external_id: i for i in (await db_session.scalars(select(Item))).all()}
    gpt_post, robot, poison, paper = items["1"], items["2"], items["3"], items["2611.00001"]
    # 근접 중복: GPT9 글과 논문이 한 묶음
    assert gpt_post.cluster_id == paper.cluster_id
    assert robot.cluster_id != gpt_post.cluster_id
    assert gpt_post.body and "launch post explains" in gpt_post.body
    assert robot.body == "Robot startup raises" and robot.error  # 502 → 제목으로 대체
    assert paper.body == "GPT9 architecture details"
    # enrich_item 밖으로 나온 예외는 일시 오류로 세어 다음 사이클에 재시도(상한 있음)
    assert poison.error and poison.error.startswith("enrich-retry[1]")
    assert {i.status for i in (gpt_post, robot, paper, poison)} == {"indexed"}

    cluster = await db_session.get(Cluster, paper.cluster_id)
    assert cluster is not None
    assert cluster.lead_item_id == paper.id  # 점수 0.8 > 0.3
    assert cluster.score == pytest.approx(0.8)


@respx.mock
async def test_cycle_without_llm_and_rerun_is_idempotent(
    db_session: AsyncSession, factory: async_sessionmaker[AsyncSession]
) -> None:
    mock_http()
    async with make_client() as client:
        rep = await run_cycle(
            "run-b",
            session_factory=factory,
            collectors=collectors(),
            http_client=client,
            llm_enabled=False,
        )
        assert rep.enriched == 0 and rep.indexed == 4
        grouped = by_stage(await events(db_session, "run-b"))
        for st in (Stage.ENTITIES, Stage.CLASSIFY, Stage.SCORE):
            seq = grouped[st.value]
            assert [e.status for e in seq] == ["start", "done"]
            assert seq[-1].data["llm_enabled"] is False
            assert seq[-1].message and "LLM" in seq[-1].message
        assert await db_session.scalar(select(Enrichment.item_id)) is None

        rep2 = await run_cycle(
            "run-c",
            session_factory=factory,
            collectors=collectors(),
            http_client=client,
            llm_enabled=False,
        )
    assert rep2.new_items == 0 and rep2.clustered == 0 and rep2.extracted == 0
    grouped2 = by_stage(await events(db_session, "run-c"))
    assert [e.status for e in grouped2["INGEST"]][-1] == "done"


async def test_fatal_ingest_error_does_not_crash_cycle(
    db_session: AsyncSession,
    factory: async_sessionmaker[AsyncSession],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def broken(session: AsyncSession, items: list[RawItem]) -> list[int]:
        raise RuntimeError("db exploded")

    monkeypatch.setattr(ingest, "upsert_raw_items", broken)
    async with make_client() as client:
        rep = await run_cycle(
            "run-d",
            session_factory=factory,
            collectors=collectors()[1:2],
            http_client=client,
            llm_enabled=False,
        )
    assert any("upsert" in e for e in rep.errors)
    grouped = by_stage(await events(db_session, "run-d"))
    assert grouped["INGEST"][-1].status == "error"
    assert grouped["INGEST"][-1].data["fatal"] is True
    assert [e.status for e in grouped["INDEX"]] == ["start", "done"]


async def test_cleanup_removes_old_events(db_session: AsyncSession) -> None:
    old = PipelineEvent(
        run_id="old",
        stage="INGEST",
        status="done",
        data={},
        created_at=datetime.now(UTC) - timedelta(days=4),
    )
    fresh = PipelineEvent(run_id="new", stage="INGEST", status="done", data={})
    db_session.add_all([old, fresh])
    await db_session.commit()
    assert await cleanup_events(db_session) == 1
    left = (await db_session.scalars(select(PipelineEvent.run_id))).all()
    assert left == ["new"]


async def test_worker_skips_overlapping_runs_and_survives_crash(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    gate = asyncio.Event()
    calls: list[int] = []

    async def slow_cycle() -> CycleReport:
        calls.append(1)
        if len(calls) == 2:
            raise RuntimeError("boom")
        await gate.wait()
        return CycleReport(run_id="x")

    monkeypatch.setattr(worker_mod, "run_cycle", slow_cycle)
    w = worker_mod.Worker()
    first = asyncio.create_task(w.run_once())
    await asyncio.sleep(0)
    assert await w.run_once() is None  # 겹침 → 건너뜀
    gate.set()
    rep = await first
    assert rep is not None and rep.run_id == "x"
    assert await w.run_once() is None  # 예외는 삼킨다
    assert len(calls) == 2
    await w.stop()
    assert await w.run_once() is None  # 종료 후엔 안 돈다
    assert len(calls) == 2
