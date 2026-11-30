# 상시 구동 가이드 (macOS + Docker Desktop + Tailscale)

> Windows 데스크탑에서 돌린다면 [deploy-windows.md](deploy-windows.md)를 본다. 이 문서는 macOS 기준이다.

집 데스크탑(Apple Silicon Mac)에서 AI Radar를 24시간 돌리고, 휴대폰·노트북에서 Tailscale로 여는 절차. 공용 포트는 열지 않는다.

## 1. 사전 준비
- Docker Desktop for Mac (Apple Silicon)
- Tailscale (Mac, 그리고 접속할 휴대폰·노트북 모두 같은 tailnet)
- git, 이 레포 clone (예: `~/dev/ai-radar`)
- Anthropic API 키 (없어도 대시보드는 뜬다. 6장 참고)

## 2. `.env` 설정
```bash
cd ~/dev/ai-radar
cp .env.example .env
chmod 600 .env
```
- `POSTGRES_PASSWORD` 를 `change-me` 에서 긴 무작위 값으로 바꾼다 (`openssl rand -base64 24`). `DATABASE_URL` 의 비밀번호도 같게 맞춘다. compose의 api/worker는 `POSTGRES_*` 로 URL을 직접 조립하므로 이 둘이 어긋나면 안 된다.
- `ANTHROPIC_API_KEY`, `MODEL_BULK`, `MODEL_REPORT` (모델 ID는 Anthropic 공식 문서에서 확인), 선택으로 `GITHUB_TOKEN`(읽기 전용 권한만).
- `.env` 는 git에 올리지 않는다(`.gitignore` 에 있는지 `git check-ignore .env` 로 확인). 비밀값의 원본은 비밀번호 관리자에 보관하고, 이 Mac에는 `.env` 만 둔다. 백업 폴더나 클라우드 동기화 폴더에 `.env` 를 복사하지 않는다.
- 주의: 이미 DB 볼륨이 만들어진 뒤에는 `POSTGRES_PASSWORD` 를 바꿔도 DB 안의 비밀번호는 안 바뀐다. 처음에 정하고 시작한다.

## 3. 첫 기동
```bash
docker compose up -d --build
docker compose ps            # db(healthy), api, worker, web 모두 Up
curl -s http://localhost:5173/api/health
```
브라우저에서 `http://localhost:5173`. api 컨테이너가 시작할 때 `alembic upgrade head` 를 먼저 돌린다.

## 4. Mac을 계속 깨어 있게 + 정전 후 복구
> `pmset` 플래그는 이 Mac의 `man pmset` 으로 확인한 이름이다. 기기마다 지원 항목이 다르니 `pmset -g cap` 으로 확인한다.

**GUI (권장)**: 시스템 설정 → 에너지(데스크탑) 에서
- "디스플레이가 꺼져 있을 때 컴퓨터가 자동으로 잠자기하지 않도록 방지" 켜기
- "정전 후 자동으로 시작" 켜기
- "네트워크 접근 시 깨우기" 켜기 (선택)

메뉴 이름은 macOS 버전에 따라 조금 다르다.

**터미널 (동일한 효과)**:
```bash
sudo pmset -c sleep 0          # 시스템 잠자기 끔 (-c: 전원 연결 시). 디스플레이 잠자기는 별개라 유지됨
sudo pmset -a autorestart 1    # 정전 후 전원이 돌아오면 자동 재시작
sudo pmset -a womp 1           # (선택) 이더넷 magic packet 으로 깨우기
pmset -g                       # 현재 설정 확인
```
- `sleep` 은 "시스템 잠자기 타이머(분, 0=끔)", `autorestart` 는 "정전 시 자동 재시작(0/1)" 이다 (`man pmset`).
- 맥북(노트북)이라면 뚜껑을 닫으면 잠자기에 든다. 외부 모니터·키보드가 연결된 클램셸 구성이 아니면 뚜껑을 열어 둔다.
- 재시작 후 Docker가 자동으로 올라오려면 로그인이 필요하다. **자동 로그인**(시스템 설정 → 사용자 및 그룹)을 켜거나, 정전 후에는 직접 로그인한다. FileVault가 켜져 있으면 자동 로그인이 막혀 부팅 뒤 수동 로그인이 필요하다. 보안과 가용성 중 선택 사항이다.

## 5. Docker 자동 시작
- Docker Desktop → Settings → General → "Start Docker Desktop when you sign in to your computer" 체크.
- compose의 `restart: unless-stopped` 덕분에 Docker가 올라오면 컨테이너도 자동으로 올라온다. 단, `docker compose stop`/`down` 으로 직접 멈춘 것은 재부팅 후에도 멈춰 있다.

## 6. Tailscale 접속
Mac과 폰에 Tailscale 설치 후 같은 계정으로 로그인. Mac의 이름은 `tailscale status` 또는 관리 콘솔에서 확인 (`<machine>.<tailnet>.ts.net`).

| | A. 평문 `http://<machine>.<tailnet>.ts.net:5173` | B. `tailscale serve` HTTPS |
|---|---|---|
| 설정 | 없음 | 관리 콘솔에서 MagicDNS·HTTPS 인증서 활성화 + 명령 1줄 |
| 암호화 | WireGuard가 구간을 암호화하므로 tailnet 안에서는 도청되지 않음. 브라우저에는 "안전하지 않음" 표시 | 브라우저 신뢰 인증서, 주소 `https://<machine>.<tailnet>.ts.net` (포트 생략) |
| 노출 범위 | web이 `0.0.0.0:5173` 에 바인딩되어 **같은 집 LAN 기기도 접속 가능** | 아래 diff처럼 `127.0.0.1` 로 묶으면 tailnet 으로만 접근 |
| 기타 | 단순, 문제 시 가장 먼저 시도 | PWA·일부 브라우저 기능이 요구하는 HTTPS 가능. 머신 이름이 공개 인증서 투명성 로그에 남음 |

