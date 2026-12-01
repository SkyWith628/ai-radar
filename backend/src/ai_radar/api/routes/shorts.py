"""쇼츠 0단계 API. 사람이 반드시 검토하도록 상태 전환을 서버가 막는다(409).

상태 규칙(schemas.ShortStatus):
- 뒤로 가는 전환은 언제나 허용. 앞으로는 한 단계씩, 조건을 만족할 때만.
- scripted: 대본 있음 / reviewed: 최신 대본에 fail 검사 없음 + my_take 있음 / voiced: 음성 있음
  / rendered: render_path 있음 / published: published_url 있음
- ready: AI 사용 표시를 사람이 확인했어야 한다. DB 의 ai_disclosed 는 기본값 False 라
  "아직 안 정함"과 "표시 안 함"을 구분할 수 없으므로,
  ready 로 가는 PATCH 에 ai_disclosed(true/false)를 같이 보내거나 이미 true 로 저장돼 있어야 한다.
- 대본을 다시 만들거나(POST) 고치면(PUT) reviewed 이후 상태는 scripted 로 돌아간다.
- 불변식: 어떤 변경 뒤에도 현재 상태까지의 모든 단계 조건이 성립해야 한다(_settle).
  깨지면 조건이 성립하는 마지막 단계로 내린다. 예) published 에서 my_take 를 지우면 scripted.
- 산출물이 낡으면 버린다: 대본이나 my_take 가 바뀌면 음성·렌더 포인터를, 음성이 바뀌면 렌더
  포인터를 비운다(파일은 지우지 않는다 — 다음 업로드·렌더가 덮어쓴다).
  실물 화면(visuals)을 올리거나 지워도 렌더 포인터를 비운다.
- published_at: published 로 처음 들어갈 때 찍는다(_sync_published). 고치느라 뒤로 갔다가 같은
  영상으로 다시 게시해도 유지하고(조회수는 영상에 이어 쌓이므로), published_url 이 바뀌면 비운다.
  조회수는 published 일 때만 받고, 계산에는 checked_at >= published_at 인 기록만 쓴다.
  형식 비교는 GET /shorts/compare.
"""

import asyncio
import math
from datetime import UTC, datetime
from typing import Annotated, Final, cast, get_args

import anthropic
from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ai_radar.api.deps import LLMDep, SessionDep, SettingsDep
from ai_radar.config import Settings
from ai_radar.db.models import Enrichment, Item, Short, ShortScript, ShortViewSnapshot
from ai_radar.schemas import (
    Beat,
    CandidateOut,
    Check,
    CompareFormat,
    CompareOut,
    CompareRow,
    RenderItem,
    RenderProps,
    ScriptIn,
    ScriptOut,
    ShortCreateIn,
    ShortDetailOut,
    ShortFormat,
    ShortOut,
    ShortPatchIn,
    ShortSource,
    ShortStatus,
    ViewsIn,
    ViewSnapshotOut,
    VisualOut,
)
from ai_radar.shorts import media
from ai_radar.shorts import views as view_stats
from ai_radar.shorts.candidates import find_candidates
from ai_radar.shorts.checks import edited_checks, full_checks, has_fail, number_results
from ai_radar.shorts.script import SCRIPT_VERSIONS, compose_description, generate_script
from ai_radar.shorts.sources import build_source, metrics_of, primary_topic
from ai_radar.shorts.timing import build_props
from ai_radar.topics import SourceId

router = APIRouter(prefix="/shorts", tags=["shorts"])

STATUSES: Final[tuple[ShortStatus, ...]] = get_args(ShortStatus)
REVIEWED_AT: Final = STATUSES.index("reviewed")
LLM_OFF: Final = "LLM이 꺼져 있습니다. ANTHROPIC_API_KEY와 모델 설정을 확인하세요."


# ---------------------------------------------------------------- 조회 헬퍼


async def _short(session: AsyncSession, short_id: int) -> Short:
    short = await session.get(Short, short_id)
    if short is None:
        raise HTTPException(status_code=404, detail="쇼츠를 찾을 수 없습니다.")
    return short


async def _latest(session: AsyncSession, short_id: int) -> ShortScript | None:
    return await session.scalar(
        select(ShortScript)
        .where(ShortScript.short_id == short_id)
        .order_by(ShortScript.version.desc())
        .limit(1)
    )


