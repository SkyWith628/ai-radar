import asyncio
import re
from datetime import UTC, datetime, timedelta

import anthropic
from fastapi import APIRouter, HTTPException
from sqlalchemy import select

from ai_radar.api.deps import EmbedderDep, LLMDep, SessionDep, SettingsDep
from ai_radar.api.queries import to_link
from ai_radar.db.models import Embedding, Enrichment, Item
from ai_radar.llm.client import untrusted
from ai_radar.schemas import AskIn, AskOut

router = APIRouter()

TOP_K = 12
SYSTEM = (
    "너는 AI 동향 대시보드의 질의응답 도우미다. 제공된 번호 매긴 자료만 근거로 한국어로 "
    "간결하게 답하라. 근거로 쓴 자료는 [1], [2] 처럼 번호로 인용하고, 자료에 없는 내용은 "
    "추측하지 말고 모른다고 말하라."
)


@router.post("/ask", response_model=AskOut)
async def ask(
    body: AskIn,
    session: SessionDep,
    cfg: SettingsDep,
    llm: LLMDep,
    embedder: EmbedderDep,
) -> AskOut:
    if not cfg.llm_enabled:
        raise HTTPException(
            status_code=503,
            detail="LLM이 꺼져 있습니다. ANTHROPIC_API_KEY와 모델 설정을 확인하세요.",
        )
    qvec = (await asyncio.to_thread(embedder, [body.question]))[0]
    since = datetime.now(UTC) - timedelta(days=body.days)
    rows = (
        await session.execute(
            select(Item, Enrichment)
            .join(Embedding, Embedding.item_id == Item.id)
            .outerjoin(Enrichment, Enrichment.item_id == Item.id)
            .where(Item.collected_at >= since)
            .order_by(Embedding.vector.cosine_distance(qvec))
            .limit(TOP_K)
        )
    ).all()
    if not rows:
        return AskOut(answer="해당 기간에 관련된 수집 항목이 없습니다.", sources=[])

    blocks: list[str] = []
    for n, (item, enr) in enumerate(rows, start=1):
        summary = " ".join(enr.summary_ko) if enr and enr.summary_ko else (item.raw_summary or "")
        blocks.append(f"[{n}] {item.title}\n{summary}\n{item.url}")
    user = f"질문: {body.question}\n\n자료:\n{untrusted(chr(10).join(blocks))}"
    try:
        answer = await llm.text(model=cfg.model_report or cfg.model_bulk, system=SYSTEM, user=user)
    except anthropic.APIError as exc:
        raise HTTPException(status_code=502, detail=f"LLM 호출 실패: {type(exc).__name__}") from exc

    cited = {int(m) for m in re.findall(r"\[(\d+)\]", answer)}
    chosen = [item for n, (item, _) in enumerate(rows, start=1) if n in cited]
    return AskOut(answer=answer, sources=[to_link(it) for it in chosen])
