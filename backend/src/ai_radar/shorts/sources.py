"""대본 근거 문장. 항목마다 summary_ko 문장 → 본문 앞부분 문장 순으로 s1, s2 ... 를 붙인다.

대본의 source_refs 는 "<item_id>:s3" 형식으로 이 id 를 가리킨다.
"""

import re
from typing import Final, cast

from ai_radar.db.models import Enrichment, Item
from ai_radar.schemas import ShortSource, SourceSentence
from ai_radar.topics import SourceId, TopicId

BODY_CHARS: Final = 1500
MAX_BODY_SENTENCES: Final = 30
MIN_SENTENCE_CHARS: Final = 4

# 문장 끝(. ! ? 。 …) 뒤에 공백이 올 때만 자른다 → "1.7배", "v2.1", "e.g." 중간은 안 자른다.
_SENT_END = re.compile(r"(?<=[.!?。…])\s+")
_MD_NOISE = re.compile(r"^[#>*\-\s|`]+|[`*_]{1,3}")
_REF = re.compile(r"^(\d+):s(\d+)$")


def split_sentences(text: str) -> list[str]:
    """줄바꿈·문장부호로 나눈다. 마크다운 머리 기호는 벗기고 너무 짧은 조각은 버린다."""
    out: list[str] = []
    for line in text.splitlines():
        line = _MD_NOISE.sub("", line).strip()
        if not line:
            continue
        for part in _SENT_END.split(line):
            part = re.sub(r"\s+", " ", part).strip()
            if len(part) >= MIN_SENTENCE_CHARS:
                out.append(part)
    return out


def item_sentences(item: Item, enr: Enrichment | None) -> list[SourceSentence]:
    texts: list[str] = []
    for s in enr.summary_ko if enr else []:
        texts.extend(split_sentences(s))
    if item.body:
        texts.extend(split_sentences(item.body[:BODY_CHARS])[:MAX_BODY_SENTENCES])
    return [SourceSentence(id=f"s{n}", text=t) for n, t in enumerate(texts, start=1)]


def primary_topic(enr: Enrichment | None) -> TopicId | None:
    return cast(TopicId, enr.labels[0]) if enr and enr.labels else None


def metrics_of(item: Item) -> dict[str, float]:
    return {
        k: float(v)
        for k, v in (item.metrics or {}).items()
        if isinstance(v, int | float) and not isinstance(v, bool)
    }


def build_source(item: Item, enr: Enrichment | None) -> ShortSource:
    return ShortSource(
        item_id=item.id,
        title=item.title,
        url=item.url,
        source=cast(SourceId, item.source),
        topic=primary_topic(enr),
        score=enr.score if enr else None,
        metrics=metrics_of(item),
        sentences=item_sentences(item, enr),
    )


def parse_ref(ref: str) -> tuple[int, str] | None:
    """ "12:s3" → (12, "s3"). 형식이 틀리면 None."""
    m = _REF.match(ref.strip())
    return (int(m.group(1)), f"s{int(m.group(2))}") if m else None


def sentence_index(sources: list[ShortSource]) -> dict[str, str]:
    """ "<item_id>:sN" → 문장."""
    return {f"{src.item_id}:{s.id}": s.text for src in sources for s in src.sentences}
