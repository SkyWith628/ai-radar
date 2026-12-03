# studio: AI Radar 쇼츠 영상

세로 쇼츠(1080×1920, 30fps)를 Remotion으로 만든다. 형식은 둘이고 구성 id 가 `RenderProps.format` 과 같다.

- `signal3` "오늘의 시그널 3": 항목 1~3개 묶음, 인트로·머리줄·마무리 있음, 약 45초.
- `signal1` "시그널 1": 항목 1개. 첫 프레임이 훅 문구(숫자 강조)이고 0.8초 뒤 실물 화면이 튀어나온다. 이어서 실물 화면 장면들, 「내 생각」에서 끝난다(인트로·마무리 없음, 약 35초). 실물 화면은 `RenderProps.visuals`(STUDIO 탭에서 올린 캡처)를 장면 순서대로 돌려 쓰고, 없으면 글자·숫자만 보여 준다.

입력은 `GET /api/shorts/{id}/props` 의 `RenderProps` (원본은 `backend/src/ai_radar/schemas.py`)이고, 대시보드 미리보기(`web/src/components/ShortPreview.tsx`)도 같은 컴포넌트를 `@remotion/player` 로 띄운다.

## 명령

```bash
npm --prefix studio install                       # 버전 고정(remotion·@remotion/* 전부 4.0.543)
npm --prefix studio run typecheck
npm --prefix studio run studio                    # Remotion Studio (fixtures/sample-props.json 이 기본 props)
npm --prefix studio run render:sample             # → ~/ai-radar-shorts/renders/sample.mp4
npm --prefix studio run render -- --props fixtures/sample-props-signal1.json   # signal1 샘플
npm --prefix studio run render -- --short 12      # → ~/ai-radar-shorts/renders/YYYY-MM-DD/short-12.mp4
npm --prefix studio run render -- --short 12 --api http://localhost:5173 --out ~/Desktop
```

렌더 CLI(`scripts/render.ts`, Node 타입 제거 실행)가 하는 일:

1. `{api}/api/shorts/{id}/props` 를 받는다. `voice_url` 이 있으면 같은 기준 주소로 음성이 열리는지 먼저 확인한다.
2. 번들 → `selectComposition` → `renderMedia` (h264 · AAC · yuv420p, 음성이 없어도 무음 오디오 트랙을 넣는다).
3. 결과를 저장소 밖에만 쓴다(저장소 안 경로면 거부). 길이·해상도·코덱·파일 크기를 출력하고, 길이가 props 와 0.5초 넘게 다르면 실패.
4. `PATCH {api}/api/shorts/{id}` `{"render_path": ..., "status": "rendered"}`. 서버가 거절하면(상태 규칙, 409 등) 서버 메시지를 그대로 보여주고 종료 코드 1. `--no-patch` 로 건너뛴다.

옵션: `--props <file>` (서버 대신 파일), `--out <dir>`, `--out-file <path>`, `--concurrency <n>`.
첫 렌더 때 Remotion 이 Chrome Headless Shell(약 140MB)을 받는다.

## 구성

| 파일 | 역할 |
|---|---|
| `src/Signal3.tsx` | signal3 구성. 장면 배치 · 인트로 · 자막 · 음성 · 안전 영역 |
| `src/Signal1.tsx` | signal1 구성. 장면 배치(`placeBeats` 공용) · 실물 화면 배정 · 자막 · 음성 |
| `src/scenes/*` | Intro(신호 줄) · Hook · Item · Take · Outro · Captions · SafeArea · Shot(signal1 의 HookOne · Shot) |
| `src/props.ts` | `RenderProps` TS 거울 + `Signal3Props`(`baseUrl`, `showSafeArea`) + `videoConfigOf` |
| `src/tokens.ts` | 레이더 시안 색·글꼴·주제 색 (`web/src/index.css` · `topics.ts` 와 같은 값) · 안전 영역 |
| `src/fonts.ts` | 렌더·Studio 전용 글꼴 로딩(Geist, Geist Mono, IBM Plex Sans KR). 웹은 index.html 의 글꼴을 쓴다 |
| `src/Root.tsx` | `<Composition id="signal3">` · `<Composition id="signal1">`, 길이·크기는 `calculateMetadata` 로 props 에서 |

