"""ENTITIES·CLASSIFY·SCORE 단계: LLM 으로 요약·분류·엔티티·점수를 매긴다. (LLM 담당)

재처리 판단: enrichments 에 body_hash 컬럼이 없어서, 저장하는 prompt_version 에 입력 지문을 붙인다.
  prompt_version = "enrich-v1@<지문 16자>"   (지문 = item.body_hash 앞 16자, 본문이 없으면
                                              제목·raw_summary 의 sha256 앞 16자)
같은 문자열이면 같은 프롬프트·같은 본문으로 이미 보강한 것이라 LLM 을 다시 부르지 않는다.
프롬프트 버전만 보려면 base_prompt_version() 을 쓴다.
"""

import hashlib
import logging
import re
from datetime import UTC, datetime, timedelta
from typing import Final

import anthropic
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.config import settings
from ai_radar.db.models import Enrichment, Feedback, Item
from ai_radar.llm.client import LLMClient
from ai_radar.llm.prompts.enrich_v3 import (
    MAX_LABELS,
    PROMPT_VERSION,
    SYSTEM,
    EnrichOutput,
    build_user,
)
from ai_radar.pipeline.score import (
    blend_relevance,
    clamp01,
    feedback_adjust,
    overall,
    topic_feedback_bias,
)
from ai_radar.topics import TOPICS

log = logging.getLogger(__name__)

MAX_SUMMARY_SENTENCES: Final = 4
MAX_SENTENCE_CHARS: Final = 300
OFF_TOPIC_SCORE_CAP: Final = 0.15  # 주제 밖 항목이 '주목'이나 목록 위로 오지 않게
MAX_ENTITIES: Final = 8
MAX_ENTITY_CHARS: Final = 120
FEEDBACK_WINDOW: Final = timedelta(days=30)
FEEDBACK_LIMIT: Final = 500
ERROR_CHARS: Final = 300
MAX_TRANSIENT_RETRIES: Final = (
    3  # 일시 오류(429·5xx·타임아웃)는 이 횟수까지 다음 사이클에 다시 시도
)
_RETRY_RE = re.compile(r"^enrich-retry\[(\d+)\]")
# v3 는 근거·이유까지 낸다. 한국어 출력이 길면 2000 에서도 잘렸다(item 724)
ENRICH_MAX_TOKENS: Final = 4096
MAX_EVIDENCE_PER_LABEL: Final = 2
MAX_REJECTED: Final = 2
MIN_QUOTE_CHARS: Final = 8  # 너무 짧은 인용은 어디에나 있어 대조 의미가 없다
MAX_QUOTE_CHARS: Final = 300
MAX_PHRASE_CHARS: Final = 60
MAX_WHY_CHARS: Final = 80


class EnrichmentRejected(ValueError):
    """모델 출력이 스키마는 통과했지만 쓸 수 없는 경우(빈 요약, 유효 라벨 없음)."""


def input_fingerprint(item: Item) -> str:
    if item.body_hash:
        return item.body_hash[:16]
    basis = f"{item.title}\n{item.raw_summary or ''}"
    return hashlib.sha256(basis.encode()).hexdigest()[:16]


def stored_prompt_version(item: Item) -> str:
    return f"{PROMPT_VERSION}@{input_fingerprint(item)}"


def base_prompt_version(stored: str) -> str:
    return stored.split("@", 1)[0]


def clean_output(out: EnrichOutput) -> EnrichOutput:
    """라벨 필터·숫자 클램프·엔티티 중복 제거. 쓸 수 없으면 EnrichmentRejected."""
    summary = [s.strip()[:MAX_SENTENCE_CHARS] for s in out.summary_ko if s and s.strip()]
    summary = summary[:MAX_SUMMARY_SENTENCES]
    if not summary:
        raise EnrichmentRejected("empty summary_ko")

    labels: list[str] = []
    for raw in out.labels:
        label = raw.strip().upper()
        if label in TOPICS and label not in labels:
            labels.append(label)
    labels = [] if out.off_topic else labels[:MAX_LABELS]
    if not labels and not out.off_topic:
        raise EnrichmentRejected(f"no valid labels in {out.labels[:5]!r}")

    entities: list[str] = []
    seen: set[str] = set()
    for raw in out.entities:
        name = " ".join(raw.split())[:MAX_ENTITY_CHARS]
        key = name.casefold()
        if name and key not in seen:
            seen.add(key)
            entities.append(name)
    entities = entities[:MAX_ENTITIES]

    return EnrichOutput(
        summary_ko=summary,
        labels=labels,
        entities=entities,
        novelty=clamp01(out.novelty),
        substance=clamp01(out.substance),
        relevance=clamp01(out.relevance),
        off_topic=out.off_topic,
        evidence=[] if out.off_topic else out.evidence,
        rejected=out.rejected,
    )


def _norm(text: str) -> str:
    return " ".join(text.split()).casefold()


