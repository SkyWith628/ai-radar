import json
from datetime import UTC, datetime, timedelta

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.api.deps import get_embedder, get_llm, get_settings
from ai_radar.api.main import app
from ai_radar.api.routes.events import event_stream
from ai_radar.config import Settings
from ai_radar.db.models import (
    Cluster,
    Embedding,
    Enrichment,
    Feedback,
    Item,
    MetricSnapshot,
    PipelineEvent,
)
from ai_radar.schemas import StageEventOut

NOW = datetime.now(UTC)


def mk_item(i: int, source: str = "github", hours: float = 1, **kw: object) -> Item:
    return Item(
        id=i,
        source=source,
        external_id=kw.pop("external_id", f"ext{i}"),  # type: ignore[arg-type]
        kind="repo",
        url=f"https://x/{i}",
        canonical_url=f"https://x/{i}",
        title=kw.pop("title", f"title {i}"),  # type: ignore[arg-type]
        title_hash=f"h{i}",
        collected_at=NOW - timedelta(hours=hours),
        metrics={"stars": 5},
        status=kw.pop("status", "enriched"),  # type: ignore[arg-type]
        **kw,  # type: ignore[arg-type]
    )


def mk_enr(
    i: int, score: float, labels: list[str] | None = None, summary: str = "요약"
) -> Enrichment:
    return Enrichment(
        item_id=i,
        summary_ko=[summary],
        labels=labels or ["AGENT"],
        entities=["E"],
        novelty=0.5,
        substance=0.5,
        relevance=0.5,
        score=score,
        model="m",
        prompt_version="v1",
    )


async def seed(s: AsyncSession) -> None:
    s.add(Cluster(id=1, title="c", lead_item_id=2))
    await s.flush()
    s.add_all(
        [
            mk_item(1, cluster_id=1),
            mk_item(2, source="hn", cluster_id=1),
            mk_item(3, hours=30, title="Agent kit"),
            mk_item(4, status="collected", title="raw one", hours=0.5),
        ]
    )
    await s.flush()
    s.add_all(
        [
            mk_enr(1, 0.4),
            mk_enr(2, 0.9, ["RAG", "AGENT"]),
            mk_enr(3, 0.75, ["MODEL"], summary="검색 증강"),
        ]
    )
    await s.commit()


async def test_items_cluster_order_filters(client: AsyncClient, db_session: AsyncSession) -> None:
    await seed(db_session)
    r = await client.get("/api/items")
    d = r.json()
    assert d["total"] == 3  # 클러스터(1,2)는 대표 2 하나
    assert [i["id"] for i in d["items"]] == [2, 3, 4]  # 점수순, 미보강은 마지막
    top = d["items"][0]
    assert [link["item_id"] for link in top["links"]] == [1]
    assert top["score"]["overall"] == 0.9 and top["labels"] == ["RAG", "AGENT"]
    raw = d["items"][2]
    assert raw["summary_ko"] == [] and raw["score"] is None

    assert (await client.get("/api/items?topic=AGENT")).json()["total"] == 1
    assert (await client.get("/api/items?source=hn")).json()["total"] == 1
    assert [i["id"] for i in (await client.get("/api/items?q=검색")).json()["items"]] == [3]
    assert [i["id"] for i in (await client.get("/api/items?q=kit")).json()["items"]] == [3]
    assert (await client.get("/api/items?since_hours=24")).json()["total"] == 2
    page = (await client.get("/api/items?limit=1&offset=1")).json()
    assert page["total"] == 3 and [i["id"] for i in page["items"]] == [3]


async def test_item_detail_and_404(client: AsyncClient, db_session: AsyncSession) -> None:
    await seed(db_session)
    r = await client.get("/api/items/1")
    assert r.status_code == 200 and [x["item_id"] for x in r.json()["links"]] == [2]
    assert (await client.get("/api/items/999")).status_code == 404


