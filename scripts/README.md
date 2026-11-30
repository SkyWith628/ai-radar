# scripts/

상시 구동 운영 도구. 설명은 [docs/deploy.md](../docs/deploy.md).

| 파일 | 용도 |
|---|---|
| `backup.sh` | DB를 `pg_dump`→gzip 하여 `~/ai-radar-backups/` 에 저장, 14일 초과분 삭제 |
| `restore.sh <dump>` | 덤프로 DB 복원 (확인 문구 `restore` 입력 필요) |
| `healthcheck.sh` | `/api/health` + worker 컨테이너 점검, 실패 시 macOS 알림, 로그는 `~/Library/Logs/ai-radar/health.log` |
| `install-launchd.sh [install\|uninstall]` | 백업(매일 04:00)·헬스체크(10분) LaunchAgent 등록/해제 |
| `launchd/*.plist` | LaunchAgent 템플릿 (`REPLACE_WITH_REPO_PATH`, `REPLACE_WITH_HOME` 자리표시자) |
