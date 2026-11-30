# Windows 데스크탑으로 옮겨 24시간 돌리기

이 MacBook에서 돌던 AI Radar를 Windows 데스크탑으로 옮기고, 휴대폰에서 Tailscale로 접속하는 절차다.
앱(수집·요약·API·대시보드·DB)은 전부 Docker 안에서 돌기 때문에 Windows에는 **Docker Desktop, Git, Tailscale**만 있으면 된다.
Python·Node는 설치하지 않는다.

> 표기: `PS>` 는 데스크탑의 PowerShell, `mac$` 는 이 MacBook의 터미널.

## 0. 준비물

- Windows 10/11 64비트, BIOS에서 가상화(VT-x/AMD-V) 켜짐(Docker Desktop의 WSL2에 필요)
- 설치용 관리자 권한, 이 레포에 접근할 GitHub 계정(SkyWith628/ai-radar 는 private)
- 메모리 16GB 이상 권장(임베딩 모델을 쓰는 worker 에 1GB 상한을 걸어 두었다)

## 1. 프로그램 설치

공식 사이트 설치 파일을 써도 되고 winget으로 설치해도 된다. winget ID는 설치 전에 `winget search <이름>`으로 확인한다.

```powershell
PS> winget install --id Git.Git -e
PS> winget install --id Docker.DockerDesktop -e
PS> winget install --id tailscale.tailscale -e
```

Docker Desktop은 설치 뒤 재부팅을 요구할 수 있다. 첫 실행 때 WSL2 백엔드를 쓰게 둔다(기본값).

## 2. 레포 받기

**OneDrive가 동기화하는 폴더(문서·바탕 화면 등)에는 두지 않는다.** 동기화가 `.git`과 DB 파일 작업을 깨뜨린다.

```powershell
PS> mkdir $env:USERPROFILE\dev
PS> cd $env:USERPROFILE\dev
PS> git clone https://github.com/SkyWith628/ai-radar.git
PS> cd ai-radar
```

private 레포라 처음 clone 할 때 GitHub 로그인 창이 뜬다(Git Credential Manager).

## 3. `.env` 만들기

`.env`는 git에 없다. 예시 파일을 복사해서 채운다.

```powershell
PS> Copy-Item .env.example .env
PS> notepad .env
```

| 항목 | 값 |
|---|---|
| `POSTGRES_PASSWORD` | 새로 정한 긴 임의 문자열. `DATABASE_URL`의 `change-me`도 같은 값으로 바꾼다 |
| `ANTHROPIC_API_KEY` | Mac의 `.env`에 넣은 키. **메신저·메일·클라우드 메모로 옮기지 말고** 비밀번호 관리자에서 붙여 넣거나 콘솔에서 새 키를 발급한다 |
| `MODEL_BULK`, `MODEL_REPORT` | 비워 두면 기본값(claude-haiku-5-5 / claude-sonnet-5-5) |
| `WEB_BIND` | `127.0.0.1` 권장(7단계의 `tailscale serve` 방식). 비우면 같은 공유기의 모든 기기에 인증 없이 열린다 |

## 4. 처음 띄우기

Docker Desktop이 켜져 있는지(작업 표시줄 고래 아이콘) 확인하고:

```powershell
PS> docker compose up -d --build
PS> docker compose ps
```

4개(db·api·worker·web)가 Up이 되면 브라우저에서 `http://localhost:5173`을 연다. 처음엔 데이터가 없어서 "예시 데이터"가 보인다. 그대로 두면 worker가 수집을 시작하지만, Mac의 데이터를 옮기려면 다음 단계를 바로 진행한다.

## 5. Mac의 데이터 옮기기

**옮길 때 Mac과 데스크탑이 동시에 돌면 같은 키로 LLM 비용이 두 번 나간다.** 백업 직전에 Mac의 수집을 멈춘다.

1. Mac에서 수집을 멈추고 최신 백업을 만든다.
   ```bash
   mac$ cd ~/dev/ai-radar && docker compose stop worker && ./scripts/backup.sh
   ```
   `~/ai-radar-backups/radar-YYYYmmdd-HHMMSS.sql.gz` 가 생긴다(수 MB).
2. 그 파일을 데스크탑으로 옮긴다. USB, 또는 두 기기 모두 Tailscale에 로그인했다면 Taildrop:
   ```bash
   mac$ tailscale file cp ~/ai-radar-backups/radar-YYYYmmdd-HHMMSS.sql.gz <데스크탑 이름>:
   ```
   (Windows에서는 받은 파일이 보통 `다운로드` 폴더에 들어간다.) 백업에는 키가 들어 있지 않다.
3. 데스크탑에서 복원한다. `restore`를 입력해야 진행되고, 데스크탑 DB의 내용은 이 백업으로 바뀐다.
   ```powershell
   PS> powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\restore.ps1 -Dump $env:USERPROFILE\Downloads\radar-YYYYmmdd-HHMMSS.sql.gz
   ```
4. `http://localhost:5173`에서 배지가 "실데이터"이고 항목 수가 Mac과 같은지 확인한다.
5. 확인되면 Mac의 스택을 내린다(볼륨은 남으니 필요하면 다시 띄울 수 있다).
   ```bash
   mac$ cd ~/dev/ai-radar && docker compose down
   ```

## 6. 24시간 켜두기 설정

