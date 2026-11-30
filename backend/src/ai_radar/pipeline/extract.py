"""EXTRACT 단계: item.body·body_hash 를 채운다.

- post: URL 을 받아 trafilatura 로 본문 추출(HTML 만, 크기·시간 제한).
- repo: GitHub API 로 README 원문(잘라서).
- paper·model·release: 소스 요약(raw_summary)을 그대로 쓴다(추가 요청 없음).

어떤 실패도 예외로 올리지 않는다. 본문을 못 얻으면 요약으로 대신하고 error 에 사유를 남긴다.
네트워크 부분(fetch_body)은 DB 를 건드리지 않아서 동시에 여러 개 돌려도 안전하다.
"""

import asyncio
import ipaddress
import re
import socket
from dataclasses import dataclass
from urllib.parse import urlsplit

import httpx
import trafilatura

from ai_radar.config import settings
from ai_radar.db.models import Item
from ai_radar.pipeline.normalize import body_hash

FETCH_TIMEOUT = httpx.Timeout(15.0, connect=5.0)
MAX_DOWNLOAD_BYTES = 2_000_000  # 이보다 큰 페이지는 앞부분만 읽는다
MAX_BODY_CHARS = 40_000  # LLM 입력(untrusted 12k)보다 넉넉하게, DB 는 과하게 안 채운다
MAX_README_CHARS = 20_000
FETCH_DEADLINE_S = (
    30.0  # 항목 하나의 전체 시간 상한(읽기 타임아웃은 조각마다라 느린 서버를 못 막는다)
)
_HTML_TYPES = ("text/html", "application/xhtml+xml")
_GITHUB_REPO = re.compile(r"github\.com/([\w.-]+)/([\w.-]+)")
_REPO_ID = re.compile(r"^[\w.-]+/[\w.-]+$")


@dataclass(frozen=True)
class ExtractInput:
    """세션 밖에서 쓰도록 Item 에서 필요한 값만 떼어 낸 것."""

    item_id: int
    kind: str
    url: str
    external_id: str
    title: str
    summary: str | None

    @classmethod
    def of(cls, item: Item) -> "ExtractInput":
        return cls(item.id, item.kind, item.url, item.external_id, item.title, item.raw_summary)


@dataclass(frozen=True)
class ExtractResult:
    item_id: int
    body: str
    source: str  # fetched | readme | summary | fallback
    error: str | None = None


class ExtractError(Exception):
    pass


def _is_public_ip(addr: str) -> bool:
    ip = ipaddress.ip_address(addr)
    return ip.is_global and not ip.is_multicast


async def ensure_public_url(url: str) -> None:
    """SSRF 방지: http(s)만, 호스트가 사설·루프백·링크로컬 주소로 풀리면 거부한다."""
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ExtractError(f"허용하지 않는 URL ({parts.scheme or 'no scheme'})")
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(
            parts.hostname,
            parts.port or (443 if parts.scheme == "https" else 80),
            type=socket.SOCK_STREAM,
        )
    except OSError as exc:
        raise ExtractError(f"DNS 실패: {parts.hostname}") from exc
    addrs = {str(info[4][0]) for info in infos}
    if not addrs or not all(_is_public_ip(a) for a in addrs):
        raise ExtractError(f"내부 주소로 가는 URL 차단: {parts.hostname}")


async def _guard_request(request: httpx.Request) -> None:
    # 리다이렉트마다 다시 불린다(httpx request 이벤트 훅)
    await ensure_public_url(str(request.url))


def make_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        timeout=FETCH_TIMEOUT,
        follow_redirects=True,
        max_redirects=5,
        headers={"User-Agent": settings.http_user_agent},
        event_hooks={"request": [_guard_request]},
    )


