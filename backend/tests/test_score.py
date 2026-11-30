import math

import pytest

from ai_radar.pipeline.score import (
    MAX_FEEDBACK_SHIFT,
    W_NOVELTY,
    W_RELEVANCE,
    W_SUBSTANCE,
    blend_relevance,
    clamp01,
    feedback_adjust,
    overall,
    topic_feedback_bias,
)


def test_weights_sum_to_one() -> None:
    assert W_NOVELTY + W_SUBSTANCE + W_RELEVANCE == pytest.approx(1.0)


def test_overall_bounds_and_monotonic() -> None:
    assert overall(0, 0, 0) == 0.0
    assert overall(1, 1, 1) == 1.0
    assert overall(2, -1, 5) == overall(1, 0, 1)
    assert overall(0.9, 0.5, 0.5) > overall(0.1, 0.5, 0.5)
    assert overall(0.5, 0.5, 0.5) == pytest.approx(0.5)


def test_clamp_nan() -> None:
    assert clamp01(math.nan) == 0.0
    assert clamp01(1.5) == 1.0


def test_blend_relevance_uses_primary_topic_prior() -> None:
    agent = blend_relevance(0.5, ["AGENT", "POLICY"])
    policy = blend_relevance(0.5, ["POLICY", "AGENT"])
    assert agent > policy
    assert 0.0 <= policy <= agent <= 1.0
    assert blend_relevance(0.5, []) == pytest.approx(0.5)


def test_feedback_bias_direction_and_smoothing() -> None:
    bias = topic_feedback_bias(
        [("up", ["AGENT"]), ("up", ["AGENT"]), ("down", ["POLICY"]), ("read", ["CV"])]
    )
    assert bias["AGENT"] > 0
    assert bias["POLICY"] < 0
    assert "CV" not in bias  # read 는 무시
    assert abs(bias["AGENT"]) < 1  # 표본이 적으면 0 쪽으로 당겨진다
    many = topic_feedback_bias([("up", ["AGENT"])] * 100)
    assert many["AGENT"] > bias["AGENT"]


def test_feedback_bias_ignores_unknown_topics() -> None:
    assert topic_feedback_bias([("up", ["NOPE"])]) == {}


def test_feedback_adjust_is_bounded() -> None:
    up = {"AGENT": 1.0}
    down = {"AGENT": -1.0}
    assert feedback_adjust(0.5, ["AGENT"], up) == pytest.approx(0.5 + MAX_FEEDBACK_SHIFT)
    assert feedback_adjust(0.5, ["AGENT"], down) == pytest.approx(0.5 - MAX_FEEDBACK_SHIFT)
    assert feedback_adjust(0.99, ["AGENT"], up) == 1.0
    assert feedback_adjust(0.02, ["AGENT"], down) == 0.0
    assert feedback_adjust(0.5, ["CV"], up) == 0.5
    assert feedback_adjust(0.5, [], up) == 0.5
    # 보조 주제는 절반 가중
    mixed = feedback_adjust(0.5, ["CV", "AGENT"], up)
    assert 0.5 < mixed < 0.5 + MAX_FEEDBACK_SHIFT


def test_notable_threshold_is_relative_with_bounds() -> None:
    from ai_radar.pipeline.score import NOTABLE_FALLBACK, notable_threshold

    assert notable_threshold(None, 0) == NOTABLE_FALLBACK
    assert notable_threshold(0.55, 5) == NOTABLE_FALLBACK  # 표본 부족
    assert notable_threshold(0.55, 150) == 0.55  # 실데이터 수준: 상위 15% 경계
    assert notable_threshold(0.2, 150) == 0.4  # 시시한 주에도 바닥 아래로는 안 내려감
    assert notable_threshold(0.95, 150) == 0.8
