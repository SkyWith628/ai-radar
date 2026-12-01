"""지식그래프 조회 계산(/graph, /entities/{id} 이웃).

DB 에서 기간 안 언급을 한 번에 읽고 Python 으로 센다.

정의:
- 사건(event) = cluster_id, 없으면 -item_id. 사건 가중치 w = exp(-age_days / 7)
  (age 는 그 사건의 가장 최근 언급 기준).
- P(a) = Σw(a 가 나온 사건) / Σw(기간 안 모든 사건), P(ab) 도 같은 방식.
- NPMI = ln(P(ab) / (P(a)P(b))) / -ln(P(ab)), [-1, 1] 로 자른다. P(ab) = 1 이면 1.
- count = 함께 나온 사건 수(가중치 없음).

복잡도(개인용 규모 전제): 언급 M 행을 읽는 데 O(M). 쌍 집계는 모든 노드 쌍(O(N²))을 보지 않고
사건마다 그 사건의 노드 쌍만 센다 — O(Σ_e k_e²) (k_e = 사건 e 의 노드 수, 보통 수 개). 쌍 집계는
고른 노드 안에서만, center 이웃 집계는 center 가 나온 사건만 본다.
"""

import math
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from typing import cast

from sqlalchemy import ColumnElement, and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.db.models import Enrichment, Entity, EntityMention, Item, MetricSnapshot
from ai_radar.schemas import EntityKind, GraphEdge, GraphNode, GraphOut
from ai_radar.topics import TOPICS, TopicId

DECAY_DAYS = 7.0
NEW_WINDOW = timedelta(hours=48)
SURGE_METRIC_ORDER = ("stars", "downloads", "likes", "points")


@dataclass
class Window:
    """기간 안 언급을 사건 단위로 모은 것."""

    now: datetime
    days: int
    event_weight: dict[int, float] = field(default_factory=dict)
    entity_events: dict[int, set[int]] = field(default_factory=lambda: defaultdict(set))
    entity_topics: dict[int, Counter[str]] = field(default_factory=lambda: defaultdict(Counter))
    entity_items: dict[int, set[int]] = field(default_factory=lambda: defaultdict(set))

    @property
    def total_weight(self) -> float:
        return sum(self.event_weight.values())

    def weighted(self, entity_id: int) -> float:
        return sum(self.event_weight[e] for e in self.entity_events.get(entity_id, ()))

    def event_entities(self, among: set[int] | None = None) -> dict[int, list[int]]:
        out: dict[int, list[int]] = defaultdict(list)
        for ent, evs in self.entity_events.items():
            if among is not None and ent not in among:
                continue
            for ev in evs:
                out[ev].append(ent)
        return out


def event_id(item_id: int, cluster_id: int | None) -> int:
    return cluster_id if cluster_id is not None else -item_id


def decay(age_days: float) -> float:
    return math.exp(-max(age_days, 0.0) / DECAY_DAYS)


def build_window(
    rows: Iterable[tuple[int, int, int | None, datetime, str | None]], now: datetime, days: int
) -> Window:
    """(entity_id, item_id, cluster_id, seen_at, primary_label) 행 → Window. DB 없이 테스트 가능."""
    win = Window(now=now, days=days)
    newest: dict[int, datetime] = {}
    seen_items: set[tuple[int, int]] = set()
    for ent, item, cluster, seen_at, label in rows:
        ev = event_id(item, cluster)
        win.entity_events[ent].add(ev)
        if ev not in newest or seen_at > newest[ev]:
            newest[ev] = seen_at
        if (ent, item) not in seen_items:
            seen_items.add((ent, item))
            win.entity_items[ent].add(item)
            if label in TOPICS:
                win.entity_topics[ent][label] += 1
    for ev, at in newest.items():
        win.event_weight[ev] = decay((now - at).total_seconds() / 86400.0)
    return win


def item_time() -> ColumnElement[datetime]:
    """글이 올라온 시각(없으면 수집 시각). 타임바 막대와 구간 필터가 같은 기준을 쓴다."""
    return func.coalesce(Item.published_at, Item.collected_at)


