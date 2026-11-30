from fastapi import APIRouter, HTTPException, Response

from ai_radar.api.deps import SessionDep
from ai_radar.db.models import Feedback, Item
from ai_radar.schemas import FeedbackIn

router = APIRouter()


@router.post("/feedback", status_code=204)
async def feedback(body: FeedbackIn, session: SessionDep) -> Response:
    if await session.get(Item, body.item_id) is None:
        raise HTTPException(status_code=404, detail="항목을 찾을 수 없습니다.")
    session.add(Feedback(item_id=body.item_id, kind=body.kind))
    await session.commit()
    return Response(status_code=204)
