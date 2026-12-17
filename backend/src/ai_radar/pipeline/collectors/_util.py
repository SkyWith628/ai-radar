"""수집기 공용 유틸: 에러 격리 베이스, AI 키워드 필터, HTML 제거, 피드 파싱."""

import logging
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import UTC, datetime
from time import struct_time
from typing import Any

import feedparser
from selectolax.lexbor import LexborHTMLParser

from ai_radar.pipeline.collectors.base import RawItem
from ai_radar.topics import SourceId

logger = logging.getLogger(__name__)

SUMMARY_MAX = 1000  # 소스가 주는 요약만 보관한다. 전문 추출은 EXTRACT 단계의 몫.

# GitHub·블로그·국내 커뮤니티에서 AI 관련 여부를 거르는 키워드(소문자, 단어 경계 + 복수형 허용).
AI_KEYWORDS: tuple[str, ...] = (
    "ai",
    "llm",
    "llms",
    "agent",
    "agents",
    "agentic",
    "rag",
    "model",
    "models",
    "transformer",
    "transformers",
    "diffusion",
    "inference",
    "embedding",
    "embeddings",
    "mcp",
    "gpt",
    "claude",
    "gemini",
    "llama",
    "openai",
    "anthropic",
    "vision",
    "vlm",
    "multimodal",
    "yolo",
    "neural",
    "deep learning",
    "machine learning",
    "fine-tuning",
    "finetuning",
    "lora",
    "quantization",
    "chatbot",
    "copilot",
    "langchain",
    "pytorch",
    "tensorflow",
    "ocr",
    "speech",
    "tts",
    "whisper",
    # 국내 매체용. 한글은 위 단어 경계([a-z0-9])에 안 걸려 조사가 붙어도 잡힌다.
    # '모델'처럼 AI 밖에서도 흔한 말은 넣지 않는다.
    "인공지능",
    "생성형",
    "에이전트",
    "언어모델",
    "언어 모델",
    "챗봇",
    "멀티모달",
    "딥러닝",
    "머신러닝",
    "오픈ai",
    "앤트로픽",
    "클로드",
    "제미나이",
)
_AI_RE = re.compile(r"(?<![a-z0-9])(?:" + "|".join(map(re.escape, AI_KEYWORDS)) + r")(?![a-z0-9])")


def is_ai_related(text: str) -> bool:
    return _AI_RE.search(text.lower()) is not None


def strip_html(html: str, limit: int = SUMMARY_MAX) -> str:
    """HTML 조각을 평문으로 바꿔 길이를 제한한다."""
    if not html:
        return ""
    tree = LexborHTMLParser(html)
    text = tree.text(separator=" ") if tree.body is not None else html
    return " ".join(text.split())[:limit]


def to_datetime(parsed: struct_time | None) -> datetime | None:
    if parsed is None:
        return None
    return datetime(*parsed[:6], tzinfo=UTC)


@dataclass(frozen=True)
class FeedEntry:
    id: str
    title: str
    link: str
    summary: str
    published: datetime | None


def raw_entries(text: str | bytes) -> list[dict[str, Any]]:
    """feedparser 는 타입 정보가 없어 여기서만 감싼다."""
    entries: list[dict[str, Any]] = feedparser.parse(text).entries
    return entries


def parse_feed(text: str | bytes) -> list[FeedEntry]:
    """RSS/Atom 문서를 FeedEntry 목록으로 변환한다(제목·링크 없는 항목은 버린다)."""
    out: list[FeedEntry] = []
    for e in raw_entries(text):
        title = " ".join(str(e.get("title", "")).split())
        link = str(e.get("link", "")).strip()
        if not title or not link:
            continue
        content = e.get("content")
        raw = str(e.get("summary", "")) or (str(content[0].get("value", "")) if content else "")
        published = to_datetime(e.get("published_parsed") or e.get("updated_parsed"))
        out.append(
            FeedEntry(
                id=str(e.get("id") or link),
                title=title,
                link=link,
                summary=strip_html(raw),
                published=published,
            )
        )
    return out


class BaseCollector(ABC):
    """collect() 가 어떤 예외도 밖으로 내지 않게 감싼다(소스 하나가 사이클을 깨지 않도록)."""

    name: SourceId
    label: str

    async def collect(self) -> list[RawItem]:
        try:
            items = await self._collect()
        except Exception:
            logger.exception("collector %s failed", self.label)
            return []
        logger.info("collector %s: %d items", self.label, len(items))
        return items

    @abstractmethod
    async def _collect(self) -> list[RawItem]: ...
