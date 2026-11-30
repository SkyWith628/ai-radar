#!/usr/bin/env bash
# LaunchAgent 설치/제거. 사용: scripts/install-launchd.sh [install|uninstall]
set -euo pipefail

ACTION="${1:-install}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
AGENTS_DIR="$HOME/Library/LaunchAgents"
LABELS=(com.airadar.backup com.airadar.healthcheck)
DOMAIN="gui/$(id -u)"

case "$ACTION" in
  install)
    # sed 구분자 '|' 가 경로에 있으면 치환이 깨진다
    if [[ "$REPO_DIR$HOME" == *"|"* ]]; then
      echo "경로에 '|' 가 있으면 사용할 수 없습니다" >&2
      exit 1
    fi
    mkdir -p "$AGENTS_DIR" "$HOME/Library/Logs/ai-radar"
    chmod +x "$REPO_DIR"/scripts/*.sh
    for label in "${LABELS[@]}"; do
      src="$SCRIPT_DIR/launchd/$label.plist"
      dst="$AGENTS_DIR/$label.plist"
      sed -e "s|REPLACE_WITH_REPO_PATH|$REPO_DIR|g" -e "s|REPLACE_WITH_HOME|$HOME|g" "$src" > "$dst"
      plutil -lint "$dst" > /dev/null
      launchctl bootout "$DOMAIN/$label" 2> /dev/null || true
      launchctl bootstrap "$DOMAIN" "$dst"
      launchctl enable "$DOMAIN/$label"
      echo "설치: $label"
    done
    echo "확인: launchctl list | grep airadar"
    ;;
  uninstall)
    for label in "${LABELS[@]}"; do
      launchctl bootout "$DOMAIN/$label" 2> /dev/null || true
      rm -f -- "$AGENTS_DIR/$label.plist"
      echo "제거: $label"
    done
    ;;
  *)
    echo "사용법: $0 [install|uninstall]" >&2
    exit 2
    ;;
esac
