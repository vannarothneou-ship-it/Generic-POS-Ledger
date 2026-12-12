import crypto from 'node:crypto';
import type { SessionId } from '../../types/pos';
import type {
  AuditActorType,
  AuditEventType,
  AuditLogRecord,
  LedgerCurrency,
  NormalizedTicketLine,
  TelegramBotType,
  TelegramSessionRecord,
  TicketPaymentStatus,
  TicketRecord,
  TicketSource,
  TicketWinStatus,
  VerifierFlag,
} from '../telegram-khqr-types';

/**
 * Hardened persistence layer for:
 *   - processed_webhook_updates (strict idempotency)
 *   - rate_limit_buckets (atomic window counters)
 *   - telegram_sessions (draft & confirmation state)
 *   - tickets (KHQR MD5 uniqueness + atomic UNPAID -> PAID transitions)
 *   - audit_logs (immutable append-only event stream)
 */

interface SupabaseDbConfig {
  url: string;
  serviceRoleKey: string;
}

const memoryProcessedUpdates = new Set<string>();
const memoryRateBuckets = new Map<string, { windowStartMs: number; hitCount: number }>();
const memorySessions = new Map<string, TelegramSessionRecord>();
const memoryTickets = new Map<string, TicketRecord>();
const memoryMd5Index = new Map<string, string>();
const memoryAuditLogs: AuditLogRecord[] = [];
let forceMemoryOnly = false;
let lastResolvedBackend: 'supabase_sql' | 'supabase_storage' | 'memory' = 'memory';

export function resetInMemoryTicketStoreForTesting(options?: { forceMemory?: boolean }): void {
  memoryProcessedUpdates.clear();
  memoryRateBuckets.clear();
  memorySessions.clear();
  memoryTickets.clear();
  memoryMd5Index.clear();
  memoryAuditLogs.length = 0;
  if (typeof options?.forceMemory === 'boolean') {
    forceMemoryOnly = options.forceMemory;
  }
  lastResolvedBackend = 'memory';
}

export function getResolvedStorageBackend(): 'supabase_sql' | 'supabase_storage' | 'memory' {
  return lastResolvedBackend;
}

function getSupabaseConfig(): SupabaseDbConfig | null {
  if (forceMemoryOnly) return null;
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return null;
  return { url, serviceRoleKey: key };
}

