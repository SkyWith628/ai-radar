from fastapi.testclient import TestClient

from ai_radar.api.main import app

client = TestClient(app)


def test_health() -> None:
    assert client.get("/api/health").json() == {"status": "ok"}


def test_stages_order() -> None:
    assert client.get("/api/stages").json()[0] == "INGEST"
    assert len(client.get("/api/stages").json()) == 7