async def _rows(session: AsyncSession, item_ids: list[int]) -> list[tuple[Item, Enrichment | None]]:
    res = await session.execute(
        select(Item, Enrichment)
        .outerjoin(Enrichment, Enrichment.item_id == Item.id)
        .where(Item.id.in_(item_ids))
    )
    by_id = {r[0].id: (r[0], r[1]) for r in res.all()}
    return [by_id[i] for i in item_ids if i in by_id]


async def _sources(session: AsyncSession, short: Short) -> list[ShortSource]:
    return [build_source(item, enr) for item, enr in await _rows(session, list(short.item_ids))]


def _script_in(row: ShortScript) -> ScriptIn:
    return ScriptIn.model_validate(
        {
            "hook": row.hook,
            "beats": row.beats,
            "title": row.title,
            "description": row.description,
            "hashtags": row.hashtags,
        }
    )


def _checks(row: ShortScript | None) -> list[Check]:
    return [Check.model_validate(c) for c in row.checks or []] if row else []


def _short_out(s: Short) -> ShortOut:
    return ShortOut(
        id=s.id,
        format=cast(ShortFormat, s.format),
        status=cast(ShortStatus, s.status),
        item_ids=list(s.item_ids),
        title=s.title,
        my_take=s.my_take,
        has_voice=bool(s.voice_path),
        voice_duration_s=s.voice_duration_s,
        render_path=s.render_path,
        published_url=s.published_url,
        published_at=s.published_at,
        ai_disclosed=s.ai_disclosed,
        created_at=s.created_at,
        updated_at=s.updated_at,
    )


def _script_out(row: ShortScript) -> ScriptOut:
    return ScriptOut(
        version=row.version,
        hook=row.hook,
        beats=[Beat.model_validate(b) for b in row.beats],
        title=row.title,
        description=row.description,
        hashtags=list(row.hashtags),
        checks=_checks(row),
        edited=row.edited,
        model=row.model,
        created_at=row.created_at,
    )


# ---------------------------------------------------------------- 상태 규칙


def requirements(
    target: ShortStatus,
    *,
    script: ShortScript | None,
    my_take: str | None,
    voice_path: str | None,
    render_path: str | None,
    published_url: str | None,
    disclosure_confirmed: bool,
) -> list[str]:
    """target 으로 (한 단계 앞으로) 가려면 남은 조건. 비면 갈 수 있다."""
    missing: list[str] = []
    if target == "scripted" and script is None:
        missing.append("대본이 없습니다. 대본을 먼저 만드세요.")
    elif target == "reviewed":
        if script is None:
            missing.append("대본이 없습니다.")
        elif has_fail(_checks(script)):
            missing.append("최신 대본에 실패한 사실 확인(fail)이 있습니다.")
        if not (my_take or "").strip():
            missing.append("내 판단(my_take)을 한 줄 적어야 합니다.")
    elif target == "voiced" and not voice_path:
        missing.append("음성 파일이 없습니다.")
    elif target == "rendered" and not render_path:
        missing.append("렌더 결과 경로(render_path)가 없습니다.")
    elif target == "ready" and not disclosure_confirmed:
        missing.append("AI 사용 표시 여부(ai_disclosed)를 확인해 같은 요청에 보내야 합니다.")
    elif target == "published" and not published_url:
        missing.append("게시 주소(published_url)가 없습니다.")
    return missing


def _next(status: str) -> ShortStatus | None:
    i = STATUSES.index(cast(ShortStatus, status))
    return STATUSES[i + 1] if i + 1 < len(STATUSES) else None


def blocking(short: Short, script: ShortScript | None) -> list[str]:
    nxt = _next(short.status)
    if nxt is None:
        return []
    return requirements(
        nxt,
        script=script,
        my_take=short.my_take,
        voice_path=short.voice_path,
        render_path=short.render_path,
        published_url=short.published_url,
        disclosure_confirmed=short.ai_disclosed,
    )


def _back_to_scripted(short: Short) -> None:
    """대본이 바뀌면 사람 검토를 다시 받아야 하고, 옛 대본으로 녹음·렌더한 결과는 무효다."""
    if short.status == "approved" or STATUSES.index(cast(ShortStatus, short.status)) >= REVIEWED_AT:
        short.status = "scripted"
    _drop_voice(short)
    _sync_published(short)


def _sync_published(short: Short) -> None:
    if short.status == "published" and short.published_at is None:
        short.published_at = datetime.now(UTC)