async def load_window(
    session: AsyncSession,
    days: int,
    now: datetime,
    *,
    since: datetime | None = None,
    until: datetime | None = None,
) -> Window:
    """기간 안 언급 전체를 쿼리 한 번으로 읽는다(주 주제는 enrichment.labels[0]).

    since·until 이 없으면 수집 시각(seen_at) 기준 최근 days 일.
    있으면 글이 올라온 시각 기준 [since, until) 이고, 사건 가중치도 그 시각과 now 의 차이로 준다
    (호출하는 쪽이 now 를 구간 끝으로 넘긴다)."""
    if since is None and until is None:
        stmt = (
            select(
                EntityMention.entity_id,
                EntityMention.item_id,
                EntityMention.cluster_id,
                EntityMention.seen_at,
                Enrichment.labels,
            )
            .outerjoin(Enrichment, Enrichment.item_id == EntityMention.item_id)
            .where(EntityMention.seen_at >= now - timedelta(days=days))
        )
    else:
        at = item_time()
        lo = since if since is not None else (until or now) - timedelta(days=days)
        stmt = (
            select(
                EntityMention.entity_id,
                EntityMention.item_id,
                EntityMention.cluster_id,
                at,
                Enrichment.labels,
            )
            .join(Item, Item.id == EntityMention.item_id)
            .outerjoin(Enrichment, Enrichment.item_id == EntityMention.item_id)
            .where(at >= lo, at < (until or now))
        )
    rows = await session.execute(stmt)

    def primary(labels: object) -> str | None:
        if isinstance(labels, list) and labels and isinstance(labels[0], str):
            return labels[0]
        return None

    return build_window(((e, i, c, s, primary(lb)) for e, i, c, s, lb in rows), now=now, days=days)


def npmi(w_ab: float, w_a: float, w_b: float, total: float) -> float:
    if total <= 0 or w_ab <= 0 or w_a <= 0 or w_b <= 0:
        return -1.0
    p_ab, p_a, p_b = w_ab / total, w_a / total, w_b / total
    if p_ab >= 1.0:
        return 1.0
    value = math.log(p_ab / (p_a * p_b)) / -math.log(p_ab)
    return max(-1.0, min(1.0, value))


Pair = tuple[int, int]


@dataclass(frozen=True)
class Edge:
    source: int
    target: int
    weight: float
    count: int


def cooccurrence(
    win: Window,
    *,
    among: set[int] | None = None,
    anchor: int | None = None,
) -> list[Edge]:
    """사건별로 노드 쌍을 센다. among: 이 노드들 사이만, anchor: 이 노드가 낀 쌍만."""
    weights: dict[Pair, float] = defaultdict(float)
    counts: Counter[Pair] = Counter()
    if anchor is not None:
        events = win.entity_events.get(anchor, set())
        by_event = {
            ev: ents
            for ev, ents in win.event_entities(None if among is None else among | {anchor}).items()
            if ev in events
        }
    else:
        by_event = win.event_entities(among)
    for ev, ents in by_event.items():
        w = win.event_weight[ev]
        ents = sorted(set(ents))
        for i, a in enumerate(ents):
            for b in ents[i + 1 :]:
                if anchor is not None and anchor not in (a, b):
                    continue
                weights[(a, b)] += w
                counts[(a, b)] += 1
    total = win.total_weight
    marg: dict[int, float] = {}

    def w_of(e: int) -> float:
        if e not in marg:
            marg[e] = win.weighted(e)
        return marg[e]

    return [
        Edge(a, b, npmi(w_ab, w_of(a), w_of(b), total), counts[(a, b)])
        for (a, b), w_ab in weights.items()
    ]


def keep(edges: Iterable[Edge], min_count: int, min_npmi: float) -> list[Edge]:
    out = [e for e in edges if e.count >= min_count and e.weight >= min_npmi]
    out.sort(key=lambda e: (-e.weight, -e.count, e.source, e.target))
    return out


