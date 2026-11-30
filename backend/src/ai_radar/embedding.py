"""로컬 임베딩(fastembed, ONNX). 첫 호출 때 모델을 내려받는다."""

from functools import lru_cache

from fastembed import TextEmbedding

from ai_radar.config import settings


@lru_cache(maxsize=1)
def _model() -> TextEmbedding:
    return TextEmbedding(model_name=settings.embed_model)


def embed(texts: list[str]) -> list[list[float]]:
    """동기 함수. async 코드에서는 asyncio.to_thread 로 부른다."""
    if not texts:
        return []
    return [vec.tolist() for vec in _model().embed(texts)]
