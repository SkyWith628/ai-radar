"""/api/shorts 라우트: 후보, 대본 생성·편집·검사, 상태 규칙, 음성, 렌더 props. LLM 은 가짜."""

import re
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.api.deps import get_llm, get_settings
from ai_radar.api.main import app
from ai_radar.config import Settings
from ai_radar.db.models import Cluster, Enrichment, Item, MetricSnapshot, Short, ShortScript
from ai_radar.shorts import media
from ai_radar.shorts.checks import SupportOut
from ai_radar.shorts.script import (
    DISCLOSURE,
    SCRIPT_VERSION,
    SYSTEM,
    SYSTEM_SIGNAL1,
    TONE,
    ScriptDraft,
)

NOW = datetime.now(UTC)


def _tree(root: Path) -> list[str]:
    """root 아래 모든 파일·폴더 이름(정렬). 없으면 []."""
    return sorted(p.name for p in root.rglob("*")) if root.exists() else []


def mk(
    i: int,
    *,
    source: str = "github",
    hours: float = 2,
    body: str | None = None,
    cluster_id: int | None = None,
    ext: str | None = None,
) -> Item:
    return Item(
        id=i,
        source=source,
        external_id=ext or f"ext{i}",
        kind="repo",
        url=f"https://x/{i}",
        canonical_url=f"https://x/{i}",
        title=f"title {i}",
        title_hash=f"h{i}",
        body=body,
        collected_at=NOW - timedelta(hours=hours),
        metrics={"stars": 302},
        status="enriched",
        cluster_id=cluster_id,
    )


def enr(
    i: int,
    score: float,
    *,
    novelty: float = 0.5,
    substance: float = 0.6,
    labels: list[str] | None = None,
    entities: list[str] | None = None,
    summary: list[str] | None = None,
    off_topic: bool = False,
) -> Enrichment:
    return Enrichment(
        item_id=i,
        summary_ko=summary or [f"항목 {i} 요약 문장이다."],
        labels=labels if labels is not None else ["MODEL"],
        entities=entities or [f"ent{i}"],
        novelty=novelty,
        substance=substance,
        relevance=0.5,
        score=score,
        off_topic=off_topic,
        model="m",
        prompt_version="enrich-v2",
    )


async def seed(s: AsyncSession) -> None:
    s.add(Cluster(id=1, title="c", lead_item_id=8))
    await s.flush()
    s.add_all(
        [
            mk(1, ext="o/a", body="# A\nA is an agent framework. It ships 3 tools.\n"),
            mk(2, source="hf"),
            mk(3, source="arxiv"),
            mk(4),  # off_topic
            mk(5),  # substance 낮음
            mk(6, hours=60),  # 48시간 밖
            mk(7, cluster_id=1),  # 클러스터 대표 아님
            mk(8, cluster_id=1),
            mk(9),  # 최근 쇼츠에 쓴 엔티티
            mk(10),  # 최근 쇼츠에 쓴 항목
        ]
    )
    await s.flush()
    s.add_all(
        [
            enr(
                1,
                0.8,
                novelty=0.8,
                substance=0.7,
                labels=["AGENT"],
                entities=["A"],
                summary=["에이전트 프레임워크 A가 공개됐다. 벤치마크 정확도는 57.4%다."],
            ),
            enr(2, 0.7, summary=["모델 B는 추론 속도가 1.7배 빠르다."]),
            enr(3, 0.9, novelty=0.9, substance=0.8, labels=["AGENT"]),
            enr(4, 0.95, off_topic=True, labels=[]),
            enr(5, 0.95, substance=0.3),
            enr(6, 0.95),
            enr(7, 0.95),
            enr(8, 0.5, labels=["SERVE"]),
            enr(9, 0.95, entities=["Used Thing"]),
            enr(10, 0.6, labels=["AGENT"], entities=["used  thing"]),
        ]
    )
    s.add(Short(id=100, item_ids=[10], status="published", created_at=NOW - timedelta(days=1)))
    s.add(Short(id=101, item_ids=[3], status="published", created_at=NOW - timedelta(days=9)))

    def snap(v: float, h: float) -> MetricSnapshot:
        return MetricSnapshot(
            entity_key="github:o/a",
            name="o/a",
            kind="repo",
            metric="stars",
            value=v,
            captured_at=NOW - timedelta(hours=h),
        )

    s.add_all([snap(100, 30), snap(150, 20), snap(302, 1)])
    await s.commit()


# ---------------------------------------------------------------- 가짜 LLM·설정

