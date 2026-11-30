"""사용자 관심 프로필. 프롬프트(relevance 판단 기준)와 주제별 사전 가중치에 같이 쓴다.

우선순위: LLM Agent · RAG · NLP > DL/ML > CV(YOLO) > Backend
"""

from typing import Final

from ai_radar.topics import TopicId

# 프롬프트에 그대로 들어가는 설명(내부 상수라 untrusted 가 아니다).
INTEREST_PROFILE: Final[str] = """\
사용자는 AI 엔지니어이며 관심 우선순위는 다음과 같다(위가 높음).
1. 최상: LLM 에이전트(도구 호출·멀티 에이전트·MCP·에이전트 프레임워크),
   RAG(검색·임베딩·리랭킹), NLP 전반(LLM 학습·평가·프롬프팅)
2. 높음: 딥러닝·머신러닝 일반(새 모델 구조·학습 기법·벤치마크·오픈 가중치)
3. 중간: 컴퓨터 비전(특히 YOLO 계열 객체 탐지, 멀티모달 인식)
4. 낮음: 백엔드·서빙 인프라(추론 서버·양자화·배포), 일반 개발 도구
5. 최하: 정책·규제·업계 뉴스(실무에 바로 영향이 있을 때만 관심)"""

# 주 주제(labels[0])별 사전 관심도 0..1. score.blend_relevance 에서 LLM 판단과 섞는다.
TOPIC_PRIOR: Final[dict[TopicId, float]] = {
    "AGENT": 1.0,
    "RAG": 1.0,
    "MODEL": 0.75,  # NLP·DL/ML 모델 출시·벤치마크
    "CV": 0.55,
    "TOOL": 0.45,
    "SERVE": 0.4,  # Backend·서빙
    "POLICY": 0.25,
}
