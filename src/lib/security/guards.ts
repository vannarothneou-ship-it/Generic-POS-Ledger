import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { isBakongMockMode, setBakongMockModeOverride } from '../bakong/client';
import type { SystemFlags, TelegramBotType } from '../telegram-khqr-types';
import { appendAuditLog, incrementRateLimitBucket } from '../workflows/ticket-store';

export interface SecurityRequest extends IncomingMessage {
  body?: unknown;
  query?: Record<string, unknown>;
  params?: Record<string, string>;
}

export interface WebhookVerifyResult {
  ok: boolean;
  status: number;
  error?: string;
}

export interface AdminVerifyResult {
  authorized: boolean;
  status: number;
  actor?: string;
  method?: 'internal_secret' | 'supabase_admin';
  error?: string;
}

let runtimeBotIntakeOverride: boolean | null = null;
let runtimeAutoPayoutAlertsOverride: boolean | null = null;

export function resetSecurityFlagOverridesForTesting(): void {
  runtimeBotIntakeOverride = null;
  runtimeAutoPayoutAlertsOverride = null;
}

export function setSystemFlagOverride(
  flag: 'botIntakeEnabled' | 'autoPayoutAlertsEnabled' | 'bakongMockMode',
  value: boolean | null
): void {
  if (flag === 'botIntakeEnabled') runtimeBotIntakeOverride = value;
  else if (flag === 'autoPayoutAlertsEnabled') runtimeAutoPayoutAlertsOverride = value;
  else if (flag === 'bakongMockMode') setBakongMockModeOverride(value);
}

function parseBoolEnv(raw: string | undefined, defaultValue: boolean): boolean {
  const val = (raw || '').trim().toLowerCase();
  if (!val) return defaultValue;
  if (val === 'true' || val === '1' || val === 'yes') return true;
  if (val === 'false' || val === '0' || val === 'no') return false;
  return defaultValue;
}

/**
 * Reads operational kill switches from server environment (with optional runtime admin override).
 */
export function getSystemFlags(): SystemFlags {
  return {
    botIntakeEnabled:
      runtimeBotIntakeOverride !== null
        ? runtimeBotIntakeOverride
        : parseBoolEnv(process.env.BOT_INTAKE_ENABLED, true),
    autoPayoutAlertsEnabled:
      runtimeAutoPayoutAlertsOverride !== null
        ? runtimeAutoPayoutAlertsOverride
        : parseBoolEnv(process.env.AUTO_PAYOUT_ALERTS_ENABLED, false),
    bakongMockMode: isBakongMockMode(),
  };
}

/**
 * Constant-time string comparison using UTF-8 buffer normalization and crypto.timingSafeEqual.
 * Never leaks secret byte length or early-mismatch timing.
 */
export function timingSafeCompare(
  a: string | null | undefined,
  b: string | undefined
): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) {
    return false;
  }
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  const hashA = crypto.createHash('sha256').update(bufA).digest();
  const hashB = crypto.createHash('sha256').update(bufB).digest();
  const equalDigest = crypto.timingSafeEqual(hashA, hashB);
  return equalDigest && bufA.length === bufB.length;
}

/**
 * Validates X-Telegram-Bot-Api-Secret-Token on Customer or Admin webhooks.
 * Records WEBHOOK_AUTH_FAILED to immutable audit_logs and returns 401 on failure.
 */
export async function verifyTelegramWebhook(
  req: SecurityRequest,
  botType: TelegramBotType
): Promise<WebhookVerifyResult> {
  const expected =
    botType === 'CUSTOMER'
      ? (process.env.TELEGRAM_CUSTOMER_WEBHOOK_SECRET || '').trim()
      : (process.env.TELEGRAM_ADMIN_WEBHOOK_SECRET || '').trim();

  const rawHeader = req.headers['x-telegram-bot-api-secret-token'];
  const provided = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

  if (!expected || !timingSafeCompare(provided?.trim(), expected)) {
    await appendAuditLog({
      eventType: 'WEBHOOK_AUTH_FAILED',
      actorType: botType === 'CUSTOMER' ? 'CUSTOMER_TG' : 'ADMIN_TG',
      actorId: req.socket?.remoteAddress || null,
      metadata: {
        botType,
        reason: !expected ? 'webhook_secret_not_configured' : 'invalid_or_missing_secret_header',
      },
    });
    return {
      ok: false,
      status: 401,
      error: 'Unauthorized webhook secret token.',
    };
  }

  return { ok: true, status: 200 };
}

function extractBearerToken(req: SecurityRequest): string | null {
  const raw = req.headers.authorization;
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/**
 * Enforces privileged admin access via timing-safe ADMIN_INTERNAL_SECRET bearer token
 * OR verified Supabase Admin JWT.
 */
export async function verifyAdminRequest(req: SecurityRequest): Promise<AdminVerifyResult> {
  const token = extractBearerToken(req);
  if (!token) {
    return {
      authorized: false,
      status: 401,
      error: 'Missing Authorization bearer token.',
    };
  }

  const internalSecret = (process.env.ADMIN_INTERNAL_SECRET || '').trim();
  if (internalSecret && timingSafeCompare(token, internalSecret)) {
    return {
      authorized: true,
      status: 200,
      actor: 'admin_internal_secret',
      method: 'internal_secret',
    };
  }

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

    const user = (await userRes.json()) as { id?: string; email?: string };
    if (!user?.id) {
      return {
        authorized: false,
        status: 401,
        error: 'Invalid Supabase user payload.',
      };
    }

    const allowList = (process.env.TELEGRAM_ADMIN_USER_IDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (allowList.length > 0) {
      if (!allowList.includes(user.id)) {
        return {
          authorized: false,
          status: 403,
          error: 'User is not in TELEGRAM_ADMIN_USER_IDS allowlist.',
        };
      }
      return {
        authorized: true,
        status: 200,
        actor: user.email || user.id,
        method: 'supabase_admin',
      };
    }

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
        if (
          rows.length > 0 &&
          rows[0]?.status === 'active' &&
          (rows[0]?.role === 'owner' || rows[0]?.role === 'admin')
        ) {
          return {
            authorized: true,
            status: 200,
            actor: user.email || user.id,
            method: 'supabase_admin',
          };
        }
      }
    }

    return {
      authorized: false,
      status: 403,
      error: 'Admin role could not be verified.',
    };
  } catch {
    return {
      authorized: false,
      status: 401,
      error: 'Unable to validate admin session token.',
    };
  }
}

/**
 * Atomic sliding/fixed-window rate limiter backed by Postgres rate_limit_buckets
 * (with synchronized in-memory fallback). Logs RATE_LIMIT_HIT to audit_logs when exceeded.
 */
export async function checkRateLimit(
  bucketKey: string,
  maxHits: number,
  windowSeconds: number,
  auditContext?: {
    actorType?: 'CUSTOMER_TG' | 'ADMIN_TG' | 'BAKONG_API' | 'SYSTEM_CRON' | 'POS_UI';
    actorId?: string | null;
    ticketId?: string | null;
  }
): Promise<boolean> {
  const res = await incrementRateLimitBucket(bucketKey, maxHits, windowSeconds);
  if (!res.allowed) {
    await appendAuditLog({
      eventType: 'RATE_LIMIT_HIT',
      actorType: auditContext?.actorType ?? 'CUSTOMER_TG',
      actorId: auditContext?.actorId ?? bucketKey,
      ticketId: auditContext?.ticketId ?? null,
      metadata: {
        bucketKey,
        maxHits,
        windowSeconds,
        currentHits: res.currentHits,
      },
    });
  }
  return res.allowed;
}