async def _download_html(client: httpx.AsyncClient, url: str) -> str:
    async with client.stream("GET", url) as resp:
        if resp.status_code >= 400:
            raise ExtractError(f"HTTP {resp.status_code}")
        ctype = resp.headers.get("content-type", "").lower()
        if not any(t in ctype for t in _HTML_TYPES):
            raise ExtractError(f"HTML 아님 ({ctype.split(';')[0] or 'unknown'})")
        chunks: list[bytes] = []
        size = 0
        async for chunk in resp.aiter_bytes():
            chunks.append(chunk)
            size += len(chunk)
            if size >= MAX_DOWNLOAD_BYTES:
                break
        raw = b"".join(chunks)[:MAX_DOWNLOAD_BYTES]
        return raw.decode(resp.encoding or "utf-8", errors="replace")


async def fetch_article(client: httpx.AsyncClient, url: str) -> str:
    html = await _download_html(client, url)
    text = await asyncio.to_thread(
        trafilatura.extract, html, url=url, include_comments=False, include_tables=False
    )
    if not text or not text.strip():
        raise ExtractError("본문 추출 결과 없음")
    return text.strip()[:MAX_BODY_CHARS]


def repo_slug(external_id: str, url: str) -> str | None:
    if _REPO_ID.match(external_id):
        return external_id
    m = _GITHUB_REPO.search(url)
    return f"{m.group(1)}/{m.group(2).removesuffix('.git')}" if m else None


async def fetch_readme(client: httpx.AsyncClient, slug: str) -> str:
    headers = {"Accept": "application/vnd.github.raw+json", "X-GitHub-Api-Version": "2022-11-28"}
    if settings.github_token:
        headers["Authorization"] = f"Bearer {settings.github_token}"
    resp = await client.get(f"https://api.github.com/repos/{slug}/readme", headers=headers)
    if resp.status_code >= 400:
        raise ExtractError(f"README HTTP {resp.status_code}")
    text = resp.text.strip()
    if not text:
        raise ExtractError("README 비어 있음")
    return text[:MAX_README_CHARS]


def _fallback(inp: ExtractInput) -> str:
    return (inp.summary or "").strip() or inp.title


async def fetch_body(inp: ExtractInput, client: httpx.AsyncClient) -> ExtractResult:
    """본문을 얻는다. 절대 예외를 올리지 않는다(실패 → 요약 + error). 전체 시간 상한이 있다."""
    try:
        return await asyncio.wait_for(_fetch_body(inp, client), FETCH_DEADLINE_S)
    except TimeoutError:
        return ExtractResult(
            inp.item_id, _fallback(inp), "fallback", f"extract: {FETCH_DEADLINE_S:.0f}초 초과"
        )


async def _fetch_body(inp: ExtractInput, client: httpx.AsyncClient) -> ExtractResult:
    try:
        if inp.kind == "post":
            body = await fetch_article(client, inp.url)
            return ExtractResult(inp.item_id, body, "fetched")
        if inp.kind == "repo":
            slug = repo_slug(inp.external_id, inp.url)
            if slug is None:
                raise ExtractError("레포 경로를 알 수 없음")
            readme = await fetch_readme(client, slug)
            summary = (inp.summary or "").strip()
            body = f"{summary}\n\n{readme}" if summary else readme
            return ExtractResult(inp.item_id, body[:MAX_BODY_CHARS], "readme")
        return ExtractResult(inp.item_id, _fallback(inp), "summary")
    except Exception as exc:  # 한 항목 실패가 사이클을 멈추면 안 된다
        reason = str(exc) or type(exc).__name__
        if isinstance(exc, httpx.HTTPError):
            reason = f"{type(exc).__name__}: {reason}"
        return ExtractResult(inp.item_id, _fallback(inp), "fallback", f"extract: {reason}"[:500])


def apply_result(item: Item, result: ExtractResult) -> None:
    body = result.body.replace("\x00", "")  # Postgres text 는 NUL 을 거부한다
    item.body = body
    item.body_hash = body_hash(body)
    item.error = result.error
    item.status = "extracted"


async def extract_item(item: Item, client: httpx.AsyncClient) -> ExtractResult:
    """단일 항목 편의 함수: 받아서 바로 item 에 반영한다."""
    result = await fetch_body(ExtractInput.of(item), client)
    apply_result(item, result)
    return result