def _drop_voice(short: Short) -> None:
    short.voice_path, short.voice_duration_s = None, None
    short.render_path = None


def _settle(short: Short, script: ShortScript | None, *, disclosure_ok: bool = True) -> None:
    """현재 상태까지의 단계 조건을 처음부터 다시 확인해, 깨진 단계 바로 앞으로 내린다."""
    cur = STATUSES.index(cast(ShortStatus, short.status))
    for i in range(1, cur + 1):
        missing = requirements(
            STATUSES[i],
            script=script,
            my_take=short.my_take,
            voice_path=short.voice_path,
            render_path=short.render_path,
            published_url=short.published_url,
            disclosure_confirmed=disclosure_ok,
        )
        if missing:
            short.status = STATUSES[i - 1]
            break
    _sync_published(short)


async def _detail(session: AsyncSession, short: Short) -> ShortDetailOut:
    script = await _latest(session, short.id)
    return ShortDetailOut(
        short=_short_out(short),
        script=_script_out(script) if script else None,
        sources=await _sources(session, short),
        blocking=blocking(short, script),
    )


async def _save_script(
    session: AsyncSession,
    short: Short,
    script: ScriptIn,
    checks: list[Check],
    *,
    edited: bool,
    model: str | None,
    prompt_version: str | None,
) -> None:
    version = (
        await session.scalar(
            select(func.max(ShortScript.version)).where(ShortScript.short_id == short.id)
        )
        or 0
    ) + 1
    session.add(
        ShortScript(
            short_id=short.id,
            version=version,
            hook=script.hook,
            beats=[b.model_dump() for b in script.beats],
            title=script.title,
            description=script.description,
            hashtags=list(script.hashtags),
            checks=[c.model_dump() for c in checks],
            edited=edited,
            model=model,
            prompt_version=prompt_version,
        )
    )
    if not short.title:
        short.title = script.title
    _back_to_scripted(short)
    await session.commit()
    await session.refresh(short)


def _require_llm(cfg: Settings) -> None:
    if not cfg.llm_enabled:
        raise HTTPException(status_code=503, detail=LLM_OFF)


# ---------------------------------------------------------------- 라우트


@router.get("/candidates", response_model=list[CandidateOut])
async def candidates(
    session: SessionDep, limit: Annotated[int, Query(ge=1, le=30)] = 5
) -> list[CandidateOut]:
    return await find_candidates(session, limit)


@router.get("/compare", response_model=CompareOut)
async def compare(session: SessionDep) -> CompareOut:
    """게시한 쇼츠를 게시 후 같은 나이(1·2·7일)의 조회수로 형식끼리 비교한다."""
    shorts = list(
        await session.scalars(
            select(Short)
            .where(Short.status == "published", Short.published_at.is_not(None))
            .order_by(Short.published_at.desc())
        )
    )
    snaps: dict[int, list[ShortViewSnapshot]] = {}
    if shorts:
        rows = await session.scalars(
            select(ShortViewSnapshot)
            .where(ShortViewSnapshot.short_id.in_([s.id for s in shorts]))
            .order_by(ShortViewSnapshot.checked_at)
        )
        pub = {s.id: s.published_at for s in shorts}
        for r in rows:
            base = pub[r.short_id]
            if base is not None and r.checked_at >= base:  # 옛 영상(주소 바뀌기 전) 기록 제외
                snaps.setdefault(r.short_id, []).append(r)
    now = datetime.now(UTC)
    out_rows: list[CompareRow] = []
    for s in shorts:
        assert s.published_at is not None
        mine = snaps.get(s.id, [])
        out_rows.append(
            CompareRow(
                short_id=s.id,
                format=cast(ShortFormat, s.format),
                title=s.title,
                published_url=s.published_url,
                published_at=s.published_at,
                age_days=round(view_stats.age_days(s.published_at, now), 2),
                latest_views=mine[-1].views if mine else None,
                views_at=view_stats.views_at(
                    s.published_at, [view_stats.Snap(r.views, r.checked_at) for r in mine]
                ),
            )
        )
    formats: list[CompareFormat] = []
    counts: dict[str, int] = {}
    for fmt in get_args(ShortFormat):
        mine_rows = [r for r in out_rows if r.format == fmt]
        counts[fmt] = len(mine_rows)
        formats.append(
            CompareFormat(
                format=fmt,
                count=len(mine_rows),
                median_at=view_stats.medians([r.views_at for r in mine_rows]),
            )
        )
    return CompareOut(rows=out_rows, formats=formats, note=view_stats.compare_note(counts))