### 시간

- 장면은 `RenderBeat.start_s/end_s` 를 프레임으로 반올림해 빈틈 없이 잇는다(다음 장면은 이전 장면 끝에서 시작, 마지막 장면은 `duration_s` 끝까지).
- 처음 0.8초는 인트로(파이프라인 7단계 신호 줄 + 워드마크)가 훅 위를 덮고, 훅 글자는 인트로가 걷힐 때 들어온다.
- 장면 진입은 damping 높은 스프링(약 14프레임), 나갈 때 6프레임 페이드. 숫자는 장면 시작 10~34프레임에 카운트업.

### 자막

- 숏츠식 단어 단위 자막(`scenes/Captions.tsx`). 장면의 `say` 를 2~4단어 "페이지"(최대 13칸, 한글 1칸 · 영문·숫자 0.55칸)로 나누고, 문장 끝·쉼표에서 끊는다.
- 단어 시각은 글자 폭 + 문장부호 쉼(마침표 2.2, 쉼표 1.2)으로 장면 길이를 나눠 어림한다(음성 정렬 정보가 없어서). 지금 읽는 단어는 시안색으로 살짝 커지고, 숫자·영문 단어는 읽기 전에도 밝게 둔다.
- 76px · 700, 박스 없이 외곽선 + 그림자. 페이지가 바뀔 때 짧게 튀어 오른다.
- 「내 생각」 본문이 읽는 문장과 같으면 자막을 겹쳐 띄우지 않고 본문 단어를 읽는 순서대로 밝힌다(`Take karaoke`).

### 페이싱

- 맨 위 10px 진행 바(`ProgressBar`).
- 실물 화면 카메라(`camera` in `scenes/Shot.tsx`): 캡처 안쪽은 확대하지 않고(글자가 잘려 어색했다) 카드 전체가 장면 내내 약 3% 다가오며 살짝 떠오른다. 화면 리셋은 장면을 나눠서 만든다(STUDIO 품질 점검이 8초 넘는 장면을 알려 준다).
### 실물 화면이 없을 때

- signal1 장면에 캡처가 없으면 같은 자리에 자료 카드(`DataCard`: 출처·주제·제목 + 지표 2개 카운트업·막대)를 띄운다.
- 샘플 props(`fixtures/sample-props-signal1.json`)의 그림은 `fixtures/visuals/*.svg`(예시로 그린 레포·코드·스타 그래프)이고 `node scripts/embed-fixture-visuals.ts` 로 다시 넣는다.

### 안전 영역 (쇼츠 UI)

위 10%(192px) · 아래 22%(1498px 아래) · 오른쪽 140px(940px 오른쪽)에는 글자를 두지 않는다. 본문은 y 330~1250, 자막 아래 끝은 1470.
`showSafeArea: true` 를 props 에 넣으면 안내선이 그려진다(Studio 의 props 편집 또는 `ShortPreview showSafeArea`).

### 음성

`voice_url` 은 `/api/shorts/{id}/voice` 같은 상대 경로다. 렌더 때는 CLI 가 `baseUrl = --api` 를 넘기고, 미리보기는 `window.location.origin` 을 쓴다.

## 웹 연결

`web/vite.config.ts` 는 `resolve.dedupe: ['react', 'react-dom', 'remotion']` 로 studio/node_modules 의 사본 대신 web 쪽 한 벌만 쓰게 하고, `server.fs.allow` 에 `../studio/src` 를 넣었다. `@studio` 별칭도 있지만 tsconfig `paths` 가 없어서 `ShortPreview` 는 상대 경로(`../../../studio/src/...`)로 가져온다.
web 의 `tsc` 가 studio 소스를 따라가며 `remotion` 타입을 찾으므로 **web 타입 검사 전에 `npm --prefix studio install` 이 필요하다.** web Docker 이미지(`build: ./web`)는 studio 를 컨텍스트에 넣지 않으므로, 미리보기를 화면에 붙이는 시점에 빌드 컨텍스트를 저장소 루트로 넓혀야 한다.
