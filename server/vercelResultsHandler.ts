import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { SESSION_CONFIGS, type SessionId } from '../src/types/pos.ts';
import {
  computeResultsCacheControl,
  getOfficialResults,
  isDateInAllowedRange,
  todayPhnomPenh,
} from './officialResultsService.ts';
import { maybeAutoPostCompletedResult } from './telegramResultBotHandler.ts';

/**
 * Vercel serverless entry for GET /api/results.
 * Vercel only serves the static Vite build; Express (server.ts) is not running there,
 * so without this function the Results tab always fell back to "feed unavailable".
 * The deployable file api/results.js is generated from this module (npm run build:api).
 */
function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  cacheControl = 'no-store'
): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

function isAuthorizedRefresh(req: IncomingMessage): boolean {
  const configuredSecret = process.env.RESULTS_REFRESH_SECRET?.trim();
  if (!configuredSecret) return false;
  const rawHeader = req.headers['x-results-refresh-secret'];
  const provided = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (!provided) return false;
  const a = Buffer.from(configuredSecret, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' });
    return;
  }
  const url = new URL(req.url ?? '/', 'http://localhost');
  const date = url.searchParams.get('date')?.trim() || todayPhnomPenh();
  const session = url.searchParams.get('session')?.trim() || 'PM_1630';
  const wantsRefresh = ['1', 'true'].includes(url.searchParams.get('refresh') ?? '');
  const refresh = wantsRefresh && isAuthorizedRefresh(req);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))) {
    sendJson(res, 400, {
      error: 'Invalid date parameter. Expected YYYY-MM-DD.',
      code: 'INVALID_DATE',
    });
    return;
  }
  if (!isDateInAllowedRange(date)) {
    sendJson(res, 400, {
      error: 'Date parameter is outside the allowed historical/future range.',
      code: 'INVALID_DATE_RANGE',
    });
    return;
  }
  if (!Object.prototype.hasOwnProperty.call(SESSION_CONFIGS, session)) {
    sendJson(res, 400, { error: 'Invalid session parameter.', code: 'INVALID_SESSION' });
    return;
  }

  try {
    const payload = await getOfficialResults({ date, session: session as SessionId, refresh });
    let cacheControl = computeResultsCacheControl(payload, date);
    if (payload.status === 'LIVE' && payload.complete === true && payload.record) {
      const autoStatus = await Promise.race([
        maybeAutoPostCompletedResult({ date, session: session as SessionId, payload }),
        new Promise<'failed'>((resolve) => setTimeout(() => resolve('failed'), 3_500)),
      ]);
      payload.telegramAutoStatus = autoStatus;
      if (autoStatus === 'observing') {
        cacheControl = 'no-store';
      }
    }
    sendJson(res, 200, payload, cacheControl);
  } catch (error) {
    sendJson(
      res,
      200,
      {
        status: 'UNAVAILABLE',
        drawDate: date,
        session,
        fetchedAt: new Date().toISOString(),
        sourceLabel: SESSION_CONFIGS[session as SessionId]?.sourceName ?? session,
        provider: 'Official Feed API',
        cached: false,
        warning: error instanceof Error ? error.message : 'Unable to reach the results sources.',
      },
      'public, s-maxage=3, stale-while-revalidate=5'
    );
  }
}
