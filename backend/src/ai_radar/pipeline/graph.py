"""지식그래프 1단계: 보강된 항목의 entities 로 노드·별칭·언급을 갱신한다. (백엔드 그래프 담당)

이름 통합 규칙(앞에서 결정되면 멈춤):
1. entity_key 일치(github:owner/repo, hf:org/model) → 같은 노드
2. 정규화한 이름이 entity_aliases 에 있음 → 같은 노드 (사람이 합친·뗀 결정 포함)
3. 버전이 다르면 다른 노드("Llama 3" ≠ "Llama 3.1")
4. 그 밖은 새 노드. 임베딩 유사도는 합치기 '제안'에만 쓰고 자동 병합하지 않는다.

세부 결정:
- 1번은 항목 자신이 레포(github repo·release)나 HF 모델일 때만 적용한다. 엔티티 이름이 그
  레포/모델의 `owner/name` 이나 `name` 과 정규화해서 같으면 그 entity_key 노드에 붙인다. 노드가
  없으면 만들되, 같은 `owner/name` 정규형을 가진 키 없는 노드가 이미 있으면 그 노드에 키를 붙인다
  (키가 이긴다). 짧은 이름(`name`)도 별칭으로 남겨 이후 HN·블로그 언급이 같은 노드로 오게 한다 —
  다만 이미 다른 노드의 별칭이면 빼앗지 않는다(합치기 제안으로 넘긴다).
- `entities.norm_name` 은 고유하므로 레포/모델 노드는 `owner/name` 정규형을 쓴다. `owner/` 를
  norm_name 에서 지우지 않는 이유: `a/utils` 와 `b/utils` 가 충돌한다. github·HF 가 같은
  `owner/name` 을 쓰면 뒤에 온 쪽은 norm_name 을 entity_key 자체로 둔다.
- 노드의 norm_name 은 언제나 그 노드의 별칭이기도 하다(불변식). merge/split 도 이를 지킨다.
- 항목의 언급은 매번 현재 entities 기준으로 다시 맞춘다: 새 언급은 넣고(ON CONFLICT DO NOTHING),
  더 이상 해석되지 않는 언급은 지운다(재보강 대비). 별칭에 사람이 내린 결정이 남아 있으므로
  다시 돌려도 merge/split 결과와 같은 곳으로 간다.
"""

import asyncio
import logging
import re
import unicodedata
from collections import Counter, defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from sqlalchemy import delete, func, select, text, tuple_, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar import embedding
from ai_radar.db.models import Enrichment, Entity, EntityAlias, EntityMention, Item

log = logging.getLogger("ai_radar.pipeline.graph")

NAME_MAX = 256
_CHUNK = 2000  # INSERT 한 번에 넣는 행 수(asyncpg 파라미터 상한 32767 아래)

_QUOTES = "\"'`“”‘’«»「」『』"
_LEAD_STRIP = _QUOTES + "()[]{}<>,;:!?*~|@ \t"
# 끝에서는 마침표도 지운다("llama.cpp." → "llama.cpp"). 앞의 마침표·끝의 '+'·'#'(C++, C#)는 남긴다.
_TRAIL_STRIP = _LEAD_STRIP + "."
_URL = re.compile(r"^(?:https?://)?(?:www\.)?(github\.com|huggingface\.co)/([^/\s]+)/([^/\s#?]+)")
_SEP = re.compile(r"[\s_\-‐-―]+")
_SLASH = re.compile(r"\s*/\s*")
# 글자↔숫자 경계에 공백: "GPT4o" == "GPT-4o" == "gpt 4 o". 숫자 사이 마침표("3.1")는 그대로.
_ALNUM_BOUNDARY = re.compile(r"(?<=[^\W\d_])(?=\d)|(?<=\d)(?=[^\W\d_])")


def norm_name(name: str) -> str:
    """별칭 비교용 정규화. 버전 숫자는 지우지 않는다.

    순서: NFKC → github/huggingface URL 은 `owner/name` 으로 → 앞뒤 따옴표·괄호·구두점 제거 →
    casefold → `_`·`-`·공백 묶음을 공백 하나로 → `/` 앞뒤 공백 제거 → 글자↔숫자 경계에 공백.
    "Llama-3.1" == "llama 3.1" 이지만 "Llama 3" ≠ "Llama 3.1". 빈 문자열이면 쓰지 않는 이름.
    """
    s = unicodedata.normalize("NFKC", name).strip()
    m = _URL.match(s)
    if m:
        repo = m.group(3)
        s = f"{m.group(2)}/{repo[:-4] if repo.lower().endswith('.git') else repo}"
    s = s.strip(_LEAD_STRIP).rstrip(_TRAIL_STRIP).lstrip(_LEAD_STRIP)
    s = s.casefold()
    s = _SEP.sub(" ", s).strip()
    s = _SLASH.sub("/", s)
    s = _ALNUM_BOUNDARY.sub(" ", s)
    s = _SEP.sub(" ", s).strip()
    return s[:NAME_MAX]


