from fastapi import FastAPI

from ai_radar.pipeline.stages import STAGES

app = FastAPI(title="AI Radar")


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/stages")
async def stages() -> list[str]:
    return [s.value for s in STAGES]
