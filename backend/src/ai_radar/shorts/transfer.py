"""쇼츠 한 편을 다른 DB 로 옮긴다(맥 → Windows 데스크탑처럼 DB 를 통째로 복원하지 않을 때).

    python -m ai_radar.shorts.transfer export --short 3 --out ~/ai-radar-shorts/export/short-3
    python -m ai_radar.shorts.transfer import --dir ~/ai-radar-shorts/export/short-3 [--dry-run]

묶음 폴더 = bundle.json(쇼츠·대본 전 버전·다루는 항목과 보강) + voice.<ext> + visual/<이름>.
- 항목은 (source, external_id)로 찾는다. 받는 DB 에 이미 있으면 그 항목을 쓰고(보강이 없을 때만
  묶음의 보강을 넣는다), 없으면 새로 넣는다(묶음·임베딩·지식그래프 언급 없이, cluster 는 비운다).
- 쇼츠는 새 id 로 들어간다. 상태는 최대 voiced 까지만 옮기고 렌더·게시 정보는 버린다
  (렌더 파일은 옮기지 않으므로 받는 쪽에서 다시 렌더·체크리스트를 거친다). 사람이 쓴 my_take,
  대본 버전·사실 확인 결과는 그대로 옮긴다.
- 음성·실물 화면 파일은 받는 쪽 settings.shorts_media_dir 아래 새 id 로 복사한다.
비밀(키)은 묶음에 들어가지 않는다. 항목 본문(body)은 들어간다.
"""

import argparse
import asyncio
import json
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any, Final, cast, get_args

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.config import settings
from ai_radar.db.models import Enrichment, Item, Short, ShortScript
from ai_radar.db.session import SessionLocal
from ai_radar.schemas import ShortFormat, ShortStatus
from ai_radar.shorts import media

BUNDLE_VERSION: Final = 1
STATUSES: Final[tuple[ShortStatus, ...]] = get_args(ShortStatus)
MAX_IMPORT_STATUS: Final[ShortStatus] = "voiced"

ITEM_FIELDS: Final = (
    "source",
    "external_id",
    "kind",
    "url",
    "canonical_url",
    "title",
    "title_hash",
    "raw_summary",
    "body",
    "body_hash",
    "published_at",
    "collected_at",
    "metrics",
    "status",
    "error",
)
ENRICH_FIELDS: Final = (
    "summary_ko",
    "labels",
    "entities",
    "novelty",
    "substance",
    "relevance",
    "score",
    "off_topic",
    "model",
    "prompt_version",
    "created_at",
)
SCRIPT_FIELDS: Final = (
    "version",
    "hook",
    "beats",
    "title",
    "description",
    "hashtags",
    "checks",
    "edited",
    "model",
    "prompt_version",
    "created_at",
)


class BundleItem(BaseModel):
    old_id: int
    item: dict[str, Any]
    enrichment: dict[str, Any] | None


class BundleShort(BaseModel):
    old_id: int
    format: ShortFormat
    status: ShortStatus
    item_ids: list[int]
    title: str | None
    my_take: str | None
    voice_duration_s: float | None
    ai_disclosed: bool


class Bundle(BaseModel):
    version: int = Field(ge=1, le=BUNDLE_VERSION)
    exported_at: datetime
    short: BundleShort
    scripts: list[dict[str, Any]]
    items: list[BundleItem]
    voice_file: str | None  # 묶음 폴더 기준 파일 이름
    visual_files: list[str]  # visual/ 아래 이름(올린 순서)