async function supabaseFetch(
  cfg: SupabaseDbConfig,
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('apikey', cfg.serviceRoleKey);
  headers.set('Authorization', `Bearer ${cfg.serviceRoleKey}`);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(`${cfg.url}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(10_000),
  });
}

function isMissingTableResponse(status: number, bodyText: string): boolean {
  return (
    status === 404 ||
    bodyText.includes('PGRST205') ||
    bodyText.includes('PGRST202') ||
    bodyText.includes('does not exist') ||
    bodyText.includes('Could not find the table')
  );
}

function mapDbRowToTicket(row: Record<string, unknown>): TicketRecord {
  const rawWin = String(row.win_status || 'PENDING_DRAW');
  const winStatus: TicketWinStatus =
    rawWin === 'WON_UNPAID' || rawWin === 'WON_PAID' || rawWin === 'LOST'
      ? rawWin
      : 'PENDING_DRAW';

  const rawPay = String(row.payment_status || 'UNPAID');
  const paymentStatus: TicketPaymentStatus =
    rawPay === 'PAID' || rawPay === 'EXPIRED' || rawPay === 'CANCELED'
      ? rawPay
      : 'UNPAID';

  return {
    id: String(row.id),
    ticketCode: String(row.ticket_code),
    source: (row.source === 'POS_MANUAL' ? 'POS_MANUAL' : 'TELEGRAM_BOT') as TicketSource,
    telegramChatId: row.telegram_chat_id ? String(row.telegram_chat_id) : null,
    customerName: row.customer_name ? String(row.customer_name) : null,
    sessionId: String(row.session_id) as SessionId,
    drawDate: String(row.draw_date),
    lines: Array.isArray(row.lines) ? (row.lines as NormalizedTicketLine[]) : [],
    paymentStatus,
    expectedAmount: Number(row.expected_amount),
    expectedCurrency: (row.expected_currency === 'USD' ? 'USD' : 'KHR') as LedgerCurrency,
    exchangeRateKhrPerUsd: Number(row.exchange_rate_khr_per_usd) || 4050,
    expectedAmountKhr: Number(row.expected_amount_khr),
    expectedAmountUsd: Number(row.expected_amount_usd),
    settledAmount:
      row.settled_amount !== null && row.settled_amount !== undefined
        ? Number(row.settled_amount)
        : null,
    settledCurrency:
      row.settled_currency === 'USD' || row.settled_currency === 'KHR'
        ? (row.settled_currency as LedgerCurrency)
        : null,
    khqrString: row.khqr_string ? String(row.khqr_string) : null,
    khqrMd5: row.khqr_md5 ? String(row.khqr_md5) : null,
    khqrExpiresAt: row.khqr_expires_at ? String(row.khqr_expires_at) : null,
    paidAt: row.paid_at ? String(row.paid_at) : null,
    verifierFlags: Array.isArray(row.verifier_flags) ? (row.verifier_flags as VerifierFlag[]) : [],
    winStatus,
    payoutAmountUsd: Number(row.payout_amount_usd || 0),
    payoutAmountKhr: Number(row.payout_amount_khr || 0),
    winnerNotifiedAt: row.winner_notified_at ? String(row.winner_notified_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapDbRowToAuditLog(row: Record<string, unknown>): AuditLogRecord {
  return {
    id: String(row.id),
    eventType: String(row.event_type) as AuditEventType,
    actorType: String(row.actor_type) as AuditActorType,
    actorId: row.actor_id ? String(row.actor_id) : null,
    ticketId: row.ticket_id ? String(row.ticket_id) : null,
    beforeState: (row.before_state as Record<string, unknown>) ?? null,
    afterState: (row.after_state as Record<string, unknown>) ?? null,
    metadata: (row.metadata as Record<string, unknown>) ?? null,
    createdAt: String(row.created_at),
  };
}

/**
 * Append-only audit log writer. Never updates or deletes existing rows.
 */
export async function appendAuditLog(entry: {
  eventType: AuditEventType;
  actorType: AuditActorType;
  actorId?: string | null;
  ticketId?: string | null;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}): Promise<AuditLogRecord> {
  const record: AuditLogRecord = {
    id: crypto.randomUUID(),
    eventType: entry.eventType,
    actorType: entry.actorType,
    actorId: entry.actorId ?? null,
    ticketId: entry.ticketId ?? null,
    beforeState: entry.beforeState ?? null,
    afterState: entry.afterState ?? null,
    metadata: entry.metadata ?? null,
    createdAt: new Date().toISOString(),
  };

  memoryAuditLogs.unshift(record);
  if (memoryAuditLogs.length > 500) {
    memoryAuditLogs.length = 500;
  }

  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const res = await supabaseFetch(cfg, '/rest/v1/audit_logs', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          id: record.id,
          event_type: record.eventType,
          actor_type: record.actorType,
          actor_id: record.actorId,
          ticket_id: record.ticketId,
          before_state: record.beforeState,
          after_state: record.afterState,
          metadata: record.metadata,
        }),
      });
      if (res.ok) {
        lastResolvedBackend = 'supabase_sql';
      }
    } catch {
      // Retain in-memory record if DB is unreachable
    }
  }

  return record;
}

export async function listAuditLogs(limit = 50): Promise<AuditLogRecord[]> {
  const bounded = Math.min(Math.max(limit, 1), 200);
  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const res = await supabaseFetch(
        cfg,
        `/rest/v1/audit_logs?order=created_at.desc&limit=${bounded}`
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        lastResolvedBackend = 'supabase_sql';
        return rows.map(mapDbRowToAuditLog);
      }
    } catch {
      // Fallback to memory
    }
  }
  return memoryAuditLogs.slice(0, bounded);
}

/**
 * Atomic rate-limit window counter backed by Postgres RPC increment_rate_limit
 * (with synchronized in-memory fallback).
 */
export async function incrementRateLimitBucket(
  bucketKey: string,
  maxHits: number,
  windowSeconds: number
): Promise<{ allowed: boolean; currentHits: number }> {
  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const res = await supabaseFetch(cfg, '/rest/v1/rpc/increment_rate_limit', {
        method: 'POST',
        body: JSON.stringify({
          p_bucket_key: bucketKey,
          p_max_hits: maxHits,
          p_window_seconds: windowSeconds,
        }),
      });
      if (res.ok) {
        const rows = (await res.json()) as Array<{
          allowed?: boolean;
          current_hits?: number;
        }>;
        lastResolvedBackend = 'supabase_sql';
        if (rows[0]) {
          return {
            allowed: Boolean(rows[0].allowed),
            currentHits: Number(rows[0].current_hits ?? 1),
          };
        }
      }
    } catch {
      // Fall back to in-memory window counter
    }
  }

  const nowMs = Date.now();
  const windowMs = windowSeconds * 1000;
  const existing = memoryRateBuckets.get(bucketKey);

  if (!existing || nowMs - existing.windowStartMs >= windowMs) {
    memoryRateBuckets.set(bucketKey, { windowStartMs: nowMs, hitCount: 1 });
    return { allowed: 1 <= maxHits, currentHits: 1 };
  }

  existing.hitCount += 1;
  return {
    allowed: existing.hitCount <= maxHits,
    currentHits: existing.hitCount,
  };
}

/**
 * Records (bot_type, update_id) atomically before webhook processing.
 * Returns true if NEW; false if duplicate.
 */
export async function claimWebhookUpdateIdempotency(
  botType: TelegramBotType,
  updateId: number,
  chatId?: string | null
): Promise<boolean> {
  const key = `${botType}:${updateId}`;
  const cfg = getSupabaseConfig();

  if (cfg) {
    try {
      const res = await supabaseFetch(cfg, '/rest/v1/processed_webhook_updates', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          bot_type: botType,
          update_id: updateId,
          chat_id: chatId ?? null,
        }),
      });
      if (res.status === 201 || res.status === 204) {
        lastResolvedBackend = 'supabase_sql';
        memoryProcessedUpdates.add(key);
        return true;
      }
      if (res.status === 409) {
        lastResolvedBackend = 'supabase_sql';
        memoryProcessedUpdates.add(key);
        return false;
      }
      const txt = await res.text();
      if (!isMissingTableResponse(res.status, txt) && txt.includes('23505')) {
        return false;
      }
    } catch {
      // Fall through to in-memory idempotency guard
    }
  }

  if (memoryProcessedUpdates.has(key)) {
    return false;
  }
  memoryProcessedUpdates.add(key);
  lastResolvedBackend = 'memory';
  return true;
}

export async function getTelegramSession(chatId: string): Promise<TelegramSessionRecord | null> {
  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const res = await supabaseFetch(
        cfg,
        `/rest/v1/telegram_sessions?chat_id=eq.${encodeURIComponent(chatId)}&limit=1`
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        lastResolvedBackend = 'supabase_sql';
        if (rows[0]) {
          return {
            chatId: String(rows[0].chat_id),
            customerName: rows[0].customer_name ? String(rows[0].customer_name) : null,
            username: rows[0].username ? String(rows[0].username) : null,
            state: String(rows[0].state) as TelegramSessionRecord['state'],
            activeTicketId: rows[0].active_ticket_id ? String(rows[0].active_ticket_id) : null,
            draftPayload: (rows[0].draft_payload as TelegramSessionRecord['draftPayload']) ?? null,
            updatedAt: String(rows[0].updated_at),
          };
        }
        return null;
      }
    } catch {
      // Fallback to memory
    }
  }
  return memorySessions.get(chatId) ?? null;
}

export async function upsertTelegramSession(
  record: Omit<TelegramSessionRecord, 'updatedAt'>
): Promise<TelegramSessionRecord> {
  const full: TelegramSessionRecord = {
    ...record,
    updatedAt: new Date().toISOString(),
  };

  memorySessions.set(record.chatId, full);

  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const res = await supabaseFetch(cfg, '/rest/v1/telegram_sessions?on_conflict=chat_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          chat_id: full.chatId,
          customer_name: full.customerName ?? null,
          username: full.username ?? null,
          state: full.state,
          active_ticket_id: full.activeTicketId,
          draft_payload: full.draftPayload,
          updated_at: full.updatedAt,
        }),
      });
      if (res.ok) {
        lastResolvedBackend = 'supabase_sql';
      }
    } catch {
      // Memory fallback already updated
    }
  }

  return full;
}

export function generateTicketCode(sessionId: SessionId): string {
  const prefix = sessionId.startsWith('EV_')
    ? 'EV'
    : sessionId.startsWith('KH_')
      ? 'KH'
      : 'PM';
  const rand = crypto.randomInt(1000, 9999);
  return `#${prefix}-${rand}`;
}

export async function createTicketRecord(input: {
  source: TicketSource;
  telegramChatId: string | null;
  customerName: string | null;
  sessionId: SessionId;
  drawDate: string;
  lines: NormalizedTicketLine[];
  expectedAmount: number;
  expectedCurrency: LedgerCurrency;
  exchangeRateKhrPerUsd: number;
  expectedAmountKhr: number;
  expectedAmountUsd: number;
  verifierFlags: VerifierFlag[];
  khqrString?: string | null;
  khqrMd5?: string | null;
  khqrExpiresAt?: string | null;
}): Promise<TicketRecord> {
  const nowIso = new Date().toISOString();
  const id = crypto.randomUUID();
  let ticketCode = generateTicketCode(input.sessionId);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const exists = Array.from(memoryTickets.values()).some((t) => t.ticketCode === ticketCode);
    if (!exists) break;
    ticketCode = generateTicketCode(input.sessionId);
  }

  const record: TicketRecord = {
    id,
    ticketCode,
    source: input.source,
    telegramChatId: input.telegramChatId,
    customerName: input.customerName,
    sessionId: input.sessionId,
    drawDate: input.drawDate,
    lines: input.lines,
    paymentStatus: 'UNPAID',
    expectedAmount: input.expectedAmount,
    expectedCurrency: input.expectedCurrency,
    exchangeRateKhrPerUsd: input.exchangeRateKhrPerUsd,
    expectedAmountKhr: input.expectedAmountKhr,
    expectedAmountUsd: input.expectedAmountUsd,
    settledAmount: null,
    settledCurrency: null,
    khqrString: input.khqrString ?? null,
    khqrMd5: input.khqrMd5 ?? null,
    khqrExpiresAt: input.khqrExpiresAt ?? null,
    paidAt: null,
    verifierFlags: input.verifierFlags,
    winStatus: 'PENDING_DRAW',
    payoutAmountUsd: 0,
    payoutAmountKhr: 0,
    winnerNotifiedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const res = await supabaseFetch(cfg, '/rest/v1/tickets', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          id: record.id,
          ticket_code: record.ticketCode,
          source: record.source,
          telegram_chat_id: record.telegramChatId,
          customer_name: record.customerName,
          session_id: record.sessionId,
          draw_date: record.drawDate,
          lines: record.lines,
          payment_status: record.paymentStatus,
          expected_amount: record.expectedAmount,
          expected_currency: record.expectedCurrency,
          exchange_rate_khr_per_usd: record.exchangeRateKhrPerUsd,
          expected_amount_khr: record.expectedAmountKhr,
          expected_amount_usd: record.expectedAmountUsd,
          khqr_string: record.khqrString,
          khqr_md5: record.khqrMd5,
          khqr_expires_at: record.khqrExpiresAt,
          verifier_flags: record.verifierFlags,
          win_status: record.winStatus,
          payout_amount_usd: 0,
          payout_amount_khr: 0,
        }),
      });
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        lastResolvedBackend = 'supabase_sql';
        if (rows[0]) {
          const saved = mapDbRowToTicket(rows[0]);
          memoryTickets.set(saved.id, saved);
          if (saved.khqrMd5) memoryMd5Index.set(saved.khqrMd5, saved.id);
          return saved;
        }
      }
    } catch {
      // Fall back to memory store
    }
  }

  memoryTickets.set(record.id, record);
  if (record.khqrMd5) memoryMd5Index.set(record.khqrMd5, record.id);
  return record;
}