@router.get("", response_model=list[ShortOut])
async def list_shorts(session: SessionDep, status: ShortStatus | None = None) -> list[ShortOut]:
    stmt = select(Short).order_by(Short.created_at.desc(), Short.id.desc())
    if status:
        stmt = stmt.where(Short.status == status)
    return [_short_out(s) for s in await session.scalars(stmt)]


@router.post("", response_model=ShortDetailOut, status_code=201)
async def create_short(body: ShortCreateIn, session: SessionDep) -> ShortDetailOut:
    ids = list(dict.fromkeys(body.item_ids))
    found = set(await session.scalars(select(Item.id).where(Item.id.in_(ids))))
    missing = [i for i in ids if i not in found]
    if missing:
        raise HTTPException(
            status_code=404, detail=f"항목을 찾을 수 없습니다: {', '.join(map(str, missing))}"
        )
    short = Short(format=body.format, status="approved", item_ids=ids)
    session.add(short)
    await session.commit()
    await session.refresh(short)
    return await _detail(session, short)


@router.get("/{short_id}", response_model=ShortDetailOut)
async def get_short(short_id: int, session: SessionDep) -> ShortDetailOut:
    return await _detail(session, await _short(session, short_id))


@router.post("/{short_id}/script", response_model=ShortDetailOut)
async def generate(
    short_id: int, session: SessionDep, cfg: SettingsDep, llm: LLMDep
) -> ShortDetailOut:
    _require_llm(cfg)
    short = await _short(session, short_id)
    sources = await _sources(session, short)
    if not sources:
        raise HTTPException(status_code=409, detail="다룰 항목이 없습니다.")
    try:
        script = await generate_script(
            llm, cfg.shorts_model, sources, cast(ShortFormat, short.format)
        )
    except anthropic.APIError as exc:
        raise HTTPException(status_code=502, detail=f"LLM 호출 실패: {type(exc).__name__}") from exc
    except (ValidationError, ValueError) as exc:
        raise HTTPException(
            status_code=502, detail="LLM 대본이 형식에 맞지 않습니다. 다시 시도하세요."
        ) from exc
    checks = await full_checks(llm, cfg.model_bulk, script, sources, short.item_ids)
    await _save_script(
        session,
        short,
        script,
        checks,
        edited=False,
        model=cfg.shorts_model,
        prompt_version=SCRIPT_VERSIONS[cast(ShortFormat, short.format)],
    )
    return await _detail(session, short)


@router.put("/{short_id}/script", response_model=ShortDetailOut)
async def edit_script(short_id: int, body: ScriptIn, session: SessionDep) -> ShortDetailOut:
    short = await _short(session, short_id)
    sources = await _sources(session, short)
    prev = await _latest(session, short_id)
    prev_beats = [Beat.model_validate(b) for b in prev.beats] if prev else []
    # 설명란의 원문 링크·제작 고지는 사람이 편집해도 코드가 다시 붙인다
    body = body.model_copy(update={"description": compose_description(body.description, sources)})
    checks = edited_checks(body, sources, short.item_ids, prev_beats, _checks(prev))
    await _save_script(session, short, body, checks, edited=True, model=None, prompt_version=None)
    return await _detail(session, short)


@router.post("/{short_id}/check", response_model=ShortDetailOut)
async def recheck(
    short_id: int, session: SessionDep, cfg: SettingsDep, llm: LLMDep
) -> ShortDetailOut:
    _require_llm(cfg)
    short = await _short(session, short_id)
    row = await _latest(session, short_id)
    if row is None:
        raise HTTPException(status_code=409, detail="대본이 없습니다.")
    sources = await _sources(session, short)
    checks = await full_checks(llm, cfg.model_bulk, _script_in(row), sources, short.item_ids)
    row.checks = [c.model_dump() for c in checks]  # 같은 버전의 검사 결과만 갈아 끼운다
    _settle(short, row)  # 새 fail 이 나오면 reviewed 이후 상태는 scripted 로 내려간다
    await session.commit()
    return await _detail(session, short)


