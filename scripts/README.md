# scripts/

상시 구동 운영 도구. 설명은 [docs/deploy.md](../docs/deploy.md).

| 파일 | 용도 |
|---|---|
| `backup.sh` | DB를 `pg_dump`→gzip 하여 `~/ai-radar-backups/` 에 저장, 14일 초과분 삭제 |
| `restore.sh <dump>` | 덤프로 DB 복원 (확인 문구 `restore` 입력 필요) |
| `healthcheck.sh` | `/api/health` + worker 컨테이너 점검, 실패 시 macOS 알림, 로그는 `~/Library/Logs/ai-radar/health.log` |
| `install-launchd.sh [install\|uninstall]` | 백업(매일 04:00)·헬스체크(10분) LaunchAgent 등록/해제 |
| `launchd/*.plist` | LaunchAgent 템플릿 (`REPLACE_WITH_REPO_PATH`, `REPLACE_WITH_HOME` 자리표시자) |

## Windows (`scripts/windows/`, PowerShell 5.1 이상)

| 파일 | 역할 |
|---|---|
| `backup.ps1` | 컨테이너 안에서 pg_dump·gzip → `%USERPROFILE%\ai-radar-backups`, 14일 보관 |
| `restore.ps1 -Dump <파일>` | `restore` 입력 확인 후 DB 교체 |
| `healthcheck.ps1` | API·컨테이너 4개·worker 신선도 확인, 이상으로 바뀔 때만 알림 |
| `install-tasks.ps1 [-Uninstall]` | 작업 스케줄러 등록(백업 04:00, 헬스체크 10분) |

절차는 [docs/deploy-windows.md](../docs/deploy-windows.md).