export async function getTicketById(ticketId: string): Promise<TicketRecord | null> {
  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const res = await supabaseFetch(
        cfg,
        `/rest/v1/tickets?id=eq.${encodeURIComponent(ticketId)}&limit=1`
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        lastResolvedBackend = 'supabase_sql';
        if (rows[0]) {
          const mapped = mapDbRowToTicket(rows[0]);
          memoryTickets.set(mapped.id, mapped);
          if (mapped.khqrMd5) memoryMd5Index.set(mapped.khqrMd5, mapped.id);
          return mapped;
        }
        return null;
      }
    } catch {
      // Fallback to memory
    }
  }
  return memoryTickets.get(ticketId) ?? null;
}

export async function getTicketByMd5(md5: string): Promise<TicketRecord | null> {
  const normalized = md5.trim().toLowerCase();
  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const res = await supabaseFetch(
        cfg,
        `/rest/v1/tickets?khqr_md5=eq.${encodeURIComponent(normalized)}&limit=1`
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        lastResolvedBackend = 'supabase_sql';
        if (rows[0]) {
          const mapped = mapDbRowToTicket(rows[0]);
          memoryTickets.set(mapped.id, mapped);
          memoryMd5Index.set(normalized, mapped.id);
          return mapped;
        }
        return null;
      }
    } catch {
      // Fallback to memory
    }
  }

  const id = memoryMd5Index.get(normalized);
  return id ? memoryTickets.get(id) ?? null : null;
}

