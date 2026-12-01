# AI Radar
mode: work   <!-- work | study -->
> 전 세계 GitHub·논문·커뮤니티·기업 발표에서 새로 뜨는 AI 이슈·기술을 모아 한국어로 요약·분류해 보여주는 개인용 실시간 대시보드

## 목적 / 범위
- 목표: 하루 한 번 대시보드만 보면 그날 새로 뜬 AI 레포·모델·논문·발표를 놓치지 않는다. 데스크탑에서 24시간 돌고 휴대폰에서도 열린다.
- Non-goals: 기사 전문 재배포(요약 + 원문 링크만), 다중 사용자, 투자 신호

## 스택
| 영역 | 기술 | 선택 이유 |
|---|---|---|
| 파이프라인 | Python worker + 스케줄러 | 수집→중복제거→본문추출→엔티티→분류→점수→저장 7단계를 API 서버와 분리 |
| API | FastAPI + SSE | 단계 진행 상태를 대시보드로 실시간 전송 |
| 웹 | React + TypeScript (Vite) | "뉴스 신호 파이프라인" 아티팩트 배치를 옮기는 SPA |
| DB | Postgres + pgvector | worker·api 동시 쓰기, 같은 사건 묶기·RAG용 벡터 검색 |
| LLM | Claude API (모델 ID는 `.env`) | 대량 요약·분류는 저가 모델 배치, 리포트·RAG만 상위 모델 |
| 배포 | Docker Compose + Tailscale | 데스크탑 상시 구동, 포트 개방 없이 내 기기에서만 접속 |

## 명령어
```bash
uv --directory backend run uvicorn ai_radar.api.main:app --port 8000   # API 개발 서버
npm --prefix web run dev                                               # 대시보드 (5173, /api → 8000 프록시)
uv --directory backend run pytest -q                                   # 테스트
uv --directory backend run ruff check . && npm --prefix web run lint   # 린트
uv --directory backend run mypy && npm --prefix web run typecheck      # 타입 검사
npm --prefix web run build                                             # 빌드
docker compose up -d --build                                           # 상시 구동 (.env 필요)
npm --prefix studio run render -- --short <id> --api http://localhost:5173  # 쇼츠 렌더(reviewed 이상만, 미만은 409. 검토 전 프리뷰: /props 를 파일로 받아 --props <f> --out-file <mp4>)
```
턴 종료 전 자동 검증: `.claude/verify.json` (ruff·mypy·oxlint·web/studio tsc)

## 구조 (코드에서 안 보이는 것만)
- 원본 디자인: claude.ai 아티팩트 "뉴스 신호 파이프라인" (HTxcSFSJvSD3sk37VrrxDD)
- `backend/src/ai_radar/`: api(라우터) · pipeline(stages, collectors) · llm(prompts) · db · worker.py
- `web/src/mock.ts`: 예시 데이터(지어낸 레포·모델·수치). 수집기가 붙으면 `/api` 응답으로 교체

## 컨벤션 · 결정
- 큰 결정은 `docs/decisions.md`. LLM 결과에는 `model`, `prompt_version`을 같이 저장한다.
- 이미 처리한 본문은 `body_hash`로 걸러 LLM에 다시 보내지 않는다.

## 함정 / 제약
- 기사·README 본문은 외부 입력이라 프롬프트 인젝션 가능: 데이터 블록으로 감싸고 출력은 JSON 스키마로 검증한다.
- GitHub 트렌딩은 공식 API가 없다(페이지 파싱). Reddit은 RSS로 시작. 소스별 이용약관·rate limit은 구현 시 공식 문서로 확인한다.
- 상시 구동: 잠자기 해제, Docker 자동 시작, DB 일일 백업이 필요하다.
- Windows 는 스마트 앱 컨트롤이 `uv run mypy`(서명 없는 바이너리)를 막는다: 파이썬 도구는 `node scripts/pyrun.mjs <ruff|mypy|pytest> …` 로 돌린다(Windows 는 컨테이너, 그 외는 로컬 uv). 정책은 끄지 않는다.
- web 은 쇼츠 미리보기로 `studio/src` 를 import 한다: 로컬 typecheck·build 전에 `npm --prefix studio ci`, Docker 웹 빌드는 레포 루트 컨텍스트.

## 현재 단계
- 지금: MVP·지식그래프 1단계·분류 v2·대시보드 D·쇼츠 0단계 완료. 쇼츠 형식은 `signal3`(묶음)·`signal1`(한 건 + 실물 화면) 둘이고 대본은 구어체(실데이터 #3 으로 프리뷰까지 확인). Windows 데스크탑에서 docker compose 상시 구동 중(2026-12-01 빈 DB로 새로 시작, 백업·헬스체크는 작업 스케줄러). 쇼츠 #3·이전 피드백은 MacBook DB 볼륨에만 있다
- 다음: ⓪ Windows 이전 마무리(사용자가 직접, docs/deploy-windows.md 6·7·9절): Mac 스택 내리기·Docker 자동 시작·Tailscale serve·재부팅 복구 확인 ① signal1 쇼츠 한 편을 게시용으로 완성(진짜 my_take·로그아웃 캡처·녹음·최종 렌더)해 signal3 와 조회수 비교. #3 은 묶음으로 Windows 에 옮겨 마무리(docs/shorts-publish.md), 조회수는 STUDIO 의 VIEWS·COMPARE ② eval 라벨 50건으로 점수·분류 검증 ③ 근접 중복 임계값(0.82) 실데이터 튜닝 ④ Reddit 수집(OAuth 필요 여부) ⑤ 지식그래프 2단계(관계 종류)