def _row(obj: object, fields: tuple[str, ...]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for f in fields:
        v = getattr(obj, f)
        out[f] = v.isoformat() if isinstance(v, datetime) else v
    return out


def _parse_dt(
    row: dict[str, Any], keys: tuple[str, ...], fields: tuple[str, ...]
) -> dict[str, Any]:
    """묶음의 dict 에서 알려진 칸만 남기고(id·외래 키는 버린다) 시각 문자열을 datetime 으로."""
    out = {k: row[k] for k in fields if k in row}
    for k in keys:
        if isinstance(out.get(k), str):
            out[k] = datetime.fromisoformat(out[k])
    return out


# ---------------------------------------------------------------- export


async def export_short(
    session: AsyncSession, short_id: int, out_dir: Path, media_dir: str
) -> Bundle:
    short = await session.get(Short, short_id)
    if short is None:
        raise SystemExit(f"쇼츠 #{short_id} 가 없습니다.")
    await asyncio.to_thread(_prepare_out, out_dir)
    scripts = (
        await session.scalars(
            select(ShortScript)
            .where(ShortScript.short_id == short.id)
            .order_by(ShortScript.version)
        )
    ).all()
    items: list[BundleItem] = []
    for iid in short.item_ids:
        item = await session.get(Item, int(iid))
        if item is None:
            raise SystemExit(f"항목 #{iid} 가 DB 에 없습니다.")
        enr = await session.get(Enrichment, item.id)
        items.append(
            BundleItem(
                old_id=item.id,
                item=_row(item, ITEM_FIELDS),
                enrichment=_row(enr, ENRICH_FIELDS) if enr else None,
            )
        )

    voice_name, visuals = await asyncio.to_thread(
        _copy_media_out, media_dir, short.id, short.voice_path, short.format, out_dir
    )

    bundle = Bundle(
        version=BUNDLE_VERSION,
        exported_at=datetime.now().astimezone(),
        short=BundleShort(
            old_id=short.id,
            format=cast(ShortFormat, short.format),
            status=cast(ShortStatus, short.status),
            item_ids=[int(i) for i in short.item_ids],
            title=short.title,
            my_take=short.my_take,
            voice_duration_s=short.voice_duration_s if voice_name else None,
            ai_disclosed=short.ai_disclosed,
        ),
        scripts=[_row(s, SCRIPT_FIELDS) for s in scripts],
        items=items,
        voice_file=voice_name,
        visual_files=visuals,
    )
    await asyncio.to_thread(
        (out_dir / "bundle.json").write_text, bundle.model_dump_json(indent=2), "utf-8"
    )
    return bundle


def _prepare_out(out_dir: Path) -> None:
    if out_dir.exists() and any(out_dir.iterdir()):
        raise SystemExit(f"{out_dir} 가 비어 있지 않습니다. 새 폴더를 주세요.")
    out_dir.mkdir(parents=True, exist_ok=True)


def _copy_media_out(
    media_dir: str, short_id: int, voice_path: str | None, fmt: str, out_dir: Path
) -> tuple[str | None, list[str]]:
    voice_name: str | None = None
    found = media.voice_file(media_dir, voice_path)
    if found is not None:
        voice_name = f"voice{found[0].suffix.lower()}"
        shutil.copyfile(found[0], out_dir / voice_name)
    visuals = media.list_visuals(media_dir, short_id) if fmt == "signal1" else []
    if visuals:
        (out_dir / "visual").mkdir()
        for name in visuals:
            vf = media.visual_file(media_dir, short_id, name)
            if vf is not None:
                shutil.copyfile(vf[0], out_dir / "visual" / name)
    return voice_name, visuals


# ---------------------------------------------------------------- import


def load_bundle(src: Path) -> Bundle:
    return Bundle.model_validate_json((src / "bundle.json").read_text(encoding="utf-8"))


def import_status(exported: ShortStatus, has_voice: bool) -> ShortStatus:
    """옮긴 뒤 상태: 렌더 파일이 없으니 voiced 이상은 voiced 로, 음성이 없으면 reviewed 까지."""
    cap = MAX_IMPORT_STATUS if has_voice else "reviewed"
    return STATUSES[min(STATUSES.index(exported), STATUSES.index(cap))]


async def _upsert_item(session: AsyncSession, b: BundleItem) -> tuple[int, bool]:
    """(받는 DB 의 항목 id, 새로 넣었는지)."""
    row = _parse_dt(b.item, ("published_at", "collected_at"), ITEM_FIELDS)
    existing = await session.scalar(
        select(Item).where(Item.source == row["source"], Item.external_id == row["external_id"])
    )
    created = existing is None
    item = existing or Item(**row, cluster_id=None)
    if created:
        session.add(item)
        await session.flush()
    if b.enrichment is not None and await session.get(Enrichment, item.id) is None:
        session.add(
            Enrichment(item_id=item.id, **_parse_dt(b.enrichment, ("created_at",), ENRICH_FIELDS))
        )
    return item.id, created


def _check_media(src: Path, bundle: Bundle) -> None:
    """묶음 파일 이름·형식을 미리 확인한다(DB 를 건드리기 전에)."""
    if bundle.voice_file is not None:
        ext = Path(bundle.voice_file).suffix.lstrip(".").lower()
        if bundle.voice_file != f"voice.{ext}" or ext not in media.EXT_TYPES:
            raise SystemExit(f"음성 파일 이름이 규칙 밖입니다: {bundle.voice_file}")
        if not (src / bundle.voice_file).is_file():
            raise SystemExit(f"음성 파일이 없습니다: {bundle.voice_file}")
    for name in bundle.visual_files:
        path = src / "visual" / name
        if (
            not media.VISUAL_NAME.fullmatch(name)
            or not path.is_file()
            or media.sniff_image(path.read_bytes()[:16]) is None
        ):
            raise SystemExit(f"실물 화면 파일이 없거나 이미지가 아닙니다: {name}")


async def import_short(
    session: AsyncSession, src: Path, media_dir: str, *, dry_run: bool = False
) -> tuple[int | None, list[str]]:
    """(새 쇼츠 id, 사람이 읽을 기록). dry_run 이면 DB·파일을 바꾸지 않는다."""
    bundle = await asyncio.to_thread(load_bundle, src)
    await asyncio.to_thread(_check_media, src, bundle)
    log: list[str] = []
    id_map: dict[int, int] = {}
    for b in bundle.items:
        new_id, created = await _upsert_item(session, b)
        id_map[b.old_id] = new_id
        log.append(
            f"항목 #{b.old_id} → #{new_id} ({'새로 넣음' if created else '이미 있음'}): "
            f"{b.item.get('title', '')[:60]}"
        )

    has_voice = bundle.voice_file is not None
    status = import_status(bundle.short.status, has_voice)
    short = Short(
        format=bundle.short.format,
        status=status,
        item_ids=[id_map[i] for i in bundle.short.item_ids],
        title=bundle.short.title,
        my_take=bundle.short.my_take,
        voice_duration_s=bundle.short.voice_duration_s if has_voice else None,
        ai_disclosed=bundle.short.ai_disclosed,
    )
    session.add(short)
    await session.flush()
    for sc in bundle.scripts:
        row = _parse_dt(sc, ("created_at",), SCRIPT_FIELDS)
        # 대본의 근거 표시("<item_id>:s3")도 새 항목 id 로 바꾼다
        row["beats"] = [_remap_beat(beat, id_map) for beat in row["beats"]]
        session.add(ShortScript(short_id=short.id, **row))
    log.append(
        f"쇼츠 #{bundle.short.old_id} → #{short.id} ({bundle.short.format}, "
        f"{bundle.short.status} → {status}, 대본 {len(bundle.scripts)}개 버전)"
    )

    if dry_run:
        await session.rollback()
        log.append("dry-run: 아무것도 저장하지 않았습니다.")
        return None, log

    if has_voice:
        assert bundle.voice_file is not None
        ext = Path(bundle.voice_file).suffix.lstrip(".").lower()
        data = await asyncio.to_thread((src / bundle.voice_file).read_bytes)
        rel = await asyncio.to_thread(
            media.save_voice, media_dir, short.id, media.EXT_TYPES[ext], data
        )
        short.voice_path = rel
        log.append(f"음성 → {rel}")
    for name in bundle.visual_files:
        img = await asyncio.to_thread((src / "visual" / name).read_bytes)
        await asyncio.to_thread(media.save_visual, media_dir, short.id, img)
    if bundle.visual_files:
        log.append(f"실물 화면 {len(bundle.visual_files)}장 → visual/{short.id}/")
    await session.commit()
    return short.id, log


def _remap_beat(beat: dict[str, Any], id_map: dict[int, int]) -> dict[str, Any]:
    out = dict(beat)
    if out.get("item_id") is not None:
        out["item_id"] = id_map.get(int(out["item_id"]), out["item_id"])
    refs: list[str] = []
    for ref in out.get("source_refs", []):
        head, sep, tail = str(ref).partition(":")
        if sep and head.isdigit() and int(head) in id_map:
            refs.append(f"{id_map[int(head)]}:{tail}")
        else:
            refs.append(str(ref))
    out["source_refs"] = refs
    return out


# ---------------------------------------------------------------- CLI


async def _run(a: argparse.Namespace, path: Path) -> None:
    async with SessionLocal() as s:
        if a.cmd == "export":
            b = await export_short(s, a.short, path, settings.shorts_media_dir)
            print(
                json.dumps(
                    {
                        "out": str(path),
                        "short": b.short.old_id,
                        "status": b.short.status,
                        "items": [i.old_id for i in b.items],
                        "scripts": len(b.scripts),
                        "voice": b.voice_file,
                        "visuals": len(b.visual_files),
                    },
                    ensure_ascii=False,
                )
            )
        else:
            new_id, log = await import_short(s, path, settings.shorts_media_dir, dry_run=a.dry_run)
            print("\n".join(log))
            if new_id is not None:
                print(f"완료: 쇼츠 #{new_id}")


def main() -> None:
    p = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("export", help="쇼츠 한 편을 묶음 폴더로 내보낸다")
    e.add_argument("--short", type=int, required=True)
    e.add_argument("--out", required=True)
    i = sub.add_parser("import", help="묶음 폴더를 이 DB 에 새 쇼츠로 넣는다")
    i.add_argument("--dir", required=True)
    i.add_argument("--dry-run", action="store_true")
    a = p.parse_args()
    asyncio.run(_run(a, Path(a.out if a.cmd == "export" else a.dir).expanduser()))


if __name__ == "__main__":
    main()