**B 설정** (Tailscale 공식 문서 `tailscale serve` / HTTPS 문서 기준):
1. 관리 콘솔 DNS 페이지에서 MagicDNS 를 켜고 "HTTPS Certificates → Enable HTTPS" 를 켠다. 머신 이름과 tailnet 이름이 공개 장부(Certificate Transparency)에 올라간다는 점에 동의해야 하며, 머신 이름에 민감한 정보가 있으면 켜지 말고 이름을 먼저 바꾼다.
2. Mac에서:
```bash
tailscale serve --bg 5173      # localhost:5173 을 https://<machine>.<tailnet>.ts.net 으로 프록시, 재부팅 후에도 유지
tailscale serve status         # 확인
tailscale serve reset          # 설정 전체 제거
```
(`--bg` 는 백그라운드 유지 옵션. 공식 문서 예시는 `tailscale serve localhost:3000` 형태, 끄기는 `tailscale serve --https=443 off`.) `tailscale funnel` 은 공개 인터넷에 노출하므로 쓰지 않는다.

추천: B. 정말 단순하게 시작하려면 A로 시작하고 나중에 B로 옮겨도 된다.

## 7. 업데이트
```bash
cd ~/dev/ai-radar
git pull
docker compose up -d --build
docker image prune -f          # 안 쓰는 이미지 정리
docker compose ps
```
DB 스키마 변경이 있어도 api 시작 시 마이그레이션이 자동 실행된다. 큰 업데이트 전에는 `scripts/backup.sh` 를 먼저 돌린다.

## 8. 백업 / 복원
- `scripts/backup.sh`: `docker compose exec -T db pg_dump` → gzip → `~/ai-radar-backups/radar-YYYYmmdd-HHMMSS.sql.gz`, 14일 지난 것 삭제. 백업 폴더는 레포·iCloud/Dropbox 같은 동기화 폴더 밖이어야 하며 위반 시 스크립트가 중단한다.
- 매일 04:00 자동 실행 + 헬스체크 10분 주기 등록:
```bash
scripts/install-launchd.sh install     # 해제: scripts/install-launchd.sh uninstall
launchctl list | grep airadar
```
  Mac이 04:00에 잠들어 있으면 깨어난 뒤 실행된다(launchd 동작). 로그는 `~/Library/Logs/ai-radar/backup.log`. 처음에는 `scripts/backup.sh` 를 수동으로 한 번 돌려 파일이 생기는지 확인한다.
- 복원: `scripts/restore.sh ~/ai-radar-backups/radar-….sql.gz` — 현재 DB를 지우고 덮어쓰므로 확인 문구 `restore` 를 입력해야 진행된다.
- 백업은 같은 Mac 안이라 디스크 고장에는 못 버틴다. 중요해지면 가끔 외장 디스크에 복사한다(DB에는 비밀값이 없지만 수집 이력은 있다).
- `.env` 는 백업에 포함되지 않는다. 비밀번호 관리자에 보관.

## 9. 헬스 모니터링
- `scripts/healthcheck.sh`: `http://localhost:5173/api/health`(nginx 경유) 와 worker 컨테이너 실행 여부 확인. 실패하면 macOS 알림을 띄우고(정상→실패로 바뀔 때만 1회) `~/Library/Logs/ai-radar/health.log` 에 기록. 복구되면 `RECOVERED` 기록.
- launchd로 10분마다 실행(위 `install-launchd.sh`). 수동: `scripts/healthcheck.sh; echo $?`.
- 알림이 안 뜨면 시스템 설정 → 알림에서 스크립트를 실행하는 앱(Script Editor 또는 터미널 계열)의 알림 허용 여부를 확인한다.
- 한계: Mac이 꺼져 있거나 잠들어 있으면 이 점검도 돌지 않는다. 폰에서 열리는지가 최종 확인이다.

## 10. 트러블슈팅
| 증상 | 확인 |
|---|---|
| 접속 안 됨 | Mac에서 `docker compose ps`, `curl -i localhost:5173/api/health`. Mac·폰 모두 Tailscale 연결 상태, `tailscale status` |
| 수집이 멈춤 | `docker compose logs -f --tail=200 worker`. 재시작: `docker compose restart worker` |
| API 오류 | `docker compose logs --tail=200 api` (마이그레이션 실패도 여기) |
| DB 문제 | `docker compose logs db`, 접속: `docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'` |
| LLM 키 없음/오류 | 요약·분류만 비고, 수집·목록·대시보드는 동작해야 한다. `.env` 에 `ANTHROPIC_API_KEY` 를 넣고 `docker compose up -d` 로 api/worker 재생성(단순 restart는 env_file 변경을 반영하지 않을 수 있음). 키가 있어도 실패하면 worker 로그에서 401/429 확인 |
| 디스크 부족 | `docker system df`, `docker image prune -f`, Docker Desktop 디스크 이미지 크기 설정 |
| 재부팅 후 안 올라옴 | 로그인했는가, Docker Desktop이 떴는가, `docker compose up -d` |
| 포트 5173 충돌 | `lsof -i :5173` |

## 11. 권장 compose/nginx 변경 (적용 전 검토)
이 문서 작성 범위 밖이라 파일은 수정하지 않았다. 제안 diff는 작업 보고서에 있다.
