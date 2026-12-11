/**
 * Cloudflare Worker Cron Trigger for Generic-POS-Ledger Telegram Result Bot.
 *
 * Schedule: `* * * * *` (every minute).
 * - Inside any VN/KH draw window (plus 20-min lookback): fires 4 ticks per minute
 *   (0s, 15s, 30s, 45s) so complete results post ASAP (~10-25s after appearing).
 * - Outside draw windows during 08:00-21:30 UTC+7: fires 1 heartbeat tick per minute.
 * - Overnight (21:30-08:00 UTC+7): fires 1 tick every 15 minutes.
 *
 * Security:
 * - Authenticates strictly via `x-cron-secret` header (never query string).
 * - Never logs `TELEGRAM_CRON_SECRET` or `TELEGRAM_BOT_TOKEN`.
 */

interface Env {
  BOT_ENDPOINT_URL: string;
  ACTIVE_TICKS_PER_MINUTE?: string;
  TELEGRAM_CRON_SECRET: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_OWNER_CHAT_ID?: string;
}

const PHNOM_PENH_OFFSET_MIN = 7 * 60;
const LOOKBACK_MIN = 20;

// Mirrors LIVE_WINDOWS in src/utils/drawSchedule.ts (minutes after midnight, UTC+7)
const DRAW_WINDOWS: ReadonlyArray<{ start: number; end: number }> = [
  { start: 8 * 60 + 35, end: 9 * 60 + 5 },   // KH_NEW_0845
  { start: 9 * 60 + 15, end: 9 * 60 + 50 },  // VN_0930
  { start: 10 * 60 + 15, end: 10 * 60 + 50 }, // VN_1030
  { start: 10 * 60 + 25, end: 10 * 60 + 55 }, // KH_NEW_1035
  { start: 11 * 60 + 15, end: 11 * 60 + 50 }, // VN_1130
  { start: 12 * 60 + 15, end: 12 * 60 + 50 }, // VN_1230
  { start: 12 * 60 + 50, end: 13 * 60 + 20 }, // KH_NEW_1300
  { start: 13 * 60 + 15, end: 13 * 60 + 50 }, // VN_1314
  { start: 14 * 60 + 15, end: 14 * 60 + 50 }, // VN_1430
  { start: 15 * 60 + 15, end: 15 * 60 + 50 }, // VN_1530
  { start: 15 * 60 + 35, end: 16 * 60 + 5 },  // KH_NEW_1545
  { start: 16 * 60 + 5, end: 17 * 60 + 15 },  // PM_1630
  { start: 17 * 60 + 15, end: 17 * 60 + 50 }, // VN_1730
  { start: 17 * 60 + 50, end: 18 * 60 + 20 }, // KH_NEW_1800
  { start: 18 * 60 + 5, end: 19 * 60 + 15 },  // EV_1830
  { start: 19 * 60 + 15, end: 19 * 60 + 50 }, // VN_1915
  { start: 19 * 60 + 35, end: 20 * 60 + 5 },  // KH_NEW_1945
  { start: 20 * 60 + 15, end: 20 * 60 + 50 }, // VN_2030
];

function getPhnomPenhMinutes(nowMs: number): number {
  const shifted = new Date(nowMs + PHNOM_PENH_OFFSET_MIN * 60_000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

function isInActiveDrawOrLookback(minutes: number): boolean {
  return DRAW_WINDOWS.some((w) => minutes >= w.start && minutes <= w.end + LOOKBACK_MIN);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pingCronEndpoint(env: Env): Promise<{ ok: boolean; status: number }> {
  const baseUrl = (env.BOT_ENDPOINT_URL || '').trim().replace(/\/+$/, '');
  const secret = (env.TELEGRAM_CRON_SECRET || '').trim();
  if (!baseUrl || !secret) {
    return { ok: false, status: 0 };
  }

  const target = `${baseUrl}?action=cron`;
  const resp = await fetch(target, {
    method: 'POST',
    headers: {
      'x-cron-secret': secret,
      'user-agent': 'cloudflare-telegram-cron-worker/1.0',
    },
  });
  // Drain response body so Cloudflare cleanly closes the subrequest
  await resp.text().catch(() => '');
  return { ok: resp.ok, status: resp.status };
}

async function notifyOwnerOutage(env: Env, detail: string): Promise<void> {
  const token = (env.TELEGRAM_BOT_TOKEN || '').trim();
  const ownerChatId = (env.TELEGRAM_OWNER_CHAT_ID || '').trim();
  if (!token || !ownerChatId) return;
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: ownerChatId,
      text: `⚠️ Telegram Bot Cron Worker failed to reach endpoint: ${detail}`,
      disable_web_page_preview: true,
    }),
  }).catch(() => {});
}

export default {
  async scheduled(_controller: { scheduledTime: number }, env: Env): Promise<void> {
    const minutes = getPhnomPenhMinutes(Date.now());
    const inOperatingHours = minutes >= 8 * 60 && minutes <= 21 * 60 + 30;

    // Overnight: only ping every 15 minutes
    if (!inOperatingHours && minutes % 15 !== 0) {
      return;
    }

    const active = isInActiveDrawOrLookback(minutes);
    const configuredTicks = Math.max(1, Math.min(4, Number(env.ACTIVE_TICKS_PER_MINUTE || '4') || 4));
    const ticks = active ? configuredTicks : 1;
    const intervalMs = Math.floor(60_000 / ticks);

    let failed = false;
    let lastStatus = 0;

    for (let i = 0; i < ticks; i++) {
      if (i > 0) {
        await sleep(intervalMs);
      }
      try {
        const res = await pingCronEndpoint(env);
        lastStatus = res.status;
        if (!res.ok) {
          failed = true;
          break;
        }
      } catch {
        failed = true;
        lastStatus = 0;
        break;
      }
    }

    if (failed && inOperatingHours) {
      await notifyOwnerOutage(env, lastStatus > 0 ? `HTTP ${lastStatus}` : 'network/timeout error');
    }
  },
};