async def test_surges(client: AsyncClient, db_session: AsyncSession) -> None:
    db_session.add(mk_item(1, external_id="o/r"))
    await db_session.flush()

    def snap(key: str, v: float, h: float) -> MetricSnapshot:
        return MetricSnapshot(
            entity_key=key, name=key, kind="repo", metric="stars", value=v,
            captured_at=NOW - timedelta(hours=h),
        )  # fmt: skip

    db_session.add_all(
        [
            snap("github:o/r", 100, 30), snap("github:o/r", 150, 20), snap("github:o/r", 400, 1),
            snap("hf:a/b", 10, 10), snap("hf:a/b", 70, 1),  # 24h 이전 없음 -> 창 내 가장 오래된 값
            snap("hf:solo", 5, 1),  # 스냅샷 1개: 제외
        ]
    )  # fmt: skip
    await db_session.commit()
    d = (await client.get("/api/surges")).json()
    assert [(s["entity_key"], s["delta"], s["total"]) for s in d] == [
        ("github:o/r", 300, 400),
        ("hf:a/b", 60, 70),
    ]
    assert d[0]["item_id"] == 1 and d[1]["item_id"] is None
    assert len((await client.get("/api/surges?limit=1")).json()) == 1


async def test_trends(client: AsyncClient, db_session: AsyncSession) -> None:
    await seed(db_session)
    d = (await client.get("/api/trends?days=3")).json()
    assert len(d["days"]) == 3 and d["days"][-1] == NOW.date().isoformat()
    assert set(d["series"]) == {"AGENT", "RAG", "MODEL", "SERVE", "CV", "POLICY", "TOOL"}
    assert all(len(v) == 3 for v in d["series"].values())
    assert sum(d["series"]["RAG"]) == 1 and sum(d["series"]["AGENT"]) == 1
    assert sum(d["series"]["MODEL"]) == 1  # 30시간 전 항목도 3일 창 안
    assert sum(sum(v) for v in d["series"].values()) == 3


async def test_sources_and_stats(client: AsyncClient, db_session: AsyncSession) -> None:
    await seed(db_session)
    src = {s["id"]: s for s in (await client.get("/api/sources")).json()}
    assert (
        len(src) == 6
        and src["github"]["items_24h"] == 2
        and src["arxiv"]["last_collected_at"] is None
    )
    app.dependency_overrides[get_settings] = lambda: Settings(
        anthropic_api_key="k", model_bulk="m", collect_interval_min=30
    )
    st = (await client.get("/api/stats")).json()
    assert st == {
        "items_total": 4, "items_24h": 3, "enriched": 3, "pending": 1,
        "failed": 0, "notable_24h": 1, "llm_enabled": True,
        "notable_threshold": 0.7,  # 표본 20건 미만 → 고정 기준선
        "off_topic": 0, "collect_interval_min": 30,
        "model_bulk": "m", "prompt_version": "enrich-v3",
    }  # fmt: skip


async def test_feedback(client: AsyncClient, db_session: AsyncSession) -> None:
    await seed(db_session)
    r = await client.post("/api/feedback", json={"item_id": 1, "kind": "up"})
    assert r.status_code == 204
    assert len((await db_session.scalars(select(Feedback))).all()) == 1
    assert (
        await client.post("/api/feedback", json={"item_id": 99, "kind": "up"})
    ).status_code == 404
    assert (await client.post("/api/feedback", json={"item_id": 1, "kind": "x"})).status_code == 422


class FakeLLM:
    def __init__(self) -> None:
        self.user = ""
        self.model = ""

    async def text(self, *, model: str, system: str, user: str, max_tokens: int = 1500) -> str:
        self.model, self.user = model, user
        return "답변입니다 [2] 그리고 [1]."


def _vec(x: float) -> list[float]:
    v = [0.0] * 384
    v[0], v[1] = x, 1 - x
    return v


async def test_ask(client: AsyncClient, db_session: AsyncSession) -> None:
    await seed(db_session)
    db_session.add_all([Embedding(item_id=i, vector=_vec(i / 10), model="f") for i in (1, 2, 3)])
    await db_session.commit()
    llm = FakeLLM()
    app.dependency_overrides[get_settings] = lambda: Settings(
        anthropic_api_key="k", model_bulk="b", model_report="rep"
    )
    app.dependency_overrides[get_llm] = lambda: llm
    app.dependency_overrides[get_embedder] = lambda: lambda texts: [_vec(0.1) for _ in texts]
    r = await client.post("/api/ask", json={"question": "에이전트 뭐 있어?"})
    assert r.status_code == 200
    d = r.json()
    assert llm.model == "rep" and "<untrusted>" in llm.user and "[1] title 1" in llm.user
    assert [s["item_id"] for s in d["sources"]] == [
        1,
        2,
    ]  # 인용된 [1],[2] 만 (1 이 질문 벡터와 가장 가까움)


