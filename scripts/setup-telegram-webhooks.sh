#!/usr/bin/env bash
set -euo pipefail

# One-command Telegram Customer & Admin Bot webhook + command menu registrar.
# Usage:
#   APP_BASE_URL="https://your-app.vercel.app" \
#   TELEGRAM_CUSTOMER_BOT_TOKEN="..." \
#   TELEGRAM_ADMIN_BOT_TOKEN="..." \
#   TELEGRAM_CUSTOMER_WEBHOOK_SECRET="..." \
#   TELEGRAM_ADMIN_WEBHOOK_SECRET="..." \
#   bash scripts/setup-telegram-webhooks.sh
#
# Missing values will be prompted interactively (or secrets auto-generated).

echo "=== Generic-POS-Ledger: Dual Telegram Bot Webhook Setup ==="

if [[ -z "${APP_BASE_URL:-}" ]]; then
  read -r -p "Enter your deployed Vercel HTTPS URL (e.g. https://your-app.vercel.app): " APP_BASE_URL
fi
APP_BASE_URL="${APP_BASE_URL%/}"

if [[ ! "$APP_BASE_URL" =~ ^https:// ]]; then
  echo "ERROR: APP_BASE_URL must start with https://" >&2
  exit 1
fi

gen_secret() {
  openssl rand -hex 24 2>/dev/null || node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
}

if [[ -z "${TELEGRAM_CUSTOMER_BOT_TOKEN:-}" ]]; then
  read -r -s -p "Enter TELEGRAM_CUSTOMER_BOT_TOKEN (input hidden): " TELEGRAM_CUSTOMER_BOT_TOKEN
  echo ""
fi

if [[ -z "${TELEGRAM_ADMIN_BOT_TOKEN:-}" ]]; then
  read -r -s -p "Enter TELEGRAM_ADMIN_BOT_TOKEN (input hidden): " TELEGRAM_ADMIN_BOT_TOKEN
  echo ""
fi

GENERATED_ANY=0
if [[ -z "${TELEGRAM_CUSTOMER_WEBHOOK_SECRET:-}" ]]; then
  TELEGRAM_CUSTOMER_WEBHOOK_SECRET="$(gen_secret)"
  GENERATED_ANY=1
fi
if [[ -z "${TELEGRAM_ADMIN_WEBHOOK_SECRET:-}" ]]; then
  TELEGRAM_ADMIN_WEBHOOK_SECRET="$(gen_secret)"
  GENERATED_ANY=1
fi
if [[ -z "${ADMIN_INTERNAL_SECRET:-}" ]]; then
  ADMIN_INTERNAL_SECRET="$(gen_secret)"
  GENERATED_ANY=1
fi

CUSTOMER_URL="${APP_BASE_URL}/api/webhooks/telegram-customer"
ADMIN_URL="${APP_BASE_URL}/api/webhooks/telegram-admin"

echo ""
echo "1) Registering Customer Bot webhook -> ${CUSTOMER_URL}"
curl -fsS -X POST "https://api.telegram.org/bot${TELEGRAM_CUSTOMER_BOT_TOKEN}/setWebhook" \
  -H "Content-Type: application/json" \
  -d "{\"url\":\"${CUSTOMER_URL}\",\"secret_token\":\"${TELEGRAM_CUSTOMER_WEBHOOK_SECRET}\",\"allowed_updates\":[\"message\",\"callback_query\"]}" | sed 's/^/   /'
echo ""

echo "2) Setting Customer Bot slash commands..."
curl -fsS -X POST "https://api.telegram.org/bot${TELEGRAM_CUSTOMER_BOT_TOKEN}/setMyCommands" \
  -H "Content-Type: application/json" \
  -d '{"commands":[{"command":"start","description":"Start submitting lottery tickets"},{"command":"help","description":"Show ticket format & KHQR instructions"}]}' | sed 's/^/   /'
echo ""

echo "3) Registering Admin Bot webhook -> ${ADMIN_URL}"
curl -fsS -X POST "https://api.telegram.org/bot${TELEGRAM_ADMIN_BOT_TOKEN}/setWebhook" \
  -H "Content-Type: application/json" \
  -d "{\"url\":\"${ADMIN_URL}\",\"secret_token\":\"${TELEGRAM_ADMIN_WEBHOOK_SECRET}\",\"allowed_updates\":[\"message\",\"callback_query\"]}" | sed 's/^/   /'
echo ""

echo "4) Setting Admin Bot slash commands..."
curl -fsS -X POST "https://api.telegram.org/bot${TELEGRAM_ADMIN_BOT_TOKEN}/setMyCommands" \
  -H "Content-Type: application/json" \
  -d '{"commands":[{"command":"today","description":"Today collection & payout summary"},{"command":"unpaid","description":"List pending UNPAID KHQR tickets"},{"command":"exposure","description":"Top per-number exposure today"},{"command":"pause_intake","description":"Pause Customer Bot intake (kill switch)"},{"command":"resume_intake","description":"Resume Customer Bot intake"},{"command":"closing","description":"Send shift closing report"},{"command":"health","description":"Bot, Bakong & security health"}]}' | sed 's/^/   /'
echo ""

echo "5) Live negative security test (missing secret must return HTTP 401):"
CUST_HTTP="$(curl -sS -o /dev/null -w '%{http_code}' -X POST "${CUSTOMER_URL}" -H 'Content-Type: application/json' -d '{"update_id":1}')"
ADMIN_HTTP="$(curl -sS -o /dev/null -w '%{http_code}' -X POST "${ADMIN_URL}" -H 'Content-Type: application/json' -d '{"update_id":1}')"
echo "   Customer webhook unauthenticated status: HTTP ${CUST_HTTP} (expected 401)"
echo "   Admin webhook unauthenticated status:    HTTP ${ADMIN_HTTP} (expected 401)"

if [[ "$GENERATED_ANY" -eq 1 ]]; then
  echo ""
  echo "=== COPY THESE GENERATED SECRETS INTO VERCEL ENVIRONMENT VARIABLES ==="
  echo "TELEGRAM_CUSTOMER_WEBHOOK_SECRET=${TELEGRAM_CUSTOMER_WEBHOOK_SECRET}"
  echo "TELEGRAM_ADMIN_WEBHOOK_SECRET=${TELEGRAM_ADMIN_WEBHOOK_SECRET}"
  echo "ADMIN_INTERNAL_SECRET=${ADMIN_INTERNAL_SECRET}"
  echo "======================================================================"
fi

echo ""
echo "Done! Redeploy Vercel if you added/updated any secrets above."
