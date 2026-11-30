"""SCORE 단계의 순수 함수들. DB·LLM 의존 없이 테스트한다.

overall = 0.35·novelty + 0.30·substance + 0.35·relevance
  - novelty·relevance 를 조금 더 무겁게: "새로 뜬 것 중 내 관심사"를 놓치지 않는 게 목표.
  - substance(코드·논문·가중치·벤치마크 유무)는 과장 발표를 걸러내는 브레이크 역할.
relevance = 0.7·LLM 판단 + 0.3·주 주제 사전 관심도(interests.TOPIC_PRIOR)
피드백 보정: 최근 up/down 피드백에서 주제별 편향을 구해
  overall 에 ±MAX_FEEDBACK_SHIFT 이내로 더한다.
"""

from collections.abc import Iterable, Sequence
from typing import Final

from ai_radar.pipeline.interests import TOPIC_PRIOR

W_NOVELTY: Final = 0.35
W_SUBSTANCE: Final = 0.30
W_RELEVANCE: Final = 0.35

LLM_RELEVANCE_WEIGHT: Final = 0.7
DEFAULT_PRIOR: Final = 0.5

MAX_FEEDBACK_SHIFT: Final = 0.1  # 피드백 보정의 절댓값 상한
FEEDBACK_SMOOTHING: Final = 5.0  # 피드백 수가 적을 때 편향을 0 쪽으로 당기는 가상 표본 수
FEEDBACK_WEIGHTS: Final[dict[str, float]] = {"up": 1.0, "bookmark": 0.5, "down": -1.0}

_PRIOR: Final[dict[str, float]] = {k: v for k, v in TOPIC_PRIOR.items()}


def clamp01(x: float) -> float:
    if x != x:  # NaN
        return 0.0
    return min(1.0, max(0.0, x))


def overall(novelty: float, substance: float, relevance: float) -> float:
    """세 축(각 0..1)의 가중 평균. 결과도 0..1."""
    s = (
        W_NOVELTY * clamp01(novelty)
        + W_SUBSTANCE * clamp01(substance)
        + W_RELEVANCE * clamp01(relevance)
    )
    return round(clamp01(s), 4)


def blend_relevance(llm_relevance: float, labels: Sequence[str]) -> float:
    """LLM 관심도 판단에 주 주제 사전값을 섞어 흔들림을 줄인다."""
    prior = _PRIOR.get(labels[0], DEFAULT_PRIOR) if labels else DEFAULT_PRIOR
    return round(
        clamp01(LLM_RELEVANCE_WEIGHT * clamp01(llm_relevance) + (1 - LLM_RELEVANCE_WEIGHT) * prior),
        4,
    )


def topic_feedback_bias(events: Iterable[tuple[str, Sequence[str]]]) -> dict[str, float]:
    """(피드백 종류, 그 항목의 labels) 목록 → 주제별 편향 -1..1.

    주 주제는 가중치 1, 보조 주제는 0.5. 표본이 적으면 FEEDBACK_SMOOTHING 으로 0 쪽에 당긴다.
    'read' 등 모르는 종류는 무시한다.
    """
    total: dict[str, float] = {}
    count: dict[str, float] = {}
    for kind, labels in events:
        w = FEEDBACK_WEIGHTS.get(kind)
        if w is None:
            continue
        for i, label in enumerate(labels):
            if label not in _PRIOR:
                continue
            share = 1.0 if i == 0 else 0.5
            total[label] = total.get(label, 0.0) + w * share
            count[label] = count.get(label, 0.0) + share
    return {label: round(total[label] / (count[label] + FEEDBACK_SMOOTHING), 4) for label in total}


def feedback_adjust(score: float, labels: Sequence[str], bias: dict[str, float]) -> float:
    """overall 에 주제 편향을 반영. 이동 폭은 ±MAX_FEEDBACK_SHIFT 이내, 결과는 0..1."""
    if not labels or not bias:
        return round(clamp01(score), 4)
    weighted = 0.0
    weight_sum = 0.0
    for i, label in enumerate(labels):
        share = 1.0 if i == 0 else 0.5
        weighted += bias.get(label, 0.0) * share
        weight_sum += share
    b = max(-1.0, min(1.0, weighted / weight_sum))
    return round(clamp01(score + MAX_FEEDBACK_SHIFT * b), 4)


# ---------------------------------------------------------------- '주목' 기준선
# 고정 0.7 은 실데이터에서 한 건도 넘지 못했다(첫 150건 최댓값 0.63). 모델의 점수 수준은 프롬프트·
# 모델에 따라 바뀌므로 최근 7일 분포의 상위 15% 를 '주목'으로 본다. 표본이 적으면 고정값을 쓴다.
NOTABLE_PERCENTILE: Final = 0.85
NOTABLE_WINDOW_DAYS: Final = 7
NOTABLE_MIN_SAMPLES: Final = 20
NOTABLE_FALLBACK: Final = 0.7
NOTABLE_FLOOR: Final = 0.4  # 전반적으로 시시한 주에도 아무거나 '주목'이 되지 않게
NOTABLE_CEIL: Final = 0.8


def notable_threshold(percentile_score: float | None, samples: int) -> float:
    if percentile_score is None or samples < NOTABLE_MIN_SAMPLES:
        return NOTABLE_FALLBACK
    return round(min(NOTABLE_CEIL, max(NOTABLE_FLOOR, percentile_score)), 4)