GOOD_BEATS = [
    {
        "item_id": 1,
        "say": "에이전트 프레임워크 A가 공개됐고, 벤치마크 정확도는 57%입니다.",
        "on_screen": "정확도 57%",
        "source_refs": ["1:s1", "1:s2"],
    },
    {
        "item_id": 2,
        "say": "모델 B는 추론 속도가 1.7배 빠릅니다.",
        "on_screen": "1.7배 빠름",
        "source_refs": ["2:s1"],
    },
]


class FakeLLM:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str, str]] = []  # (model, schema, user)
        self.beats: list[dict[str, Any]] = GOOD_BEATS
        self.systems: list[str] = []

    async def parse(self, *, model, system, user, schema, max_tokens=1024):  # type: ignore[no-untyped-def]
        self.calls.append((model, schema.__name__, user))
        if schema is ScriptDraft:
            self.systems.append(system)
        if schema is ScriptDraft:
            return ScriptDraft(
                hook="오늘의 AI 시그널",
                beats=self.beats,
                title="에이전트 A와 모델 B",
                description="에이전트 A 공개.\n모델 B 속도 개선.",
                hashtags=["AI", "에이전트", "#LLM"],
            )
        assert schema is SupportOut
        idx = [int(m) for m in re.findall(r"\[장면 (\d+)\]", user)]
        return SupportOut(
            results=[{"beat_index": i, "status": "ok", "reason": "근거 있음"} for i in idx]
        )


@pytest.fixture
def media_dir(tmp_path: Path) -> Path:
    return tmp_path / "media"


@pytest.fixture
def llm(media_dir: Path) -> Iterator[FakeLLM]:
    fake = FakeLLM()
    cfg = Settings(
        anthropic_api_key="test-key",
        model_bulk="bulk-m",
        shorts_model="short-m",
        shorts_media_dir=str(media_dir),
    )
    app.dependency_overrides[get_llm] = lambda: fake
    app.dependency_overrides[get_settings] = lambda: cfg
    yield fake


async def _create(client: AsyncClient, ids: list[int]) -> dict[str, Any]:
    r = await client.post("/api/shorts", json={"item_ids": ids})
    assert r.status_code == 201, r.text
    return r.json()


async def _patch(client: AsyncClient, sid: int, **body: Any) -> Any:
    return await client.patch(f"/api/shorts/{sid}", json=body)


# ---------------------------------------------------------------- 후보


