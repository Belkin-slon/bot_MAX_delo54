#!/usr/bin/env bash
# Ежедневный бэкап данных бота с проверкой восстановления архива.
set -euo pipefail

APP_DIR="/home/home/delo-54-max-bot"
BACKUP_DIR="/home/home/delo54-data-backups"
LOG="$APP_DIR/backup.log"
NOTIFY="/home/home/delo54-maxbot-notify.sh"
STAMP="$(date +%Y%m%d-%H%M%S)"
ARCHIVE="$BACKUP_DIR/delo54-data-$STAMP.tar.gz"
STAGE="$(mktemp -d)"
RESTORE=""
umask 077

log() { echo "[$(date "+%F %T")] $*" >> "$LOG"; }
cleanup() {
  rm -rf "$STAGE" 2>/dev/null || true
  if [ -n "$RESTORE" ]; then rm -rf "$RESTORE" 2>/dev/null || true; fi
}
trap cleanup EXIT

fail() {
  log "ОШИБКА: $1"
  "$NOTIFY" "⚠️ Бэкап «Дело 54» не создан: $1" >/dev/null 2>&1 || true
  exit 1
}

mkdir -p "$BACKUP_DIR" || fail "не удалось создать каталог бэкапов"
chmod 700 "$BACKUP_DIR" 2>/dev/null || true

for file in .max-state.json заявки.jsonl переписка.jsonl аудит.jsonl; do
  if [ -f "$APP_DIR/$file" ]; then
    cp -p "$APP_DIR/$file" "$STAGE/$file" || fail "не удалось скопировать $file"
  else
    log "предупреждение: файл $file отсутствует"
  fi
done

[ -f "$STAGE/.max-state.json" ] || fail "отсутствует .max-state.json"

tar -czf "$ARCHIVE" -C "$STAGE" . || fail "ошибка создания архива"
chmod 600 "$ARCHIVE" || true

RESTORE="$(mktemp -d)" || fail "не удалось создать временный каталог для восстановления"
tar -xzf "$ARCHIVE" -C "$RESTORE" || fail "архив не распаковывается"

python3 - "$RESTORE" <<'PY' || fail "проверка восстановления не прошла"
import json, os, sys
base = sys.argv[1]
state_path = os.path.join(base, ".max-state.json")
with open(state_path, "r", encoding="utf-8") as f:
    state = json.load(f)
if not isinstance(state, dict):
    raise SystemExit("state is not an object")
for name in ("заявки.jsonl", "переписка.jsonl", "аудит.jsonl"):
    path = os.path.join(base, name)
    if not os.path.exists(path):
        continue
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                json.loads(line)
PY

find "$BACKUP_DIR" -maxdepth 1 -type f -name 'delo54-data-*.tar.gz' -mtime +14 -delete || true
SIZE="$(stat -c %s "$ARCHIVE" 2>/dev/null || echo '?')"
log "бэкап создан: $ARCHIVE (${SIZE} байт), restore-check OK"
exit 0
