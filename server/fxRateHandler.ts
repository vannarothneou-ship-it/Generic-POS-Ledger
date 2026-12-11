import type { IncomingMessage, ServerResponse } from 'node:http';
import { todayPhnomPenh } from './officialResultsService.ts';

const NBC_FRANKFURTER_URL = 'https://api.frankfurter.dev/v2/rate/USD/KHR?providers=NBC';
const FETCH_TIMEOUT_MS = 5_000;
const FALLBACK_RATE_KHR = 4050;
const MIN_VALID_KHR_RATE = 3_000;
const MAX_VALID_KHR_RATE = 5_500;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

export interface FxRatePayload {
  ok: true;
  base: 'USD';
  quote: 'KHR';
  rateKHRPerUSD: number;
  date: string;
  provider: string;
  source: 'nbc-live' | 'fallback';
  fetchedAt: string;
}

let cachedEntry: { expiresAt: number; payload: FxRatePayload } | null = null;

export function clearFxRateCache(): void {
  cachedEntry = null;
}

function sendJson(res: ServerResponse, status: number, body: unknown, cacheControl = 'no-store'): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

export interface FxRateHandlerDeps {
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

export function createFxRateHandler(deps: FxRateHandlerDeps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getNow = deps.now ?? (() => new Date());

  return async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Only GET is allowed.' } });
      return;
    }

    const now = getNow();
    if (cachedEntry && cachedEntry.expiresAt > now.getTime()) {
      sendJson(res, 200, cachedEntry.payload, 'public, s-maxage=3600, stale-while-revalidate=86400');
      return;
    }

    try {
      const resp = await fetchImpl(NBC_FRANKFURTER_URL, {
        method: 'GET',
        redirect: 'error',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (resp.ok) {
        const json = (await resp.json()) as { rate?: number; date?: string; rates?: Record<string, number> };
        const rawRate = typeof json.rate === 'number' ? json.rate : json.rates?.KHR;
        if (
          typeof rawRate === 'number' &&
          Number.isFinite(rawRate) &&
          rawRate >= MIN_VALID_KHR_RATE &&
          rawRate <= MAX_VALID_KHR_RATE
        ) {
          const payload: FxRatePayload = {
            ok: true,
            base: 'USD',
            quote: 'KHR',
            rateKHRPerUSD: Math.round(rawRate),
            date: typeof json.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(json.date) ? json.date : todayPhnomPenh(now),
            provider: 'NBC via Frankfurter',
            source: 'nbc-live',
            fetchedAt: now.toISOString(),
          };
          cachedEntry = { expiresAt: now.getTime() + CACHE_TTL_MS, payload };
          sendJson(res, 200, payload, 'public, s-maxage=3600, stale-while-revalidate=86400');
          return;
        }
      }
    } catch {
      // Fall through to safe fallback
    }

    const fallbackPayload: FxRatePayload = {
      ok: true,
      base: 'USD',
      quote: 'KHR',
      rateKHRPerUSD: FALLBACK_RATE_KHR,
      date: todayPhnomPenh(now),
      provider: 'Default fallback (NBC feed unavailable)',
      source: 'fallback',
      fetchedAt: now.toISOString(),
    };
    sendJson(res, 200, fallbackPayload, 'public, s-maxage=60, stale-while-revalidate=300');
  };
}

export default createFxRateHandler();
