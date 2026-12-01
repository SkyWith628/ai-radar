"""쇼츠 한 편 옮기기(export → import)."""

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.db.models import Enrichment, Item, Short, ShortScript
from ai_radar.shorts import media
from ai_radar.shorts.transfer import _remap_beat, export_short, import_short, import_status

NOW = datetime.now(UTC)
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


def test_import_status_caps() -> None:
    assert import_status("scripted", has_voice=False) == "scripted"
    assert import_status("published", has_voice=True) == "voiced"
    assert import_status("voiced", has_voice=False) == "reviewed"
    assert import_status("approved", has_voice=True) == "approved"


def test_remap_beat_rewrites_refs() -> None:
    beat = {"item_id": 7, "say": "x", "on_screen": "", "source_refs": ["7:s1", "8:s2", "bad"]}
    out = _remap_beat(beat, {7: 1})
    assert out["item_id"] == 1 and out["source_refs"] == ["1:s1", "8:s2", "bad"]
    assert beat["item_id"] == 7  # 원본은 그대로


def _item(i: int, ext: str) -> Item:
    return Item(
        id=i,
        source="github",
        external_id=ext,
        kind="repo",
        url=f"https://x/{i}",
        canonical_url=f"https://x/{i}",
        title=f"title {i}",
        title_hash=f"h{i}",
        body="body",
        collected_at=NOW - timedelta(hours=3),
        metrics={"stars": 10},
        status="indexed",
    )


def _enr(i: int) -> Enrichment:
    return Enrichment(
        item_id=i,
        summary_ko=["요약."],
        labels=["AGENT"],
        entities=["A"],
        novelty=0.5,
        substance=0.5,
        relevance=0.5,
        score=0.7,
        model="m",
        prompt_version="enrich-v2@1",
    )


async def test_roundtrip(db_session: AsyncSession, tmp_path: Path) -> None:
    src_media, dst_media = str(tmp_path / "m1"), str(tmp_path / "m2")
    db_session.add(_item(3, "o/a"))
    await db_session.flush()
    db_session.add(_enr(3))
    db_session.add(
        Short(
            id=3,
            format="signal1",
            status="voiced",
            item_ids=[3],
            my_take="써 볼 만하다",
            voice_duration_s=31.5,
            render_path="/x.mp4",
        )
    )
    await db_session.flush()
    for v in (1, 2):
        db_session.add(
            ShortScript(
                short_id=3,
                version=v,
                hook="훅",
                title="t",
                description="d",
                hashtags=["AI"],
                beats=[{"item_id": 3, "say": "말", "on_screen": "", "source_refs": ["3:s1"]}],
                checks=[],
                edited=v == 2,
            )
        )
    sh = await db_session.get(Short, 3)
    assert sh is not None
    sh.voice_path = media.save_voice(src_media, 3, "audio/webm", b"webm")
    media.save_visual(src_media, 3, PNG)
    await db_session.commit()

    out = tmp_path / "bundle"
    b = await export_short(db_session, 3, out, src_media)
    assert b.voice_file == "voice.webm" and len(b.visual_files) == 1
    assert json.loads((out / "bundle.json").read_text())["short"]["my_take"] == "써 볼 만하다"
    with pytest.raises(SystemExit):  # 같은 폴더에 다시 쓰지 않는다
        await export_short(db_session, 3, out, src_media)

    # 받는 DB 흉내: 원래 쇼츠·항목을 지우고, 같은 외부 id 가 아닌 다른 항목이 id 3 을 차지
    await db_session.execute(delete(Short).where(Short.id == 3))
    await db_session.execute(delete(Item).where(Item.id == 3))
    await db_session.commit()
    db_session.expunge_all()
    db_session.add(_item(3, "other/z"))
    await db_session.commit()

    new_id, log = await import_short(db_session, out, dst_media, dry_run=True)
    assert new_id is None and await db_session.scalar(select(Short)) is None

    new_id, log = await import_short(db_session, out, dst_media)
    assert new_id is not None
    new = await db_session.get(Short, new_id)
    assert new is not None
    assert new.status == "voiced" and new.render_path is None and new.my_take == "써 볼 만하다"
    (new_item_id,) = new.item_ids
    assert new_item_id != 3
    assert (await db_session.get(Item, new_item_id)).external_id == "o/a"  # type: ignore[union-attr]
    assert await db_session.get(Enrichment, new_item_id) is not None
    scripts = (
        await db_session.scalars(
            select(ShortScript).where(ShortScript.short_id == new_id).order_by(ShortScript.version)
        )
    ).all()
    assert [s.version for s in scripts] == [1, 2] and scripts[1].edited
    assert scripts[0].beats[0]["source_refs"] == [f"{new_item_id}:s1"]
    assert media.voice_file(dst_media, new.voice_path) is not None
    assert len(media.list_visuals(dst_media, new_id)) == 1

    # 같은 묶음을 또 넣으면 항목은 재사용하고 쇼츠만 새로 생긴다
    again, log = await import_short(db_session, out, dst_media)
    assert again != new_id and any("이미 있음" in line for line in log)


async def test_import_rejects_bad_visual_name(db_session: AsyncSession, tmp_path: Path) -> None:
    out = tmp_path / "b"
    (out / "visual").mkdir(parents=True)
    (out / "bundle.json").write_text(
        json.dumps(
            {
                "version": 1,
                "exported_at": NOW.isoformat(),
                "short": {
                    "old_id": 1,
                    "format": "signal1",
                    "status": "scripted",
                    "item_ids": [],
                    "title": None,
                    "my_take": None,
                    "voice_duration_s": None,
                    "ai_disclosed": False,
                },
                "scripts": [],
                "items": [],
                "voice_file": None,
                "visual_files": ["../../evil.png"],
            }
        )
    )
    with pytest.raises(SystemExit):
        await import_short(db_session, out, str(tmp_path / "m"))