export async function listTickets(filters?: {
  drawDate?: string;
  sessionId?: SessionId;
  paymentStatus?: TicketPaymentStatus;
  winStatus?: TicketWinStatus;
  limit?: number;
}): Promise<TicketRecord[]> {
  const limit = Math.min(Math.max(filters?.limit ?? 100, 1), 300);
  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const params = new URLSearchParams();
      params.set('order', 'created_at.desc');
      params.set('limit', String(limit));
      if (filters?.drawDate) params.set('draw_date', `eq.${filters.drawDate}`);
      if (filters?.sessionId) params.set('session_id', `eq.${filters.sessionId}`);
      if (filters?.paymentStatus) params.set('payment_status', `eq.${filters.paymentStatus}`);
      if (filters?.winStatus) params.set('win_status', `eq.${filters.winStatus}`);

      const res = await supabaseFetch(cfg, `/rest/v1/tickets?${params.toString()}`);
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        lastResolvedBackend = 'supabase_sql';
        return rows.map(mapDbRowToTicket);
      }
    } catch {
      // Fallback to memory
    }
  }

  return Array.from(memoryTickets.values())
    .filter((t) => {
      if (filters?.drawDate && t.drawDate !== filters.drawDate) return false;
      if (filters?.sessionId && t.sessionId !== filters.sessionId) return false;
      if (filters?.paymentStatus && t.paymentStatus !== filters.paymentStatus) return false;
      if (filters?.winStatus && t.winStatus !== filters.winStatus) return false;
      return true;
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, limit);
}