@dataclass(frozen=True)
class EntityMeta:
    id: int
    name: str
    kind: str
    entity_key: str | None
    first_seen: datetime


async def load_meta(session: AsyncSession, ids: Iterable[int]) -> dict[int, EntityMeta]:
    wanted = sorted(set(ids))
    if not wanted:
        return {}
    rows = await session.execute(
        select(Entity.id, Entity.name, Entity.kind, Entity.entity_key, Entity.first_seen).where(
            Entity.id.in_(wanted)
        )
    )
    return {r[0]: EntityMeta(*r) for r in rows}


def select_nodes(
    win: Window,
    meta: dict[int, EntityMeta],
    *,
    topic: str | None,
    kind: str | None,
    limit: int,
    center: int | None,
    min_count: int,
    min_npmi: float,
) -> list[int]:
    """필터(topic·kind) 통과 노드 중 가중 언급 상위 limit. center 는 항상, 그 이웃을 먼저."""

    def ok(e: int) -> bool:
        m = meta.get(e)
        if m is None:
            return False
        if kind and m.kind != kind:
            return False
        return not topic or win.entity_topics.get(e, Counter())[topic] > 0

    candidates = [e for e in win.entity_events if ok(e)]
    candidates.sort(key=lambda e: (-win.weighted(e), e))
    chosen: list[int] = []
    if center is not None and center in meta:
        chosen.append(center)
        nbrs = keep(cooccurrence(win, among=set(candidates), anchor=center), min_count, min_npmi)
        for edge in nbrs:
            other = edge.target if edge.source == center else edge.source
            if len(chosen) >= limit:
                break
            if other not in chosen:
                chosen.append(other)
    for e in candidates:
        if len(chosen) >= limit:
            break
        if e not in chosen:
            chosen.append(e)
    return chosen[:limit]


async def surges_for(session: AsyncSession, keys: Iterable[str], now: datetime) -> dict[str, float]:
    """entity_key 별 24시간 증가량.

    api/routes/surges.py 와 같은 규칙(최신 - 24~48시간 전 최신, 없으면 24시간 창 안 가장 오래된 값).
    지표는 stars > downloads > likes > points > 그 밖 순으로 하나 고른다."""
    wanted = sorted(set(keys))
    if not wanted:
        return {}
    cutoff = now - timedelta(hours=24)
    rows = await session.execute(
        select(
            MetricSnapshot.id,
            MetricSnapshot.entity_key,
            MetricSnapshot.metric,
            MetricSnapshot.value,
            MetricSnapshot.captured_at,
        )
        .where(
            and_(
                MetricSnapshot.entity_key.in_(wanted),
                MetricSnapshot.captured_at > now - timedelta(hours=48),
            )
        )
        .order_by(MetricSnapshot.captured_at, MetricSnapshot.id)
    )
    latest: dict[tuple[str, str], tuple[int, float]] = {}
    older: dict[tuple[str, str], tuple[int, float]] = {}
    oldest_in: dict[tuple[str, str], tuple[int, float]] = {}
    for sid, key, metric, value, at in rows:
        k = (key, metric)
        if at > cutoff:
            latest[k] = (sid, value)
            oldest_in.setdefault(k, (sid, value))
        else:
            older[k] = (sid, value)
    deltas: dict[str, dict[str, float]] = defaultdict(dict)
    for k, (sid, value) in latest.items():
        base = older.get(k) or oldest_in.get(k)
        if base is None or base[0] == sid:
            continue
        deltas[k[0]][k[1]] = value - base[1]
    out: dict[str, float] = {}
    for key, by_metric in deltas.items():
        for metric in (*SURGE_METRIC_ORDER, *sorted(by_metric)):
            if metric in by_metric:
                out[key] = by_metric[metric]
                break
    return out


