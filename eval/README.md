# eval

분류 정확도와 요약 충실도를 재는 라벨 세트와 스크립트를 둔다.
- `labels.jsonl`: 직접 라벨을 붙인 항목 50~100건 (`{"url", "title", "topics": [...]}`)
- 프롬프트를 바꿀 때마다 같은 세트로 돌려 `docs/decisions.md`에 수치를 남긴다.