/**
 * Atomic conditional transition:
 *   UPDATE tickets
 *   SET payment_status = 'PAID', paid_at = NOW(), settled_amount = $2, settled_currency = $3
 *   WHERE id = $1 AND payment_status = 'UNPAID'
 *   RETURNING *
 */
export async function atomicSettleTicketPayment(params: {
  ticketId: string;
  settledAmount: number;
  settledCurrency: LedgerCurrency;
  allowFromExpiredOverride?: boolean;
}): Promise<TicketRecord | null> {
  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      if (!params.allowFromExpiredOverride) {
        const rpcRes = await supabaseFetch(cfg, '/rest/v1/rpc/settle_ticket_payment', {
          method: 'POST',
          body: JSON.stringify({
            p_ticket_id: params.ticketId,
            p_settled_amount: params.settledAmount,
            p_settled_currency: params.settledCurrency,
          }),
        });
        if (rpcRes.ok) {
          const rows = (await rpcRes.json()) as Array<Record<string, unknown>>;
          lastResolvedBackend = 'supabase_sql';
          if (rows[0]) {
            const settled = mapDbRowToTicket(rows[0]);
            memoryTickets.set(settled.id, settled);
            return settled;
          }
          return null;
        }
      }

      const statusFilter = params.allowFromExpiredOverride
        ? 'payment_status=in.(UNPAID,EXPIRED)'
        : 'payment_status=eq.UNPAID';
      const nowIso = new Date().toISOString();
      const patchRes = await supabaseFetch(
        cfg,
        `/rest/v1/tickets?id=eq.${encodeURIComponent(params.ticketId)}&${statusFilter}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({
            payment_status: 'PAID',
            paid_at: nowIso,
            settled_amount: params.settledAmount,
            settled_currency: params.settledCurrency,
            updated_at: nowIso,
          }),
        }
      );
      if (patchRes.ok) {
        const rows = (await patchRes.json()) as Array<Record<string, unknown>>;
        lastResolvedBackend = 'supabase_sql';
        if (rows[0]) {
          const settled = mapDbRowToTicket(rows[0]);
          memoryTickets.set(settled.id, settled);
          return settled;
        }
        return null;
      }
    } catch {
      // Fallback to memory atomic transition
    }
  }

  const existing = memoryTickets.get(params.ticketId);
  if (!existing) return null;
  const eligible = params.allowFromExpiredOverride
    ? existing.paymentStatus === 'UNPAID' || existing.paymentStatus === 'EXPIRED'
    : existing.paymentStatus === 'UNPAID';
  if (!eligible) {
    return null;
  }

  const nowIso = new Date().toISOString();
  const updated: TicketRecord = {
    ...existing,
    paymentStatus: 'PAID',
    paidAt: nowIso,
    settledAmount: params.settledAmount,
    settledCurrency: params.settledCurrency,
    updatedAt: nowIso,
  };
  memoryTickets.set(updated.id, updated);
  return updated;
}

export async function updateTicketKhqrAndStatus(params: {
  ticketId: string;
  khqrString: string;
  khqrMd5: string;
  khqrExpiresAt: string;
  paymentStatus: 'UNPAID';
}): Promise<TicketRecord | null> {
  const nowIso = new Date().toISOString();
  const cfg = getSupabaseConfig();

  if (cfg) {
    try {
      const res = await supabaseFetch(
        cfg,
        `/rest/v1/tickets?id=eq.${encodeURIComponent(params.ticketId)}&payment_status=in.(UNPAID,EXPIRED)`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({
            khqr_string: params.khqrString,
            khqr_md5: params.khqrMd5,
            khqr_expires_at: params.khqrExpiresAt,
            payment_status: params.paymentStatus,
            updated_at: nowIso,
          }),
        }
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        lastResolvedBackend = 'supabase_sql';
        if (rows[0]) {
          const updated = mapDbRowToTicket(rows[0]);
          memoryTickets.set(updated.id, updated);
          if (updated.khqrMd5) memoryMd5Index.set(updated.khqrMd5, updated.id);
          return updated;
        }
        return null;
      }
    } catch {
      // Fallback to memory
    }
  }

  const existing = memoryTickets.get(params.ticketId);
  if (!existing || (existing.paymentStatus !== 'UNPAID' && existing.paymentStatus !== 'EXPIRED')) {
    return null;
  }
  if (existing.khqrMd5) {
    memoryMd5Index.delete(existing.khqrMd5);
  }
  const updated: TicketRecord = {
    ...existing,
    khqrString: params.khqrString,
    khqrMd5: params.khqrMd5,
    khqrExpiresAt: params.khqrExpiresAt,
    paymentStatus: params.paymentStatus,
    updatedAt: nowIso,
  };
  memoryTickets.set(updated.id, updated);
  memoryMd5Index.set(params.khqrMd5, updated.id);
  return updated;
}

export async function markTicketExpiredIfUnpaid(ticketId: string): Promise<TicketRecord | null> {
  const nowIso = new Date().toISOString();
  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const res = await supabaseFetch(
        cfg,
        `/rest/v1/tickets?id=eq.${encodeURIComponent(ticketId)}&payment_status=eq.UNPAID`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({
            payment_status: 'EXPIRED',
            updated_at: nowIso,
          }),
        }
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        lastResolvedBackend = 'supabase_sql';
        if (rows[0]) {
          const updated = mapDbRowToTicket(rows[0]);
          memoryTickets.set(updated.id, updated);
          return updated;
        }
      }
    } catch {
      // Fallback to memory
    }
  }

  const existing = memoryTickets.get(ticketId);
  if (!existing || existing.paymentStatus !== 'UNPAID') return existing ?? null;
  const updated: TicketRecord = {
    ...existing,
    paymentStatus: 'EXPIRED',
    updatedAt: nowIso,
  };
  memoryTickets.set(updated.id, updated);
  return updated;
}

export async function updateTicketWinEvaluation(params: {
  ticketId: string;
  winStatus: TicketWinStatus;
  payoutAmountKhr: number;
  payoutAmountUsd: number;
  winnerNotifiedAt?: string | null;
}): Promise<TicketRecord | null> {
  const nowIso = new Date().toISOString();
  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const body: Record<string, unknown> = {
        win_status: params.winStatus,
        payout_amount_khr: params.payoutAmountKhr,
        payout_amount_usd: params.payoutAmountUsd,
        updated_at: nowIso,
      };
      if (params.winnerNotifiedAt !== undefined) {
        body.winner_notified_at = params.winnerNotifiedAt;
      }

      const res = await supabaseFetch(
        cfg,
        `/rest/v1/tickets?id=eq.${encodeURIComponent(params.ticketId)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(body),
        }
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        lastResolvedBackend = 'supabase_sql';
        if (rows[0]) {
          const updated = mapDbRowToTicket(rows[0]);
          memoryTickets.set(updated.id, updated);
          return updated;
        }
      }
    } catch {
      // Fallback to memory
    }
  }

  const existing = memoryTickets.get(params.ticketId);
  if (!existing) return null;
  const updated: TicketRecord = {
    ...existing,
    winStatus: params.winStatus,
    payoutAmountKhr: params.payoutAmountKhr,
    payoutAmountUsd: params.payoutAmountUsd,
    winnerNotifiedAt:
      params.winnerNotifiedAt !== undefined ? params.winnerNotifiedAt : existing.winnerNotifiedAt,
    updatedAt: nowIso,
  };
  memoryTickets.set(updated.id, updated);
  return updated;
}
