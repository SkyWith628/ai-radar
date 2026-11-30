"""주입 가능한 외부 의존성(설정·LLM·임베딩·SSE용 세션 팩토리). 테스트에서 override 한다."""

from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.config import Settings, settings
from ai_radar.db.session import SessionLocal, get_session
from ai_radar.embedding import embed
from ai_radar.llm.client import LLMClient

Embedder = Callable[[list[str]], list[list[float]]]
SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]


def get_settings() -> Settings:
    return settings


def get_llm() -> LLMClient:
    return LLMClient()


def get_embedder() -> Embedder:
    return embed


def get_session_factory() -> SessionFactory:
    """SSE 는 연결이 길어서 요청 세션을 붙들지 않고 폴링마다 새 세션을 연다."""
    return SessionLocal


SessionDep = Annotated[AsyncSession, Depends(get_session)]
SettingsDep = Annotated[Settings, Depends(get_settings)]
LLMDep = Annotated[LLMClient, Depends(get_llm)]
EmbedderDep = Annotated[Embedder, Depends(get_embedder)]
SessionFactoryDep = Annotated[SessionFactory, Depends(get_session_factory)]
