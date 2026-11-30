"""쇼츠 후보 고르기.

대상: 보강됨 · off_topic 아님 · 클러스터 대표(또는 클러스터 없음) · 최근 48시간 수집
· substance ≥ 0.5.
제외: 최근 7일 안에 만든 쇼츠가 다룬 항목, 그 항목들의 엔티티를 가진 항목.
점수 = 0.40·overall + 0.25·급상승 + 0.15·novelty + 0.20·주제 다양성
- 급상승: 24시간 스타·다운로드 증가량을 후보 묶음 안에서 지표별 최댓값으로 나눠 0..1(없으면 0)
- 주제 다양성: 1 / (1 + 최근 7일 쇼츠에서 그 주 주제를 다룬 횟수)
"""

from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Final

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from ai_radar.api.queries import build_items
from ai_radar.db.models import Cluster, Enrichment, Item, MetricSnapshot, Short
from ai_radar.schemas import CandidateOut

W_OVERALL: Final = 0.40
W_SURGE: Final = 0.25
W_NOVELTY: Final = 0.15
W_DIVERSITY: Final = 0.20
WINDOW_H: Final = 48
RECENT_DAYS: Final = 7
MIN_SUBSTANCE: Final = 0.5
SURGE_METRICS: Final = ("stars", "downloads")
METRIC_KO: Final = {"stars": "스타", "downloads": "다운로드"}


def norm_entity(name: str) -> str:
    return " ".join(name.lower().split())


def _num(x: float) -> str:
    return f"{round(x, 2):g}"


@dataclass
class Scored:
    item: Item
    enr: Enrichment
    surge: dict[str, float] = field(default_factory=dict)  # metric → 24시간 증가량
    score: float = 0.0
    reasons: list[str] = field(default_factory=list)


def entity_keys(item: Item) -> list[str]:
    return [f"{item.source}:{item.external_id}", item.external_id]


async def surge_deltas(
    session: AsyncSession, keys: Sequence[str], now: datetime
) -> dict[tuple[str, str], float]:
    """(entity_key, metric) → 24시간 증가량. /surges 와 같은 기준: 최신 값 - 24시간 전(48시간 안)
    값, 없으면 24시간 창 안의 가장 오래된 값."""
    if not keys:
        return {}
    cutoff = now - timedelta(hours=24)
    rows = await session.scalars(
        select(MetricSnapshot)
        .where(
            MetricSnapshot.entity_key.in_(list(set(keys))),
            MetricSnapshot.metric.in_(SURGE_METRICS),
            MetricSnapshot.captured_at > now - timedelta(hours=48),
        )
        .order_by(MetricSnapshot.captured_at, MetricSnapshot.id)
    )
    latest: dict[tuple[str, str], MetricSnapshot] = {}
    before: dict[tuple[str, str], MetricSnapshot] = {}
    first_in: dict[tuple[str, str], MetricSnapshot] = {}
    for s in rows:
        k = (s.entity_key, s.metric)
        if s.captured_at <= cutoff:
            before[k] = s  # 정렬돼 있으니 마지막이 24시간 경계에 가장 가깝다
        else:
            latest[k] = s
            first_in.setdefault(k, s)
    out: dict[tuple[str, str], float] = {}
    for k, cur in latest.items():
        base = before.get(k) or first_in.get(k)
        if base is not None and base.id != cur.id:
            out[k] = cur.value - base.value
    return out


async def recent_usage(
    session: AsyncSession, now: datetime
) -> tuple[set[int], set[str], Counter[str]]:
    """최근 7일 쇼츠가 다룬 (항목 id, 엔티티, 주 주제 횟수)."""
    shorts = await session.scalars(
        select(Short).where(Short.created_at >= now - timedelta(days=RECENT_DAYS))
    )
    item_ids: set[int] = set()
    topic_count: Counter[str] = Counter()
    per_short: list[set[int]] = []
    for s in shorts:
        ids = {int(i) for i in s.item_ids or []}
        per_short.append(ids)
        item_ids |= ids
    entities: set[str] = set()
    if item_ids:
        enrs = {
            e.item_id: e
            for e in await session.scalars(
                select(Enrichment).where(Enrichment.item_id.in_(item_ids))
            )
        }
        for e in enrs.values():
            entities |= {norm_entity(x) for x in e.entities or []}
        for ids in per_short:  # 쇼츠 한 편에서 같은 주제는 한 번만 센다
            topics = {enrs[i].labels[0] for i in ids if i in enrs and enrs[i].labels}
            topic_count.update(topics)
    return item_ids, entities, topic_count


async def find_candidates(
    session: AsyncSession, limit: int, now: datetime | None = None
) -> list[CandidateOut]:
    now = now or datetime.now(UTC)
    sibling = aliased(Item)
    first_in_cluster = (
        select(func.min(sibling.id)).where(sibling.cluster_id == Item.cluster_id).scalar_subquery()
    )
    is_rep = or_(
        Item.cluster_id.is_(None),
        Cluster.lead_item_id == Item.id,
        and_(Cluster.id.is_not(None), Cluster.lead_item_id.is_(None), Item.id == first_in_cluster),
    )
    stmt = (
        select(Item, Enrichment)
        .join(Enrichment, Enrichment.item_id == Item.id)
        .outerjoin(Cluster, Cluster.id == Item.cluster_id)
        .where(
            is_rep,
            Enrichment.off_topic.is_(False),
            Enrichment.substance >= MIN_SUBSTANCE,
            Item.collected_at >= now - timedelta(hours=WINDOW_H),
        )
    )
    rows = [(r[0], r[1]) for r in (await session.execute(stmt)).all()]
    used_items, used_entities, topic_count = await recent_usage(session, now)

    pool: list[Scored] = []
    for item, enr in rows:
        if item.id in used_items:
            continue
        if used_entities & {norm_entity(x) for x in enr.entities or []}:
            continue
        pool.append(Scored(item, enr))

    deltas = await surge_deltas(session, [k for c in pool for k in entity_keys(c.item)], now)
    for c in pool:
        for metric in SURGE_METRICS:
            vals = [deltas[(k, metric)] for k in entity_keys(c.item) if (k, metric) in deltas]
            if vals and max(vals) > 0:
                c.surge[metric] = max(vals)
    peak = {m: max((c.surge.get(m, 0.0) for c in pool), default=0.0) for m in SURGE_METRICS}

    for c in pool:
        surge = max(
            (c.surge[m] / peak[m] for m in c.surge if peak[m] > 0),
            default=0.0,
        )
        topic = c.enr.labels[0] if c.enr.labels else None
        used = topic_count.get(topic, 0) if topic else 0
        diversity = 1.0 / (1 + used)
        c.score = round(
            W_OVERALL * c.enr.score
            + W_SURGE * surge
            + W_NOVELTY * c.enr.novelty
            + W_DIVERSITY * diversity,
            4,
        )
        c.reasons = [f"주목 {_num(c.enr.score)}"]
        for m, d in c.surge.items():
            c.reasons.append(f"{METRIC_KO[m]} +{d:,.0f}")
        c.reasons.append(f"새로움 {_num(c.enr.novelty)}")
        if used:
            c.reasons.append(f"최근 7일 {topic} {used}회")

    pool.sort(key=lambda c: (-c.score, -c.enr.score, -c.item.id))
    top = pool[:limit]
    outs = await build_items(session, [(c.item, c.enr) for c in top])
    return [
        CandidateOut(
            item=out,
            candidate_score=min(1.0, max(0.0, c.score)),
            suggested_format="signal3",
            reasons=c.reasons,
        )
        for c, out in zip(top, outs, strict=True)
    ]
