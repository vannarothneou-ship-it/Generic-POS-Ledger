#!/usr/bin/env bash
# Check the Telegram result bot endpoint (one cron "tick") and explain the answer.
#
# Usage:
#   export BOT_URL="https://<your-production-domain>/api/telegram-result-bot"
#   export CRON_SECRET="<the same value as TELEGRAM_CRON_SECRET on Vercel>"
#   bash check-telegram-bot.sh
#
# The secret is sent only in the x-cron-secret header and is never printed.
# One tick is safe: it posts only sessions that are complete, stable and inside their
# draw window, and it can never post the same session twice.

set -u
: "${BOT_URL:?Set BOT_URL (no query string)}"
: "${CRON_SECRET:?Set CRON_SECRET}"

BODY_FILE="$(mktemp)"
CODE="$(curl -sS -o "$BODY_FILE" -w '%{http_code}' -X POST \
  -H "x-cron-secret: ${CRON_SECRET}" \
  "${BOT_URL%\?*}?action=cron" || echo 000)"

echo "HTTP status: ${CODE}"
echo "Response   : $(head -c 600 "$BODY_FILE")"
echo

case "$CODE" in
  200)
    if grep -q '"skipped":true' "$BODY_FILE"; then
      echo "OK, but the bot is PAUSED in Settings. Turn 24/7 Auto-Post on."
    else
      echo "OK. The endpoint, secret and database work."
      echo "  posted    = sessions sent to Telegram on this tick"
      echo "  observing = complete result seen once, waiting for the 2nd identical poll"
      echo "  skippedLate = window ended more than 20 min ago (intentionally not posted)"
      echo "If nothing is posted while a result is visible, wait 15 s and run this again."
    fi ;;
  401) echo "WRONG SECRET: CRON_SECRET does not match TELEGRAM_CRON_SECRET on Vercel." ;;
  503) echo "SERVER NOT READY: read the error text above. Usual causes: missing TELEGRAM_BOT_TOKEN,"
       echo "  TELEGRAM_CRON_SECRET, SUPABASE_SERVICE_ROLE_KEY, or the Supabase migrations are not applied." ;;
  429) echo "Too many calls from this IP in one minute. Wait 60 s." ;;
  404) echo "Wrong BOT_URL (path must end with /api/telegram-result-bot)." ;;
  000) echo "Cannot reach the URL. Check BOT_URL and your internet." ;;
  *)   echo "Unexpected status. Open Vercel -> project -> Logs and search for telegram-result-bot." ;;
esac
rm -f "$BODY_FILE"
