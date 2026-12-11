import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { buildApiError } from '../src/utils/apiValidation.ts';

const MAX_BODY_BYTES = 4_096;
const TELEGRAM_TIMEOUT_MS = 8_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 10;

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function clearTelegramRateLimits(): void {
  rateBuckets.clear();
}

export const telegramClosingSchema = z.object({
  date: z.string().min(4).max(40),
  sessionLabel: z.string().min(1).max(80),
  grossKHR: z.number().finite(),
  netKHR: z.number().finite(),
  payoutKHR: z.number().finite(),
  profitKHR: z.number().finite(),
  ticketCount: z.number().int().min(0),
  winnerCount: z.number().int().min(0).optional(),
  rateKHRPerUSD: z.number().positive().default(4000),
  note: z.string().max(240).optional(),
});

function formatKhr(n: number): string {
  return `${Math.round(n).toLocaleString('en-US')} ៛`;
}

function formatUsd(khr: number, rate: number): string {
  return `$${(khr / rate).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatTelegramClosingMessage(data: z.infer<typeof telegramClosingSchema>): string {
  const sign = data.profitKHR >= 0 ? '+' : '';
  const statusEmoji = data.profitKHR >= 0 ? '🟢' : '🔴';
  const payoutPct = data.netKHR > 0 ? ((data.payoutKHR / data.netKHR) * 100).toFixed(1) : '0.0';
  const lines = [
    `📊 របាយការណ៍បិទបញ្ជី · Daily Closing`,
    `📅 ${data.date} · ${data.sessionLabel}`,
    `────────────────────`,
    `🧾 សំបុត្រសរុប: ${data.ticketCount}${data.winnerCount !== undefined ? ` (ត្រូវរង្វាន់: ${data.winnerCount})` : ''}`,
    `💵 លក់ដើម (Gross): ${formatKhr(data.grossKHR)} (${formatUsd(data.grossKHR, data.rateKHRPerUSD)})`,
    `💰 លក់សុទ្ធ (Net): ${formatKhr(data.netKHR)} (${formatUsd(data.netKHR, data.rateKHRPerUSD)})`,
    `🏆 សងរង្វាន់ (Payout): ${formatKhr(data.payoutKHR)} (${payoutPct}%)`,
    `${statusEmoji} ចំណេញ/ខាតសុទ្ធ: ${sign}${formatKhr(data.profitKHR)} (${sign}${formatUsd(data.profitKHR, data.rateKHRPerUSD)})`,
  ];
  if (data.note && data.note.trim()) {
    lines.push(`📝 ${data.note.trim()}`);
  }
  return lines.join('\n');
}

function getClientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  const raw = Array.isArray(fwd) ? fwd[0] : fwd;
  if (raw && raw.trim()) return raw.split(',')[0]?.trim() || 'unknown';
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(ip: string, nowMs: number = Date.now()): { allowed: boolean; retryAfterSec: number } {
  const existing = rateBuckets.get(ip);
  if (!existing || existing.resetAt <= nowMs) {
    rateBuckets.set(ip, { count: 1, resetAt: nowMs + RATE_LIMIT_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)) };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  }
  res.end(JSON.stringify(body));
}

async function readJsonBody(
  req: IncomingMessage & { body?: unknown }
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; code: string; message: string }> {
  if (req.body !== undefined) {
    const serialized = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_BODY_BYTES) {
      return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Payload exceeds 4 KB limit.' };
    }
    if (typeof req.body === 'string') {
      try {
        return { ok: true, data: JSON.parse(req.body) };
      } catch {
        return { ok: false, status: 400, code: 'INVALID_JSON', message: 'Malformed JSON body.' };
      }
    }
    return { ok: true, data: req.body };
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > MAX_BODY_BYTES) {
      return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Payload exceeds 4 KB limit.' };
    }
    chunks.push(buf);
  }
  if (total === 0) return { ok: false, status: 400, code: 'INVALID_BODY', message: 'Expected a JSON object.' };
  try {
    return { ok: true, data: JSON.parse(Buffer.concat(chunks, total).toString('utf8')) };
  } catch {
    return { ok: false, status: 400, code: 'INVALID_JSON', message: 'Malformed JSON body.' };
  }
}

export interface TelegramClosingHandlerDeps {
  fetchImpl?: typeof fetch;
  getConfig?: () => { token?: string; chatId?: string };
  nowMs?: () => number;
}

export function createTelegramClosingHandler(deps: TelegramClosingHandlerDeps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getConfig =
    deps.getConfig ??
    (() => ({
      token: process.env.TELEGRAM_BOT_TOKEN?.trim(),
      chatId: process.env.TELEGRAM_CHAT_ID?.trim(),
    }));
  const nowMs = deps.nowMs ?? (() => Date.now());

  return async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST') {
      sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'Only POST is allowed.'));
      return;
    }

    const rate = checkRateLimit(getClientIp(req), nowMs());
    if (!rate.allowed) {
      sendJson(res, 429, buildApiError('RATE_LIMITED', 'Too many Telegram push requests.'), {
        'Retry-After': String(rate.retryAfterSec),
      });
      return;
    }

    const { token, chatId } = getConfig();
    if (!token || !chatId) {
      sendJson(
        res,
        503,
        buildApiError(
          'TELEGRAM_NOT_CONFIGURED',
          'Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in server environment variables to enable Telegram closing push.'
        )
      );
      return;
    }

    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) {
      sendJson(res, parsedBody.status, buildApiError(parsedBody.code, parsedBody.message));
      return;
    }

    const validated = telegramClosingSchema.safeParse(parsedBody.data);
    if (!validated.success) {
      sendJson(res, 400, buildApiError('INVALID_BODY', 'Invalid Telegram closing payload.'));
      return;
    }

    const text = formatTelegramClosingMessage(validated.data);
    try {
      const resp = await fetchImpl(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
      });
      if (!resp.ok) {
        sendJson(res, 502, buildApiError('TELEGRAM_UPSTREAM_ERROR', `Telegram API returned HTTP ${resp.status}.`));
        return;
      }
      sendJson(res, 200, { ok: true, sent: true });
    } catch {
      sendJson(res, 502, buildApiError('TELEGRAM_NETWORK_ERROR', 'Unable to reach Telegram Bot API.'));
    }
  };
}

export default createTelegramClosingHandler();
