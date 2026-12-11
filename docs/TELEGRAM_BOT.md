# Telegram Result Auto-Post Bot

This document covers setup, security, scheduling, observability, and secret rotation for the Generic-POS-Ledger Telegram result bot (`/api/telegram-result-bot`).

## Architecture & Guarantees

1. **ASAP Posting with 2-Poll Stability:**
   - Primary scheduler is a Cloudflare Workers Cron Trigger (`* * * * *`) that runs **4 sub-minute ticks per minute** (every 15 seconds: `0s, 15s, 30s, 45s`) while any VN or KH draw window (plus 20-minute lookback) is open.
   - A session is posted only after its **strict session completeness check** passes (all published posts + all required Lo numbers: 15 Lo for daytime VN including `VN_1530`, 12 Lo for `VN_1314`, 19 Lo for evening sessions, full multi-station tiers for `PM_1630`/`EV_1830`, A–D 2D+3D for KH) **and** two consecutive polls at least `TELEGRAM_STABILITY_MS` apart (default `10000` ms = 10 s) produce the exact same SHA-256 payload hash.
   - Typical end-to-end latency from full result appearance to Telegram channel delivery is **10–25 seconds**.
2. **Fail-Closed Atomic Dedupe:**
   - Uses `SUPABASE_SERVICE_ROLE_KEY` exclusively (never falls back to the anon key). If Supabase or the service key is missing or unreachable, the endpoint returns `503` and sends **zero** Telegram posts.
   - Transitions atomically (`observing` → `claiming` → `posted` / `failed`) using PostgREST conditional updates / `ON CONFLICT DO NOTHING RETURNING`. Concurrent schedulers (e.g., Cloudflare Worker + GitHub Actions fallback) cannot double-post.
3. **Time Gating & No Backlog Bursts:**
   - Only sessions whose `LIVE_WINDOWS` (UTC+7) are open or ended `< 20` minutes ago are polled.
   - Sessions past `window.end + 20 min` are marked `skipped_late` with no upstream fetch and no channel post.
   - At most **2 sessions** can be posted in a single cron run.
4. **Prolonged Partial Results & Scheduler Heartbeat Alerts:**
   - If a session remains partial `15+` minutes after its window ends, an owner alert is sent to `TELEGRAM_OWNER_CHAT_ID` (once per session/day); nothing incomplete is posted to the public channel.
   - If no successful cron ping arrives for `> 10` minutes during operating hours (`08:00–21:30` UTC+7), an owner alert is sent when polling resumes (and the Cloudflare Worker can also alert independently if the origin is down).
5. **Delivery Modes:**
   - **24/7 Server Auto-Post:** Text only (configured KH or VN caption template + full A–Z posts and ordered Lo numbers, preserving leading zeros).
   - **Open App Manual Post:** Renders and uploads the selected `4-Up A4` or `1-Table` PNG image when an admin clicks *Post to Telegram* from the app.

---

## Required Environment Variables (Server / Vercel / Cloud Run)

Never prefix server secrets with `VITE_`. Never commit real values.

| Variable | Required | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | Yes | Supabase project URL (`https://<ref>.supabase.co`). |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Service-role key for fail-closed dedupe & config reads/writes (RLS blocks `anon`/`authenticated`). |
| `TELEGRAM_BOT_TOKEN` | Yes | Bot token from `@BotFather`. Never logged or returned in API errors. |
| `TELEGRAM_CRON_SECRET` | Yes | High-entropy shared secret sent via `x-cron-secret` header. Endpoint fails closed (`503`) if unset. |
| `TELEGRAM_ADMIN_USER_IDS` | Recommended | Comma-separated Supabase Auth user UUIDs or verified emails allowed to call `status`, `save-config`, and `post-now`. Takes highest precedence over DB claim; if unset, the first signed-in user may perform a one-time atomic admin claim in Settings. |
| `TELEGRAM_CHANNEL_ID` | Recommended | Default target channel (e.g. `@vnresult168` or `-100...`) used if DB config row is blank. |
| `TELEGRAM_OWNER_CHAT_ID` | Recommended | Owner's private Telegram chat ID for heartbeat-gap and 15-min stuck-partial alerts. |
| `TELEGRAM_STABILITY_MS` | Optional | Minimum ms between two identical complete polls before posting (default `10000`, i.e. 10s). |

---

## Database Migration

Apply all four migrations in order (forward-only):
1. `supabase/migrations/20261211000100_telegram_result_bot.sql`
2. `supabase/migrations/20261211000200_telegram_bot_image_layout.sql`
3. `supabase/migrations/20261211000300_telegram_bot_hardening.sql` (adds `status`, `attempts`, `next_retry_at`, `payload_hash`, `result_detected_at`, `latency_ms`, `partial_alerted_at`, `last_cron_at`, and revokes all `anon`/`authenticated` table privileges)
4. `supabase/migrations/20261211000400_telegram_bot_admin_claim.sql` (adds `admin_user_ids text[]` to `telegram_bot_config` for optional one-time first-run admin claim when `TELEGRAM_ADMIN_USER_IDS` is not yet set)

