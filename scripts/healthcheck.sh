#!/usr/bin/env bash
# AI Radar 헬스체크: nginx 경유 /api/health + worker 컨테이너 실행 여부.
# 실패하면 macOS 알림 + 로그. 알림은 상태가 바뀔 때만(정상->실패) 보낸다.
# 환경변수: HEALTH_URL(기본 http://localhost:5173/api/health), NO_NOTIFY=1(알림 끔)
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
URL="${HEALTH_URL:-http://localhost:5173/api/health}"
LOG_DIR="${HEALTH_LOG_DIR:-$HOME/Library/Logs/ai-radar}"
LOG_FILE="$LOG_DIR/health.log"
STATE_FILE="$LOG_DIR/health.state"
mkdir -p "$LOG_DIR"

log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$LOG_FILE"; }

problems=()

if ! curl -fsS --max-time 10 -o /dev/null "$URL" 2> /dev/null; then
  problems+=("API 응답 없음 ($URL)")
fi

worker_id="$(cd "$REPO_DIR" && docker compose ps -q --status running worker 2> /dev/null || true)"
if [[ -z "$worker_id" ]]; then
  problems+=("worker 컨테이너가 실행 중이 아님")
fi

# 로그 파일이 1MB 를 넘으면 한 번 회전
if [[ -f "$LOG_FILE" ]] && [[ "$(wc -c < "$LOG_FILE")" -gt 1048576 ]]; then
  mv -f "$LOG_FILE" "$LOG_FILE.1"
fi

prev="ok"
if [[ -f "$STATE_FILE" ]]; then prev="$(cat "$STATE_FILE")"; fi

if [[ ${#problems[@]} -eq 0 ]]; then
  if [[ "$prev" != "ok" ]]; then log "RECOVERED"; fi
  echo ok > "$STATE_FILE"
  exit 0
fi

msg="$(printf '%s; ' "${problems[@]}")"
msg="${msg%; }"
log "FAIL: $msg"
echo fail > "$STATE_FILE"
if [[ "$prev" != "fail" && "${NO_NOTIFY:-0}" != "1" ]]; then
  # 따옴표·역슬래시가 AppleScript 문자열을 깨지 않도록 제거
  safe="${msg//\"/}"
  safe="${safe//\\/}"
  osascript -e "display notification \"$safe\" with title \"AI Radar\"" > /dev/null 2>&1 || true
fi
exit 1
