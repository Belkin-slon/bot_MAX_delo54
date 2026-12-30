#!/usr/bin/env bash
# Watchdog: перезапускает упавший бот и проверяет свежесть состояния.
set -euo pipefail

APP_DIR="/home/home/delo-54-max-bot"
STATE_FILE="$APP_DIR/.max-state.json"
ALERT_STATE="$APP_DIR/.watchdog-state"
LOG="$APP_DIR/watchdog.log"
AUTOSTART="/home/home/delo54-maxbot-autostart.sh"
NOTIFY="/home/home/delo54-maxbot-notify.sh"
THRESHOLD=180
umask 027
touch "$LOG"
chmod 640 "$LOG" 2>/dev/null || true

log() { echo "[$(date "+%F %T")] $*" >> "$LOG"; }

send_alert_once() {
  local kind="$1" text="$2" now last_kind="" last_ts=0
  now=$(date +%s)
  if [ -f "$ALERT_STATE" ]; then
    read -r last_kind last_ts < "$ALERT_STATE" 2>/dev/null || true
  fi
  last_ts="${last_ts:-0}"
  if [ "$last_kind" = "$kind" ] && [ $((now - last_ts)) -lt 1800 ]; then
    log "алерт подавлен (${kind})"
    return 0
  fi
  if "$NOTIFY" "$text" >/dev/null 2>&1; then
    log "алерт отправлен (${kind})"
  else
    log "не удалось отправить алерт (${kind})"
  fi
  printf '%s %s\n' "$kind" "$now" > "$ALERT_STATE"
  chmod 600 "$ALERT_STATE" 2>/dev/null || true
}

get_pid() {
  pgrep -f '^/usr/local/bin/node /home/home/delo-54-max-bot/max-bot.cjs$' | head -1 || true
}

pid="$(get_pid)"
if [ -z "$pid" ]; then
  log "процесс не найден — запускаю через autostart"
  /bin/bash "$AUTOSTART" >> "$LOG" 2>&1 || true
  sleep 3
  pid="$(get_pid)"
  if [ -n "$pid" ]; then
    send_alert_once restarted "🔄 Бот «Дело 54» был остановлен и перезапущен автоматически. Новый PID: $pid."
    log "бот перезапущен, pid $pid"
  else
    send_alert_once down "⚠️ Бот «Дело 54» не запущен и не поднялся автоматически. Проверьте autostart.log."
    log "ошибка: процесс не поднялся"
    exit 1
  fi
  exit 0
fi

if [ ! -f "$STATE_FILE" ]; then
  send_alert_once stale "⚠️ Бот «Дело 54» работает, но файл состояния .max-state.json отсутствует."
  log "нет .max-state.json"
  exit 1
fi

now=$(date +%s)
mtime=$(stat -c %Y "$STATE_FILE" 2>/dev/null || echo 0)
age=$((now - mtime))
if [ "$age" -gt "$THRESHOLD" ]; then
  log "состояние не обновлялось ${age}s (pid $pid)"
  send_alert_once stale "⚠️ Бот «Дело 54» работает (PID $pid), но состояние не обновлялось более 3 минут. Возможен зависший Long Polling."
  exit 1
fi

last_kind=""
if [ -f "$ALERT_STATE" ]; then
  read -r last_kind _ < "$ALERT_STATE" 2>/dev/null || true
fi
if [ "$last_kind" = "stale" ] || [ "$last_kind" = "down" ]; then
  log "бот в норме (pid $pid, состояние обновлялось ${age}s назад)"
  rm -f "$ALERT_STATE"
fi
exit 0
