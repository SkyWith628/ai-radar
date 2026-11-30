import pytest

from ai_radar.pipeline.collectors import _http, blogs, github, hackernews, reddit


@pytest.fixture(autouse=True)
def _no_waiting(monkeypatch: pytest.MonkeyPatch) -> None:
    """재시도·예의상 지연을 0 으로. 네트워크는 respx 로만 나간다."""
    monkeypatch.setattr(_http, "BACKOFF", (0.0, 0.0))
    monkeypatch.setattr(github, "SEARCH_DELAY_S", 0.0)
    monkeypatch.setattr(github, "RELEASE_DELAY_S", 0.0)
    monkeypatch.setattr(hackernews, "QUERY_DELAY_S", 0.0)
    monkeypatch.setattr(reddit, "REQUEST_DELAY_S", 0.0)
    monkeypatch.setattr(blogs, "REQUEST_DELAY_S", 0.0)
