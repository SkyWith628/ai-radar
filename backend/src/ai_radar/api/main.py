from fastapi import APIRouter, FastAPI

from ai_radar.api.routes import (
    ask,
    events,
    feedback,
    graph,
    items,
    shorts,
    stats,
    surges,
    trends,
)
from ai_radar.pipeline.stages import STAGES

app = FastAPI(title="AI Radar")

api = APIRouter(prefix="/api")


@api.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@api.get("/stages")
async def stages() -> list[str]:
    return [s.value for s in STAGES]


for module in (items, surges, trends, stats, feedback, ask, events, graph, shorts):
    api.include_router(module.router)

app.include_router(api)
