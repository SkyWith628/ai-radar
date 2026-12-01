"""쇼츠 조회수 비교 계산(DB 없이)."""

from datetime import UTC, datetime, timedelta

from ai_radar.shorts.views import Snap, compare_note, medians, views_at

PUB = datetime(2026, 12, 1, 9, tzinfo=UTC)


def at(days: float, views: int) -> Snap:
    return Snap(views, PUB + timedelta(days=days))


def test_views_at_picks_nearest_inside_window() -> None:
    snaps = [at(0.7, 100), at(1.1, 150), at(2.6, 400), at(6.0, 900), at(7.5, 1000)]
    assert views_at(PUB, snaps) == {"d1": 150, "d2": None, "d7": 1000}


def test_views_at_never_borrows_other_age() -> None:
    assert views_at(PUB, [at(4, 500)]) == {"d1": None, "d2": None, "d7": None}
    assert views_at(PUB, []) == {"d1": None, "d2": None, "d7": None}


def test_medians_skip_missing() -> None:
    rows: list[dict[str, int | None]] = [
        {"d1": 100, "d2": None, "d7": 1000},
        {"d1": 300, "d2": 50, "d7": None},
        {"d1": None, "d2": None, "d7": None},
    ]
    assert medians(rows) == {"d1": 200.0, "d2": 50.0, "d7": 1000.0}


def test_note_warns_on_small_sample() -> None:
    assert "3편 이상" in compare_note({"signal1": 1, "signal3": 4})
    assert "3편 이상" in compare_note({})
    assert "중앙값" in compare_note({"signal1": 3, "signal3": 3})
