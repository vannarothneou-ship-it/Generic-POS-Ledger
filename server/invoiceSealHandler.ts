import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { buildApiError } from '../src/utils/apiValidation.ts';

const MAX_BODY_BYTES = 4_096;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 60;
const MAX_RATE_BUCKETS = 1_000;

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function clearInvoiceSealRateLimits(): void {
  rateBuckets.clear();
}

const CANONICAL_BODY_RE = /^GPL2\|[A-Za-z0-9_-]{2,48}\|\d{4}-\d{2}-\d{2}\|[A-Z0-9_]{3,24}\|\d{1,5}\|\d{1,15}\|[0-9A-F]{8}$/;
const FULL_PAYLOAD_RE = /^GPL2\|[A-Za-z0-9_-]{2,48}\|\d{4}-\d{2}-\d{2}\|[A-Z0-9_]{3,24}\|\d{1,5}\|\d{1,15}\|[0-9A-F]{8}\|[0-9A-F]{16}$/;

const sealRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('sign'),
    body: z.string().regex(CANONICAL_BODY_RE, 'Invalid canonical GPL2 invoice body.'),
  }),
  z.object({
    action: z.literal('verify'),
    payload: z.string().regex(FULL_PAYLOAD_RE, 'Invalid GPL2 invoice payload.'),
  }),
]);

export function computeHmacSealHex(canonicalBody: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(canonicalBody, 'utf8')
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();
}

export function verifyHmacSealHex(canonicalBody: string, providedSeal: string, secret: string): boolean {
  const expected = computeHmacSealHex(canonicalBody, secret);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(providedSeal.toUpperCase(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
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
  if (total === 0) {
    return { ok: false, status: 400, code: 'INVALID_BODY', message: 'Expected a JSON object payload.' };
  }
  try {
    return { ok: true, data: JSON.parse(Buffer.concat(chunks, total).toString('utf8')) };
  } catch {
    return { ok: false, status: 400, code: 'INVALID_JSON', message: 'Malformed JSON body.' };
  }
}

export interface InvoiceSealHandlerDeps {
  getSecret?: () => string | undefined;
  nowMs?: () => number;
}

export function createInvoiceSealHandler(deps: InvoiceSealHandlerDeps = {}) {
  const getSecret = deps.getSecret ?? (() => process.env.INVOICE_SEAL_SECRET?.trim());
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
        buildApiError('RATE_LIMITED', 'Too many seal requests. Please wait a minute.'),
        { 'Retry-After': String(rate.retryAfterSec) }
      );
      return;
    }

    const secret = getSecret();
    if (!secret || secret.length < 16) {
      sendJson(
        res,
        503,
        buildApiError('SEAL_NOT_CONFIGURED', 'Server HMAC invoice seal secret is not configured.')
      );
      return;
    }

    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) {
      sendJson(res, parsedBody.status, buildApiError(parsedBody.code, parsedBody.message));
      return;
    }

    const validated = sealRequestSchema.safeParse(parsedBody.data);
    if (!validated.success) {
      sendJson(res, 400, buildApiError('INVALID_BODY', 'Invalid invoice seal request payload.'));
      return;
    }

    if (validated.data.action === 'sign') {
      const sealCode = computeHmacSealHex(validated.data.body, secret);
      sendJson(res, 200, {
        ok: true,
        algorithm: 'HMAC-SHA256',
        sealCode,
        payload: `${validated.data.body}|${sealCode}`,
      });
      return;
    }

    const parts = validated.data.payload.split('|');
    const canonicalBody = parts.slice(0, 7).join('|');
    const providedSeal = parts[7];
    const valid = verifyHmacSealHex(canonicalBody, providedSeal, secret);
    sendJson(res, 200, {
      ok: true,
      algorithm: 'HMAC-SHA256',
      valid,
    });
  };
}

export default createInvoiceSealHandler();