---

## Scheduler Setup

### Primary: Cloudflare Workers Cron Trigger (Every 1 min / 15s live ticks)

1. Edit `cloudflare/telegram-cron-worker/wrangler.toml` and set `BOT_ENDPOINT_URL` to your production URL:
   ```toml
   BOT_ENDPOINT_URL = "https://<your-domain>/api/telegram-result-bot"
   ```
2. Set the Worker secrets using Wrangler:
   ```bash
   cd cloudflare/telegram-cron-worker
   npx wrangler secret put TELEGRAM_CRON_SECRET
   # Optional independent outage alert if the origin is unreachable:
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   npx wrangler secret put TELEGRAM_OWNER_CHAT_ID
   ```
3. Deploy:
   ```bash
   npx wrangler deploy
   ```

### Slow Fallback: GitHub Actions

`.github/workflows/telegram-result-bot.yml` runs on `*/5 1-14 * * *` (`08:00–21:55` UTC+7) as a slow backup. Configure in GitHub Repository Settings → Secrets and variables → Actions:
- **Secret:** `TELEGRAM_CRON_SECRET` (same value as server & Cloudflare Worker)
- **Variable:** `TELEGRAM_BOT_ENDPOINT_URL` (your production `/api/telegram-result-bot` URL)

---

## Reading the Settings Observability Card

Sign in with a Supabase user whose UUID or verified email is in `TELEGRAM_ADMIN_USER_IDS` (or use the one-time **Claim Admin Access for This Account** button on first run when `TELEGRAM_ADMIN_USER_IDS` is not set), then open **Settings → Data → Telegram Auto-Post Bot**:

- **Bot & Cron Ready badge:** Confirms both `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CRON_SECRET` are set on the server.
- **Last Ping badge:** Shows age and UTC+7 timestamp of `last_cron_at`. Turns amber if older than 10 minutes.
- **Delivery Mode banners:** Confirms server auto-post sends full text (`A–Z` + `Lo`), while the `4-Up A4` / `1-Table` switch applies to manual open-app image posts.
- **Per-Session Status Table:**
  - `POSTED`: Sent once to Telegram (`Detected`, `Posted`, and `Latency` shown in UTC+7).
  - `VERIFYING`: Complete result seen once; awaiting the second identical poll (`>= TELEGRAM_STABILITY_MS`).
  - `SENDING`: Claimed in-flight by a runner.
  - `RETRYING`: Transient Telegram `429` (honoring `retry_after`) or `5xx`; will retry automatically up to 4 attempts.
  - `SKIPPED LATE`: Window ended more than 20 minutes ago; intentionally skipped to prevent backlog bursts.
  - `PARTIAL ALERT`: Draw remained incomplete 15+ minutes after window end; owner alerted, nothing posted to channel.

---

## Rotating Secrets & Bot Token

1. **Rotate `TELEGRAM_CRON_SECRET`:**
   - Generate a new 32-byte random hex/base64 secret (`openssl rand -hex 32`).
   - Update `TELEGRAM_CRON_SECRET` on your app host (Vercel / Cloud Run).
   - Immediately update the secret in Cloudflare Workers (`npx wrangler secret put TELEGRAM_CRON_SECRET`) and GitHub Actions Secrets (`TELEGRAM_CRON_SECRET`).
   - Verify the next cron tick updates **Last Ping** in the Settings card.
2. **Rotate `TELEGRAM_BOT_TOKEN`:**
   - Open `@BotFather` in Telegram → `/mybots` → select your bot → **API Token** → **Revoke current token**.
   - Update `TELEGRAM_BOT_TOKEN` on your app host (and in Cloudflare Workers if outage alerts are enabled).
   - Redeploy / restart so the new token takes effect; never paste tokens into logs or source files.
3. **Update `TELEGRAM_ADMIN_USER_IDS`:**
   - Add/remove Supabase Auth user UUIDs in `TELEGRAM_ADMIN_USER_IDS` on the server and redeploy.

---

## Quick Manual Verification Procedure

1. Open **Settings → Data → Telegram Auto-Post Bot**, toggle **24/7 Auto-Post: PAUSED**, and click **Save Bot Settings**.
2. Confirm a cron call returns `{ "ok": true, "skipped": true, "reason": "Bot is paused in settings." }` and sends **0** messages.
3. From an admin session, trigger a single session via **Post to Telegram** (or an authenticated `POST /api/telegram-result-bot` with `{ "action": "post-now", "session": "VN_1530", "date": "YYYY-MM-DD", "force": true }`).
4. Verify in the Telegram channel that **exactly one** post arrived, and click **Refresh** in the Settings card to verify the `POSTED` row, `Detected` / `Posted` timestamps, and `Latency`.
5. Re-enable **24/7 Auto-Post: ON** and save.
