"""게시한 쇼츠의 조회수 비교(signal1 vs signal3).

조회수는 사람이 YouTube Studio 에서 보고 적는다(API 키·OAuth 없이 시작). 누적값이라 게시 후
같은 나이에서 비교해야 공정하다: 기준일 N(1·2·7일)마다 [N-창, N+창] 안의 기록 중 N 에 가장
가까운 것을 쓴다. 창 밖이면 None(다른 나이 값으로 채우지 않는다).
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from statistics import median
from typing import Final

DAY_S: Final = 86_400.0
# 기준일 → 허용 창(일). 첫날은 시간 단위로 빨리 변하니 좁게, 7일은 넓게.
CHECKPOINTS: Final[dict[str, tuple[float, float]]] = {
    "d1": (1.0, 0.5),
    "d2": (2.0, 0.5),
    "d7": (7.0, 1.75),
}
MIN_SAMPLE: Final = 3


@dataclass(frozen=True)
class Snap:
    views: int
    checked_at: datetime


def age_days(published_at: datetime, at: datetime) -> float:
    return (at - published_at).total_seconds() / DAY_S


def views_at(published_at: datetime, snaps: Sequence[Snap]) -> dict[str, int | None]:
    out: dict[str, int | None] = {}
    for key, (day, window) in CHECKPOINTS.items():
        best: tuple[float, int] | None = None
        for s in snaps:
            dist = abs(age_days(published_at, s.checked_at) - day)
            if dist <= window and (best is None or dist < best[0]):
                best = (dist, s.views)
        out[key] = best[1] if best else None
    return out


def medians(rows: Sequence[dict[str, int | None]]) -> dict[str, float | None]:
    out: dict[str, float | None] = {}
    for key in CHECKPOINTS:
        vals = [r[key] for r in rows if r.get(key) is not None]
        out[key] = float(median(v for v in vals if v is not None)) if vals else None
    return out


def compare_note(counts: dict[str, int]) -> str:
    """해석 주의 문구. 표본이 적으면 형식 차이를 결론 내지 말라고 적는다."""
    parts = [f"{fmt} {n}편" for fmt, n in sorted(counts.items())]
    small = [fmt for fmt, n in counts.items() if n < MIN_SAMPLE]
    head = " · ".join(parts) if parts else "게시한 쇼츠 없음"
    if not counts or small:
        return (
            f"{head}. 형식마다 {MIN_SAMPLE}편 이상 모이기 전에는 방향만 본다"
            "(주제·게시 시각·알고리즘 운의 차이가 더 크다)."
        )
    return f"{head}. 같은 나이(게시 후 1·2·7일) 조회수의 중앙값끼리 비교한다."
