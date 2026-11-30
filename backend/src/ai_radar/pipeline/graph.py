"""지식그래프 1단계: 보강된 항목의 entities 로 노드·별칭·언급을 갱신한다. (백엔드 그래프 담당)

이름 통합 규칙(앞에서 결정되면 멈춤):
1. entity_key 일치(github:owner/repo, hf:org/model) → 같은 노드
2. 정규화한 이름이 entity_aliases 에 있음 → 같은 노드 (사람이 합친·뗀 결정 포함)
3. 버전이 다르면 다른 노드("Llama 3" ≠ "Llama 3.1")
4. 그 밖은 새 노드. 임베딩 유사도는 합치기 '제안'에만 쓰고 자동 병합하지 않는다.
"""

from collections.abc import Sequence

from sqlalchemy.ext.asyncio import AsyncSession


def norm_name(name: str) -> str:
    """별칭 비교용 정규화. 버전 숫자는 지우지 않는다."""
    raise NotImplementedError


async def record_mentions(session: AsyncSession, item_ids: Sequence[int]) -> int:
    """item_ids 중 보강된 항목의 entities 를 노드·별칭·언급으로 upsert 한다(재실행 안전).

    커밋은 호출자. 새로 만든 언급 수를 돌려준다.
    """
    raise NotImplementedError
