"""수집기 공용 HTTP 도우미: User-Agent·타임아웃·소규모 재시도."""

import asyncio
import logging
from collections.abc import Mapping

import httpx

from ai_radar.config import settings

logger = logging.getLogger(__name__)

# 재시도 대기(초). 길이 = 재시도 횟수. 테스트에서는 (0, 0) 으로 바꾼다.
BACKOFF: tuple[float, ...] = (1.0, 3.0)
RETRY_STATUS = frozenset({429, 500, 502, 503, 504})

Params = Mapping[str, str | int | float]


def make_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        headers={"User-Agent": settings.http_user_agent},
        timeout=httpx.Timeout(20.0, connect=10.0),
        follow_redirects=True,
    )


async def fetch(
    client: httpx.AsyncClient,
    url: str,
    *,
    params: Params | None = None,
    headers: Mapping[str, str] | None = None,
) -> httpx.Response:
    """GET. 429/5xx/전송 오류는 BACKOFF 만큼 재시도하고, 끝내 실패하면 예외를 던진다."""
    attempts = len(BACKOFF) + 1
    for attempt in range(attempts):
        last = attempt == attempts - 1
        try:
            resp = await client.get(url, params=params, headers=headers)
        except httpx.TransportError:
            if last:
                raise
        else:
            if resp.status_code not in RETRY_STATUS or last:
                resp.raise_for_status()
                return resp
        logger.info("retrying %s (attempt %d)", url, attempt + 1)
        await asyncio.sleep(BACKOFF[attempt])
    raise AssertionError("unreachable")  # pragma: no cover
