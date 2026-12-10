import type { IncomingMessage, ServerResponse } from 'node:http';
import { SESSION_CONFIGS, type SessionId } from '../src/types/pos.ts';
import { getOfficialResults } from './officialResultsService.ts';

/**
 * Vercel serverless entry for GET /api/results.
 * Vercel only serves the static Vite build; Express (server.ts) is not running there,
 * so without this function the Results tab always fell back to "feed unavailable".
 * The deployable file api/results.js is generated from this module (npm run build:api).
 */
function todayPhnomPenh(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Phnom_Penh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }
  const url = new URL(req.url ?? '/', 'http://localhost');
  const date = url.searchParams.get('date')?.trim() || todayPhnomPenh();
  const session = url.searchParams.get('session')?.trim() || 'PM_1630';
  const refresh = ['1', 'true'].includes(url.searchParams.get('refresh') ?? '');

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))) {
    sendJson(res, 400, { error: 'Invalid date parameter. Expected YYYY-MM-DD.' });
    return;
  }
  if (!Object.prototype.hasOwnProperty.call(SESSION_CONFIGS, session)) {
    sendJson(res, 400, { error: 'Invalid session parameter.' });
    return;
  }

  try {
    sendJson(res, 200, await getOfficialResults({ date, session: session as SessionId, refresh }));
  } catch (error) {
    sendJson(res, 200, {
      status: 'UNAVAILABLE',
      drawDate: date,
      session,
      fetchedAt: new Date().toISOString(),
      sourceLabel: SESSION_CONFIGS[session as SessionId]?.sourceName ?? session,
      provider: 'Official Feed API',
      cached: false,
      warning: error instanceof Error ? error.message : 'Unable to reach the results sources.',
    });
  }
}
