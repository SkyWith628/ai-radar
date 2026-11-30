#!/usr/bin/env bash
# AI Radar DB 복원. 현재 DB 내용은 덮어써진다.
# 사용: scripts/restore.sh ~/ai-radar-backups/radar-YYYYmmdd-HHMMSS.sql.gz
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "사용법: $0 <dump.sql.gz>" >&2
  exit 2
fi
DUMP="$1"
if [[ ! -f "$DUMP" ]]; then
  echo "파일이 없습니다: $DUMP" >&2
  exit 1
fi
gzip -t "$DUMP"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR/.."

echo "복원 대상 파일: $DUMP"
echo "현재 DB 의 모든 데이터가 삭제되고 이 덤프로 교체됩니다."
read -r -p "계속하려면 'restore' 를 입력하세요: " answer
if [[ "$answer" != "restore" ]]; then
  echo "취소했습니다."
  exit 1
fi

docker compose up -d db
echo "db 가 준비될 때까지 대기..."
ready=0
for _ in $(seq 1 30); do
  if docker compose exec -T db sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > /dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 2
done
if [[ "$ready" -ne 1 ]]; then
  echo "db 가 준비되지 않았습니다" >&2
  exit 1
fi

echo "web/worker/api 중지..."
docker compose stop web worker api

echo "public 스키마 초기화 후 복원..."
docker compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public; CREATE EXTENSION IF NOT EXISTS vector;"'
gunzip -c "$DUMP" | docker compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

echo "서비스 재시작..."
docker compose up -d
echo "복원 완료."
