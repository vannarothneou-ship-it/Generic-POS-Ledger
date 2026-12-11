import type { IncomingMessage, ServerResponse } from 'node:http';
import { aiSummaryRequestSchema, buildApiError } from '../src/utils/apiValidation.ts';

const MAX_BODY_BYTES = 16_384;
const GEMINI_TIMEOUT_MS = 8_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 12;
const MAX_RATE_BUCKETS = 1_000;

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function clearAiSummaryRateLimits(): void {
  rateBuckets.clear();
}

function getClientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  const raw = Array.isArray(fwd) ? fwd[0] : fwd;
  if (raw && raw.trim()) {
    return raw.split(',')[0]?.trim() || 'unknown';
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(ip: string, nowMs: number = Date.now()): { allowed: boolean; retryAfterSec: number } {
  const existing = rateBuckets.get(ip);
  if (!existing || existing.resetAt <= nowMs) {
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      const oldest = rateBuckets.keys().next().value;
      if (oldest !== undefined) rateBuckets.delete(oldest);
    }
    rateBuckets.set(ip, { count: 1, resetAt: nowMs + RATE_LIMIT_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)),
    };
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
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage & { body?: unknown }): Promise<{ ok: true; data: unknown } | { ok: false; status: number; code: string; message: string }> {
  if (req.body !== undefined) {
    const serialized = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_BODY_BYTES) {
      return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Metrics payload exceeds 16 KB limit.' };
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
      return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Metrics payload exceeds 16 KB limit.' };
    }
    chunks.push(buf);
  }
  if (total === 0) {
    return { ok: false, status: 400, code: 'INVALID_BODY', message: 'Expected a JSON object payload.' };
  }
  try {
    return { ok: true, data: JSON.parse(Buffer.concat(chunks, total).toString('utf8')) };
  } catch {
    return { ok: false, status: 400, code: 'INVALID_JSON', message: 'Malformed JSON body.' };
  }
}

async function verifySupabaseJwt(
  req: IncomingMessage,
  fetchImpl: typeof fetch
): Promise<boolean> {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supabaseAnonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!supabaseUrl || !supabaseAnonKey) {
    return false;
  }
  const authHeader = req.headers.authorization;
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!raw || !raw.startsWith('Bearer ')) {
    return false;
  }
  const token = raw.slice('Bearer '.length).trim();
  if (!token || token.length > 4096) {
    return false;
  }
  try {
    const resp = await fetchImpl(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: supabaseAnonKey,
      },
      signal: AbortSignal.timeout(4_000),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export interface AiSummaryHandlerDeps {
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
}

export function createAiSummaryHandler(deps: AiSummaryHandlerDeps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowMs = deps.nowMs ?? (() => Date.now());

  return async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST') {
      sendJson(res, 405, buildApiError('METHOD_NOT_ALLOWED', 'Only POST is allowed.'));
      return;
    }

    const rate = checkRateLimit(getClientIp(req), nowMs());
    if (!rate.allowed) {
      sendJson(
        res,
        429,
        buildApiError('RATE_LIMITED', 'Too many AI summary requests. Please wait a minute.'),
        { 'Retry-After': String(rate.retryAfterSec) }
      );
      return;
    }

    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) {
      sendJson(res, parsedBody.status, buildApiError(parsedBody.code, parsedBody.message));
      return;
    }

    const validated = aiSummaryRequestSchema.safeParse(parsedBody.data);
    if (!validated.success) {
      sendJson(
        res,
        400,
        buildApiError('INVALID_BODY', 'Request body did not match aiSummaryRequestSchema.')
      );
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      sendJson(res, 200, { ok: true, source: 'local', summary: '' });
      return;
    }

    // Require an authenticated Supabase session before spending Gemini quota.
    const isAuthenticated = await verifySupabaseJwt(req, fetchImpl);
    if (!isAuthenticated) {
      sendJson(res, 401, buildApiError('UNAUTHORIZED', 'Sign in with your Cloud account to use Gemini summaries.'));
      return;
    }

    const data = validated.data;
    const serializedMetrics = JSON.stringify({
      selectedDate: data.selectedDate ?? null,
      selectedSession: data.selectedSession ?? null,
      insights: data.insights ?? null,
      risk: data.risk ?? null,
    });

    const prompt = [
      'You are a concise financial risk analyst for a KHR/USD POS & Lottery Ledger.',
      'Summarize these anonymized operator metrics in 2-3 clear sentences.',
      'Do NOT predict future draw numbers; focus only on margin, payout ratio, reserve health, and risk concentration.',
      `Language mode: ${data.lang} (if BILINGUAL, give 1 short EN sentence + 1 short Khmer sentence).`,
      `Metrics JSON: ${serializedMetrics}`,
    ].join('\n');

    try {
      const resp = await fetchImpl(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 220 },
          }),
          signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
        }
      );
      if (!resp.ok) {
        sendJson(res, 200, { ok: true, source: 'local', summary: '' });
        return;
      }
      const json = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      sendJson(res, 200, { ok: true, source: text ? 'gemini' : 'local', summary: text.trim() });
    } catch {
      sendJson(res, 200, { ok: true, source: 'local', summary: '' });
    }
  };
}

export default createAiSummaryHandler();
