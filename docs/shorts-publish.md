# 쇼츠 게시 절차: signal1 #3 을 Windows 에서 마무리하고 signal3 와 조회수 비교

운영 스택은 Windows 데스크탑(home-1)뿐이고, 쇼츠 #3(signal1, 상태 `scripted`)은 맥 DB 볼륨에만 있다.
DB 를 통째로 옮기지 않고(Windows 는 2026-12-01 빈 DB 로 새로 시작했다) #3 한 편만 묶음으로 옮긴 뒤 Windows 에서 검토 → 녹음 → 렌더 → 게시한다.

> 맥에서 **`docker compose down -v` 금지**(볼륨이 지워지면 #3 이 사라진다). 맥 스택은 `restart: unless-stopped` 라 Docker Desktop 을 켜면 worker 도 같이 살아나 Windows 와 같은 키로 LLM 비용이 두 번 나간다. 켜자마자 worker 를 멈춘다.

## 1. 맥: #3 내보내기

```bash
open -a Docker            # 데몬이 뜰 때까지 기다린다
cd ~/dev/ai-radar
docker compose stop worker
docker compose up -d db api
docker compose exec api uv run --no-dev python -m ai_radar.shorts.transfer export --short 3 --out /root/ai-radar-shorts/export/short-3
docker compose cp api:/root/ai-radar-shorts/export/short-3 ~/ai-radar-shorts/export/short-3
```

이 PR 이 맥 체크아웃에 반영돼 있어야 한다(api 이미지를 다시 빌드: `docker compose up -d --build db api`). 출력 JSON 의 `items`·`scripts` 수를 확인한다. 묶음에는 키가 없고 항목 본문은 들어 있다.

끝나면 맥 스택을 내린다(볼륨은 남긴다): `docker compose down` (`-v` 없이).

## 2. 묶음을 Windows 로 옮기기

```bash
tailscale file cp ~/ai-radar-shorts/export/short-3 <데스크탑 이름>:
```

폴더째 안 되면 `tar czf short-3.tgz -C ~/ai-radar-shorts/export short-3` 로 묶어서 보내고 Windows 에서 `tar xzf` 로 푼다.

## 3. Windows: 가져오기

```powershell
PS> cd $env:USERPROFILE\dev\ai-radar
PS> docker compose up -d --build api web           # 이 PR 의 마이그레이션(published_at·조회수 표)이 적용된다
PS> docker compose cp $env:USERPROFILE\Downloads\short-3 api:/root/ai-radar-shorts/export/short-3
PS> docker compose exec api uv run --no-dev python -m ai_radar.shorts.transfer import --dir /root/ai-radar-shorts/export/short-3 --dry-run
PS> docker compose exec api uv run --no-dev python -m ai_radar.shorts.transfer import --dir /root/ai-radar-shorts/export/short-3
```

마지막 줄에 새 쇼츠 번호가 나온다(Windows DB 에서는 #3 이 아니다). 항목이 Windows 에 이미 수집돼 있으면 그 항목을 쓰고, 없으면 묶음의 항목·보강을 새로 넣는다(클러스터·임베딩 없이).

## 4. 사람이 하는 단계 (STUDIO 탭)

1. **검토**: 대본을 읽고 숫자·근거 검사에 `fail` 이 없게 고친다. 「내 생각」에 진짜 한 줄 판단을 적고 검토 단계로 넘긴다.
2. **실물 화면**: 로그아웃 상태(개인 정보·알림이 안 보이게)로 원문 페이지를 캡처해 최대 4장 올린다.
3. **녹음**: 본인 목소리로 녹음해 올린다(대본 길이 막대가 40~50초 안인지 본다).
4. **렌더**: Node 가 있는 기기에서 `npm --prefix studio run render -- --short <새 번호> --api http://localhost:5173` (Windows 에서 실행하면 `localhost`, 맥에서 하면 Tailscale 주소). reviewed 미만이면 409 로 멈춘다.
5. **체크리스트**: 영상을 끝까지 보고 체크, AI 사용 표시(본인 녹음이면 해당 없음)를 고른다.
6. **업로드**: YouTube Studio 에 직접 올리고 주소를 「게시 완료로 기록」.
7. **조회수**: 게시 후 1·2·7일 무렵 YouTube Studio 의 누적 조회수를 「VIEWS · 조회수」에 적는다. signal3 편도 똑같이 적는다.

## 5. 비교 읽기

STUDIO 왼쪽 「COMPARE · 형식 비교」가 형식별로 게시 후 1·2·7일 조회수 중앙값을 보여 준다.

- 누적 조회수라 같은 나이끼리만 비교한다. 기준일 ±창(1·2일 ±12시간, 7일 ±42시간) 안에 기록이 없으면 비워 두고 다른 날 값으로 채우지 않는다.
- 형식마다 3편 이상 모이기 전에는 방향만 본다. 1편 대 1편은 주제·게시 시각 차이가 형식 차이보다 크다.
- API: `GET /api/shorts/compare`, `POST /api/shorts/{id}/views`.