def clean_evidence(
    out: EnrichOutput, source_text: str
) -> tuple[list[dict[str, object]], list[dict[str, str]]]:
    """모델이 낸 근거를 대조해 저장할 것만 남긴다(clean_output 을 거친 out 기준).

    - topic 이 고른 라벨이 아니면 버린다(라벨마다 최대 MAX_EVIDENCE_PER_LABEL 개).
    - quote 가 입력 원문에 글자 그대로(공백·대소문자 무시) 없으면 버린다.
    - phrase 가 지정한 summary_ko 문장에 없으면 다른 문장에서 찾아 line 을 고친다.
      어디에도 없으면 버린다.
    - rejected 는 유효한 주제이면서 고른 라벨이 아닌 것만, 주제당 하나.
    """
    src = _norm(source_text)
    per_label: dict[str, int] = {}
    evidence: list[dict[str, object]] = []
    for ev in out.evidence:
        topic = ev.topic.strip().upper()
        if topic not in out.labels or per_label.get(topic, 0) >= MAX_EVIDENCE_PER_LABEL:
            continue
        quote = " ".join(ev.quote.split())[:MAX_QUOTE_CHARS]
        if len(quote) < MIN_QUOTE_CHARS or _norm(quote) not in src:
            continue
        phrase = ev.phrase.strip()[:MAX_PHRASE_CHARS]
        line = ev.line if 0 <= ev.line < len(out.summary_ko) else -1
        if not phrase:
            continue
        if line < 0 or phrase not in out.summary_ko[line]:
            line = next((i for i, s in enumerate(out.summary_ko) if phrase in s), -1)
        if line < 0:
            continue
        per_label[topic] = per_label.get(topic, 0) + 1
        evidence.append(
            {
                "topic": topic,
                "line": line,
                "phrase": phrase,
                "quote": quote,
                "why": ev.why.strip()[:MAX_WHY_CHARS],
            }
        )
    rejected: list[dict[str, str]] = []
    for rj in out.rejected:
        topic = rj.topic.strip().upper()
        if (
            topic in TOPICS
            and topic not in out.labels
            and all(r["topic"] != topic for r in rejected)
        ):
            rejected.append({"topic": topic, "why": rj.why.strip()[:MAX_WHY_CHARS]})
    return evidence, rejected[:MAX_REJECTED]


async def load_feedback_bias(session: AsyncSession) -> dict[str, float]:
    """최근 피드백(up/down/bookmark)과 그 항목의 labels 로 주제별 편향을 구한다."""
    since = datetime.now(UTC) - FEEDBACK_WINDOW
    rows = await session.execute(
        select(Feedback.kind, Enrichment.labels)
        .join(Enrichment, Enrichment.item_id == Feedback.item_id)
        .where(Feedback.created_at >= since, Feedback.kind.in_(("up", "down", "bookmark")))
        .order_by(Feedback.created_at.desc())
        .limit(FEEDBACK_LIMIT)
    )
    return topic_feedback_bias((kind, labels or []) for kind, labels in rows)


def _fail(item: Item, reason: str) -> None:
    item.status = "failed"
    item.error = f"enrich: {reason}"[:ERROR_CHARS]


def is_transient(exc: BaseException) -> bool:
    """다음 사이클에 다시 해 볼 만한 오류인가(요금·과부하·네트워크·시간 초과)."""
    if isinstance(exc, (TimeoutError, anthropic.APIConnectionError, anthropic.RateLimitError)):
        return True
    return isinstance(exc, anthropic.APIStatusError) and exc.status_code >= 500


def record_transient_failure(item: Item, reason: str) -> None:
    """일시 오류 횟수를 error 접두에 세고, 상한을 넘으면 failed 로 둔다(무한 재과금 방지)."""
    m = _RETRY_RE.match(item.error or "")
    n = (int(m.group(1)) if m else 0) + 1
    if n >= MAX_TRANSIENT_RETRIES:
        _fail(item, f"{n}회 일시 오류 후 포기: {reason}")
    else:
        item.error = f"enrich-retry[{n}]: {reason}"[:ERROR_CHARS]


async def enrich_item(session: AsyncSession, item: Item, llm: LLMClient) -> Enrichment | None:
    """item 에 Enrichment 를 만들어 session 에 add 하고 돌려준다(커밋은 호출자).

    같은 body_hash·prompt_version 으로 이미 보강된 항목이면 None.
    LLM·검증 실패면 item.status="failed", item.error 를 남기고 None (예외를 올리지 않는다).
    """
    if item.id is None:
        await session.flush()
    version = stored_prompt_version(item)
    existing = await session.get(Enrichment, item.id)
    if existing is not None and existing.prompt_version == version:
        return None

    user = build_user(
        kind=item.kind,
        source=item.source,
        title=item.title,
        metrics=item.metrics or {},
        raw_summary=item.raw_summary,
        body=item.body,
    )
    try:
        raw = await llm.parse(
            model=settings.model_bulk,
            system=SYSTEM,
            user=user,
            schema=EnrichOutput,
            max_tokens=ENRICH_MAX_TOKENS,
        )
        out = clean_output(raw)
        evidence, rejected = clean_evidence(out, user)
    except Exception as e:  # 항목 단위 실패는 호출자에게 올리지 않는다
        log.warning("enrich failed item=%s: %s", item.id, e)
        if is_transient(e):
            record_transient_failure(item, f"{type(e).__name__}: {e}")
        else:
            _fail(item, f"{type(e).__name__}: {e}")
        return None

    relevance = blend_relevance(out.relevance, out.labels)
    # DB 오류는 항목 단위 실패가 아니라서(트랜잭션도 깨진다) 잡지 않고 호출자에게 올린다.
    bias = await load_feedback_bias(session)
    score = feedback_adjust(overall(out.novelty, out.substance, relevance), out.labels, bias)
    if out.off_topic:
        score = min(score, OFF_TOPIC_SCORE_CAP)

    enrichment = existing or Enrichment(item_id=item.id)
    enrichment.summary_ko = out.summary_ko
    enrichment.labels = out.labels
    enrichment.entities = out.entities
    enrichment.novelty = out.novelty
    enrichment.substance = out.substance
    enrichment.relevance = relevance
    enrichment.score = score
    enrichment.off_topic = out.off_topic
    enrichment.evidence = evidence
    enrichment.rejected = rejected
    enrichment.model = settings.model_bulk
    enrichment.prompt_version = version
    if existing is None:
        session.add(enrichment)
    item.status = "enriched"
    item.error = None
    return enrichment