@router.patch("/{short_id}", response_model=ShortOut)
async def patch_short(short_id: int, body: ShortPatchIn, session: SessionDep) -> ShortOut:
    short = await _short(session, short_id)
    sent = body.model_fields_set
    # 먼저 바뀔 값을 계산해 규칙을 확인한다(막히면 아무것도 바꾸지 않는다).
    my_take = short.my_take
    if "my_take" in sent:
        my_take = (body.my_take or "").strip() or None
    title = short.title
    if "title" in sent:
        title = (body.title or "").strip() or None
    render_path = body.render_path if "render_path" in sent else short.render_path
    published_url = body.published_url if "published_url" in sent else short.published_url
    disclosure_sent = "ai_disclosed" in sent and body.ai_disclosed is not None
    ai_disclosed = bool(body.ai_disclosed) if disclosure_sent else short.ai_disclosed

    target = body.status if "status" in sent else None
    if target is not None and target != short.status:
        cur, new = STATUSES.index(cast(ShortStatus, short.status)), STATUSES.index(target)
        if new > cur + 1:
            raise HTTPException(
                status_code=409,
                detail=f"한 단계씩만 진행할 수 있습니다: {short.status} 다음은 {STATUSES[cur + 1]}",
            )
        if new == cur + 1:
            missing = requirements(
                target,
                script=await _latest(session, short_id),
                my_take=my_take,
                voice_path=short.voice_path,
                render_path=render_path,
                published_url=published_url,
                disclosure_confirmed=disclosure_sent or short.ai_disclosed,
            )
            if missing:
                raise HTTPException(status_code=409, detail=" ".join(missing))
        short.status = target

    if published_url != short.published_url:
        short.published_at = None  # 다른 영상: 다음 게시 때 새로 찍는다
    take_changed = my_take != short.my_take
    disclosure_changed = ai_disclosed != short.ai_disclosed
    entered_ready = target == "ready" and "status" in sent
    short.my_take, short.title = my_take, title
    short.render_path, short.published_url = render_path, published_url
    short.ai_disclosed = ai_disclosed
    if take_changed and short.voice_path:
        _drop_voice(short)  # take 장면도 녹음에 들어 있다
    _settle(
        short,
        await _latest(session, short_id),
        disclosure_ok=entered_ready or not disclosure_changed,
    )
    await session.commit()
    await session.refresh(short)
    return _short_out(short)


# ---------------------------------------------------------------- 음성


def _duration(raw: bytes | None) -> float:
    try:
        value = float((raw or b"").decode().strip())
    except (UnicodeDecodeError, ValueError):
        value = math.nan
    if not math.isfinite(value) or not media.MIN_DURATION_S <= value <= media.MAX_DURATION_S:
        raise HTTPException(
            status_code=422,
            detail=f"duration_s 는 {media.MIN_DURATION_S:g}~{media.MAX_DURATION_S:g}초여야 합니다.",
        )
    return value


@router.post("/{short_id}/voice", response_model=ShortOut)
async def upload_voice(
    short_id: int,
    session: SessionDep,
    cfg: SettingsDep,
    file: Annotated[UploadFile, File()],
    duration_s: Annotated[str | None, Form()] = None,
) -> ShortOut:
    """multipart/form-data: file(음성) + duration_s(브라우저가 잰 길이, 초)."""
    short = await _short(session, short_id)
    if media.base_type(file.content_type) not in media.AUDIO_TYPES:
        raise HTTPException(
            status_code=415,
            detail="지원하지 않는 음성 형식입니다(mp3·m4a·wav·webm·ogg).",
        )
    data = await file.read(media.MAX_VOICE_BYTES + 1)
    if not data:
        raise HTTPException(status_code=422, detail="음성 파일(file)이 비었습니다.")
    if len(data) > media.MAX_VOICE_BYTES:
        raise HTTPException(status_code=413, detail="음성 파일은 20MB 이하만 올릴 수 있습니다.")
    duration = _duration(duration_s.encode() if duration_s is not None else None)

    rel = await asyncio.to_thread(
        media.save_voice, cfg.shorts_media_dir, short.id, file.content_type or "", data
    )
    short.voice_path, short.voice_duration_s = rel, round(duration, 3)
    short.render_path = None  # 옛 음성으로 만든 렌더는 무효
    if short.status == "reviewed":
        short.status = "voiced"
    _settle(short, await _latest(session, short_id))
    await session.commit()
    await session.refresh(short)
    return _short_out(short)


