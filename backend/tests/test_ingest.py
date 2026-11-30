from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.db.models import Item, MetricSnapshot
from ai_radar.pipeline.collectors.base import RawItem
from ai_radar.pipeline.ingest import upsert_raw_items
from ai_radar.pipeline.normalize import canonical_url, title_hash


def repo(stars: float, title: str = "owner/repo", **metrics: float) -> RawItem:
    return RawItem(
        source="github",
        external_id="owner/repo",
        kind="repo",
        url="https://www.github.com/owner/repo/?utm_source=x",
        title=title,
        summary="an LLM repo",
        published_at=datetime(2026, 11, 29, tzinfo=UTC),
        metrics={"stars": stars, "stars_today": 10.0, **metrics},
        entity_key="github:owner/repo",
        entity_name="owner/repo",
    )


def post(ext: str = "1") -> RawItem:
    return RawItem(
        source="hn",
        external_id=ext,
        kind="post",
        url="https://example.com/a",
        title="Hello, World!",
        metrics={"points": 100.0},
    )


async def test_inserts_new_rows(db_session: AsyncSession) -> None:
    ids = await upsert_raw_items(db_session, [repo(100), post()])
    assert len(ids) == 2
    rows = (await db_session.scalars(select(Item).order_by(Item.id))).all()
    gh = next(r for r in rows if r.source == "github")
    assert gh.status == "collected"
    assert gh.canonical_url == canonical_url(gh.url) == "https://github.com/owner/repo"
    assert gh.title_hash == title_hash("owner/repo")
    assert gh.raw_summary == "an LLM repo"
    assert gh.metrics == {"stars": 100.0, "stars_today": 10.0}
    assert gh.published_at == datetime(2026, 11, 29, tzinfo=UTC)


async def test_existing_rows_only_refresh_and_return_no_ids(db_session: AsyncSession) -> None:
    first = await upsert_raw_items(db_session, [repo(100)])
    assert first != []
    row = await db_session.scalar(select(Item))
    assert row is not None
    row.status = "enriched"  # 이후 단계가 진행됨
    await db_session.commit()

    again = await upsert_raw_items(db_session, [repo(150, title="owner/repo v2")])
    assert again == []
    db_session.expire_all()
    row = await db_session.scalar(select(Item))
    assert row is not None
    assert row.status == "enriched"  # 상태는 건드리지 않는다
    assert row.metrics["stars"] == 150.0
    assert row.title == "owner/repo v2" and row.title_hash == title_hash("owner/repo v2")
    assert await db_session.scalar(select(func.count()).select_from(Item)) == 1


async def test_mixed_new_and_existing_returns_only_new(db_session: AsyncSession) -> None:
    await upsert_raw_items(db_session, [post("1")])
    ids = await upsert_raw_items(db_session, [post("1"), post("2")])
    assert len(ids) == 1
    new = await db_session.get(Item, ids[0])
    assert new is not None and new.external_id == "2"


async def test_duplicates_within_batch_merge(db_session: AsyncSession) -> None:
    a = repo(100)
    b = a.model_copy(update={"metrics": {"forks": 5.0, "stars": 120.0}})
    ids = await upsert_raw_items(db_session, [a, b])
    assert len(ids) == 1
    row = await db_session.get(Item, ids[0])
    assert row is not None
    assert row.metrics == {"stars": 120.0, "stars_today": 10.0, "forks": 5.0}


async def test_metric_snapshots_for_entities_only(db_session: AsyncSession) -> None:
    hf_model = RawItem(
        source="hf",
        external_id="org/m",
        kind="model",
        url="https://huggingface.co/org/m",
        title="org/m",
        metrics={"downloads": 5000.0, "likes": 40.0, "trending_score": 9.0},
        entity_key="hf:org/m",
    )
    await upsert_raw_items(db_session, [repo(100), hf_model, post()])
    await upsert_raw_items(db_session, [repo(160)])  # 기존 항목도 스냅샷은 쌓는다

    snaps = (await db_session.scalars(select(MetricSnapshot))).all()
    got = sorted((s.entity_key, s.metric, s.value) for s in snaps)
    assert got == [
        ("github:owner/repo", "stars", 100.0),
        ("github:owner/repo", "stars", 160.0),
        ("hf:org/m", "downloads", 5000.0),
        ("hf:org/m", "likes", 40.0),
    ]  # stars_today·trending_score·HN points 는 대상이 아니다
    gh = next(s for s in snaps if s.entity_key == "github:owner/repo")
    assert gh.name == "owner/repo" and gh.kind == "repo" and gh.captured_at is not None


async def test_empty_input(db_session: AsyncSession) -> None:
    assert await upsert_raw_items(db_session, []) == []
