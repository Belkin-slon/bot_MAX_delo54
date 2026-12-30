#!/usr/bin/env bash
# Автозапуск MAX-бота «Дело 54» с чистым окружением.
set -euo pipefail

APP_DIR="/home/home/delo-54-max-bot"
LOG="$APP_DIR/bot.log"
AUTOSTART_LOG="$APP_DIR/autostart.log"
NODE="/usr/local/bin/node"
TOKEN_FILE="$APP_DIR/.max-token"

umask 077

for env_file in "$APP_DIR/.env" "/home/home/.config/delo54-maxbot.env"; do
  if [ -f "$env_file" ]; then
    set -a
    . "$env_file"
    set +a
  fi
done

ADMIN_USER_ID="${ADMIN_USER_ID:-}"
NODE_ENV="${NODE_ENV:-production}"

if [ -z "${ADMIN_USER_ID}" ]; then
  echo "[$(date "+%F %T")] max-bot не запущен: не задан ADMIN_USER_ID" >> "$AUTOSTART_LOG"
  exit 0
fi

if [ -z "${MAX_TOKEN:-}" ] && [ ! -s "$TOKEN_FILE" ]; then
  echo "[$(date "+%F %T")] max-bot не запущен: нет токена" >> "$AUTOSTART_LOG"
  exit 0
fi

if pgrep -f "^/usr/local/bin/node ${APP_DIR}/max-bot.cjs$" >/dev/null 2>&1; then
  exit 0
fi

cd "$APP_DIR" || exit 1
chmod 640 "$LOG" "$AUTOSTART_LOG" 2>/dev/null || true

ENV_ARGS=(
  "HOME=/home/home"
  "USER=home"
  "LOGNAME=home"
  "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  "LANG=C.UTF-8"
  "NODE_ENV=${NODE_ENV}"
  "ADMIN_USER_ID=${ADMIN_USER_ID}"
)
for var in MAX_TOKEN DATA_DIR RATE_LIMIT_BURST RATE_LIMIT_REFILL_MS RATE_LIMIT_DAY_LIMIT MAX_API_BASE MAX_CA_FILE; do
  if [ -n "${!var+x}" ]; then
    ENV_ARGS+=("$var=${!var}")
  fi
done

nohup /usr/bin/env -i "${ENV_ARGS[@]}" "$NODE" "$APP_DIR/max-bot.cjs" >> "$LOG" 2>&1 < /dev/null &
PID=$!
echo "[$(date "+%F %T")] max-bot запущен, pid $PID" >> "$AUTOSTART_LOG"