@router.get("/{short_id}/voice")
async def get_voice(short_id: int, session: SessionDep, cfg: SettingsDep) -> FileResponse:
    short = await _short(session, short_id)
    found = await asyncio.to_thread(media.voice_file, cfg.shorts_media_dir, short.voice_path)
    if found is None:
        raise HTTPException(status_code=404, detail="음성 파일이 없습니다.")
    path, ctype = found
    return FileResponse(path, media_type=ctype)


# ---------------------------------------------------------------- 실물 화면


def _visuals_out(short_id: int, names: list[str]) -> list[VisualOut]:
    return [VisualOut(name=n, url=f"/api/shorts/{short_id}/visuals/{n}") for n in names]


async def _visual_short(session: AsyncSession, short_id: int) -> Short:
    """실물 화면을 바꿀 수 있는 쇼츠(signal1 만). signal3 의 렌더가 무효가 되지 않게 막는다."""
    short = await _short(session, short_id)
    if short.format != "signal1":
        raise HTTPException(status_code=409, detail="실물 화면은 signal1 형식에서만 씁니다.")
    return short


async def _visuals_changed(session: AsyncSession, short: Short) -> None:
    short.render_path = None  # 옛 화면으로 만든 렌더는 무효
    _settle(short, await _latest(session, short.id))
    await session.commit()


@router.get("/{short_id}/visuals", response_model=list[VisualOut])
async def list_visuals(short_id: int, session: SessionDep, cfg: SettingsDep) -> list[VisualOut]:
    short = await _short(session, short_id)
    names = await asyncio.to_thread(media.list_visuals, cfg.shorts_media_dir, short.id)
    return _visuals_out(short.id, names)


@router.post("/{short_id}/visuals", response_model=list[VisualOut], status_code=201)
async def upload_visual(
    short_id: int,
    session: SessionDep,
    cfg: SettingsDep,
    file: Annotated[UploadFile, File()],
) -> list[VisualOut]:
    """multipart/form-data: file(png·jpg·webp). 형식은 파일 내용으로 확인한다."""
    short = await _visual_short(session, short_id)
    data = await file.read(media.MAX_VISUAL_BYTES + 1)
    if not data:
        raise HTTPException(status_code=422, detail="이미지 파일(file)이 비었습니다.")
    if len(data) > media.MAX_VISUAL_BYTES:
        raise HTTPException(status_code=413, detail="이미지는 8MB 이하만 올릴 수 있습니다.")
    if media.sniff_image(data) is None:
        raise HTTPException(
            status_code=415, detail="지원하지 않는 이미지 형식입니다(png·jpg·webp)."
        )
    existing = await asyncio.to_thread(media.list_visuals, cfg.shorts_media_dir, short.id)
    if len(existing) >= media.MAX_VISUALS:
        raise HTTPException(
            status_code=409, detail=f"실물 화면은 {media.MAX_VISUALS}장까지 올릴 수 있습니다."
        )
    name = await asyncio.to_thread(media.save_visual, cfg.shorts_media_dir, short.id, data)
    # 동시에 올라온 요청이 둘 다 위 검사를 지났을 수 있다: 저장 뒤 다시 세어 넘친 것은 되돌린다
    names = await asyncio.to_thread(media.list_visuals, cfg.shorts_media_dir, short.id)
    if name in names[media.MAX_VISUALS :]:
        await asyncio.to_thread(media.delete_visual, cfg.shorts_media_dir, short.id, name)
        raise HTTPException(
            status_code=409, detail=f"실물 화면은 {media.MAX_VISUALS}장까지 올릴 수 있습니다."
        )
    await _visuals_changed(session, short)
    return _visuals_out(short.id, names)


@router.get("/{short_id}/visuals/{name}")
async def get_visual(
    short_id: int, name: str, session: SessionDep, cfg: SettingsDep
) -> FileResponse:
    short = await _short(session, short_id)
    found = await asyncio.to_thread(media.visual_file, cfg.shorts_media_dir, short.id, name)
    if found is None:
        raise HTTPException(status_code=404, detail="이미지 파일이 없습니다.")
    path, ctype = found
    return FileResponse(path, media_type=ctype, headers={"X-Content-Type-Options": "nosniff"})