def to_node(m: EntityMeta, win: Window, now: datetime, surge: dict[str, float]) -> GraphNode:
    topics = {
        cast(TopicId, t): c for t, c in win.entity_topics.get(m.id, Counter()).items() if c > 0
    }
    return GraphNode(
        id=m.id,
        name=m.name,
        kind=cast(EntityKind, m.kind),
        mentions=len(win.entity_events.get(m.id, ())),
        topics=topics,
        is_new=m.first_seen >= now - NEW_WINDOW,
        surge=surge.get(m.entity_key) if m.entity_key else None,
    )


async def build_graph(
    session: AsyncSession,
    *,
    now: datetime,
    days: int,
    topic: str | None = None,
    kind: str | None = None,
    min_npmi: float = 0.1,
    min_count: int = 2,
    limit: int = 200,
    center: int | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
) -> GraphOut:
    """since·until(타임바 구간)이 있으면 그 구간에 올라온 글만으로 그래프를 만든다.
    is_new·surge 는 구간과 상관없이 실제 now 기준이다."""
    if since is None and until is None:
        win = await load_window(session, days, now)
    else:
        end = min(until, now) if until is not None else now
        win = await load_window(session, days, end, since=since, until=end)
    ids = set(win.entity_events)
    if center is not None:
        ids.add(center)
    meta = await load_meta(session, ids)
    chosen = select_nodes(
        win,
        meta,
        topic=topic,
        kind=kind,
        limit=limit,
        center=center,
        min_count=min_count,
        min_npmi=min_npmi,
    )
    edges = keep(cooccurrence(win, among=set(chosen)), min_count, min_npmi)
    keys = [k for e in chosen if (k := meta[e].entity_key)]
    surge = await surges_for(session, keys, now)
    return GraphOut(
        nodes=[to_node(meta[e], win, now, surge) for e in chosen],
        edges=[
            GraphEdge(source=e.source, target=e.target, weight=e.weight, count=e.count)
            for e in edges
        ],
        days=days,
        total_entities=len(win.entity_events),
    )


def bucket_days(
    times: Iterable[datetime], *, now: datetime, days: int, tz_offset_min: int
) -> list[tuple[date, int]]:
    """현지 날짜별 건수. 오늘을 포함해 days 칸이고 빈 날은 0 이다. 범위 밖 시각은 버린다."""
    shift = timedelta(minutes=tz_offset_min)
    today = (now + shift).date()
    first = today - timedelta(days=days - 1)
    counts: Counter[date] = Counter()
    for t in times:
        d = (t + shift).date()
        if first <= d <= today:
            counts[d] += 1
    return [(first + timedelta(days=i), counts[first + timedelta(days=i)]) for i in range(days)]


async def timeline(
    session: AsyncSession, *, now: datetime, days: int, tz_offset_min: int
) -> list[tuple[date, int]]:
    """엔티티가 언급된 글을 올라온 날짜(현지)별로 센다. /graph 의 since·until 과 같은 시각 기준."""
    shift = timedelta(minutes=tz_offset_min)
    first_local = (now + shift).date() - timedelta(days=days - 1)
    start = datetime.combine(first_local, time.min, tzinfo=now.tzinfo) - shift
    at = item_time()
    rows = await session.scalars(
        select(at).where(
            at >= start,
            at <= now,
            Item.id.in_(select(EntityMention.item_id).distinct()),
        )
    )
    return bucket_days(rows.all(), now=now, days=days, tz_offset_min=tz_offset_min)


async def neighbors(
    session: AsyncSession, entity_id: int, *, now: datetime, days: int, limit: int = 20
) -> list[tuple[GraphNode, Edge]]:
    """entity_id 와 함께 나온 노드를 NPMI 순(같으면 사건 수)으로. 임계값 없음(count ≥ 1)."""
    win = await load_window(session, days, now)
    edges = keep(cooccurrence(win, anchor=entity_id), min_count=1, min_npmi=-1.0)[:limit]
    others = [e.target if e.source == entity_id else e.source for e in edges]
    meta = await load_meta(session, others)
    surge = await surges_for(session, (m.entity_key for m in meta.values() if m.entity_key), now)
    return [
        (to_node(meta[o], win, now, surge), e)
        for o, e in zip(others, edges, strict=True)
        if o in meta
    ]
