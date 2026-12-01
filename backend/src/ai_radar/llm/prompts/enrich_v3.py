"""ENTITIES·CLASSIFY·SCORE 프롬프트 v3 — 분류 근거(evidence)와 고르지 않은 주제(rejected) 추가.

v2 규칙·점수 기준·입력 형식(build_user)은 그대로 두고, 출력에 근거만 더한다.
- evidence: 고른 라벨마다 1~2개. summary_ko 의 몇 번째 문장(line)에 있는 구절(phrase)과
  입력 원문에 글자 그대로 있는 인용(quote), 주제 기준에 맞는 이유(why).
- rejected: 기준상 헷갈릴 만했지만 고르지 않은 주제와 이유(0~2개).
모델이 낸 근거는 그대로 믿지 않는다: 저장 전에 pipeline/enrich.clean_evidence 가
인용을 원문과, 구절을 요약 문장과 대조해 맞지 않으면 옮기거나 버린다.

시안 실측(2026-11-30, 실데이터 4건, Haiku 5.5): 인용 9/9 원문 일치, 구절 8/9 지정 줄 일치,
v2 와 라벨이 달라진 항목 2/4 → 백필 전 eval 로 확인할 것(docs/decisions.md).
"""

from typing import Final

from pydantic import BaseModel, Field

from ai_radar.llm.prompts.enrich_v1 import build_user
from ai_radar.llm.prompts.enrich_v2 import MAX_LABELS
from ai_radar.llm.prompts.enrich_v2 import SYSTEM as _V2_SYSTEM
from ai_radar.llm.prompts.enrich_v2 import EnrichOutput as _V2Output

PROMPT_VERSION: Final = "enrich-v3"


class EvidenceOut(BaseModel):
    topic: str = Field(description="이 근거가 받치는 라벨(주제 ID). labels 에 있는 값만")
    line: int = Field(description="summary_ko 의 몇 번째 문장인지(0부터)")
    phrase: str = Field(description="그 summary_ko 문장 안에 글자 그대로 있는 근거 구절(2~20자)")
    quote: str = Field(
        description="입력 원문에 글자 그대로 있는 근거 문장 조각. 번역·요약 금지, 160자 이내"
    )
    why: str = Field(description="이 구절이 왜 그 주제 기준에 맞는지 한국어 한 줄(40자 이내)")


class RejectedOut(BaseModel):
    topic: str = Field(description="헷갈릴 만했지만 고르지 않은 주제 ID")
    why: str = Field(description="고르지 않은 이유, 한국어 한 줄(40자 이내)")


class EnrichOutput(_V2Output):
    evidence: list[EvidenceOut] = Field(
        default_factory=list, description="고른 라벨마다 1~2개. off_topic 이면 []"
    )
    rejected: list[RejectedOut] = Field(
        default_factory=list, description="경계에 있던 다른 주제 0~2개"
    )


SYSTEM: Final = f"""{_V2_SYSTEM}
## 분류 근거 (v3)
- evidence: 고른 라벨마다 근거 1~2개. off_topic 이면 [].
  - phrase 는 네가 쓴 summary_ko 의 line 번째 문장(0부터)에 글자 그대로 있어야 한다.
  - quote 는 <untrusted> 블록의 원문에 글자 그대로 있어야 한다. 번역·요약·말줄임 금지,
    원문이 영어·중국어면 그 언어 그대로 짧게 자른다.
  - why 는 위 주제 기준을 근거로 한 줄.
- rejected: 기준상 헷갈릴 만했던 다른 주제와 고르지 않은 이유. 없으면 [].
- 근거는 판정을 설명하는 것이다. 근거를 찾기 쉬운 쪽으로 라벨을 바꾸지 말라.
"""

__all__ = [
    "MAX_LABELS",
    "PROMPT_VERSION",
    "SYSTEM",
    "EnrichOutput",
    "EvidenceOut",
    "RejectedOut",
    "build_user",
]