@dataclass(frozen=True)
class Identity:
    """항목 자신이 가리키는 레포/모델."""

    entity_key: str
    kind: str  # repo | model
    full_name: str  # owner/name

    @property
    def full_norm(self) -> str:
        return norm_name(self.full_name)

    @property
    def short_norm(self) -> str:
        return norm_name(self.full_name.rsplit("/", 1)[-1])

    def matches(self, n: str) -> bool:
        return bool(n) and n in (self.full_norm, self.short_norm)


GRAPH_LOCK_KEY = 7_324_001  # pg_advisory_xact_lock 키: 그래프 쓰기(워커 INDEX·합치기·떼기)를 직렬화


async def lock_graph(session: AsyncSession) -> None:
    """트랜잭션이 끝날 때까지 그래프 쓰기를 다른 트랜잭션과 겹치지 않게 한다.

    합치기가 워커가 막 넣은 언급을 CASCADE 로 지우는 경합을 막는다(READ COMMITTED 스냅샷 문제).
    """
    await session.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": GRAPH_LOCK_KEY})


def key_names(entity_key: str) -> tuple[str, str]:
    """entity_key(github:owner/repo, hf:org/model) 의 (전체, 짧은) 정규화 이름."""
    full = entity_key.split(":", 1)[-1]
    return norm_name(full), norm_name(full.rsplit("/", 1)[-1])


def item_identity(item: Item) -> Identity | None:
    """github repo(·release `owner/repo@tag`) → github:owner/repo, HF 모델 → hf:org/model."""
    ext = item.external_id or ""
    if item.source == "github" and item.kind == "repo" and "/" in ext:
        return Identity(f"github:{ext}", "repo", ext)
    if item.source == "github" and item.kind == "release" and "@" in ext:
        repo = ext.split("@", 1)[0]
        if "/" in repo:
            return Identity(f"github:{repo}", "repo", repo)
    if item.source == "hf" and item.kind == "model" and ext:
        return Identity(f"hf:{ext}", "model", ext)
    return None


def surface_forms(entities: Iterable[object]) -> list[tuple[str, str]]:
    """enrichment.entities → [(norm, 표기)] (같은 norm 은 처음 것만)."""
    out: list[tuple[str, str]] = []
    seen: set[str] = set()
    for raw in entities:
        if not isinstance(raw, str):
            continue
        n = norm_name(raw)
        if not n or n in seen:
            continue
        seen.add(n)
        out.append((n, " ".join(raw.split())[:NAME_MAX]))
    return out


# ---------------------------------------------------------------- 노드·별칭 만들기