async def test_ask_503_when_llm_disabled(client: AsyncClient) -> None:
    app.dependency_overrides[get_settings] = lambda: Settings(anthropic_api_key="", model_bulk="")
    r = await client.post("/api/ask", json={"question": "안녕하세요"})
    assert r.status_code == 503 and "LLM" in r.json()["detail"]


async def test_events_recent(client: AsyncClient, db_session: AsyncSession) -> None:
    db_session.add_all(
        [PipelineEvent(run_id="r", stage="INGEST", status="start", data={"n": i}) for i in range(3)]
    )
    await db_session.commit()
    d = (await client.get("/api/events/recent?limit=2")).json()
    assert [e["id"] for e in d] == [2, 3] and d[0]["data"] == {"n": 1}


async def test_event_stream_generator() -> None:
    def ev(i: int) -> StageEventOut:
        return StageEventOut(
            id=i, run_id="r", stage="INGEST", status="done", item_id=None,
            message=None, data={}, created_at=NOW,
        )  # fmt: skip

    batches = [[ev(3), ev(4)], [], [], [ev(5)]]
    seen: list[int] = []

    async def fetch(after: int) -> list[StageEventOut]:
        seen.append(after)
        return batches.pop(0) if batches else []

    async def never() -> bool:
        return False

    frames = [
        f
        async for f in event_stream(
            fetch, never, 2, poll_seconds=0.0, heartbeat_seconds=0.0, max_polls=4
        )
    ]
    assert seen == [2, 4, 4, 4]  # 마지막 id 이후만 요청
    ids = [f for f in frames if f.startswith("id:")]
    assert len(ids) == 3 and json.loads(ids[0].split("data: ")[1])["id"] == 3
    assert any(f.startswith(": heartbeat") for f in frames)

    calls = 0

    async def disc() -> bool:
        nonlocal calls
        calls += 1
        return calls > 1

    out = [f async for f in event_stream(fetch, disc, 0, poll_seconds=0.0)]
    assert len(out) <= 2  # retry 프레임 + 1회 폴링 후 연결 종료로 끝남


async def test_items_hide_off_topic_by_default(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await seed(db_session)
    before = (await client.get("/api/items")).json()
    target = before["items"][0]["id"]
    enr = await db_session.get(Enrichment, target)
    assert enr is not None
    enr.off_topic = True
    enr.labels = []
    await db_session.commit()

    hidden = (await client.get("/api/items")).json()
    assert target not in {i["id"] for i in hidden["items"]}
    assert hidden["total"] == before["total"] - 1
    only = (await client.get("/api/items", params={"only_off_topic": "true"})).json()
    assert [i["id"] for i in only["items"]] == [target]
    shown = (await client.get("/api/items", params={"include_off_topic": "true"})).json()
    got = {i["id"]: i for i in shown["items"]}
    assert got[target]["off_topic"] is True and got[target]["labels"] == []


def test_item_out_passes_only_valid_evidence() -> None:
    from ai_radar.api.queries import to_item_out
    from ai_radar.db.models import Enrichment, Item

    item = Item(
        id=1,
        source="github",
        kind="repo",
        title="t",
        url="https://x",
        collected_at=datetime.now(UTC),
        metrics={},
        status="enriched",
    )
    good = {"topic": "AGENT", "line": 0, "phrase": "p", "quote": "quote text", "why": "w"}
    enr = Enrichment(
        item_id=1,
        summary_ko=["p"],
        labels=["AGENT"],
        entities=[],
        novelty=0.5,
        substance=0.5,
        relevance=0.5,
        score=0.5,
        off_topic=False,
        model="m",
        prompt_version="enrich-v3@x",
        evidence=[good, {"topic": "NOPE", "line": 0}, "garbage"],
        rejected=[{"topic": "RAG", "why": "아님"}],
    )
    out = to_item_out(item, enr, [])
    assert [e.model_dump() for e in out.evidence] == [good]
    assert out.rejected[0].topic == "RAG"
    assert to_item_out(item, None, []).evidence == []