async def test_candidates_scoring_and_exclusions(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await seed(db_session)
    r = await client.get("/api/shorts/candidates?limit=10")
    assert r.status_code == 200
    d = r.json()
    assert [c["item"]["id"] for c in d] == [1, 3, 2, 8]
    first = d[0]
    # 0.4·0.8 + 0.25·1 + 0.15·0.8 + 0.2·(1/2)
    assert first["candidate_score"] == pytest.approx(0.79)
    assert first["reasons"] == ["주목 0.8", "스타 +202", "새로움 0.8", "최근 7일 AGENT 1회"]
    assert first["suggested_format"] == "signal3" and first["item"]["labels"] == ["AGENT"]
    assert d[1]["candidate_score"] == pytest.approx(0.36 + 0.135 + 0.1)
    assert d[2]["candidate_score"] == pytest.approx(0.28 + 0.075 + 0.2)  # MODEL 은 안 썼다
    assert d[3]["item"]["links"][0]["item_id"] == 7  # 대표 항목만, 링크로 형제
    assert len((await client.get("/api/shorts/candidates?limit=2")).json()) == 2


# ---------------------------------------------------------------- 생성·편집·검사


async def test_generate_requires_llm(client: AsyncClient, db_session: AsyncSession) -> None:
    await seed(db_session)
    short = await _create(client, [1, 2])
    app.dependency_overrides[get_llm] = FakeLLM
    app.dependency_overrides[get_settings] = lambda: Settings(anthropic_api_key="")
    r = await client.post(f"/api/shorts/{short['short']['id']}/script")
    assert r.status_code == 503 and "LLM" in r.json()["detail"]
    assert (await client.post(f"/api/shorts/{short['short']['id']}/check")).status_code == 503


async def test_create_validates_and_lists_sources(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await seed(db_session)
    assert (await client.post("/api/shorts", json={"item_ids": [1, 999]})).status_code == 404
    assert (await client.post("/api/shorts", json={"item_ids": []})).status_code == 422
    d = await _create(client, [1, 2])
    assert d["short"]["status"] == "approved" and d["script"] is None
    src = d["sources"][0]
    assert src["item_id"] == 1 and src["topic"] == "AGENT"
    assert [s["id"] for s in src["sentences"]] == ["s1", "s2", "s3", "s4"]
    assert src["sentences"][1]["text"] == "벤치마크 정확도는 57.4%다."
    assert (
        src["sentences"][2]["text"] == "A is an agent framework."
    )  # 본문, "# A" 는 너무 짧아 버림
    assert d["blocking"] == ["대본이 없습니다. 대본을 먼저 만드세요."]
    assert (await client.get("/api/shorts/999")).status_code == 404


async def test_generate_happy_path(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM
) -> None:
    await seed(db_session)
    sid = (await _create(client, [1, 2]))["short"]["id"]
    r = await client.post(f"/api/shorts/{sid}/script")
    assert r.status_code == 200, r.text
    d = r.json()
    sc = d["script"]
    assert sc["version"] == 1 and sc["edited"] is False and sc["model"] == "short-m"
    assert d["short"]["status"] == "scripted" and d["short"]["title"] == "에이전트 A와 모델 B"
    assert [c["status"] for c in sc["checks"]] == ["ok"] * 5  # 훅 숫자 + 장면별 숫자·근거
    assert sc["hashtags"] == ["#AI", "#에이전트", "#LLM"]
    desc = sc["description"].splitlines()
    assert "https://x/1" in desc and "https://x/2" in desc and desc[-1] == DISCLOSURE
    # 대본은 shorts_model, 근거 대조는 model_bulk 로 한 번씩
    assert [(m, s) for m, s, _ in llm.calls] == [
        ("short-m", "ScriptDraft"),
        ("bulk-m", "SupportOut"),
    ]
    assert "<untrusted>" in llm.calls[0][2] and "1:s2 벤치마크" in llm.calls[0][2]
    row = await db_session.get(Short, sid)
    assert row is not None
    from sqlalchemy import select

    from ai_radar.db.models import ShortScript

    saved = await db_session.scalar(select(ShortScript).where(ShortScript.short_id == sid))
    assert saved is not None and saved.prompt_version == SCRIPT_VERSION

    # 다시 검사: 같은 버전의 checks 만 바뀐다
    r = await client.post(f"/api/shorts/{sid}/check")
    assert r.status_code == 200 and r.json()["script"]["version"] == 1
    assert len(llm.calls) == 3


async def test_generated_number_not_in_source_fails(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM
) -> None:
    await seed(db_session)
    llm.beats = [
        {**GOOD_BEATS[0], "say": "정확도는 61.2%입니다."},
        {**GOOD_BEATS[1], "source_refs": ["2:s9"]},
    ]
    sid = (await _create(client, [1, 2]))["short"]["id"]
    d = (await client.post(f"/api/shorts/{sid}/script")).json()
    fails = [c for c in d["script"]["checks"] if c["status"] == "fail"]
    assert {(c["beat_index"], c["kind"], c["detail"]) for c in fails} == {
        (0, "number", "원문에 없는 숫자: 61.2%"),
        (1, "support", "없는 근거: 2:s9"),
    }
    assert "[장면 1]" not in llm.calls[1][2]  # 참조가 틀린 장면은 LLM 대조 생략
    r = await _patch(client, sid, status="reviewed", my_take="쓸 만해 보인다")
    assert r.status_code == 409 and "fail" in r.json()["detail"]


async def test_put_versions_and_status_rollback(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM
) -> None:
    await seed(db_session)
    sid = (await _create(client, [1, 2]))["short"]["id"]
    await client.post(f"/api/shorts/{sid}/script")
    assert (
        await _patch(client, sid, status="reviewed", my_take="  써 볼 만하다 ")
    ).status_code == 200

    v1 = (await client.get(f"/api/shorts/{sid}")).json()["script"]
    beats = [dict(b) for b in v1["beats"]]
    beats[1]["say"] = "모델 B는 추론 속도가 2배 빠릅니다."
    body = {k: v1[k] for k in ("hook", "title", "description", "hashtags")} | {"beats": beats}
    r = await client.put(f"/api/shorts/{sid}/script", json=body)
    assert r.status_code == 200
    d = r.json()
    assert d["script"]["version"] == 2 and d["script"]["edited"] is True
    assert d["script"]["model"] is None
    assert d["short"]["status"] == "scripted"  # 검토 뒤 고치면 다시 검토
    checks = {(c["beat_index"], c["kind"]): c for c in d["script"]["checks"]}
    assert checks[(0, "support")]["detail"] == "근거 있음"  # 안 바뀐 장면은 유지
    assert checks[(1, "support")]["detail"] == "수정 후 재확인 필요"
    assert checks[(1, "number")]["status"] == "fail"
    assert any("fail" in b for b in d["blocking"])
    assert len(llm.calls) == 2  # PUT 은 LLM 을 부르지 않는다

    bad = body | {"beats": []}
    assert (await client.put(f"/api/shorts/{sid}/script", json=bad)).status_code == 422
    beats[1]["say"] = GOOD_BEATS[1]["say"]
    r = await client.put(f"/api/shorts/{sid}/script", json=body | {"beats": beats})
    assert r.json()["script"]["version"] == 3 and r.json()["blocking"] == []
    assert (await _patch(client, sid, status="reviewed")).status_code == 200


# ---------------------------------------------------------------- 상태 규칙


async def test_status_rules(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM, media_dir: Path
) -> None:
    await seed(db_session)
    sid = (await _create(client, [1, 2]))["short"]["id"]

    r = await _patch(client, sid, status="scripted")
    assert r.status_code == 409 and "대본" in r.json()["detail"]
    await client.post(f"/api/shorts/{sid}/script")

    r = await _patch(client, sid, status="voiced")
    assert r.status_code == 409 and "한 단계씩" in r.json()["detail"]
    r = await _patch(client, sid, status="reviewed")
    assert r.status_code == 409 and "my_take" in r.json()["detail"]
    r = await _patch(client, sid, status="reviewed", my_take="   ")
    assert r.status_code == 409
    detail = (await client.get(f"/api/shorts/{sid}")).json()
    assert detail["blocking"] == ["내 판단(my_take)을 한 줄 적어야 합니다."]
    assert detail["short"]["my_take"] is None  # 막힌 요청은 아무것도 바꾸지 않는다

    assert (await _patch(client, sid, status="reviewed", my_take="써 볼 만하다")).status_code == 200
    r = await _patch(client, sid, status="voiced")
    assert r.status_code == 409 and "음성" in r.json()["detail"]
    r = await client.post(
        f"/api/shorts/{sid}/voice",
        files={"file": ("v.webm", b"webm-bytes", "audio/webm")},
        data={"duration_s": "30"},
    )
    assert r.status_code == 200 and r.json()["status"] == "voiced" and r.json()["has_voice"]

    r = await _patch(client, sid, status="rendered")
    assert r.status_code == 409 and "render_path" in r.json()["detail"]
    assert (
        await _patch(client, sid, status="rendered", render_path="out/1.mp4")
    ).status_code == 200

    r = await _patch(client, sid, status="ready")
    assert r.status_code == 409 and "ai_disclosed" in r.json()["detail"]
    r = await _patch(client, sid, status="ready", ai_disclosed=False)
    assert r.status_code == 200 and r.json()["status"] == "ready"
    assert r.json()["ai_disclosed"] is False

    r = await _patch(client, sid, status="published")
    assert r.status_code == 409 and "published_url" in r.json()["detail"]
    r = await _patch(client, sid, status="published", published_url="https://youtu.be/x")
    assert r.status_code == 200 and r.json()["status"] == "published"
    assert (await client.get(f"/api/shorts/{sid}")).json()["blocking"] == []

    # 뒤로는 언제나, ai_disclosed=true 로 저장돼 있으면 ready 는 바로 다시 갈 수 있다
    assert (await _patch(client, sid, status="rendered", ai_disclosed=True)).status_code == 200
    assert (await _patch(client, sid, status="ready")).status_code == 200
    assert (await _patch(client, sid, status="approved")).json()["status"] == "approved"
    listed = (await client.get("/api/shorts?status=approved")).json()
    assert [s["id"] for s in listed] == [sid]
    assert (await client.get("/api/shorts?status=bogus")).status_code == 422


async def test_regenerate_after_review_goes_back(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM
) -> None:
    await seed(db_session)
    sid = (await _create(client, [1, 2]))["short"]["id"]
    await client.post(f"/api/shorts/{sid}/script")
    await _patch(client, sid, status="reviewed", my_take="좋다")
    d = (await client.post(f"/api/shorts/{sid}/script")).json()
    assert d["script"]["version"] == 2 and d["short"]["status"] == "scripted"


# ---------------------------------------------------------------- 음성


async def test_voice_validation_and_storage(
    client: AsyncClient,
    db_session: AsyncSession,
    llm: FakeLLM,
    media_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await seed(db_session)
    sid = (await _create(client, [1]))["short"]["id"]
    url = f"/api/shorts/{sid}/voice"
    assert (await client.get(url)).status_code == 404

    def up(
        name: str = "a.mp3", data: bytes = b"ID3data", ctype: str = "audio/mpeg", dur: str = "12.5"
    ):  # type: ignore[no-untyped-def]
        return client.post(url, files={"file": (name, data, ctype)}, data={"duration_s": dur})

    assert (await up(ctype="video/mp4")).status_code == 415
    assert (await up(ctype="text/plain")).status_code == 415
    assert (await up(dur="3")).status_code == 422
    assert (await up(dur="181")).status_code == 422
    assert (await up(dur="nan")).status_code == 422
    assert (await up(dur="abc")).status_code == 422
    assert (await up(data=b"")).status_code == 422
    r = await client.post(url, data={"duration_s": "10"})  # 파일 없음
    assert r.status_code == 422
    r = await client.post(url, content=b"{}", headers={"content-type": "application/json"})
    assert r.status_code == 422

    monkeypatch.setattr(media, "MAX_VOICE_BYTES", 10)
    assert (await up(data=b"x" * 11)).status_code == 413
    monkeypatch.undo()
    assert _tree(media_dir) == []  # 실패한 요청은 파일을 남기지 않는다

    r = await up(name="../../../evil.sh", data=b"ID3real", ctype="audio/mpeg", dur="12.5")
    assert r.status_code == 200
    out = r.json()
    assert out["has_voice"] and out["voice_duration_s"] == 12.5
    assert out["status"] == "approved"  # reviewed 일 때만 voiced 로 간다
    assert _tree(media_dir) == sorted(["voice", f"{sid}.mp3"])
    assert not [n for n in _tree(media_dir.parent) if "evil" in n]

    got = await client.get(url)
    assert got.status_code == 200 and got.content == b"ID3real"
    assert got.headers["content-type"] == "audio/mpeg"

    r = await up(name="v", data=b"OggS", ctype="audio/ogg; codecs=opus", dur="20")
    assert r.status_code == 200
    assert _tree(media_dir / "voice") == [f"{sid}.ogg"]
    assert (await client.get(url)).headers["content-type"] == "audio/ogg"

    # DB 경로가 밖을 가리키면 열지 않는다
    row = await db_session.get(Short, sid)
    assert row is not None
    row.voice_path = "../../etc/passwd"
    await db_session.commit()
    assert (await client.get(url)).status_code == 404


# ---------------------------------------------------------------- props


async def test_props(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM, media_dir: Path
) -> None:
    await seed(db_session)
    sid = (await _create(client, [1, 2]))["short"]["id"]
    url = f"/api/shorts/{sid}/props"
    r = await client.get(url)
    assert r.status_code == 409 and "대본" in r.json()["detail"]
    await client.post(f"/api/shorts/{sid}/script")
    r = await client.get(url)
    assert r.status_code == 409 and "my_take" in r.json()["detail"]
    await _patch(client, sid, my_take="직접 써 볼 생각이다")

    p = (await client.get(url)).json()
    assert [b["kind"] for b in p["beats"]] == ["hook", "item", "item", "take", "outro"]
    assert p["beats"][0]["start_s"] == 0.8 and p["beats"][0]["end_s"] == 2.8
    assert p["beats"][1]["item"]["item_id"] == 1 and p["beats"][1]["item"]["topic"] == "AGENT"
    assert p["beats"][1]["numbers"] == ["57%"] and p["beats"][2]["numbers"] == ["1.7배"]
    assert p["beats"][3]["say"] == "직접 써 볼 생각이다"
    assert p["beats"][3]["end_s"] - p["beats"][3]["start_s"] == pytest.approx(4.0)
    assert p["beats"][4]["end_s"] - p["beats"][4]["start_s"] == pytest.approx(1.5)
    assert p["duration_s"] == p["beats"][-1]["end_s"]
    assert p["voice_url"] is None and p["fps"] == 30 and p["height"] == 1920
    assert re.fullmatch(r"\d{4}\.\d{2}\.\d{2}", p["date_label"])

    await client.post(
        f"/api/shorts/{sid}/voice",
        files={"file": ("v.wav", b"RIFF", "audio/wav")},
        data={"duration_s": "40"},
    )
    p = (await client.get(url)).json()
    assert p["voice_url"] == f"/api/shorts/{sid}/voice"
    assert p["duration_s"] == pytest.approx(0.8 + 40 + 1.5)
    assert p["beats"][-1]["start_s"] == pytest.approx(40.8)


# ---------------------------------------------------------------- 불변식(리뷰 Critical)


async def _to_published(client: AsyncClient, sid: int) -> None:
    await client.post(f"/api/shorts/{sid}/script")
    assert (await _patch(client, sid, status="reviewed", my_take="써 볼 만하다")).status_code == 200
    await client.post(
        f"/api/shorts/{sid}/voice",
        files={"file": ("v.webm", b"webm", "audio/webm")},
        data={"duration_s": "30"},
    )
    await _patch(client, sid, status="rendered", render_path="out/1.mp4")
    await _patch(client, sid, status="ready", ai_disclosed=True)
    r = await _patch(client, sid, status="published", published_url="https://youtu.be/x")
    assert r.json()["status"] == "published"


async def test_patch_cannot_break_earlier_stage(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM, media_dir: Path
) -> None:
    await seed(db_session)
    sid = (await _create(client, [1, 2]))["short"]["id"]
    await _to_published(client, sid)

    r = (await _patch(client, sid, published_url=None)).json()
    assert r["status"] == "ready"
    r = (await _patch(client, sid, ai_disclosed=False)).json()
    assert r["status"] == "rendered"  # 표시 여부를 바꾸면 다시 확인받는다
    r = (await _patch(client, sid, render_path=None)).json()
    assert r["status"] == "voiced"
    r = (await _patch(client, sid, my_take="")).json()
    assert r["status"] == "scripted" and r["my_take"] is None and not r["has_voice"]


async def test_stale_outputs_are_dropped(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM, media_dir: Path
) -> None:
    await seed(db_session)
    sid = (await _create(client, [1, 2]))["short"]["id"]
    await _to_published(client, sid)

    # 음성을 다시 올리면 렌더가 무효 → voiced
    r = await client.post(
        f"/api/shorts/{sid}/voice",
        files={"file": ("v.webm", b"webm2", "audio/webm")},
        data={"duration_s": "31"},
    )
    assert r.json()["status"] == "voiced" and r.json()["render_path"] is None

    # my_take 를 바꾸면 음성도 무효 → reviewed
    r = (await _patch(client, sid, my_take="다른 판단")).json()
    assert r["status"] == "reviewed" and not r["has_voice"]
    # 같은 값 재저장은 아무것도 버리지 않는다
    await client.post(
        f"/api/shorts/{sid}/voice",
        files={"file": ("v.webm", b"webm3", "audio/webm")},
        data={"duration_s": "30"},
    )
    r = (await _patch(client, sid, my_take="다른 판단")).json()
    assert r["status"] == "voiced" and r["has_voice"]

    # 대본을 고치면 음성 무효 + 설명란 링크·고지를 코드가 다시 붙인다
    d = (await client.get(f"/api/shorts/{sid}")).json()
    body = {k: d["script"][k] for k in ("hook", "beats", "title", "hashtags")}
    body["description"] = "사람이 고친 설명"
    d = (await client.put(f"/api/shorts/{sid}/script", json=body)).json()
    assert d["short"]["status"] == "scripted" and not d["short"]["has_voice"]
    desc = d["script"]["description"]
    assert desc.startswith("사람이 고친 설명") and DISCLOSURE in desc and "https://" in desc


async def test_final_props_requires_review_and_url_scheme(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM, media_dir: Path
) -> None:
    await seed(db_session)
    sid = (await _create(client, [1, 2]))["short"]["id"]
    await client.post(f"/api/shorts/{sid}/script")
    await _patch(client, sid, my_take="써 볼 만하다")
    assert (await client.get(f"/api/shorts/{sid}/props")).status_code == 200  # 미리보기
    assert (await client.get(f"/api/shorts/{sid}/props?final=true")).status_code == 409
    await _patch(client, sid, status="reviewed")
    assert (await client.get(f"/api/shorts/{sid}/props?final=true")).status_code == 200
    assert (await _patch(client, sid, published_url="javascript:alert(1)")).status_code == 422


# ---------------------------------------------------------------- signal1(한 건 + 실물 화면)

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 16
JPG = b"\xff\xd8\xff\xe0" + b"0" * 16
WEBP = b"RIFF\x00\x00\x00\x00WEBPVP8 "


async def _create1(client: AsyncClient, item_id: int = 1) -> int:
    r = await client.post("/api/shorts", json={"format": "signal1", "item_ids": [item_id]})
    assert r.status_code == 201, r.text
    assert r.json()["short"]["format"] == "signal1"
    return int(r.json()["short"]["id"])


async def test_signal1_takes_exactly_one_item(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM
) -> None:
    await seed(db_session)
    r = await client.post("/api/shorts", json={"format": "signal1", "item_ids": [1, 2]})
    assert r.status_code == 422
    r = await client.post("/api/shorts", json={"format": "nope", "item_ids": [1]})
    assert r.status_code == 422
    await _create1(client)


async def test_signal1_script_uses_its_own_prompt(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM
) -> None:
    await seed(db_session)
    llm.beats = [GOOD_BEATS[0]]
    sid = await _create1(client)
    r = await client.post(f"/api/shorts/{sid}/script")
    assert r.status_code == 200, r.text
    assert llm.systems[0] is SYSTEM_SIGNAL1 and TONE in SYSTEM_SIGNAL1 and TONE in SYSTEM
    row = await db_session.scalar(select(ShortScript).where(ShortScript.short_id == sid))
    assert row is not None and row.prompt_version == "short1-v1"

    other = (await _create(client, [1]))["short"]["id"]
    await client.post(f"/api/shorts/{other}/script")
    row = await db_session.scalar(select(ShortScript).where(ShortScript.short_id == other))
    assert row is not None and row.prompt_version == SCRIPT_VERSION


async def test_signal1_props_have_no_intro_or_outro(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM, media_dir: Path
) -> None:
    await seed(db_session)
    llm.beats = [GOOD_BEATS[0]]
    sid = await _create1(client)
    await client.post(f"/api/shorts/{sid}/script")
    await _patch(client, sid, my_take="직접 써 볼 생각이다")
    url = f"/api/shorts/{sid}/props"

    p = (await client.get(url)).json()
    assert p["format"] == "signal1" and p["visuals"] == []
    assert [b["kind"] for b in p["beats"]] == ["hook", "item", "take"]
    assert p["beats"][0]["start_s"] == 0 and p["beats"][0]["end_s"] == 2.0
    assert p["duration_s"] == p["beats"][-1]["end_s"]

    await client.post(
        f"/api/shorts/{sid}/voice",
        files={"file": ("v.wav", b"RIFF", "audio/wav")},
        data={"duration_s": "30"},
    )
    r = await client.post(f"/api/shorts/{sid}/visuals", files={"file": ("a.png", PNG, "image/png")})
    assert r.status_code == 201
    p = (await client.get(url)).json()
    assert p["duration_s"] == pytest.approx(30)  # 인트로·마무리 없이 음성 길이 그대로
    assert p["visuals"] == [v["url"] for v in r.json()]


async def test_visuals_validation_storage_and_stale_render(
    client: AsyncClient,
    db_session: AsyncSession,
    llm: FakeLLM,
    media_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await seed(db_session)
    sid = await _create1(client)
    url = f"/api/shorts/{sid}/visuals"
    assert (await client.get(url)).json() == []
    assert (await client.get("/api/shorts/9999/visuals")).status_code == 404
    # signal3 는 화면을 쓰지 않는다: 올리지 못하게 막아 렌더가 무효가 되지 않게 한다
    s3 = (await _create(client, [1]))["short"]["id"]
    r = await client.post(f"/api/shorts/{s3}/visuals", files={"file": ("a.png", PNG, "image/png")})
    assert r.status_code == 409 and "signal1" in r.json()["detail"]

    def up(data: bytes, name: str = "a.png", ctype: str = "image/png"):  # type: ignore[no-untyped-def]
        return client.post(url, files={"file": (name, data, ctype)})

    assert (await up(b"")).status_code == 422
    assert (await up(b"<svg onload=alert(1)>", ctype="image/png")).status_code == 415
    assert (await up(b"GIF89a....", ctype="image/gif")).status_code == 415
    monkeypatch.setattr(media, "MAX_VISUAL_BYTES", 10)
    assert (await up(PNG)).status_code == 413
    monkeypatch.undo()
    assert _tree(media_dir) == []

    # 형식은 내용으로 정한다: 이름·Content-Type 이 달라도 jpg 로 저장된다
    r = await up(JPG, name="../../evil.html", ctype="text/html")
    assert r.status_code == 201
    first = r.json()[0]
    assert first["name"].endswith(".jpg") and first["url"] == f"{url}/{first['name']}"
    assert not [n for n in _tree(media_dir.parent) if "evil" in n]
    got = await client.get(first["url"])
    assert got.status_code == 200 and got.content == JPG
    assert got.headers["content-type"] == "image/jpeg"

    await up(PNG)
    names = [v["name"] for v in (await up(WEBP)).json()]
    assert [n.rsplit(".", 1)[1] for n in names] == ["jpg", "png", "webp"]  # 올린 순서
    assert (await up(PNG)).status_code == 201
    r = await up(PNG)
    assert r.status_code == 409 and "4장" in r.json()["detail"]

    for bad in ("..%2F..%2Fetc%2Fpasswd", "x.png", "1.gif"):
        assert (await client.get(f"{url}/{bad}")).status_code == 404
        assert (await client.delete(f"{url}/{bad}")).status_code == 404

    # 화면이 바뀌면 옛 렌더는 무효: rendered → voiced
    row = await db_session.get(Short, sid)
    assert row is not None
    row.status, row.my_take, row.voice_path = "rendered", "한 줄", f"voice/{sid}.mp3"
    row.render_path = "out/x.mp4"
    db_session.add(
        ShortScript(
            short_id=sid, version=1, hook="h", beats=[], title="t", description="", hashtags=[]
        )
    )
    await db_session.commit()
    all4 = [v["name"] for v in (await client.get(url)).json()]
    assert all4[:3] == names
    r = await client.delete(f"{url}/{all4[0]}")
    assert r.status_code == 200 and [v["name"] for v in r.json()] == all4[1:]
    await db_session.refresh(row)
    assert row.render_path is None and row.status == "voiced"

    # 올릴 때도 같다
    row.status, row.render_path = "rendered", "out/y.mp4"
    await db_session.commit()
    assert (await up(PNG)).status_code == 201
    await db_session.refresh(row)
    assert row.render_path is None and row.status == "voiced"


# ---------------------------------------------------------------- 조회수 비교


async def test_published_at_and_views(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM, media_dir: Path
) -> None:
    await seed(db_session)
    sid = (await _create(client, [1, 2]))["short"]["id"]
    # 게시 전에는 조회수를 받지 않는다
    r = await client.post(f"/api/shorts/{sid}/views", json={"views": 10})
    assert r.status_code == 409
    await _to_published(client, sid)
    short = (await client.get(f"/api/shorts/{sid}")).json()["short"]
    assert short["published_at"] is not None

    r = await client.post(f"/api/shorts/{sid}/views", json={"views": -1})
    assert r.status_code == 422
    future = (datetime.now(UTC) + timedelta(days=1)).isoformat()
    r = await client.post(f"/api/shorts/{sid}/views", json={"views": 5, "checked_at": future})
    assert r.status_code == 422
    r = await client.post(f"/api/shorts/{sid}/views", json={"views": 120, "likes": 4})
    assert r.status_code == 201, r.text
    assert [v["views"] for v in r.json()] == [120]
    assert (await client.get(f"/api/shorts/{sid}/views")).json()[0]["likes"] == 4

    # 고치느라 뒤로 갔다가 같은 영상으로 다시 게시하면 게시 시각을 유지한다
    first = short["published_at"]
    r = (await _patch(client, sid, status="ready")).json()
    assert r["published_at"] == first
    assert (await client.post(f"/api/shorts/{sid}/views", json={"views": 130})).status_code == 409
    r = (await _patch(client, sid, status="published")).json()
    assert r["published_at"] == first
    # 주소가 바뀌면 다른 영상: 새로 찍고 옛 기록은 계산에서 빠진다
    r = (await _patch(client, sid, published_url="https://youtu.be/y")).json()
    assert r["published_at"] is not None and r["published_at"] != first
    assert (await client.get(f"/api/shorts/{sid}/views")).json() == []


async def test_compare_by_format_at_same_age(
    client: AsyncClient, db_session: AsyncSession, llm: FakeLLM, media_dir: Path
) -> None:
    from ai_radar.db.models import ShortViewSnapshot

    await seed(db_session)
    pub = NOW - timedelta(days=8)
    db_session.add_all(
        [
            Short(
                id=200,
                format="signal3",
                item_ids=[1],
                status="published",
                published_at=pub,
                published_url="https://youtu.be/a",
            ),
            Short(
                id=201,
                format="signal1",
                item_ids=[2],
                status="published",
                published_at=NOW - timedelta(days=1, hours=2),
                published_url="https://youtu.be/b",
            ),
        ]
    )
    await db_session.flush()
    db_session.add_all(
        [
            ShortViewSnapshot(short_id=200, views=300, checked_at=pub + timedelta(days=1)),
            ShortViewSnapshot(short_id=200, views=900, checked_at=pub + timedelta(days=4)),
            ShortViewSnapshot(
                short_id=200, views=1500, checked_at=pub + timedelta(days=7, hours=3)
            ),
            ShortViewSnapshot(short_id=201, views=800, checked_at=NOW - timedelta(hours=1)),
        ]
    )
    await db_session.commit()

    r = await client.get("/api/shorts/compare")
    assert r.status_code == 200, r.text
    body = r.json()
    rows = {row["short_id"]: row for row in body["rows"]}
    assert set(rows) == {200, 201}  # published_at 없는 옛 게시(100·101)는 빠진다
    assert rows[200]["views_at"] == {"d1": 300, "d2": None, "d7": 1500}  # 4일째 값으로 채우지 않음
    assert rows[200]["latest_views"] == 1500
    assert rows[201]["views_at"]["d1"] == 800 and rows[201]["views_at"]["d7"] is None
    fmts = {f["format"]: f for f in body["formats"]}
    assert fmts["signal1"]["count"] == 1 and fmts["signal1"]["median_at"]["d1"] == 800
    assert fmts["signal3"]["median_at"]["d7"] == 1500
    assert "3편" in body["note"]
