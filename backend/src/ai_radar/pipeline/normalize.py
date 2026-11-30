"""URL·제목 정규화. 1차 중복 제거의 기준(공용 — 리드만 바꾼다)."""

import hashlib
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

_TRACKING = re.compile(r"^(utm_|ref$|ref_src$|fbclid$|gclid$|mc_|source$)")
_ARXIV = re.compile(r"arxiv\.org/(?:abs|pdf|html)/(\d{4}\.\d{4,5})(?:v\d+)?")


def canonical_url(url: str) -> str:
    m = _ARXIV.search(url)
    if m:
        return f"https://arxiv.org/abs/{m.group(1)}"
    parts = urlsplit(url.strip())
    host = parts.netloc.lower().removeprefix("www.")
    path = parts.path.rstrip("/") or "/"
    query = urlencode(
        sorted((k, v) for k, v in parse_qsl(parts.query) if not _TRACKING.match(k.lower()))
    )
    return urlunsplit(("https", host, path, query, ""))


def title_hash(title: str) -> str:
    norm = re.sub(r"[^\w]+", " ", title.lower()).strip()
    return hashlib.sha256(norm.encode()).hexdigest()


def body_hash(body: str) -> str:
    return hashlib.sha256(" ".join(body.split()).encode()).hexdigest()
