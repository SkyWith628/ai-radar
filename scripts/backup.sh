#!/usr/bin/env bash
# AI Radar DB 백업: pg_dump -> gzip -> ~/ai-radar-backups/radar-YYYYmmdd-HHMMSS.sql.gz
# 사용: scripts/backup.sh   (환경변수 BACKUP_DIR, KEEP_DAYS 로 변경 가능)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$HOME/ai-radar-backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"

# 백업 폴더 검증: 비어 있거나, 레포 안이거나, 클라우드 동기화 폴더면 중단
if [[ -z "$BACKUP_DIR" || "$BACKUP_DIR" == "/" || "$BACKUP_DIR" == "$HOME" ]]; then
  echo "BACKUP_DIR 값이 위험합니다: '$BACKUP_DIR'" >&2
  exit 1
fi
case "$BACKUP_DIR/" in
  "$REPO_DIR"/*)
    echo "백업 폴더가 레포 안입니다: $BACKUP_DIR" >&2
    exit 1
    ;;
  *"/Library/Mobile Documents/"* | *"/iCloud"* | *"/Dropbox"* | *"/Google Drive"* | *"/GoogleDrive"* | *"/OneDrive"* | *"/Library/CloudStorage/"*)
    echo "클라우드 동기화 폴더로 보입니다: $BACKUP_DIR" >&2
    exit 1
    ;;
esac
if ! [[ "$KEEP_DAYS" =~ ^[0-9]+$ ]] || [[ "$KEEP_DAYS" -lt 1 ]]; then
  echo "KEEP_DAYS 는 1 이상의 정수여야 합니다: '$KEEP_DAYS'" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
cd "$REPO_DIR"

stamp="$(date +%Y%m%d-%H%M%S)"
final="$BACKUP_DIR/radar-$stamp.sql.gz"
tmp="$final.partial"
trap 'rm -f -- "$tmp"' EXIT

# 컨테이너 안의 POSTGRES_USER / POSTGRES_DB 를 그대로 사용 (호스트에 비밀값 불필요)
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner' \
  | gzip -9 > "$tmp"

gzip -t "$tmp"
if [[ ! -s "$tmp" ]]; then
  echo "백업 파일이 비어 있습니다" >&2
  exit 1
fi
mv -- "$tmp" "$final"
chmod 600 "$final"
echo "백업 완료: $final ($(du -h "$final" | cut -f1))"

# 오래된 백업 삭제 (BACKUP_DIR 는 위에서 검증됨)
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'radar-*.sql.gz' -mtime +"$KEEP_DAYS" -delete
