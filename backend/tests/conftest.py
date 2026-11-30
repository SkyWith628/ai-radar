"""공용 테스트 픽스처. DB 테스트는 작업 폴더마다 다른 테스트 DB를 쓴다(병렬 worktree 충돌 방지).

DB가 없으면(docker compose up -d db 안 함) db_session 을 쓰는 테스트는 skip 된다.
"""

import hashlib
import os
from collections.abc import AsyncIterator

import pytest
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from ai_radar.config import settings
from ai_radar.db.models import Base

_suffix = hashlib.sha1(os.getcwd().encode()).hexdigest()[:8]
TEST_DB = f"radar_test_{_suffix}"
_base = make_url(settings.database_url)
TEST_URL = _base.set(database=TEST_DB).render_as_string(hide_password=False)
ADMIN_URL = _base.set(database="postgres").render_as_string(hide_password=False)


async def _prepare() -> bool:
    try:
        admin = create_async_engine(ADMIN_URL, isolation_level="AUTOCOMMIT")
        async with admin.connect() as conn:
            exists = await conn.scalar(
                text("SELECT 1 FROM pg_database WHERE datname = :n"), {"n": TEST_DB}
            )
            if not exists:
                await conn.execute(text(f'CREATE DATABASE "{TEST_DB}"'))
        await admin.dispose()
        eng = create_async_engine(TEST_URL)
        async with eng.begin() as conn:
            await conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
            await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)
        await eng.dispose()
        return True
    except OSError:
        return False


_ready: bool | None = None


@pytest.fixture
async def db_session() -> AsyncIterator[AsyncSession]:
    global _ready
    if _ready is None:
        _ready = await _prepare()
    if not _ready:
        pytest.skip("Postgres 없음: docker compose up -d db")
    eng = create_async_engine(TEST_URL)
    async with eng.begin() as conn:
        tables = ", ".join(t.name for t in Base.metadata.sorted_tables)
        await conn.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    maker = async_sessionmaker(eng, expire_on_commit=False)
    async with maker() as session:
        yield session
    await eng.dispose()


@pytest.fixture(autouse=True)
def _allow_fake_hosts(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> None:
    """테스트의 가짜 도메인(respx)은 DNS 로 풀리지 않으므로 SSRF 검사를 끈다.
    SSRF 검사 자체를 테스트할 때는 @pytest.mark.ssrf 를 붙인다."""
    if request.node.get_closest_marker("ssrf"):
        return
    from ai_radar.pipeline import extract

    async def _ok(url: str) -> None:
        return None

    monkeypatch.setattr(extract, "ensure_public_url", _ok)
