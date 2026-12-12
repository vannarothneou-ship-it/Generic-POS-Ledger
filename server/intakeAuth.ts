import type { IncomingMessage, ServerResponse } from 'node:http';
import { timingSafeSecretEquals } from '../src/lib/telegram/client';

export type ApiRequest = IncomingMessage & {
  body?: unknown;
  query?: Record<string, unknown>;
  params?: Record<string, string>;
};

export interface AdminAuthResult {
  authorized: boolean;
  status: number;
  actor?: string;
  method?: 'internal_secret' | 'supabase_admin';
  error?: string;
}

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>
): void {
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

export function scrubSecrets(raw: string): string {
  return String(raw || '')
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .slice(0, 320);
}

export async function readJsonBody(
  req: ApiRequest,
  maxBytes = 1_000_000
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
        return { ok: false, status: 413, error: 'Payload too large.' };
      }
      if (!req.body.trim()) return { ok: true, data: {} };
      try {
        const parsed = JSON.parse(req.body);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return { ok: true, data: parsed as Record<string, unknown> };
        }
        return { ok: false, status: 400, error: 'JSON body must be an object.' };
      } catch {
        return { ok: false, status: 400, error: 'Malformed JSON body.' };
      }
    }
    if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
      return { ok: true, data: req.body as Record<string, unknown> };
    }
    return { ok: false, status: 400, error: 'JSON body must be an object.' };
  }

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      total += buf.length;
      if (total > maxBytes) {
        settled = true;
        resolve({ ok: false, status: 413, error: 'Payload too large.' });
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({ ok: true, data: {} });
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          resolve({ ok: true, data: parsed as Record<string, unknown> });
        } else {
          resolve({ ok: false, status: 400, error: 'JSON body must be an object.' });
        }
      } catch {
        resolve({ ok: false, status: 400, error: 'Malformed JSON body.' });
      }
    });

    req.on('error', () => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, status: 400, error: 'Failed reading request stream.' });
    });
  });
}

function extractBearerToken(req: ApiRequest): string | null {
  const raw = req.headers.authorization;
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/**
 * Enforces privileged admin access via either:
 *   1. Timing-safe ADMIN_INTERNAL_SECRET bearer token
 *   2. Validated Supabase Admin JWT (verified server-side against Supabase Auth)
 */
export async function verifyAdminAuthorization(req: ApiRequest): Promise<AdminAuthResult> {
  const token = extractBearerToken(req);
  if (!token) {
    return {
      authorized: false,
      status: 401,
      error: 'Missing Authorization bearer token.',
    };
  }

  // 1. Check ADMIN_INTERNAL_SECRET using constant-time comparison
  const internalSecret = (process.env.ADMIN_INTERNAL_SECRET || '').trim();
  if (internalSecret && timingSafeSecretEquals(token, internalSecret)) {
    return {
      authorized: true,
      status: 200,
      actor: 'admin_internal_secret',
      method: 'internal_secret',
    };
  }

  // 2. Verify Supabase Admin JWT if Supabase server credentials are configured
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const apiKey = serviceRoleKey || anonKey;

  if (!supabaseUrl || !apiKey) {
    return {
      authorized: false,
      status: 401,
      error: 'Unauthorized admin credentials.',
    };
  }

  try {
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(8_000),
    });

    if (!userRes.ok) {
      return {
        authorized: false,
        status: 401,
        error: 'Invalid or expired admin session token.',
      };
    }

    const user = (await userRes.json()) as {
      id?: string;
      email?: string;
      app_metadata?: { role?: string };
    };

    if (!user?.id) {
      return {
        authorized: false,
        status: 401,
        error: 'Invalid Supabase user payload.',
      };
    }

    const adminAllowList = (process.env.TELEGRAM_ADMIN_USER_IDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (adminAllowList.length > 0) {
      if (!adminAllowList.includes(user.id)) {
        return {
          authorized: false,
          status: 403,
          error: 'User is not in TELEGRAM_ADMIN_USER_IDS admin allowlist.',
        };
      }
      return {
        authorized: true,
        status: 200,
        actor: user.email || user.id,
        method: 'supabase_admin',
      };
    }

    // If no explicit allowlist is set, verify active owner/admin membership in ledger_members when service role is present
    if (serviceRoleKey) {
      const memberRes = await fetch(
        `${supabaseUrl}/rest/v1/ledger_members?user_id=eq.${encodeURIComponent(user.id)}&select=role,status&limit=1`,
        {
          headers: {
            apikey: serviceRoleKey,
            Authorization: `Bearer ${serviceRoleKey}`,
          },
          signal: AbortSignal.timeout(8_000),
        }
      );
      if (memberRes.ok) {
        const rows = (await memberRes.json()) as Array<{ role?: string; status?: string }>;
        const role = rows[0]?.role;
        const status = rows[0]?.status;
        if (rows.length > 0 && status === 'active' && (role === 'owner' || role === 'admin')) {
          return {
            authorized: true,
            status: 200,
            actor: user.email || user.id,
            method: 'supabase_admin',
          };
        }
        if (rows.length > 0) {
          return {
            authorized: false,
            status: 403,
            error: 'Admin or owner role is required for this endpoint.',
          };
        }
      }
    }

    return {
      authorized: false,
      status: 403,
      error: 'Admin authorization could not be verified (configure ADMIN_INTERNAL_SECRET or TELEGRAM_ADMIN_USER_IDS).',
    };
  } catch {
    return {
      authorized: false,
      status: 401,
      error: 'Unable to validate admin session token.',
    };
  }
}