@router.delete("/{short_id}/visuals/{name}", response_model=list[VisualOut])
async def delete_visual(
    short_id: int, name: str, session: SessionDep, cfg: SettingsDep
) -> list[VisualOut]:
    short = await _visual_short(session, short_id)
    if not await asyncio.to_thread(media.delete_visual, cfg.shorts_media_dir, short.id, name):
        raise HTTPException(status_code=404, detail="이미지 파일이 없습니다.")
    await _visuals_changed(session, short)
    names = await asyncio.to_thread(media.list_visuals, cfg.shorts_media_dir, short.id)
    return _visuals_out(short.id, names)


# ---------------------------------------------------------------- 렌더 props


@router.get("/{short_id}/props", response_model=RenderProps)
async def props(
    short_id: int, session: SessionDep, cfg: SettingsDep, final: Annotated[bool, Query()] = False
) -> RenderProps:
    """렌더 입력. 미리보기는 그대로, final=true(렌더 CLI)는 사람 검토를 통과한 대본만 받는다."""
    short = await _short(session, short_id)
    row = await _latest(session, short_id)
    if row is None:
        raise HTTPException(status_code=409, detail="대본이 없습니다.")
    if final and (
        STATUSES.index(cast(ShortStatus, short.status)) < REVIEWED_AT or has_fail(_checks(row))
    ):
        raise HTTPException(
            status_code=409,
            detail="최종 렌더는 검토(reviewed)를 통과하고 fail 검사가 없어야 합니다.",
        )
    if not (short.my_take or "").strip():
        raise HTTPException(status_code=409, detail="내 판단(my_take)이 없습니다.")
    script = _script_in(row)
    sources = await _sources(session, short)
    rows = await _rows(session, list(short.item_ids))
    items = {
        item.id: RenderItem(
            item_id=item.id,
            title=item.title,
            source=cast(SourceId, item.source),
            topic=primary_topic(enr),
            score=enr.score if enr else None,
            metrics=metrics_of(item),
        )
        for item, enr in rows
    }
    numbers = {i: r.passed for i, r in number_results(script, sources).items()}
    has_voice = bool(short.voice_path)
    visuals = await asyncio.to_thread(media.list_visuals, cfg.shorts_media_dir, short.id)
    return build_props(
        format=cast(ShortFormat, short.format),
        visuals=[v.url for v in _visuals_out(short.id, visuals)],
        short_id=short.id,
        script=script,
        my_take=(short.my_take or "").strip(),
        items=items,
        numbers=numbers,
        voice_duration_s=short.voice_duration_s if has_voice else None,
        voice_url=f"/api/shorts/{short.id}/voice" if has_voice else None,
    )


# ---------------------------------------------------------------- 조회수


async def _views_out(session: AsyncSession, short: Short) -> list[ViewSnapshotOut]:
    rows = await session.scalars(
        select(ShortViewSnapshot)
        .where(ShortViewSnapshot.short_id == short.id)
        .order_by(ShortViewSnapshot.checked_at)
    )
    base = short.published_at
    if base is None:
        return []
    return [
        ViewSnapshotOut(
            views=r.views,
            likes=r.likes,
            checked_at=r.checked_at,
            age_days=round(view_stats.age_days(base, r.checked_at), 2),
        )
        for r in rows
        if r.checked_at >= base
    ]


@router.get("/{short_id}/views", response_model=list[ViewSnapshotOut])
async def list_views(short_id: int, session: SessionDep) -> list[ViewSnapshotOut]:
    return await _views_out(session, await _short(session, short_id))


@router.post("/{short_id}/views", response_model=list[ViewSnapshotOut], status_code=201)
async def add_views(short_id: int, body: ViewsIn, session: SessionDep) -> list[ViewSnapshotOut]:
    """YouTube Studio 에서 본 누적 조회수를 적는다. 게시(published)한 쇼츠만."""
    short = await _short(session, short_id)
    if short.status != "published" or short.published_at is None:
        raise HTTPException(status_code=409, detail="게시(published)한 쇼츠만 조회수를 적습니다.")
    now = datetime.now(UTC)
    at = body.checked_at or now
    if at.tzinfo is None:
        raise HTTPException(status_code=422, detail="checked_at 에 시간대를 붙여야 합니다.")
    if at < short.published_at or at > now:
        raise HTTPException(
            status_code=422, detail="checked_at 은 게시 시각과 지금 사이여야 합니다."
        )
    session.add(
        ShortViewSnapshot(short_id=short.id, views=body.views, likes=body.likes, checked_at=at)
    )
    await session.commit()
    return await _views_out(session, short)