class _Resolver:
    """한 번의 record_mentions 안에서 별칭·키 조회를 캐시하고 새 노드를 만든다."""

    def __init__(self, session: AsyncSession) -> None:
        self.s = session
        self.alias: dict[str, int] = {}
        self.keys: dict[str, int] = {}
        self.created: set[int] = set()
        self.paper_ids: set[int] = set()

    async def preload(self, norms: set[str], keys: set[str]) -> None:
        if norms:
            rows = await self.s.execute(
                select(EntityAlias.alias_norm, EntityAlias.entity_id).where(
                    EntityAlias.alias_norm.in_(norms)
                )
            )
            self.alias.update({a: e for a, e in rows})
        if keys:
            krows = await self.s.execute(
                select(Entity.entity_key, Entity.id).where(Entity.entity_key.in_(keys))
            )
            self.keys.update({k: e for k, e in krows if k is not None})

    async def add_alias(self, n: str, entity_id: int, source: str = "auto") -> bool:
        """없을 때만 넣는다(다른 노드의 별칭을 빼앗지 않는다). 넣었으면 True."""
        stmt = (
            insert(EntityAlias)
            .values(alias_norm=n, entity_id=entity_id, source=source)
            .on_conflict_do_nothing()
            .returning(EntityAlias.alias_norm)
        )
        inserted = (await self.s.execute(stmt)).scalar() is not None
        if inserted:
            self.alias[n] = entity_id
        return inserted

    async def _insert_entity(self, *, name: str, n: str, kind: str, key: str | None) -> int | None:
        stmt = (
            insert(Entity)
            .values(name=name, norm_name=n, kind=kind, entity_key=key, mention_count=0)
            .on_conflict_do_nothing()
            .returning(Entity.id)
        )
        eid = (await self.s.execute(stmt)).scalar()
        if eid is not None:
            self.created.add(eid)
        return eid

    async def by_name(self, n: str, surface: str, kind: str) -> int:
        """규칙 2·4: 별칭 → 그 노드, 없으면 새 노드 + auto 별칭."""
        eid = self.alias.get(n)
        if eid is None:
            eid = await self._insert_entity(name=surface or n, n=n, kind=kind, key=None)
            if eid is None:  # 동시 생성, 또는 norm_name 만 있고 별칭이 빠진 경우
                eid = await self.s.scalar(select(Entity.id).where(Entity.norm_name == n))
                if eid is None:
                    raise RuntimeError(f"entity for {n!r} could not be created")
            if not await self.add_alias(n, eid):
                owner = await self.s.scalar(
                    select(EntityAlias.entity_id).where(EntityAlias.alias_norm == n)
                )
                eid = owner if owner is not None else eid
                self.alias[n] = eid
        if kind == "paper":
            self.paper_ids.add(eid)
        return eid

    async def by_key(self, ident: Identity) -> int:
        """규칙 1: entity_key 노드(없으면 만들거나, 같은 owner/name 의 키 없는 노드를 승격).

        표시 이름은 refresh_entities 가 표기 빈도로 정한다."""
        eid = self.keys.get(ident.entity_key)
        if eid is None:
            full = ident.full_norm
            # 사람이 합친 결정이 별칭으로 남아 있을 수 있으니 별칭 주인을 먼저 본다
            owner = self.alias.get(full)
            if owner is None:
                owner = await self.s.scalar(
                    select(EntityAlias.entity_id).where(EntityAlias.alias_norm == full)
                )
            cond = Entity.id == owner if owner is not None else Entity.norm_name == full
            row = (await self.s.execute(select(Entity.id, Entity.entity_key).where(cond))).first()
            if row is not None and row[1] is None:
                eid = row[0]
                await self.s.execute(
                    update(Entity)
                    .where(Entity.id == eid)
                    .values(entity_key=ident.entity_key, kind=ident.kind)
                )
            else:
                n = full if row is None else ident.entity_key.casefold()[:NAME_MAX]
                eid = await self._insert_entity(
                    name=ident.full_name[:NAME_MAX], n=n, kind=ident.kind, key=ident.entity_key
                )
                if eid is None:
                    eid = await self.s.scalar(
                        select(Entity.id).where(Entity.entity_key == ident.entity_key)
                    )
                    if eid is None:
                        raise RuntimeError(f"entity for {ident.entity_key!r} could not be created")
                await self.add_alias(n, eid)
            self.keys[ident.entity_key] = eid
            await self.add_alias(full, eid)
            if ident.short_norm:
                await self.add_alias(ident.short_norm, eid)
        return eid


async def resolve_item(r: _Resolver, item: Item, entities: Iterable[object]) -> set[int]:
    ident = item_identity(item)
    title_norm = norm_name(item.title) if item.kind == "paper" else ""
    out: set[int] = set()
    for n, surface in surface_forms(entities):
        if ident is not None and ident.matches(n):
            out.add(await r.by_key(ident))
        else:
            kind = "paper" if title_norm and n == title_norm else "unknown"
            out.add(await r.by_name(n, surface, kind))
    return out


# ---------------------------------------------------------------- 집계 갱신


async def refresh_entities(session: AsyncSession, entity_ids: Iterable[int]) -> None:
    """mention_count·first/last_seen·표시 이름(가장 많이 쓰인 표기)을 언급에서 다시 계산한다.

    비용: 해당 노드들의 언급 수 M 에 비례(언급 항목의 entities 를 한 번 읽는다).
    """
    ids = sorted(set(entity_ids))
    if not ids:
        return
    stats = await session.execute(
        select(
            EntityMention.entity_id,
            func.count(),
            func.min(EntityMention.seen_at),
            func.max(EntityMention.seen_at),
        )
        .where(EntityMention.entity_id.in_(ids))
        .group_by(EntityMention.entity_id)
    )
    by_id = {e: (c, lo, hi) for e, c, lo, hi in stats}

    aliases: dict[int, set[str]] = defaultdict(set)
    for a, e in await session.execute(
        select(EntityAlias.alias_norm, EntityAlias.entity_id).where(EntityAlias.entity_id.in_(ids))
    ):
        aliases[e].add(a)
    names: dict[int, Counter[str]] = defaultdict(Counter)
    rows = await session.execute(
        select(EntityMention.entity_id, Enrichment.entities)
        .join(Enrichment, Enrichment.item_id == EntityMention.item_id)
        .where(EntityMention.entity_id.in_(ids))
    )
    for eid, ents in rows:
        for n, surface in surface_forms(ents or []):
            if n in aliases[eid]:
                names[eid][surface] += 1

    for eid in ids:
        count, lo, hi = by_id.get(eid, (0, None, None))
        values: dict[str, object] = {"mention_count": count}
        if hi is not None:
            values["last_seen"] = hi
            values["first_seen"] = func.least(Entity.first_seen, lo)
        if names[eid]:
            values["name"] = names[eid].most_common(1)[0][0]
        await session.execute(update(Entity).where(Entity.id == eid).values(**values))


