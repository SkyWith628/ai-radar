"""Remotion 입력(RenderProps)과 장면 시각 계산.

장면 순서: 훅 → 대본 장면(항목) → 내 판단(take) → 마무리(outro).
- 0.8초 인트로 뒤 훅 2.0초 고정.
- 항목 장면·take 는 say 의 글자 수(공백·문장부호 제외) / 5.5자·초. take 는 최소 4초.
- 마무리 1.5초.
- 음성이 있으면 훅 + 항목 + take 가 음성 길이와 같도록 항목·take 를 같은 비율로 늘이거나 줄인다
  (음성이 훅보다도 짧으면 훅까지 함께 줄인다). 전체 = 0.8 + 음성 길이 + 1.5.
- signal1 은 인트로·마무리가 없다: 첫 프레임이 훅이고 take 에서 끝난다. 전체 = 음성 길이.
"""

import re
from datetime import datetime
from typing import Final
from zoneinfo import ZoneInfo

from ai_radar.schemas import RenderBeat, RenderItem, RenderProps, ScriptIn, ShortFormat

FPS: Final = 30
WIDTH: Final = 1080
HEIGHT: Final = 1920
INTRO_S: Final = 0.8
HOOK_S: Final = 2.0
OUTRO_S: Final = 1.5
TAKE_MIN_S: Final = 4.0
CHARS_PER_S: Final = 5.5
OUTRO_TEXT: Final = "내일도 시그널 3로 만나요"  # 없는 채널(뉴스레터 등)을 안내하지 않는다
SEOUL: Final = ZoneInfo("Asia/Seoul")

_SPOKEN = re.compile(r"[\s\W_]+", re.UNICODE)


def spoken_chars(text: str) -> int:
    return len(_SPOKEN.sub("", text))


def natural_seconds(text: str, minimum: float = 0.5) -> float:
    return max(minimum, spoken_chars(text) / CHARS_PER_S)


def date_label(now: datetime | None = None) -> str:
    return (now or datetime.now(SEOUL)).astimezone(SEOUL).strftime("%Y.%m.%d")


def _r(x: float) -> float:
    return round(x, 3)


def build_props(
    *,
    short_id: int,
    script: ScriptIn,
    my_take: str,
    items: dict[int, RenderItem],
    numbers: dict[int, list[str]],  # beat_index(-1 = 훅) → 원문에서 확인된 숫자
    voice_duration_s: float | None,
    voice_url: str | None,
    now: datetime | None = None,
    format: ShortFormat = "signal3",
    visuals: list[str] | None = None,
) -> RenderProps:
    framed = format == "signal3"  # 인트로·마무리가 있는 형식
    item_secs = [natural_seconds(b.say) for b in script.beats]
    take_s = max(TAKE_MIN_S, natural_seconds(my_take))
    hook_s = HOOK_S
    spoken = [*item_secs, take_s]

    if voice_duration_s is not None and voice_duration_s > 0:
        available = voice_duration_s - hook_s
        if available >= 0.3 * len(spoken):
            factor = available / sum(spoken)
            spoken = [s * factor for s in spoken]
        else:  # 음성이 아주 짧으면 훅까지 같은 비율로 줄인다
            factor = voice_duration_s / (hook_s + sum(spoken))
            hook_s *= factor
            spoken = [s * factor for s in spoken]

    beats: list[RenderBeat] = []
    t = INTRO_S if framed else 0.0

    def add(kind: str, say: str, on_screen: str, secs: float, **kw: object) -> None:
        nonlocal t
        start, t = t, t + secs
        beats.append(
            RenderBeat.model_validate(
                {
                    "kind": kind,
                    "say": say,
                    "on_screen": on_screen,
                    "start_s": _r(start),
                    "end_s": _r(t),
                    "item": kw.get("item"),
                    "numbers": kw.get("numbers", []),
                }
            )
        )

    add("hook", script.hook, script.hook, hook_s, numbers=numbers.get(-1, []))
    for i, beat in enumerate(script.beats):
        item = items.get(beat.item_id) if beat.item_id is not None else None
        add("item", beat.say, beat.on_screen, spoken[i], item=item, numbers=numbers.get(i, []))
    add("take", my_take, my_take, spoken[-1])
    if framed:
        add("outro", OUTRO_TEXT, OUTRO_TEXT, OUTRO_S)

    return RenderProps(
        short_id=short_id,
        format=format,
        fps=FPS,
        width=WIDTH,
        height=HEIGHT,
        duration_s=_r(t),
        beats=beats,
        my_take=my_take,
        voice_url=voice_url,
        date_label=date_label(now),
        visuals=list(visuals or []),
    )
