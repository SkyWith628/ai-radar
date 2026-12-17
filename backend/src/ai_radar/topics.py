"""주제 분류 체계. web/src/types.ts 의 TopicId 와 같은 값을 유지한다."""

from typing import Literal

TopicId = Literal["AGENT", "RAG", "MODEL", "SERVE", "CV", "POLICY", "TOOL"]

TOPICS: dict[TopicId, str] = {
    "AGENT": "에이전트 · 도구 호출 · 멀티 에이전트 · MCP",
    "RAG": "RAG · 검색 · 임베딩 · 리랭킹",
    "MODEL": "모델 출시 · 가중치 · 벤치마크",
    "SERVE": "추론 · 서빙 · 양자화 · 하드웨어",
    "CV": "비전 · 이미지 · 영상 · 멀티모달 인식",
    "POLICY": "정책 · 안전 · 규제 · 라이선스",
    "TOOL": "개발 도구 · SDK · 프레임워크 · 라이브러리",
}

ItemKind = Literal["repo", "model", "paper", "post", "release"]
SourceId = Literal["github", "hf", "arxiv", "hn", "reddit", "blog", "news"]