async def fill_name_vectors(session: AsyncSession, entity_ids: Iterable[int] | None = None) -> int:
    """name_vector 가 비어 있는 노드를 한 번에 임베딩한다. 실패하면 비워 두고 다음에 다시 한다."""
    stmt = select(Entity.id, Entity.name).where(Entity.name_vector.is_(None))
    if entity_ids is not None:
        ids = sorted(set(entity_ids))
        if not ids:
            return 0
        stmt = stmt.where(Entity.id.in_(ids))
    rows = list(await session.execute(stmt))
    if not rows:
        return 0
    try:
        vectors = await asyncio.to_thread(embedding.embed, [name for _, name in rows])
    except Exception:
        log.exception("entity name embedding failed (%d names)", len(rows))
        return 0
    for (eid, _), vec in zip(rows, vectors, strict=True):
        await session.execute(update(Entity).where(Entity.id == eid).values(name_vector=vec))
    return len(rows)


# ---------------------------------------------------------------- 진입점


async def record_mentions(session: AsyncSession, item_ids: Sequence[int]) -> int:
    """item_ids 중 보강된 항목의 entities 를 노드·별칭·언급으로 upsert 한다(재실행 안전).

    커밋은 호출자. 새로 만든 언급 수를 돌려준다.
    """
    ids = sorted(set(item_ids))
    if not ids:
        return 0
    await lock_graph(session)
    rows = list(
        await session.execute(
            select(Item, Enrichment.entities, Enrichment.off_topic)
            .join(Enrichment, Enrichment.item_id == Item.id)
            .where(Item.id.in_(ids))
        )
    )
    if not rows:
        return 0
    # 주제 밖 항목은 엔티티가 없는 것으로 본다(이미 있던 언급은 아래 stale 정리에서 빠진다)
    pairs: list[tuple[Item, list[object]]] = [
        (item, [] if off else list(ents or [])) for item, ents, off in rows
    ]

    norms: set[str] = set()
    keys: set[str] = set()
    for item, ents in pairs:
        norms.update(n for n, _ in surface_forms(ents or []))
        ident = item_identity(item)
        if ident is not None:
            keys.add(ident.entity_key)
    r = _Resolver(session)
    await r.preload(norms, keys)

    resolved: dict[int, set[int]] = {}
    item_by_id: dict[int, Item] = {}
    for item, ents in pairs:
        item_by_id[item.id] = item
        resolved[item.id] = await resolve_item(r, item, ents or [])

    if r.paper_ids:
        await session.execute(
            update(Entity)
            .where(Entity.id.in_(r.paper_ids), Entity.kind == "unknown")
            .values(kind="paper")
        )

    # 기존 언급과 비교: 새로 생긴 것은 넣고, 더는 해석되지 않는 것은 지운다.
    existing = set(
        await session.execute(
            select(EntityMention.entity_id, EntityMention.item_id).where(
                EntityMention.item_id.in_(list(resolved))
            )
        )
    )
    wanted = {(e, i) for i, es in resolved.items() for e in es}
    stale = existing - wanted
    touched = {e for e, _ in wanted | stale}
    if stale:
        await session.execute(
            delete(EntityMention).where(
                tuple_(EntityMention.entity_id, EntityMention.item_id).in_(sorted(stale))
            )
        )
    new_rows = [
        {
            "entity_id": e,
            "item_id": i,
            "cluster_id": item_by_id[i].cluster_id,
            "seen_at": item_by_id[i].collected_at,
        }
        for e, i in sorted(wanted - existing)
    ]
    added = 0
    for start in range(0, len(new_rows), _CHUNK):
        res = await session.execute(
            insert(EntityMention)
            .values(new_rows[start : start + _CHUNK])
            .on_conflict_do_nothing()
            .returning(EntityMention.entity_id)
        )
        added += len(res.all())
    # 항목이 나중에 다른 묶음에 들어갔으면 언급의 cluster_id 도 따라간다
    await session.execute(
        update(EntityMention)
        .where(
            EntityMention.item_id == Item.id,
            Item.id.in_(list(resolved)),
            EntityMention.cluster_id.is_distinct_from(Item.cluster_id),
        )
        .values(cluster_id=Item.cluster_id)
        .execution_options(synchronize_session=False)
    )

    await refresh_entities(session, touched)
    await fill_name_vectors(session, touched)
    await session.flush()
    return added
