# eval

분류 정확도와 요약 충실도를 재는 라벨 세트와 스크립트를 둔다.

- `labels.jsonl`: 직접 라벨을 붙인 항목 50~100건. 한 줄에 `{"url", "title", "topics": [...]}`,
  `topics` 의 첫 번째가 주 주제(값은 `backend/src/ai_radar/topics.py` 의 TopicId).
  형식은 `labels.example.jsonl` 참고(예시 URL 은 가짜라 DB 와 맞지 않는다).
- 항목은 `canonical_url` 로 DB 의 `items`·`enrichments` 와 맞춘다. 먼저 파이프라인이 해당 항목을 보강해 둬야 한다.

## 실행 (레포 루트에서)

```bash
uv --directory backend run python ../eval/run_eval.py --labels ../eval/labels.jsonl
# 요약 충실도 LLM 판정 20건 추가 (ANTHROPIC_API_KEY·MODEL_BULK 필요, MODEL_REPORT 가 있으면 그 모델로 판정)
uv --directory backend run python ../eval/run_eval.py --labels ../eval/labels.jsonl --judge 20
```

출력(JSON): `primary_accuracy`(주 주제 일치), `primary_in_gold`, `any_overlap`, `micro_precision/recall/f1`,
주제별 tp/fp/fn, 평가에 쓰인 `prompt_versions`, 틀린 항목 최대 20건, `judge.faithful_rate`.

## 기록

프롬프트를 바꿀 때마다(`backend/src/ai_radar/llm/prompts/enrich_vN.py`, 새 `PROMPT_VERSION`)
같은 세트로 돌려 `docs/decisions.md`에 수치를 남긴다.