| 무엇 | 어떻게 | 왜 |
|---|---|---|
| 잠자기·최대 절전 끄기(전원 연결 시) | `PS> powercfg /change standby-timeout-ac 0` 그리고 `PS> powercfg /change hibernate-timeout-ac 0` | 잠들면 수집·접속이 모두 멈춘다. 모니터 끄기는 괜찮다 |
| Docker Desktop 로그인 시 자동 시작 | Docker Desktop → Settings → General → 로그인할 때 Docker Desktop 시작(영문 UI: *Start Docker Desktop when you sign in*) 켜기 | 컨테이너는 `restart: unless-stopped`라 Docker만 뜨면 알아서 다시 올라온다 |
| 재부팅 뒤 자동 로그인 | Microsoft Sysinternals **Autologon** 으로 설정 | Docker Desktop은 사용자가 로그인해야 돈다. Windows 업데이트 재부팅 뒤에도 복구되려면 필요. 대신 PC에 물리적으로 접근한 사람은 로그인 없이 쓸 수 있으니, 그 위험을 받아들일 수 있는 위치에서만 켠다 |
| 업데이트 재부팅 시간 | 설정 → Windows 업데이트 → 고급 옵션 → 사용 시간 | 낮 시간 재부팅을 피한다 |
| 정전 뒤 자동 켜짐 | BIOS/UEFI의 *Restore on AC Power Loss* → *Power On*(메인보드마다 이름이 다르다) | 정전 뒤 PC가 꺼진 채로 남지 않게 |

## 7. 휴대폰에서 접속 (Tailscale)

1. 데스크탑과 휴대폰에 Tailscale을 설치하고 **같은 계정**으로 로그인한다.
2. 권장 방식: `tailscale serve`로 이 PC의 대시보드를 내 tailnet에만 HTTPS로 연다. 방화벽 포트를 열 필요가 없다.
   - Tailscale 관리 콘솔에서 MagicDNS와 HTTPS 인증서를 켠다. HTTPS를 켜면 기기 이름이 공개 인증서 투명성(CT) 로그에 올라간다는 점은 알고 켠다.
   - `.env`에서 `WEB_BIND=127.0.0.1`로 두고 web을 다시 띄운 뒤 serve를 켠다.
   ```powershell
   PS> docker compose up -d web
   PS> tailscale serve --bg 5173
   PS> tailscale serve status
   ```
   휴대폰에서 `tailscale serve status`가 보여 준 주소(`https://<데스크탑>.<tailnet>.ts.net`)를 연다.
   끄려면 `tailscale serve reset`. `tailscale funnel`은 공개 인터넷에 여는 기능이라 쓰지 않는다.
3. serve 없이 쓰려면 `WEB_BIND`를 비우고 `http://<데스크탑>.<tailnet>.ts.net:5173`으로 접속한다. 이 경우 Windows 방화벽이 처음에 허용 여부를 물을 수 있고, 같은 공유기의 다른 기기에도 인증 없이 열린다.

## 8. 백업·헬스체크 자동 실행

먼저 한 번씩 직접 돌려 본다(Windows에서 처음 실행하는 스크립트라 여기서 문제를 잡는다).

```powershell
PS> powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\backup.ps1
PS> powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\healthcheck.ps1 -NoNotify; $LASTEXITCODE
```

- 백업: `%USERPROFILE%\ai-radar-backups\radar-*.sql.gz`가 생기면 정상. 14일 지난 파일은 지운다.
- 헬스체크: `0`이 나오면 정상. 문제는 `%LOCALAPPDATA%\ai-radar\health.log`에 남는다.
  API 응답, 컨테이너 4개, worker 신선도(90분 넘게 파이프라인 이벤트가 없으면 이상)를 본다.

둘 다 잘 되면 작업 스케줄러에 등록한다(백업 매일 04:00, 헬스체크 10분마다, 현재 사용자로 실행).

```powershell
PS> powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\install-tasks.ps1
```

지우려면 같은 명령에 `-Uninstall`을 붙인다.

## 9. 다 됐는지 점검

- [ ] `docker compose ps` 4개 모두 Up(api·web은 healthy)
- [ ] `http://localhost:5173` 배지 "실데이터", 항목 수가 Mac과 같음
- [ ] 30분쯤 뒤 SOURCES 탭의 마지막 수집 시각이 갱신됨
- [ ] 휴대폰(와이파이 끄고 LTE로도)에서 대시보드가 열림
- [ ] 작업 스케줄러에 `AI Radar Backup`, `AI Radar Healthcheck` 두 개
- [ ] PC를 재부팅한 뒤 아무것도 하지 않아도 5분 안에 대시보드가 다시 열림
- [ ] Mac에서 `docker compose ps`가 비어 있음(중복 수집·과금 방지)

## 10. 문제 해결

| 증상 | 확인 |
|---|---|
| `docker` 명령을 못 찾음 | Docker Desktop이 실행 중인지, 새 PowerShell 창을 열었는지 |
| 스크립트 실행이 막힘 | 위처럼 `powershell -ExecutionPolicy Bypass -File …`로 실행(시스템 정책은 바꾸지 않는다) |
| 메모리를 많이 씀 | `%USERPROFILE%\.wslconfig`에 `[wsl2]` 다음 줄 `memory=6GB` 등을 두고 Docker Desktop 재시작 |
| 요약이 안 생김 | `.env`의 `ANTHROPIC_API_KEY`, `docker compose logs worker --tail 50` |
| 휴대폰 접속 안 됨 | 두 기기 모두 Tailscale 연결 상태, `tailscale serve status`, `WEB_BIND` 값과 web 재시작 여부 |
| 업데이트(새 코드 받기) | `git pull` 뒤 `docker compose up -d --build`. DB 마이그레이션은 api가 시작할 때 자동으로 돈다 |

macOS로 다시 옮기거나 Mac에서 돌릴 때는 [deploy.md](deploy.md)를 본다.
