from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.db.models import Item


async def test_item_roundtrip(db_session: AsyncSession) -> None:
    db_session.add(
        Item(
            source="github",
            external_id="o/r",
            kind="repo",
            url="https://github.com/o/r",
            canonical_url="https://github.com/o/r",
            title="t",
            title_hash="h",
            metrics={"stars": 1.0},
        )
    )
    await db_session.commit()
    got = (await db_session.scalars(select(Item))).one()
    assert got.status == "collected"
    assert got.metrics == {"stars": 1.0}
