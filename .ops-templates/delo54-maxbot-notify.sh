#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/home/home/delo-54-max-bot"
TEXT="${1:-}"
[ -z "$TEXT" ] && exit 0

for env_file in "$APP_DIR/.env" "/home/home/.config/delo54-maxbot.env"; do
  if [ -f "$env_file" ]; then
    set -a
    . "$env_file"
    set +a
  fi
done

ADMIN_ID="${ADMIN_USER_ID:-}"
if [ -z "$ADMIN_ID" ]; then
  echo "notify: не задан ADMIN_USER_ID" >&2
  exit 1
fi

ALERT_TEXT="$TEXT" ADMIN_USER_ID="$ADMIN_ID" /usr/local/bin/node - <<'NODE'
const fs = require("fs");
const https = require("https");
const tls = require("tls");
const app = "/home/home/delo-54-max-bot";
const text = process.env.ALERT_TEXT || "";
const admin = process.env.ADMIN_USER_ID || "";
let token = "";
try { token = fs.readFileSync(app + "/.max-token", "utf8").trim(); } catch (e) {}
if (!text || !admin || !token) process.exit(0);
let ca;
try {
  const raw = fs.readFileSync(app + "/.max-ca.pem", "utf8");
  const certs = raw.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) || [raw];
  ca = [...tls.rootCertificates, ...certs];
} catch (e) {}
const body = JSON.stringify({ text: String(text).slice(0, 4000) });
const req = https.request({
  hostname: "platform-api2.max.ru",
  path: "/messages?user_id=" + encodeURIComponent(admin),
  method: "POST",
  headers: {
    Authorization: token,
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  },
  ...(ca ? { ca } : {}),
  timeout: 20000,
}, (res) => {
  res.resume();
  res.on("end", () => {
    if (res.statusCode < 200 || res.statusCode >= 300) {
      console.error("notify: HTTP " + res.statusCode);
      process.exit(1);
    }
    process.exit(0);
  });
});
req.on("error", (e) => { console.error("notify: " + e.message); process.exit(1); });
req.on("timeout", () => { console.error("notify: timeout"); req.destroy(); process.exit(1); });
req.end(body);
NODE
