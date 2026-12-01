# 개발 가이드

레포 루트에서 실행합니다.

```bash
uv --directory backend run uvicorn ai_radar.api.main:app --port 8000   # API 개발 서버
npm --prefix web run dev                                               # 대시보드 (5173, /api → 8000 프록시)
uv --directory backend run pytest -q                                   # 테스트
uv --directory backend run ruff check . && npm --prefix web run lint   # 린트
uv --directory backend run mypy && npm --prefix web run typecheck      # 타입 검사
npm --prefix web run build                                             # 빌드
docker compose up -d --build                                           # 상시 구동 (.env 필요)
```

- web은 쇼츠 미리보기로 `studio/src`를 가져다 씁니다. 로컬 typecheck·build 전에 `npm --prefix studio ci`를 먼저 돌립니다.
- 테스트는 `DATABASE_URL`의 서버에 `radar_test_<해시>` 데이터베이스를 만들어 씁니다. pgvector 확장이 있어야 합니다.
- 환경변수에 `GITHUB_TOKEN`이 잡혀 있으면 `test_github_search_dedupes_topics_and_sorts`가 실패합니다(토큰 없는 요청을 검사하는 테스트). 테스트할 때는 비워 둡니다.
- Windows는 스마트 앱 컨트롤이 `uv run mypy`를 막습니다. 파이썬 도구는 `node scripts/pyrun.mjs <ruff|mypy|pytest> …`로 돌립니다.
- 쇼츠 렌더 명령은 [studio/README.md](../../studio/README.md)에 있습니다.
