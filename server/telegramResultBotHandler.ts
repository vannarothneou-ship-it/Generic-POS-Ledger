import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  ALL_SESSIONS,
  getSessionPosts,
  isEveningTemplateSession,
  isKhmerSession,
  SESSION_CONFIGS,
  type SessionId,
  type WindowReferenceRecord,
} from '../src/types/pos.ts';
import { getPhnomPenhClock, LIVE_WINDOWS } from '../src/utils/drawSchedule.ts';
import {
  buildTelegramFullResultText,
  DEFAULT_KH_CAPTION_TEMPLATE,
  DEFAULT_TELEGRAM_CHANNEL,
  DEFAULT_VN_CAPTION_TEMPLATE,
  extractOrderedLoNumbers,
  formatTelegramCaption,
  type TelegramBotConfigRecord,
  type TelegramDrawPostStatus,
  type TelegramImageLayout,
  type TelegramPostedDrawRecord,
} from '../src/utils/telegramCaption.ts';
import type { OfficialResultsApiResponse } from '../src/utils/officialResultsParser.ts';
import {
  getOfficialResults,
  isSessionRecordComplete,
  todayPhnomPenh,
  type GetResultsOptions,
} from './officialResultsService.ts';
import { renderServerResultSlipPng } from './serverSlipPngRenderer.ts';

// ── Operational Constants ────────────────────────────────────────────────────
export const LOOKBACK_MINUTES = 20; // Gate 2: skip_late if > 20 min past window end
export const MAX_POSTS_PER_RUN = 2; // Gate 2: never post more than 2 sessions per cron tick
export const PARTIAL_ALERT_AFTER_MINUTES = 15; // Gate 3: owner alert only after 15 min partial
export const DEFAULT_STABILITY_MS = 10_000; // ASAP posting (~10–25s with 15s CF ticks) while verifying 2 identical polls
export const HEARTBEAT_GAP_MS = 10 * 60_000; // Alert owner if > 10 min gap during 08:00–21:30 UTC+7
export const HEARTBEAT_ALERT_COOLDOWN_MS = 30 * 60_000;
export const HEARTBEAT_START_MINUTES = 8 * 60; // 08:00 Phnom Penh
export const HEARTBEAT_END_MINUTES = 21 * 60 + 30; // 21:30 Phnom Penh
export const STALE_CLAIM_MS = 2 * 60_000;
export const MAX_SEND_ATTEMPTS = 4;

const MAX_BODY_BYTES = 4_500_000;
const MAX_IMAGE_DECODED_BYTES = 3_000_000; // 3 MB cap on decoded PNG/JPEG
const MAX_PHOTO_CAPTION_CHARS = 1024;
const MAX_TEXT_CAPTION_CHARS = 4000;
const MAX_TEMPLATE_CHARS = 900;
const CHANNEL_ID_REGEX = /^(@[A-Za-z0-9_]{5,64}|-100\d{5,20})$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

// ── Rate Limiting (matches aiSummaryHandler pattern) ─────────────────────────
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_CRON_MAX = 30;
const RATE_LIMIT_ADMIN_MAX = 30;
const RATE_LIMIT_AUTO_TICK_MAX = 60;
const MAX_RATE_BUCKETS = 1_000;

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();
const terminalAutoPostCache = new Map<string, number>();
const TERMINAL_CACHE_TTL_MS = 10 * 60_000;
const STORAGE_STATE_BUCKET = 'telegram-bot-state';
const STORAGE_FALLBACK_TTL_MS = 60_000;
const ensuredStorageBuckets = new Set<string>();
const sqlConfigFallbackUntil = new Map<string, number>();
const sqlDrawsFallbackUntil = new Map<string, number>();

export function clearTelegramBotRateLimits(): void {
  rateBuckets.clear();
  terminalAutoPostCache.clear();
  ensuredStorageBuckets.clear();
  sqlConfigFallbackUntil.clear();
  sqlDrawsFallbackUntil.clear();
}

function getClientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  const raw = Array.isArray(fwd) ? fwd[0] : fwd;
  if (raw && raw.trim()) {
    return raw.split(',')[0]?.trim() || 'unknown';
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  nowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const existing = rateBuckets.get(bucketKey);
  if (!existing || existing.resetAt <= nowMs) {
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      const oldest = rateBuckets.keys().next().value;
      if (oldest !== undefined) rateBuckets.delete(oldest);
    }
    rateBuckets.set(bucketKey, { count: 1, resetAt: nowMs + RATE_LIMIT_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)),
    };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

// ── Helpers & Secret Hygiene ─────────────────────────────────────────────────
function sendJson(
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

function scrubSecrets(message: string, botToken?: string): string {
  let clean = message;
  if (botToken && botToken.length > 4) {
    clean = clean.split(botToken).join('[REDACTED]');
  }
  return clean.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[REDACTED]').slice(0, 300);
}

/** Constant-time equality via SHA-256 digests so length differences never leak timing. */
export function constantTimeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb);
}

async function readJsonBody(
  req: IncomingMessage & { body?: unknown },
  maxBytes = MAX_BODY_BYTES
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const preParsed = req.body;
  if (preParsed !== undefined) {
    if (typeof preParsed === 'string') {
      if (Buffer.byteLength(preParsed, 'utf8') > maxBytes) {
        return { ok: false, status: 413, error: 'Request payload too large.' };
      }
      if (!preParsed.trim()) return { ok: true, data: {} };
      try {
        const parsed = JSON.parse(preParsed) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return { ok: false, status: 400, error: 'Expected a JSON object body.' };
        }
        return { ok: true, data: parsed as Record<string, unknown> };
      } catch {
        return { ok: false, status: 400, error: 'Malformed JSON body.' };
      }
    }
    if (preParsed && typeof preParsed === 'object' && !Buffer.isBuffer(preParsed) && !Array.isArray(preParsed)) {
      const serialized = JSON.stringify(preParsed);
      if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
        return { ok: false, status: 413, error: 'Request payload too large.' };
      }
      return { ok: true, data: preParsed as Record<string, unknown> };
    }
    return { ok: false, status: 400, error: 'Expected a JSON object body.' };
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      return { ok: false, status: 413, error: 'Request payload too large.' };
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return { ok: true, data: {} };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'Expected a JSON object body.' };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400, error: 'Malformed JSON body.' };
  }
}

function getHeaderSingle(req: IncomingMessage, name: string): string {
  const val = req.headers[name.toLowerCase()];
  if (Array.isArray(val)) return (val[0] ?? '').trim();
  return typeof val === 'string' ? val.trim() : '';
}

function isValidPngOrJpeg(buf: Buffer): boolean {
  if (buf.length < 8) return false;
  const isPng =
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return isPng || isJpeg;
}

/** Deterministic SHA-256 digest of a session's canonical result payload for stability checks. */
export function computeResultPayloadHash(
  record: WindowReferenceRecord,
  session: SessionId
): string {
  const postKeys =
    session === 'PM_1630'
      ? (['A', 'B', 'C', 'D', 'F', 'I', 'N', 'K', 'P', 'O', 'Z'] as const)
      : getSessionPosts(session);

  const canonicalPosts = postKeys.map((p) => {
    const c = record.posts?.[p];
    if (p === 'A' && isEveningTemplateSession(session)) {
      return [p, c?.twoDigits ?? [], c?.threeDigits ?? []];
    }
    return [p, c?.twoDigit ?? '', c?.threeDigit ?? ''];
  });

  const canonicalLo = extractOrderedLoNumbers(record, session);
  const canonicalPrimary = record.regions?.S1?.tiers?.primary?.[0] ?? '';

  const stationEntries =
    session === 'PM_1630' && record.regions
      ? Object.entries(record.regions)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([rid, col]) => [rid, col?.tiers ?? {}])
      : [];

  return createHash('sha256')
    .update(
      JSON.stringify({
        session,
        posts: canonicalPosts,
        primary: canonicalPrimary,
        lo: canonicalLo,
        stations: stationEntries,
      }),
      'utf8'
    )
    .digest('hex');
}

// ── Strict Service-Role Supabase Storage (NEVER falls back to anon!) ─────────
interface SupabaseServiceConfig {
  url: string;
  serviceRoleKey: string;
}

function getSupabaseServiceConfig(env: NodeJS.ProcessEnv): SupabaseServiceConfig | null {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceRoleKey) return null;
  return { url, serviceRoleKey };
}

class StorageUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

function isMissingSchemaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /updated_at|admin_user_ids|42703|42P01|PGRST205|PGRST204|does not exist|Could not find the table|relation/i.test(
    msg
  );
}

function sbAuthHeaders(sb: SupabaseServiceConfig): Record<string, string> {
  const isOpaqueSecretKey = sb.serviceRoleKey.startsWith('sb_secret_');
  return {
    apikey: sb.serviceRoleKey,
    ...(isOpaqueSecretKey ? {} : { Authorization: `Bearer ${sb.serviceRoleKey}` }),
  };
}

function safeStorageSegment(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, '_');
  return cleaned || 'default';
}

function encodeStorageObjectPath(objectPath: string): string {
  return objectPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function drawFolderPrefix(drawDate: string, channelId: string): string {
  return `draws/${safeStorageSegment(drawDate)}/${safeStorageSegment(channelId)}`;
}

function drawObjectPath(drawDate: string, channelId: string, sessionId: string): string {
  return `${drawFolderPrefix(drawDate, channelId)}/${safeStorageSegment(sessionId)}.json`;
}

function claimLockPath(
  drawDate: string,
  channelId: string,
  sessionId: string,
  attempt: number
): string {
  return `locks/${safeStorageSegment(drawDate)}/${safeStorageSegment(channelId)}/${safeStorageSegment(sessionId)}_claim_${attempt}.lock`;
}

function isStorageNotFound(status: number, bodyText: string): boolean {
  return (
    status === 404 ||
    (status === 400 && /not[_\s-]?found|404|bucket not found|object not found/i.test(bodyText))
  );
}

function isStorageAlreadyExists(status: number, bodyText: string): boolean {
  return (
    status === 409 ||
    (status === 400 && /duplicate|already exists|409/i.test(bodyText))
  );
}

async function ensureStorageBucketStrict(
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch
): Promise<void> {
  const cacheKey = `${sb.url}::${STORAGE_STATE_BUCKET}`;
  if (ensuredStorageBuckets.has(cacheKey)) return;

  let resp: Response;
  try {
    resp = await fetchImpl(`${sb.url}/storage/v1/bucket/${STORAGE_STATE_BUCKET}`, {
      method: 'GET',
      headers: sbAuthHeaders(sb),
      signal: AbortSignal.timeout(5_000),
    });
  } catch (err) {
    throw new StorageUnavailableError(
      `Supabase Storage check failed: ${err instanceof Error ? err.message : 'network error'}`
    );
  }

  if (resp.ok) {
    ensuredStorageBuckets.add(cacheKey);
    return;
  }

  const checkText = await resp.text().catch(() => '');
  if (!isStorageNotFound(resp.status, checkText)) {
    throw new StorageUnavailableError(
      `Supabase Storage bucket HTTP ${resp.status}: ${checkText.slice(0, 160)}`
    );
  }

  let createResp: Response;
  try {
    createResp = await fetchImpl(`${sb.url}/storage/v1/bucket`, {
      method: 'POST',
      headers: {
        ...sbAuthHeaders(sb),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: STORAGE_STATE_BUCKET,
        name: STORAGE_STATE_BUCKET,
        public: false,
      }),
      signal: AbortSignal.timeout(5_000),
    });
  } catch (err) {
    throw new StorageUnavailableError(
      `Supabase Storage bucket create failed: ${err instanceof Error ? err.message : 'network error'}`
    );
  }

  if (createResp.ok) {
    ensuredStorageBuckets.add(cacheKey);
    return;
  }

  const createText = await createResp.text().catch(() => '');
  if (isStorageAlreadyExists(createResp.status, createText)) {
    ensuredStorageBuckets.add(cacheKey);
    return;
  }

  throw new StorageUnavailableError(
    `Supabase Storage bucket create HTTP ${createResp.status}: ${createText.slice(0, 160)}`
  );
}

async function storageReadJson<T>(
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch,
  objectPath: string
): Promise<T | null> {
  await ensureStorageBucketStrict(sb, fetchImpl);
  let resp: Response;
  try {
    resp = await fetchImpl(
      `${sb.url}/storage/v1/object/${STORAGE_STATE_BUCKET}/${encodeStorageObjectPath(objectPath)}`,
      {
        method: 'GET',
        headers: {
          ...sbAuthHeaders(sb),
          'Cache-Control': 'no-store',
        },
        signal: AbortSignal.timeout(5_000),
      }
    );
  } catch (err) {
    throw new StorageUnavailableError(
      `Supabase Storage read failed: ${err instanceof Error ? err.message : 'network error'}`
    );
  }

  if (resp.ok) {
    const text = await resp.text();
    if (!text.trim()) return null;
    try {
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  }

  const errText = await resp.text().catch(() => '');
  if (isStorageNotFound(resp.status, errText)) {
    return null;
  }

  throw new StorageUnavailableError(
    `Supabase Storage read HTTP ${resp.status}: ${errText.slice(0, 160)}`
  );
}

async function storageWriteJson(
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch,
  objectPath: string,
  payload: unknown,
  upsert: boolean
): Promise<boolean> {
  await ensureStorageBucketStrict(sb, fetchImpl);
  let resp: Response;
  try {
    resp = await fetchImpl(
      `${sb.url}/storage/v1/object/${STORAGE_STATE_BUCKET}/${encodeStorageObjectPath(objectPath)}`,
      {
        method: 'POST',
        headers: {
          ...sbAuthHeaders(sb),
          'Content-Type': 'application/json',
          'x-upsert': upsert ? 'true' : 'false',
          'cache-control': '0',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5_000),
      }
    );
  } catch (err) {
    throw new StorageUnavailableError(
      `Supabase Storage write failed: ${err instanceof Error ? err.message : 'network error'}`
    );
  }

  if (resp.ok) {
    return true;
  }

  const errText = await resp.text().catch(() => '');
  if (!upsert && isStorageAlreadyExists(resp.status, errText)) {
    return false;
  }

  throw new StorageUnavailableError(
    `Supabase Storage write HTTP ${resp.status}: ${errText.slice(0, 160)}`
  );
}

async function storageListJsonFiles(
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch,
  prefix: string
): Promise<string[]> {
  await ensureStorageBucketStrict(sb, fetchImpl);
  let resp: Response;
  try {
    resp = await fetchImpl(`${sb.url}/storage/v1/object/list/${STORAGE_STATE_BUCKET}`, {
      method: 'POST',
      headers: {
        ...sbAuthHeaders(sb),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prefix, limit: 100, offset: 0 }),
      signal: AbortSignal.timeout(5_000),
    });
  } catch (err) {
    throw new StorageUnavailableError(
      `Supabase Storage list failed: ${err instanceof Error ? err.message : 'network error'}`
    );
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new StorageUnavailableError(
      `Supabase Storage list HTTP ${resp.status}: ${errText.slice(0, 160)}`
    );
  }

  const items = (await resp.json().catch(() => [])) as Array<{ name?: string }>;
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => (typeof item?.name === 'string' ? item.name : ''))
    .filter((name) => name.endsWith('.json'))
    .map((name) => `${prefix}/${name}`);
}

async function withSqlOrStorageFallback<T>(
  cache: Map<string, number>,
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch,
  sqlOp: () => Promise<T>,
  storageOp: () => Promise<T>
): Promise<T> {
  const nowMs = Date.now();
  const cachedUntil = cache.get(sb.url) ?? 0;
  if (cachedUntil > nowMs) {
    return storageOp();
  }
  try {
    return await sqlOp();
  } catch (sqlErr) {
    if (!isMissingSchemaError(sqlErr)) {
      throw sqlErr;
    }
    try {
      await ensureStorageBucketStrict(sb, fetchImpl);
      const result = await storageOp();
      cache.set(sb.url, nowMs + STORAGE_FALLBACK_TTL_MS);
      return result;
    } catch {
      // Both SQL schema and Storage API failed -> rethrow original SQL error (fail closed).
      throw sqlErr;
    }
  }
}

async function sbRequest<T>(
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch,
  pathAndQuery: string,
  init: {
    method?: string;
    body?: unknown;
    prefer?: string;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = sbAuthHeaders(sb);
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (init.prefer) {
    headers.Prefer = init.prefer;
  }

  let resp: Response;
  try {
    resp = await fetchImpl(`${sb.url}/rest/v1/${pathAndQuery}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(5_000),
    });
  } catch (err) {
    throw new StorageUnavailableError(
      `Supabase request failed: ${err instanceof Error ? err.message : 'network error'}`
    );
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new StorageUnavailableError(
      `Supabase HTTP ${resp.status}: ${errText.slice(0, 160)}`
    );
  }

  if (resp.status === 204) {
    return undefined as T;
  }
  const text = await resp.text();
  if (!text.trim()) return undefined as T;
  return JSON.parse(text) as T;
}

function defaultBotConfig(env: NodeJS.ProcessEnv): TelegramBotConfigRecord {
  const fallbackChannel = env.TELEGRAM_CHANNEL_ID?.trim() || DEFAULT_TELEGRAM_CHANNEL;
  return {
    id: 'default',
    channel_id: fallbackChannel,
    enabled: true,
    image_layout: '4up',
    vn_caption_template: DEFAULT_VN_CAPTION_TEMPLATE,
    kh_caption_template: DEFAULT_KH_CAPTION_TEMPLATE,
    last_cron_at: null,
    last_heartbeat_alert_at: null,
    admin_user_ids: [],
  };
}

function normalizeBotConfig(
  row: Partial<TelegramBotConfigRecord> | null | undefined,
  env: NodeJS.ProcessEnv
): TelegramBotConfigRecord {
  const fallbackChannel = env.TELEGRAM_CHANNEL_ID?.trim() || DEFAULT_TELEGRAM_CHANNEL;
  return {
    id: 'default',
    channel_id: row?.channel_id?.trim() || fallbackChannel,
    enabled: row?.enabled ?? true,
    image_layout: row?.image_layout === 'single' ? 'single' : '4up',
    vn_caption_template: row?.vn_caption_template || DEFAULT_VN_CAPTION_TEMPLATE,
    kh_caption_template: row?.kh_caption_template || DEFAULT_KH_CAPTION_TEMPLATE,
    updated_at: row?.updated_at,
    last_cron_at: row?.last_cron_at ?? null,
    last_heartbeat_alert_at: row?.last_heartbeat_alert_at ?? null,
    admin_user_ids: Array.isArray(row?.admin_user_ids)
      ? row.admin_user_ids.map((id) => String(id).trim().toLowerCase()).filter(Boolean)
      : [],
  };
}

async function fetchBotConfigStrict(
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch,
  env: NodeJS.ProcessEnv
): Promise<TelegramBotConfigRecord> {
  return withSqlOrStorageFallback(
    sqlConfigFallbackUntil,
    sb,
    fetchImpl,
    async () => {
      const rows = await sbRequest<TelegramBotConfigRecord[]>(
        sb,
        fetchImpl,
        'telegram_bot_config?id=eq.default&limit=1'
      );
      const row = Array.isArray(rows) ? rows[0] : undefined;
      return normalizeBotConfig(row, env);
    },
    async () => {
      const stored = await storageReadJson<Partial<TelegramBotConfigRecord>>(
        sb,
        fetchImpl,
        'config.json'
      );
      return normalizeBotConfig(stored, env);
    }
  );
}

async function patchBotConfigStrict(
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch,
  patch: Record<string, unknown>
): Promise<void> {
  return withSqlOrStorageFallback(
    sqlConfigFallbackUntil,
    sb,
    fetchImpl,
    async () => {
      const updated = await sbRequest<TelegramBotConfigRecord[]>(
        sb,
        fetchImpl,
        'telegram_bot_config?id=eq.default',
        {
          method: 'PATCH',
          body: patch,
          prefer: 'return=representation',
        }
      );
      if (Array.isArray(updated) && updated.length === 0) {
        await sbRequest<unknown>(sb, fetchImpl, 'telegram_bot_config?on_conflict=id', {
          method: 'POST',
          body: { id: 'default', ...patch },
          prefer: 'resolution=merge-duplicates,return=minimal',
        });
      }
    },
    async () => {
      const existing = await storageReadJson<Record<string, unknown>>(
        sb,
        fetchImpl,
        'config.json'
      );
      await storageWriteJson(
        sb,
        fetchImpl,
        'config.json',
        { id: 'default', ...(existing ?? {}), ...patch },
        true
      );
    }
  );
}

async function claimFirstAdminStrict(
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch,
  userId: string,
  nowIso: string
): Promise<boolean> {
  return withSqlOrStorageFallback(
    sqlConfigFallbackUntil,
    sb,
    fetchImpl,
    async () => {
      const claimed = await sbRequest<TelegramBotConfigRecord[]>(
        sb,
        fetchImpl,
        'telegram_bot_config?id=eq.default&admin_user_ids=eq.%7B%7D',
        {
          method: 'PATCH',
          body: {
            admin_user_ids: [userId],
            updated_at: nowIso,
          },
          prefer: 'return=representation',
        }
      );
      return Array.isArray(claimed) && claimed.length > 0;
    },
    async () => {
      const existing = await storageReadJson<Partial<TelegramBotConfigRecord>>(
        sb,
        fetchImpl,
        'config.json'
      );
      if (Array.isArray(existing?.admin_user_ids) && existing.admin_user_ids.length > 0) {
        return false;
      }
      const wonLock = await storageWriteJson(
        sb,
        fetchImpl,
        'admin-claim.lock',
        { userId, claimedAt: nowIso },
        false
      );
      if (!wonLock) {
        return false;
      }
      await storageWriteJson(
        sb,
        fetchImpl,
        'config.json',
        { id: 'default', ...(existing ?? {}), admin_user_ids: [userId], updated_at: nowIso },
        true
      );
      return true;
    }
  );
}

function sortDrawsDesc(rows: TelegramPostedDrawRecord[]): TelegramPostedDrawRecord[] {
  return [...rows].sort((a, b) => {
    const ta = Date.parse(a.updated_at || a.posted_at || '') || 0;
    const tb = Date.parse(b.updated_at || b.posted_at || '') || 0;
    return tb - ta;
  });
}

async function storageRecordRecentDraw(
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch,
  record: TelegramPostedDrawRecord
): Promise<void> {
  const existing = (await storageReadJson<TelegramPostedDrawRecord[]>(sb, fetchImpl, 'recent.json')) ?? [];
  const key = `${record.draw_date}|${record.session_id}|${record.channel_id}`;
  const filtered = Array.isArray(existing)
    ? existing.filter((r) => `${r.draw_date}|${r.session_id}|${r.channel_id}` !== key)
    : [];
  const next = sortDrawsDesc([record, ...filtered]).slice(0, 40);
  await storageWriteJson(sb, fetchImpl, 'recent.json', next, true);
}

async function fetchDrawsForDateStrict(
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch,
  drawDate: string,
  channelId: string
): Promise<TelegramPostedDrawRecord[]> {
  return withSqlOrStorageFallback(
    sqlDrawsFallbackUntil,
    sb,
    fetchImpl,
    async () => {
      const qs = new URLSearchParams({
        draw_date: `eq.${drawDate}`,
        channel_id: `eq.${channelId}`,
      });
      const rows = await sbRequest<TelegramPostedDrawRecord[]>(
        sb,
        fetchImpl,
        `telegram_posted_draws?${qs.toString()}`
      );
      return Array.isArray(rows) ? rows : [];
    },
    async () => {
      const paths = await storageListJsonFiles(
        sb,
        fetchImpl,
        drawFolderPrefix(drawDate, channelId)
      );
      if (paths.length === 0) return [];
      const loaded = await Promise.all(
        paths.map((p) => storageReadJson<TelegramPostedDrawRecord>(sb, fetchImpl, p))
      );
      return loaded.filter(
        (r): r is TelegramPostedDrawRecord =>
          Boolean(r && r.draw_date === drawDate && r.channel_id === channelId)
      );
    }
  );
}

async function fetchRecentDrawsStrict(
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch
): Promise<TelegramPostedDrawRecord[]> {
  return withSqlOrStorageFallback(
    sqlDrawsFallbackUntil,
    sb,
    fetchImpl,
    async () => {
      const rows = await sbRequest<TelegramPostedDrawRecord[]>(
        sb,
        fetchImpl,
        'telegram_posted_draws?order=updated_at.desc.nullslast,posted_at.desc.nullslast&limit=40'
      );
      return Array.isArray(rows) ? rows : [];
    },
    async () => {
      const rows = await storageReadJson<TelegramPostedDrawRecord[]>(sb, fetchImpl, 'recent.json');
      return Array.isArray(rows) ? sortDrawsDesc(rows).slice(0, 40) : [];
    }
  );
}

/**
 * Atomic INSERT ... ON CONFLICT (draw_date, session_id, channel_id) DO NOTHING RETURNING *.
 * Returns the inserted row if we won the insert, or null if a row already existed.
 */
async function insertDrawIfAbsentStrict(
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch,
  row: Record<string, unknown>
): Promise<TelegramPostedDrawRecord | null> {
  return withSqlOrStorageFallback(
    sqlDrawsFallbackUntil,
    sb,
    fetchImpl,
    async () => {
      const rows = await sbRequest<TelegramPostedDrawRecord[]>(
        sb,
        fetchImpl,
        'telegram_posted_draws?on_conflict=draw_date,session_id,channel_id',
        {
          method: 'POST',
          body: row,
          prefer: 'resolution=ignore-duplicates,return=representation',
        }
      );
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    },
    async () => {
      const drawDate = String(row.draw_date ?? '');
      const sessionId = String(row.session_id ?? '');
      const channelId = String(row.channel_id ?? '');
      if (!drawDate || !sessionId || !channelId) return null;
      const record: TelegramPostedDrawRecord = {
        id: `${drawDate}_${sessionId}_${safeStorageSegment(channelId)}`,
        draw_date: drawDate,
        session_id: sessionId as SessionId,
        channel_id: channelId,
        status: (row.status as TelegramDrawPostStatus) || 'observing',
        attempts: typeof row.attempts === 'number' ? row.attempts : 0,
        payload_hash: typeof row.payload_hash === 'string' ? row.payload_hash : null,
        result_detected_at:
          typeof row.result_detected_at === 'string' ? row.result_detected_at : null,
        telegram_message_id:
          typeof row.telegram_message_id === 'string' ? row.telegram_message_id : null,
        caption_used: typeof row.caption_used === 'string' ? row.caption_used : null,
        posted_at: typeof row.posted_at === 'string' ? row.posted_at : null,
        latency_ms: typeof row.latency_ms === 'number' ? row.latency_ms : null,
        last_error: typeof row.last_error === 'string' ? row.last_error : null,
        next_retry_at: typeof row.next_retry_at === 'string' ? row.next_retry_at : null,
        partial_alerted_at:
          typeof row.partial_alerted_at === 'string' ? row.partial_alerted_at : null,
        updated_at: typeof row.updated_at === 'string' ? row.updated_at : new Date().toISOString(),
      };
      const created = await storageWriteJson(
        sb,
        fetchImpl,
        drawObjectPath(drawDate, channelId, sessionId),
        record,
        false
      );
      if (!created) return null;
      await storageRecordRecentDraw(sb, fetchImpl, record).catch(() => undefined);
      return record;
    }
  );
}

/**
 * Atomic compare-and-swap UPDATE ... WHERE <filters> RETURNING *.
 * Returns the updated row ONLY if the row still matched the expected status/guard.
 */
async function conditionalPatchDrawStrict(
  sb: SupabaseServiceConfig,
  fetchImpl: typeof fetch,
  filters: Record<string, string>,
  patch: Record<string, unknown>
): Promise<TelegramPostedDrawRecord | null> {
  return withSqlOrStorageFallback(
    sqlDrawsFallbackUntil,
    sb,
    fetchImpl,
    async () => {
      const qs = new URLSearchParams(filters);
      const rows = await sbRequest<TelegramPostedDrawRecord[]>(
        sb,
        fetchImpl,
        `telegram_posted_draws?${qs.toString()}`,
        {
          method: 'PATCH',
          body: patch,
          prefer: 'return=representation',
        }
      );
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    },
    async () => {
      const stripEq = (val: string | undefined) => (val?.startsWith('eq.') ? val.slice(3) : val ?? '');
      const drawDate = stripEq(filters.draw_date);
      const sessionId = stripEq(filters.session_id);
      const channelId = stripEq(filters.channel_id);
      if (!drawDate || !sessionId || !channelId) return null;

      const objPath = drawObjectPath(drawDate, channelId, sessionId);
      const current = await storageReadJson<TelegramPostedDrawRecord>(sb, fetchImpl, objPath);
      if (!current) return null;

      // Verify every equality filter condition against current record
      for (const [field, rawExpr] of Object.entries(filters)) {
        const expected = stripEq(rawExpr);
        const actual = (current as unknown as Record<string, unknown>)[field];
        if (String(actual ?? '') !== expected) {
          return null;
        }
      }

      // Atomic Postgres-backed lock via Storage unique (bucket_id, name) when acquiring a send claim
      const isClaimAcquisition =
        patch.status === 'claiming' ||
        (filters.status === 'eq.claiming' && typeof patch.attempts === 'number');
      if (isClaimAcquisition) {
        const attemptNum =
          typeof patch.attempts === 'number' ? patch.attempts : (current.attempts ?? 0) + 1;
        const wonLock = await storageWriteJson(
          sb,
          fetchImpl,
          claimLockPath(drawDate, channelId, sessionId, attemptNum),
          {
            attempt: attemptNum,
            claimedAt: typeof patch.updated_at === 'string' ? patch.updated_at : new Date().toISOString(),
          },
          false
        );
        if (!wonLock) {
          return null;
        }
      }

      const updated: TelegramPostedDrawRecord = {
        ...current,
        ...(patch as Partial<TelegramPostedDrawRecord>),
      };
      await storageWriteJson(sb, fetchImpl, objPath, updated, true);
      await storageRecordRecentDraw(sb, fetchImpl, updated).catch(() => undefined);
      return updated;
    }
  );
}

// ── Admin JWT Verification (Gate 1: Supabase JWT + Allow-List / One-Time Claim) ─
function getAdminAllowList(env: NodeJS.ProcessEnv): Set<string> {
  const raw = env.TELEGRAM_ADMIN_USER_IDS?.trim() || '';
  if (!raw) return new Set();
  return new Set(
    raw
      .split(/[\s,]+/)
      .map((id) => id.trim().toLowerCase())
      .filter(Boolean)
  );
}

function getServerEnvChecklist(env: NodeJS.ProcessEnv) {
  return {
    telegramBotToken: Boolean(env.TELEGRAM_BOT_TOKEN?.trim()),
    supabaseServiceRoleKey: Boolean(getSupabaseServiceConfig(env)),
    telegramAdminUserIds: getAdminAllowList(env).size > 0,
    telegramCronSecret: Boolean(env.TELEGRAM_CRON_SECRET?.trim()),
    telegramOwnerChatId: Boolean(env.TELEGRAM_OWNER_CHAT_ID?.trim()),
  };
}

type VerifiedUserResult =
  | { ok: true; userId: string; email: string | null }
  | { ok: false; status: number; error: string };

async function verifySupabaseUser(
  req: IncomingMessage,
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch
): Promise<VerifiedUserResult> {
  const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (
    env.SUPABASE_SERVICE_ROLE_KEY ||
    env.SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!supabaseUrl || !apiKey) {
    return { ok: false, status: 503, error: 'Supabase auth verification is not configured.' };
  }

  const authHeader = getHeaderSingle(req, 'authorization');
  if (!authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Missing Authorization Bearer token.' };
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length > 4096) {
    return { ok: false, status: 401, error: 'Invalid Bearer token.' };
  }

  try {
    const resp = await fetchImpl(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: apiKey,
      },
      signal: AbortSignal.timeout(4_000),
    });
    if (!resp.ok) {
      return { ok: false, status: 401, error: 'Invalid or expired Supabase session.' };
    }
    const user = (await resp.json().catch(() => null)) as { id?: string; email?: string } | null;
    const userId = typeof user?.id === 'string' ? user.id.trim().toLowerCase() : '';
    const email = typeof user?.email === 'string' && user.email.trim() ? user.email.trim().toLowerCase() : null;
    if (!userId) {
      return { ok: false, status: 401, error: 'Unable to resolve user identity.' };
    }
    return { ok: true, userId, email };
  } catch {
    return { ok: false, status: 503, error: 'Auth verification service unavailable.' };
  }
}

type AdminAuthResult =
  | { ok: true; userId: string; email: string | null }
  | {
      ok: false;
      status: number;
      error: string;
      needsAdminClaim?: boolean;
      currentUserId?: string;
      currentUserEmail?: string | null;
    };

async function verifyAdminJwt(
  req: IncomingMessage,
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch
): Promise<AdminAuthResult> {
  // Always verify Supabase JWT first so unauthenticated callers always receive 401.
  const verified = await verifySupabaseUser(req, env, fetchImpl);
  if (!verified.ok) {
    return verified;
  }

  // 1. Server env allow-list takes highest precedence (accepts UUID or verified email).
  const envAllowList = getAdminAllowList(env);
  if (envAllowList.size > 0) {
    if (envAllowList.has(verified.userId) || (verified.email && envAllowList.has(verified.email))) {
      return { ok: true, userId: verified.userId, email: verified.email };
    }
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: your account is not in TELEGRAM_ADMIN_USER_IDS.',
      currentUserId: verified.userId,
      currentUserEmail: verified.email,
    };
  }

  // 2. Env var unset: check one-time DB-claimed admin_user_ids via service_role.
  const sb = getSupabaseServiceConfig(env);
  if (!sb) {
    return {
      ok: false,
      status: 503,
      error:
        'Server needs SUPABASE_SERVICE_ROLE_KEY and TELEGRAM_ADMIN_USER_IDS configured in environment variables.',
      currentUserId: verified.userId,
      currentUserEmail: verified.email,
    };
  }

  try {
    const cfg = await fetchBotConfigStrict(sb, fetchImpl, env);
    const dbAdmins = new Set((cfg.admin_user_ids ?? []).map((id) => id.toLowerCase()));
    if (dbAdmins.size === 0) {
      return {
        ok: false,
        status: 403,
        needsAdminClaim: true,
        currentUserId: verified.userId,
        currentUserEmail: verified.email,
        error:
          'No Telegram bot admin has been set yet. Claim admin access for this account or set TELEGRAM_ADMIN_USER_IDS on the server.',
      };
    }
    if (dbAdmins.has(verified.userId) || (verified.email && dbAdmins.has(verified.email))) {
      return { ok: true, userId: verified.userId, email: verified.email };
    }
    return {
      ok: false,
      status: 403,
      currentUserId: verified.userId,
      currentUserEmail: verified.email,
      error: 'Forbidden: admin access is already claimed by another account.',
    };
  } catch {
    return {
      ok: false,
      status: 503,
      currentUserId: verified.userId,
      currentUserEmail: verified.email,
      error: 'Unable to verify admin allow-list from database. Set TELEGRAM_ADMIN_USER_IDS on the server.',
    };
  }
}

// ── Telegram Bot API Calls (with 429 retry_after & 5xx classification) ───────
interface TelegramSendOutcome {
  ok: boolean;
  messageId: string | null;
  statusCode: number;
  retryable: boolean;
  retryAfterSec: number | null;
  error?: string;
}

function parseTelegramResponse(
  resp: Response,
  data: {
    ok?: boolean;
    description?: string;
    result?: { message_id?: number };
    parameters?: { retry_after?: number };
  },
  botToken: string
): TelegramSendOutcome {
  if (resp.ok && data.ok) {
    return {
      ok: true,
      messageId: data.result?.message_id != null ? String(data.result.message_id) : null,
      statusCode: resp.status,
      retryable: false,
      retryAfterSec: null,
    };
  }
  const headerRetryAfter = Number(resp.headers.get('retry-after') || '');
  const bodyRetryAfter = Number(data.parameters?.retry_after ?? '');
  const retryAfterSec =
    Number.isFinite(bodyRetryAfter) && bodyRetryAfter > 0
      ? Math.ceil(bodyRetryAfter)
      : Number.isFinite(headerRetryAfter) && headerRetryAfter > 0
        ? Math.ceil(headerRetryAfter)
        : null;
  const retryable = resp.status === 429 || resp.status >= 500;
  return {
    ok: false,
    messageId: null,
    statusCode: resp.status,
    retryable,
    retryAfterSec,
    error: scrubSecrets(data.description || `Telegram HTTP ${resp.status}`, botToken),
  };
}

async function sendTelegramPhoto(
  fetchImpl: typeof fetch,
  params: {
    botToken: string;
    channelId: string;
    imageBuffer: Buffer;
    filename: string;
    caption: string;
  }
): Promise<TelegramSendOutcome> {
  const form = new FormData();
  form.append('chat_id', params.channelId);
  form.append('caption', params.caption);
  const mime =
    params.imageBuffer[0] === 0xff && params.imageBuffer[1] === 0xd8 ? 'image/jpeg' : 'image/png';
  const blob = new Blob([new Uint8Array(params.imageBuffer)], { type: mime });
  form.append('photo', blob, params.filename);

  try {
    const resp = await fetchImpl(`https://api.telegram.org/bot${params.botToken}/sendPhoto`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(12_000),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number };
      parameters?: { retry_after?: number };
    };
    return parseTelegramResponse(resp, data, params.botToken);
  } catch (err) {
    return {
      ok: false,
      messageId: null,
      statusCode: 0,
      retryable: true,
      retryAfterSec: null,
      error: scrubSecrets(
        err instanceof Error ? err.message : 'Telegram network error',
        params.botToken
      ),
    };
  }
}

async function sendTelegramMessage(
  fetchImpl: typeof fetch,
  params: {
    botToken: string;
    channelId: string;
    text: string;
  }
): Promise<TelegramSendOutcome> {
  try {
    const resp = await fetchImpl(`https://api.telegram.org/bot${params.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: params.channelId,
        text: params.text,
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number };
      parameters?: { retry_after?: number };
    };
    return parseTelegramResponse(resp, data, params.botToken);
  } catch (err) {
    return {
      ok: false,
      messageId: null,
      statusCode: 0,
      retryable: true,
      retryAfterSec: null,
      error: scrubSecrets(
        err instanceof Error ? err.message : 'Telegram network error',
        params.botToken
      ),
    };
  }
}

async function sendOwnerAlert(
  fetchImpl: typeof fetch,
  env: NodeJS.ProcessEnv,
  botToken: string,
  text: string
): Promise<boolean> {
  const ownerChatId = env.TELEGRAM_OWNER_CHAT_ID?.trim();
  if (!ownerChatId || !botToken) return false;
  const res = await sendTelegramMessage(fetchImpl, {
    botToken,
    channelId: ownerChatId,
    text: text.slice(0, 1000),
  });
  return res.ok;
}

function computeNextRetryAt(now: Date, attempts: number, retryAfterSec: number | null): string {
  const delayMs =
    retryAfterSec && retryAfterSec > 0
      ? retryAfterSec * 1000
      : Math.min(300_000, 15_000 * 2 ** Math.max(0, attempts - 1));
  return new Date(now.getTime() + delayMs).toISOString();
}

// Chronological session ordering by draw window start
const CHRONOLOGICAL_SESSIONS: SessionId[] = [...ALL_SESSIONS].sort((a, b) => {
  const wa = LIVE_WINDOWS[a]?.start ?? 9999;
  const wb = LIVE_WINDOWS[b]?.start ?? 9999;
  return wa - wb;
});

// ── Handler Factory (Dependency-Injectable for Fake Clock & Mocks) ───────────
export interface TelegramBotHandlerDeps {
  fetchImpl?: typeof fetch;
  getResults?: (opts: GetResultsOptions) => Promise<OfficialResultsApiResponse>;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  stabilityMs?: number;
  lookbackMinutes?: number;
  maxPostsPerRun?: number;
  partialAlertAfterMinutes?: number;
}

export function createTelegramResultBotHandler(deps: TelegramBotHandlerDeps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getResults = deps.getResults ?? getOfficialResults;
  const getNow = deps.now ?? (() => new Date());

  return async function handler(
    req: IncomingMessage & { body?: unknown },
    res: ServerResponse
  ): Promise<void> {
    const env = deps.env ?? process.env;
    const now = getNow();
    const nowMs = now.getTime();
    const url = new URL(req.url ?? '/', 'http://localhost');
    const queryAction = url.searchParams.get('action') || '';
    const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
    const clientIp = getClientIp(req);

    const parsedEnvStability = Number(env.TELEGRAM_STABILITY_MS);
    const stabilityMs =
      deps.stabilityMs ??
      (Number.isFinite(parsedEnvStability) && parsedEnvStability >= 0
        ? parsedEnvStability
        : DEFAULT_STABILITY_MS);
    const lookbackMinutes = deps.lookbackMinutes ?? LOOKBACK_MINUTES;
    const maxPostsPerRun = deps.maxPostsPerRun ?? MAX_POSTS_PER_RUN;
    const partialAlertAfterMinutes =
      deps.partialAlertAfterMinutes ?? PARTIAL_ALERT_AFTER_MINUTES;

    /**
     * Shared fail-closed, atomic-dedupe auto-push tick covering all 18 VN & KH sessions.
     * Invoked by both external 24/7 cron (`action=cron`) and verified Admin open-app poller (`action=auto-tick`).
     */
    const executeAutoPushTick = async (
      sb: SupabaseServiceConfig,
      prioritySession?: SessionId
    ): Promise<void> => {
      try {
        const config = await fetchBotConfigStrict(sb, fetchImpl, env);
        const clock = getPhnomPenhClock(now);
        const today = clock.dateISO;

        // Heartbeat gap check (08:00–21:30 Phnom Penh time, > 10 min gap)
        let heartbeatAlertSent = false;
        const inOperatingHours =
          clock.minutes >= HEARTBEAT_START_MINUTES && clock.minutes <= HEARTBEAT_END_MINUTES;
        if (inOperatingHours && config.last_cron_at) {
          const gapMs = nowMs - Date.parse(config.last_cron_at);
          const lastAlertMs = config.last_heartbeat_alert_at
            ? Date.parse(config.last_heartbeat_alert_at)
            : 0;
          if (
            Number.isFinite(gapMs) &&
            gapMs > HEARTBEAT_GAP_MS &&
            nowMs - lastAlertMs > HEARTBEAT_ALERT_COOLDOWN_MS
          ) {
            const gapMin = Math.round(gapMs / 60_000);
            heartbeatAlertSent = await sendOwnerAlert(
              fetchImpl,
              env,
              botToken,
              `⚠️ Telegram Result Bot Heartbeat Gap: no cron ping for ${gapMin} min (date ${today}). Scheduler has resumed.`
            );
            if (heartbeatAlertSent) {
              await patchBotConfigStrict(sb, fetchImpl, {
                last_heartbeat_alert_at: now.toISOString(),
              });
            }
          }
        }

        // Record scheduler heartbeat timestamp even when bot is paused.
        await patchBotConfigStrict(sb, fetchImpl, {
          last_cron_at: now.toISOString(),
        });

        if (!config.enabled) {
          sendJson(res, 200, {
            ok: true,
            date: today,
            skipped: true,
            reason: 'Bot is paused in settings.',
            heartbeatAlertSent,
            posted: [],
          });
          return;
        }

        const existingRows = await fetchDrawsForDateStrict(sb, fetchImpl, today, config.channel_id);
        const rowBySession = new Map<string, TelegramPostedDrawRecord>();
        for (const r of existingRows) {
          rowBySession.set(r.session_id, r);
        }

        const posted: string[] = [];
        const observing: string[] = [];
        const skippedLate: string[] = [];
        const partialAlerted: string[] = [];
        const failed: Array<{ session: string; error: string }> = [];

        const orderedSessions = prioritySession
          ? [prioritySession, ...CHRONOLOGICAL_SESSIONS.filter((s) => s !== prioritySession)]
          : CHRONOLOGICAL_SESSIONS;

        for (const session of orderedSessions) {
          const win = LIVE_WINDOWS[session];
          if (!win) continue;

          // 1. Not open yet -> skip with ZERO upstream fetch
          if (clock.minutes < win.start) continue;

          const existing = rowBySession.get(session);
          const existingStatus = existing?.status;

          // 2. Terminal states -> skip with ZERO upstream fetch
          if (existingStatus === 'posted' || existingStatus === 'skipped_late') {
            continue;
          }

          // 3. Active in-flight claim by another concurrent runner -> skip
          if (existingStatus === 'claiming') {
            const updatedMs = existing?.updated_at ? Date.parse(existing.updated_at) : 0;
            if (Number.isFinite(updatedMs) && nowMs - updatedMs < STALE_CLAIM_MS) {
              continue;
            }
          }

          // 4. Failed row waiting for retry_after / backoff or retries exhausted -> skip
          if (existingStatus === 'failed') {
            const attempts = existing?.attempts ?? 0;
            if (attempts >= MAX_SEND_ATTEMPTS) continue;
            const retryAtMs = existing?.next_retry_at ? Date.parse(existing.next_retry_at) : 0;
            if (Number.isFinite(retryAtMs) && retryAtMs > nowMs) continue;
          }

          // 5. Late/Backlog Gate (Gate 2: skip if > LOOKBACK_MINUTES past window end)
          if (clock.minutes > win.end + lookbackMinutes) {
            if (!existing) {
              await insertDrawIfAbsentStrict(sb, fetchImpl, {
                draw_date: today,
                session_id: session,
                channel_id: config.channel_id,
                status: 'skipped_late' satisfies TelegramDrawPostStatus,
                attempts: 0,
                updated_at: now.toISOString(),
              });
            } else {
              await conditionalPatchDrawStrict(
                sb,
                fetchImpl,
                {
                  draw_date: `eq.${today}`,
                  session_id: `eq.${session}`,
                  channel_id: `eq.${config.channel_id}`,
                  status: `eq.${existing.status}`,
                },
                {
                  status: 'skipped_late' satisfies TelegramDrawPostStatus,
                  updated_at: now.toISOString(),
                }
              );
            }
            skippedLate.push(session);
            continue;
          }

          // 6. Cap posts per run to prevent bursts
          if (posted.length >= maxPostsPerRun) {
            continue;
          }

          // 7. Fetch fresh upstream result for eligible window
          const result = await getResults({
            date: today,
            session,
            refresh: true,
            now,
          });

          if (!result.record || result.status === 'UNAVAILABLE') {
            continue;
          }

          const complete =
            result.complete === true && isSessionRecordComplete(result.record, today, session);

          // 8. Partial result handling (Gate 3: owner alert only after M=15 min past window end)
          if (!complete) {
            if (
              clock.minutes >= win.end + partialAlertAfterMinutes &&
              !existing?.partial_alerted_at
            ) {
              const cfg = SESSION_CONFIGS[session];
              const alerted = await sendOwnerAlert(
                fetchImpl,
                env,
                botToken,
                `⚠️ Partial result alert: ${cfg.enName} (${session}) on ${today} is still incomplete ${partialAlertAfterMinutes}+ min after its draw window ended. Not posted to channel.`
              );
              const alertIso = now.toISOString();
              if (!existing) {
                await insertDrawIfAbsentStrict(sb, fetchImpl, {
                  draw_date: today,
                  session_id: session,
                  channel_id: config.channel_id,
                  status: 'partial_alerted' satisfies TelegramDrawPostStatus,
                  attempts: 0,
                  partial_alerted_at: alertIso,
                  updated_at: alertIso,
                });
              } else {
                await conditionalPatchDrawStrict(
                  sb,
                  fetchImpl,
                  {
                    draw_date: `eq.${today}`,
                    session_id: `eq.${session}`,
                    channel_id: `eq.${config.channel_id}`,
                    status: `eq.${existing.status}`,
                  },
                  {
                    status: 'partial_alerted' satisfies TelegramDrawPostStatus,
                    partial_alerted_at: alertIso,
                    updated_at: alertIso,
                  }
                );
              }
              if (alerted || true) {
                partialAlerted.push(session);
              }
            }
            continue;
          }

          // 9. Strict 2-poll hash stability check
          const payloadHash = computeResultPayloadHash(result.record, session);
          let claimedRow: TelegramPostedDrawRecord | null = null;
          let detectedAtIso = existing?.result_detected_at || now.toISOString();

          if (!existing || existingStatus === 'partial_alerted') {
            // First time seeing a complete result: record hash & result_detected_at, wait for confirmation poll
            const iso = now.toISOString();
            if (!existing) {
              await insertDrawIfAbsentStrict(sb, fetchImpl, {
                draw_date: today,
                session_id: session,
                channel_id: config.channel_id,
                status: 'observing' satisfies TelegramDrawPostStatus,
                attempts: 0,
                payload_hash: payloadHash,
                result_detected_at: iso,
                updated_at: iso,
              });
            } else {
              await conditionalPatchDrawStrict(
                sb,
                fetchImpl,
                {
                  draw_date: `eq.${today}`,
                  session_id: `eq.${session}`,
                  channel_id: `eq.${config.channel_id}`,
                  status: `eq.${existing.status}`,
                },
                {
                  status: 'observing' satisfies TelegramDrawPostStatus,
                  payload_hash: payloadHash,
                  result_detected_at: iso,
                  updated_at: iso,
                }
              );
            }
            observing.push(session);
            continue;
          }

          if (existingStatus === 'observing') {
            if (existing.payload_hash !== payloadHash) {
              // Result changed between polls — reset detection clock and observe again
              const iso = now.toISOString();
              await conditionalPatchDrawStrict(
                sb,
                fetchImpl,
                {
                  draw_date: `eq.${today}`,
                  session_id: `eq.${session}`,
                  channel_id: `eq.${config.channel_id}`,
                  status: 'eq.observing',
                },
                {
                  payload_hash: payloadHash,
                  result_detected_at: iso,
                  updated_at: iso,
                }
              );
              observing.push(session);
              continue;
            }

            const detectedMs = existing.result_detected_at
              ? Date.parse(existing.result_detected_at)
              : nowMs;
            const elapsedMs = nowMs - detectedMs;
            if (!Number.isFinite(elapsedMs) || elapsedMs < stabilityMs) {
              observing.push(session);
              continue;
            }

            // Two consecutive identical polls >= stabilityMs apart -> ATOMIC CLAIM!
            detectedAtIso = existing.result_detected_at || now.toISOString();
            claimedRow = await conditionalPatchDrawStrict(
              sb,
              fetchImpl,
              {
                draw_date: `eq.${today}`,
                session_id: `eq.${session}`,
                channel_id: `eq.${config.channel_id}`,
                status: 'eq.observing',
                payload_hash: `eq.${payloadHash}`,
              },
              {
                status: 'claiming' satisfies TelegramDrawPostStatus,
                attempts: (existing.attempts ?? 0) + 1,
                updated_at: now.toISOString(),
              }
            );
          } else if (existingStatus === 'failed') {
            // Bounded retry after 429 retry_after or 5xx backoff -> ATOMIC CLAIM!
            detectedAtIso = existing.result_detected_at || now.toISOString();
            claimedRow = await conditionalPatchDrawStrict(
              sb,
              fetchImpl,
              {
                draw_date: `eq.${today}`,
                session_id: `eq.${session}`,
                channel_id: `eq.${config.channel_id}`,
                status: 'eq.failed',
                attempts: `eq.${existing.attempts ?? 0}`,
              },
              {
                status: 'claiming' satisfies TelegramDrawPostStatus,
                attempts: (existing.attempts ?? 0) + 1,
                payload_hash: payloadHash,
                updated_at: now.toISOString(),
              }
            );
          } else if (existingStatus === 'claiming') {
            // Stale claim takeover (> STALE_CLAIM_MS) -> ATOMIC CLAIM!
            detectedAtIso = existing.result_detected_at || now.toISOString();
            const staleFilters: Record<string, string> = {
              draw_date: `eq.${today}`,
              session_id: `eq.${session}`,
              channel_id: `eq.${config.channel_id}`,
              status: 'eq.claiming',
            };
            if (existing.updated_at) {
              staleFilters.updated_at = `eq.${existing.updated_at}`;
            }
            claimedRow = await conditionalPatchDrawStrict(sb, fetchImpl, staleFilters, {
              attempts: (existing.attempts ?? 0) + 1,
              updated_at: now.toISOString(),
            });
          }

          if (!claimedRow) {
            // Lost race to another concurrent scheduler — do NOT send!
            continue;
          }

          // 10. Claim won -> render A4 slip PNG (4-Up or 1-Table) & send photo with premade caption
          const template = isKhmerSession(session)
            ? config.kh_caption_template
            : config.vn_caption_template;
          const caption = formatTelegramCaption({
            template,
            dateISO: today,
            session,
            posts: result.record.posts,
          });

          let slipImageBuffer: Buffer | null = null;
          try {
            slipImageBuffer = renderServerResultSlipPng({
              dateISO: today,
              session,
              record: result.record,
              layout: config.image_layout ?? '4up',
            });
          } catch {
            slipImageBuffer = null;
          }

          const sent = slipImageBuffer
            ? await sendTelegramPhoto(fetchImpl, {
                botToken,
                channelId: config.channel_id,
                imageBuffer: slipImageBuffer,
                filename: `result-${today}-${session}.png`,
                caption: caption.slice(0, MAX_PHOTO_CAPTION_CHARS),
              })
            : await sendTelegramMessage(fetchImpl, {
                botToken,
                channelId: config.channel_id,
                text: buildTelegramFullResultText(result.record, session, caption),
              });

          const finishNow = getNow();
          if (sent.ok) {
            const latencyMs = Math.max(0, finishNow.getTime() - Date.parse(detectedAtIso));
            await conditionalPatchDrawStrict(
              sb,
              fetchImpl,
              {
                draw_date: `eq.${today}`,
                session_id: `eq.${session}`,
                channel_id: `eq.${config.channel_id}`,
                status: 'eq.claiming',
              },
              {
                status: 'posted' satisfies TelegramDrawPostStatus,
                telegram_message_id: sent.messageId,
                caption_used: caption.slice(0, MAX_PHOTO_CAPTION_CHARS),
                posted_at: finishNow.toISOString(),
                latency_ms: Number.isFinite(latencyMs) ? latencyMs : 0,
                last_error: null,
                next_retry_at: null,
                updated_at: finishNow.toISOString(),
              }
            );
            posted.push(session);
          } else {
            const attemptsNow = claimedRow.attempts ?? 1;
            const nextAttempts = sent.retryable ? attemptsNow : MAX_SEND_ATTEMPTS;
            const nextRetryAt =
              sent.retryable && attemptsNow < MAX_SEND_ATTEMPTS
                ? computeNextRetryAt(finishNow, attemptsNow, sent.retryAfterSec)
                : null;
            await conditionalPatchDrawStrict(
              sb,
              fetchImpl,
              {
                draw_date: `eq.${today}`,
                session_id: `eq.${session}`,
                channel_id: `eq.${config.channel_id}`,
                status: 'eq.claiming',
              },
              {
                status: 'failed' satisfies TelegramDrawPostStatus,
                attempts: nextAttempts,
                next_retry_at: nextRetryAt,
                last_error: sent.error || 'Telegram send failed',
                updated_at: finishNow.toISOString(),
              }
            );
            failed.push({ session, error: sent.error || 'Telegram send failed' });
          }
        }

        sendJson(res, 200, {
          ok: true,
          date: today,
          channelId: config.channel_id,
          posted,
          observing,
          skippedLate,
          partialAlerted,
          failed,
          heartbeatAlertSent,
        });
        return;
      } catch (err) {
        if (err instanceof StorageUnavailableError) {
          sendJson(res, 503, {
            ok: false,
            error: 'Dedupe storage unavailable; zero posts sent.',
          });
          return;
        }
        sendJson(res, 500, {
          ok: false,
          error: scrubSecrets(
            err instanceof Error ? err.message : 'Unexpected cron error.',
            botToken
          ),
        });
        return;
      }
    };

    // ── 1. CRON TRIGGER ──────────────────────────────────────────────────────
    if (queryAction === 'cron') {
      const rate = checkRateLimit(`cron:${clientIp}`, RATE_LIMIT_CRON_MAX, nowMs);
      if (!rate.allowed) {
        sendJson(
          res,
          429,
          { ok: false, error: 'Too many cron requests.' },
          { 'Retry-After': String(rate.retryAfterSec) }
        );
        return;
      }

      // Fail closed if TELEGRAM_CRON_SECRET is missing; header-only; constant-time compare.
      const expectedSecret = env.TELEGRAM_CRON_SECRET?.trim() || '';
      if (!expectedSecret) {
        sendJson(res, 503, {
          ok: false,
          error: 'TELEGRAM_CRON_SECRET is not configured on the server.',
        });
        return;
      }

      // Reject query-string secrets explicitly — only x-cron-secret header is accepted.
      const headerSecret = getHeaderSingle(req, 'x-cron-secret');
      if (!headerSecret || !constantTimeEqual(headerSecret, expectedSecret)) {
        sendJson(res, 401, { ok: false, error: 'Unauthorized cron call.' });
        return;
      }

      if (!botToken) {
        sendJson(res, 503, {
          ok: false,
          error: 'TELEGRAM_BOT_TOKEN is not configured on the server.',
        });
        return;
      }

      // Fail closed if Supabase service-role storage is unavailable (NEVER anon key!).
      const sb = getSupabaseServiceConfig(env);
      if (!sb) {
        sendJson(res, 503, {
          ok: false,
          error: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured; refusing to post without dedupe.',
        });
        return;
      }

      await executeAutoPushTick(sb);
      return;
    }

    // ── Admin Rate Limit for status / post-now / save-config ─────────────────
    // Give POST auto-tick its own generous bucket below so multiple devices on the same Wi-Fi never collide.
    const isLikelyAutoTick = req.method === 'POST' && queryAction === 'auto-tick';
    const adminRate = checkRateLimit(
      isLikelyAutoTick ? `auto-tick:${clientIp}` : `admin:${clientIp}`,
      isLikelyAutoTick ? RATE_LIMIT_AUTO_TICK_MAX : RATE_LIMIT_ADMIN_MAX,
      nowMs
    );
    if (!adminRate.allowed) {
      sendJson(
        res,
        429,
        { ok: false, error: 'Too many requests. Please try again shortly.' },
        { 'Retry-After': String(adminRate.retryAfterSec) }
      );
      return;
    }

    // ── 2. ADMIN STATUS (GET ?action=status) ─────────────────────────────────
    if (req.method === 'GET' && queryAction === 'status') {
      const auth = await verifyAdminJwt(req, env, fetchImpl);
      if (!auth.ok) {
        sendJson(res, auth.status, {
          ok: false,
          error: auth.error,
          ...(auth.needsAdminClaim ? { needsAdminClaim: true } : {}),
          ...(auth.currentUserId
            ? {
                currentUserId: auth.currentUserId,
                currentUserEmail: auth.currentUserEmail ?? null,
                envChecklist: getServerEnvChecklist(env),
              }
            : {}),
        });
        return;
      }

      const envChecklist = getServerEnvChecklist(env);
      const sb = getSupabaseServiceConfig(env);
      if (!sb) {
        const fallbackConfig = defaultBotConfig(env);
        sendJson(res, 200, {
          ok: true,
          botConfigured: Boolean(botToken),
          cronSecretConfigured: Boolean(env.TELEGRAM_CRON_SECRET?.trim()),
          ownerAlertConfigured: Boolean(env.TELEGRAM_OWNER_CHAT_ID?.trim()),
          storageConfigured: false,
          envChecklist,
          deliveryMode: {
            serverCron: fallbackConfig.image_layout ?? '4up',
            openAppManual: fallbackConfig.image_layout ?? '4up',
          },
          config: fallbackConfig,
          recentPosts: [],
        });
        return;
      }

      try {
        const config = await fetchBotConfigStrict(sb, fetchImpl, env);
        let recentPosts: TelegramPostedDrawRecord[] = [];
        let schemaNeedsMigration = false;
        let schemaErrorDetail: string | undefined;
        try {
          recentPosts = await fetchRecentDrawsStrict(sb, fetchImpl);
        } catch (recentErr) {
          if (isMissingSchemaError(recentErr)) {
            schemaNeedsMigration = true;
            schemaErrorDetail = scrubSecrets(
              recentErr instanceof Error ? recentErr.message : String(recentErr ?? ''),
              botToken
            );
            // Fallback for older telegram_posted_draws schema without updated_at
            try {
              const legacyRows = await sbRequest<TelegramPostedDrawRecord[]>(
                sb,
                fetchImpl,
                'telegram_posted_draws?order=posted_at.desc.nullslast&limit=40'
              );
              recentPosts = Array.isArray(legacyRows) ? legacyRows : [];
            } catch {
              recentPosts = [];
            }
          } else {
            throw recentErr;
          }
        }
        sendJson(res, 200, {
          ok: true,
          botConfigured: Boolean(botToken),
          cronSecretConfigured: Boolean(env.TELEGRAM_CRON_SECRET?.trim()),
          ownerAlertConfigured: Boolean(env.TELEGRAM_OWNER_CHAT_ID?.trim()),
          storageConfigured: !schemaNeedsMigration,
          ...(schemaNeedsMigration
            ? { schemaNeedsMigration: true, schemaErrorDetail }
            : {}),
          envChecklist,
          deliveryMode: {
            serverCron: config.image_layout ?? '4up',
            openAppManual: config.image_layout ?? '4up',
          },
          config,
          recentPosts,
        });
        return;
      } catch (err) {
        const raw = err instanceof Error ? err.message : '';
        if (isMissingSchemaError(err)) {
          const fallbackConfig = defaultBotConfig(env);
          sendJson(res, 200, {
            ok: true,
            botConfigured: Boolean(botToken),
            cronSecretConfigured: Boolean(env.TELEGRAM_CRON_SECRET?.trim()),
            ownerAlertConfigured: Boolean(env.TELEGRAM_OWNER_CHAT_ID?.trim()),
            storageConfigured: false,
            schemaNeedsMigration: true,
            schemaErrorDetail: scrubSecrets(raw, botToken),
            envChecklist,
            deliveryMode: {
              serverCron: fallbackConfig.image_layout ?? '4up',
              openAppManual: fallbackConfig.image_layout ?? '4up',
            },
            config: fallbackConfig,
            recentPosts: [],
          });
          return;
        }
        const errorMessage = /HTTP 401|HTTP 403|Invalid API key|JWT|JWS/i.test(raw)
          ? 'Supabase rejected SUPABASE_SERVICE_ROLE_KEY (401/403). Verify the service_role / sb_secret key matches your SUPABASE_URL.'
          : 'Failed to load Telegram bot status from storage.';
        sendJson(res, 503, {
          ok: false,
          error: errorMessage,
          botConfigured: Boolean(botToken),
          cronSecretConfigured: Boolean(env.TELEGRAM_CRON_SECRET?.trim()),
          envChecklist,
        });
        return;
      }
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
      return;
    }

    const parsedBody = await readJsonBody(req);
    if (!parsedBody.ok) {
      sendJson(res, parsedBody.status, { ok: false, error: parsedBody.error });
      return;
    }
    const body = parsedBody.data;
    const action = String(body.action || queryAction || 'post-now');

    const sb = getSupabaseServiceConfig(env);

    // ── 2b. ONE-TIME FIRST-RUN ADMIN CLAIM (locks immediately after first claim) ─
    if (action === 'claim-admin') {
      const verified = await verifySupabaseUser(req, env, fetchImpl);
      if (!verified.ok) {
        sendJson(res, verified.status, { ok: false, error: verified.error });
        return;
      }
      if (!sb) {
        sendJson(res, 503, {
          ok: false,
          error:
            'SUPABASE_SERVICE_ROLE_KEY is required on the server to store the admin claim, or set TELEGRAM_ADMIN_USER_IDS directly.',
        });
        return;
      }
      if (getAdminAllowList(env).size > 0) {
        sendJson(res, 403, {
          ok: false,
          error: 'Admin access is managed via TELEGRAM_ADMIN_USER_IDS on the server.',
        });
        return;
      }
      try {
        const claimed = await claimFirstAdminStrict(
          sb,
          fetchImpl,
          verified.userId,
          now.toISOString()
        );
        if (!claimed) {
          sendJson(res, 403, {
            ok: false,
            error: 'Admin access has already been claimed by another account.',
          });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          claimedUserId: verified.userId,
        });
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        const missingCol = /admin_user_ids/i.test(msg);
        sendJson(res, 503, {
          ok: false,
          error: missingCol
            ? 'Run migration 20261211000400_telegram_bot_admin_claim.sql in Supabase or add your User ID to TELEGRAM_ADMIN_USER_IDS on the server.'
            : 'Failed to claim admin access. You can also set TELEGRAM_ADMIN_USER_IDS on the server.',
        });
        return;
      }
    }

    // All other POST actions require verified Admin Supabase JWT
    const adminAuth = await verifyAdminJwt(req, env, fetchImpl);
    if (!adminAuth.ok) {
      sendJson(res, adminAuth.status, {
        ok: false,
        error: adminAuth.error,
        ...(adminAuth.needsAdminClaim ? { needsAdminClaim: true } : {}),
        ...(adminAuth.currentUserId ? { currentUserId: adminAuth.currentUserId } : {}),
        ...(adminAuth.currentUserEmail ? { currentUserEmail: adminAuth.currentUserEmail } : {}),
      });
      return;
    }

    // ── 2c. ADMIN AUTO-TICK (runs the exact same deduped 18-session auto-push engine) ─
    if (action === 'auto-tick') {
      if (!botToken) {
        sendJson(res, 503, {
          ok: false,
          error: 'TELEGRAM_BOT_TOKEN is not configured on the server.',
        });
        return;
      }
      if (!sb) {
        sendJson(res, 503, {
          ok: false,
          error:
            'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured; refusing to auto-post without dedupe.',
        });
        return;
      }
      const rawSession = typeof body.session === 'string' ? body.session.trim() : '';
      const prioritySession =
        rawSession && rawSession in SESSION_CONFIGS ? (rawSession as SessionId) : undefined;
      await executeAutoPushTick(sb, prioritySession);
      return;
    }

    // ── 3. SAVE BOT CONFIG (Admin-authenticated server write) ────────────────
    if (action === 'save-config') {
      if (!sb) {
        sendJson(res, 503, {
          ok: false,
          error:
            'SUPABASE_SERVICE_ROLE_KEY is required on the server to save bot templates and settings.',
        });
        return;
      }
      const patch: Record<string, unknown> = {
        updated_at: now.toISOString(),
      };
      if (typeof body.enabled === 'boolean') {
        patch.enabled = body.enabled;
      }
      if (body.image_layout !== undefined) {
        if (body.image_layout !== '4up' && body.image_layout !== 'single') {
          sendJson(res, 400, { ok: false, error: 'Invalid image_layout. Expected "4up" or "single".' });
          return;
        }
        patch.image_layout = body.image_layout satisfies TelegramImageLayout;
      }
      if (body.channel_id !== undefined) {
        const ch = typeof body.channel_id === 'string' ? body.channel_id.trim() : '';
        if (!CHANNEL_ID_REGEX.test(ch)) {
          sendJson(res, 400, {
            ok: false,
            error: 'Invalid channel_id format. Use @channel_username or -100xxxxxxxxxx.',
          });
          return;
        }
        patch.channel_id = ch;
      }
      if (body.vn_caption_template !== undefined) {
        const tpl = typeof body.vn_caption_template === 'string' ? body.vn_caption_template.trim() : '';
        if (!tpl || tpl.length > MAX_TEMPLATE_CHARS) {
          sendJson(res, 400, {
            ok: false,
            error: `VN caption template must be 1–${MAX_TEMPLATE_CHARS} characters.`,
          });
          return;
        }
        patch.vn_caption_template = tpl;
      }
      if (body.kh_caption_template !== undefined) {
        const tpl = typeof body.kh_caption_template === 'string' ? body.kh_caption_template.trim() : '';
        if (!tpl || tpl.length > MAX_TEMPLATE_CHARS) {
          sendJson(res, 400, {
            ok: false,
            error: `KH caption template must be 1–${MAX_TEMPLATE_CHARS} characters.`,
          });
          return;
        }
        patch.kh_caption_template = tpl;
      }

      try {
        await patchBotConfigStrict(sb, fetchImpl, patch);
        const updated = await fetchBotConfigStrict(sb, fetchImpl, env);
        sendJson(res, 200, { ok: true, config: updated });
        return;
      } catch {
        sendJson(res, 503, { ok: false, error: 'Failed to save Telegram bot settings.' });
        return;
      }
    }

    // ── 4. MANUAL POST-NOW (Admin-authenticated; ignores body.channelId!) ────
    if (action === 'post-now') {
      if (!botToken) {
        sendJson(res, 503, {
          ok: false,
          error: 'TELEGRAM_BOT_TOKEN is not configured on the server.',
        });
        return;
      }

      const session = String(body.session || 'PM_1630') as SessionId;
      const date = String(body.date || todayPhnomPenh(now)).trim();
      if (!(session in SESSION_CONFIGS)) {
        sendJson(res, 400, { ok: false, error: 'Invalid session.' });
        return;
      }
      if (!ISO_DATE_REGEX.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))) {
        sendJson(res, 400, { ok: false, error: 'Invalid date. Expected YYYY-MM-DD.' });
        return;
      }

      const captionOverride =
        typeof body.caption === 'string' && body.caption.trim() ? body.caption.trim() : null;
      const rawImageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
      const force = body.force === true;

      let imageBuffer: Buffer | null = null;
      if (rawImageBase64) {
        const cleaned = rawImageBase64.replace(/^data:image\/(?:png|jpeg|jpg);base64,/i, '');
        if (cleaned.length > Math.ceil((MAX_IMAGE_DECODED_BYTES * 4) / 3) + 16) {
          sendJson(res, 413, { ok: false, error: 'Image exceeds 3 MB maximum size.' });
          return;
        }
        const decoded = Buffer.from(cleaned, 'base64');
        if (decoded.length === 0 || decoded.length > MAX_IMAGE_DECODED_BYTES) {
          sendJson(res, 413, { ok: false, error: 'Image exceeds 3 MB maximum size.' });
          return;
        }
        if (!isValidPngOrJpeg(decoded)) {
          sendJson(res, 400, { ok: false, error: 'Invalid image payload. Expected PNG or JPEG.' });
          return;
        }
        imageBuffer = decoded;
      }

      const maxCaptionLen = imageBuffer ? MAX_PHOTO_CAPTION_CHARS : MAX_TEXT_CAPTION_CHARS;
      if (captionOverride && captionOverride.length > maxCaptionLen) {
        sendJson(res, 400, {
          ok: false,
          error: `Caption exceeds maximum length of ${maxCaptionLen} characters.`,
        });
        return;
      }

      try {
        // Channel comes strictly from server config/env — body.channelId is ALWAYS ignored!
        let activeSb = sb;
        let config = defaultBotConfig(env);
        if (activeSb) {
          try {
            config = await fetchBotConfigStrict(activeSb, fetchImpl, env);
          } catch (cfgErr) {
            if (isMissingSchemaError(cfgErr)) {
              activeSb = null;
              config = defaultBotConfig(env);
            } else {
              throw cfgErr;
            }
          }
        }
        const channelId = config.channel_id;

        let existingRows: TelegramPostedDrawRecord[] = [];
        if (activeSb) {
          try {
            existingRows = await fetchDrawsForDateStrict(activeSb, fetchImpl, date, channelId);
          } catch (drawErr) {
            if (isMissingSchemaError(drawErr)) {
              activeSb = null;
              existingRows = [];
            } else {
              throw drawErr;
            }
          }
        }
        const existing = existingRows.find((r) => r.session_id === session);

        if (activeSb && !force && existing?.status === 'posted' && !imageBuffer) {
          sendJson(res, 409, {
            ok: false,
            error: `Session ${session} on ${date} was already posted. Pass force: true to repost.`,
          });
          return;
        }

        let caption = captionOverride;
        let fullText = captionOverride;
        if (!caption) {
          const template = isKhmerSession(session)
            ? config.kh_caption_template
            : config.vn_caption_template;
          const official = await getResults({ date, session, refresh: true, now }).catch(() => null);
          caption = formatTelegramCaption({
            template,
            dateISO: date,
            session,
            posts: official?.record?.posts,
          });
          fullText = official?.record
            ? buildTelegramFullResultText(official.record, session, caption)
            : caption;
        }

        const detectedIso = existing?.result_detected_at || now.toISOString();

        // Atomic claim before send when service-role storage & schema are ready
        if (activeSb) {
          try {
            if (!existing) {
              const claimed = await insertDrawIfAbsentStrict(activeSb, fetchImpl, {
                draw_date: date,
                session_id: session,
                channel_id: channelId,
                status: 'claiming' satisfies TelegramDrawPostStatus,
                attempts: 1,
                result_detected_at: detectedIso,
                updated_at: now.toISOString(),
              });
              if (!claimed && !force) {
                sendJson(res, 409, {
                  ok: false,
                  error: `Session ${session} on ${date} is already being posted.`,
                });
                return;
              }
            } else {
              await conditionalPatchDrawStrict(
                activeSb,
                fetchImpl,
                {
                  draw_date: `eq.${date}`,
                  session_id: `eq.${session}`,
                  channel_id: `eq.${channelId}`,
                },
                {
                  status: 'claiming' satisfies TelegramDrawPostStatus,
                  attempts: (existing.attempts ?? 0) + 1,
                  updated_at: now.toISOString(),
                }
              );
            }
          } catch (claimErr) {
            if (isMissingSchemaError(claimErr)) {
              activeSb = null;
            } else {
              throw claimErr;
            }
          }
        }

        const sent = imageBuffer
          ? await sendTelegramPhoto(fetchImpl, {
              botToken,
              channelId,
              imageBuffer,
              filename: `result-${date}-${session}.png`,
              caption: caption.slice(0, MAX_PHOTO_CAPTION_CHARS),
            })
          : await sendTelegramMessage(fetchImpl, {
              botToken,
              channelId,
              text: (fullText || caption).slice(0, MAX_TEXT_CAPTION_CHARS),
            });

        const finishNow = getNow();
        if (!sent.ok) {
          if (activeSb) {
            await conditionalPatchDrawStrict(
              activeSb,
              fetchImpl,
              {
                draw_date: `eq.${date}`,
                session_id: `eq.${session}`,
                channel_id: `eq.${channelId}`,
              },
              {
                status: 'failed' satisfies TelegramDrawPostStatus,
                last_error: sent.error || 'Telegram rejected the post.',
                next_retry_at: sent.retryable
                  ? computeNextRetryAt(finishNow, (existing?.attempts ?? 0) + 1, sent.retryAfterSec)
                  : null,
                updated_at: finishNow.toISOString(),
              }
            ).catch(() => undefined);
          }
          sendJson(res, 502, { ok: false, error: sent.error || 'Telegram rejected the post.' });
          return;
        }

        const latencyMs = Math.max(0, finishNow.getTime() - Date.parse(detectedIso));
        if (activeSb) {
          await conditionalPatchDrawStrict(
            activeSb,
            fetchImpl,
            {
              draw_date: `eq.${date}`,
              session_id: `eq.${session}`,
              channel_id: `eq.${channelId}`,
            },
            {
              status: 'posted' satisfies TelegramDrawPostStatus,
              telegram_message_id: sent.messageId,
              caption_used: imageBuffer ? caption : fullText || caption,
              posted_at: finishNow.toISOString(),
              latency_ms: Number.isFinite(latencyMs) ? latencyMs : 0,
              last_error: null,
              next_retry_at: null,
              updated_at: finishNow.toISOString(),
            }
          ).catch(() => undefined);
        }

        sendJson(res, 200, {
          ok: true,
          channelId,
          messageId: sent.messageId,
          caption,
          latencyMs,
          storageRecorded: Boolean(activeSb),
        });
        return;
      } catch (err) {
        if (err instanceof StorageUnavailableError) {
          sendJson(res, 503, { ok: false, error: 'Dedupe storage unavailable.' });
          return;
        }
        sendJson(res, 500, {
          ok: false,
          error: scrubSecrets(err instanceof Error ? err.message : 'Post failed.', botToken),
        });
        return;
      }
    }

    sendJson(res, 400, { ok: false, error: `Unknown action: ${action}` });
  };
}

export type SingleSessionAutoPostStatus =
  | 'disabled'
  | 'outside_window'
  | 'already_posted'
  | 'observing'
  | 'posted'
  | 'failed';

/**
 * Lightweight, fail-closed, single-session Telegram auto-post hook triggered directly
 * by GET /api/results the instant a complete draw result is loaded for the table.
 *
 * Security & Integrity Guarantees:
 * - Zero trust of client input: uses only server-fetched official results & server-side bot config.
 * - Strict fail-closed dedupe via Supabase service_role atomic CAS (no-op if env vars unset).
 * - Enforces today-only + active draw window (+20m lookback) + strict completeness + 2-poll hash stability.
 * - On Poll #2 (when observing & >= stabilityMs), re-fetches fresh upstream (`refresh: true`) before claiming & sending.
 */
export async function maybeAutoPostCompletedResult(opts: {
  date: string;
  session: SessionId;
  payload: OfficialResultsApiResponse;
  fetchImpl?: typeof fetch;
  getResults?: (o: GetResultsOptions) => Promise<OfficialResultsApiResponse>;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  stabilityMs?: number;
  lookbackMinutes?: number;
}): Promise<SingleSessionAutoPostStatus> {
  const env = opts.env ?? process.env;
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const sb = getSupabaseServiceConfig(env);
  if (!botToken || !sb) return 'disabled';

  if (
    opts.payload.status !== 'LIVE' ||
    opts.payload.complete !== true ||
    !opts.payload.record ||
    !isSessionRecordComplete(opts.payload.record, opts.date, opts.session)
  ) {
    return 'outside_window';
  }

  const getNow = opts.now ?? (() => new Date());
  const now = getNow();
  const nowMs = now.getTime();
  const clock = getPhnomPenhClock(now);
  const lookbackMinutes = opts.lookbackMinutes ?? LOOKBACK_MINUTES;
  const win = LIVE_WINDOWS[opts.session];
  if (
    !win ||
    opts.date !== clock.dateISO ||
    clock.minutes < win.start ||
    clock.minutes > win.end + lookbackMinutes
  ) {
    return 'outside_window';
  }

  const cacheKey = `${opts.date}_${opts.session}`;
  const cachedUntil = terminalAutoPostCache.get(cacheKey);
  if (cachedUntil && cachedUntil > nowMs) {
    return 'already_posted';
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const getResults = opts.getResults ?? getOfficialResults;
  const parsedEnvStability = Number(env.TELEGRAM_STABILITY_MS);
  const stabilityMs =
    opts.stabilityMs ??
    (Number.isFinite(parsedEnvStability) && parsedEnvStability >= 0
      ? parsedEnvStability
      : DEFAULT_STABILITY_MS);

  try {
    const config = await fetchBotConfigStrict(sb, fetchImpl, env);
    if (!config.enabled) return 'disabled';

    const existingRows = await fetchDrawsForDateStrict(sb, fetchImpl, opts.date, config.channel_id);
    const existing = existingRows.find((r) => r.session_id === opts.session);
    const existingStatus = existing?.status;

    if (existingStatus === 'posted' || existingStatus === 'skipped_late') {
      terminalAutoPostCache.set(cacheKey, nowMs + TERMINAL_CACHE_TTL_MS);
      return 'already_posted';
    }

    if (existingStatus === 'claiming') {
      const updatedMs = existing?.updated_at ? Date.parse(existing.updated_at) : 0;
      if (Number.isFinite(updatedMs) && nowMs - updatedMs < STALE_CLAIM_MS) {
        return 'observing';
      }
    }

    if (existingStatus === 'failed') {
      const attempts = existing?.attempts ?? 0;
      if (attempts >= MAX_SEND_ATTEMPTS) return 'failed';
      const retryAtMs = existing?.next_retry_at ? Date.parse(existing.next_retry_at) : 0;
      if (Number.isFinite(retryAtMs) && retryAtMs > nowMs) return 'failed';
    }

    let recordToUse = opts.payload.record;
    let payloadHash = computeResultPayloadHash(recordToUse, opts.session);
    let claimedRow: TelegramPostedDrawRecord | null = null;
    let detectedAtIso = existing?.result_detected_at || now.toISOString();

    // Update heartbeat so Settings reflects live table-driven auto-checks
    await patchBotConfigStrict(sb, fetchImpl, {
      last_cron_at: now.toISOString(),
    }).catch(() => undefined);

    if (!existing || existingStatus === 'partial_alerted') {
      const iso = now.toISOString();
      if (!existing) {
        await insertDrawIfAbsentStrict(sb, fetchImpl, {
          draw_date: opts.date,
          session_id: opts.session,
          channel_id: config.channel_id,
          status: 'observing' satisfies TelegramDrawPostStatus,
          attempts: 0,
          payload_hash: payloadHash,
          result_detected_at: iso,
          updated_at: iso,
        });
      } else {
        await conditionalPatchDrawStrict(
          sb,
          fetchImpl,
          {
            draw_date: `eq.${opts.date}`,
            session_id: `eq.${opts.session}`,
            channel_id: `eq.${config.channel_id}`,
            status: `eq.${existing.status}`,
          },
          {
            status: 'observing' satisfies TelegramDrawPostStatus,
            payload_hash: payloadHash,
            result_detected_at: iso,
            updated_at: iso,
          }
        );
      }
      return 'observing';
    }

    if (existingStatus === 'observing') {
      const detectedMs = existing.result_detected_at
        ? Date.parse(existing.result_detected_at)
        : nowMs;
      const elapsedMs = nowMs - detectedMs;
      if (!Number.isFinite(elapsedMs) || elapsedMs < stabilityMs) {
        return 'observing';
      }

      // Poll #2 verification: fetch fresh uncached upstream to verify hash stability!
      const fresh = await getResults({
        date: opts.date,
        session: opts.session,
        refresh: true,
        now,
      });
      if (
        !fresh.record ||
        fresh.status === 'UNAVAILABLE' ||
        fresh.complete !== true ||
        !isSessionRecordComplete(fresh.record, opts.date, opts.session)
      ) {
        return 'observing';
      }
      recordToUse = fresh.record;
      payloadHash = computeResultPayloadHash(recordToUse, opts.session);

      if (existing.payload_hash !== payloadHash) {
        const iso = now.toISOString();
        await conditionalPatchDrawStrict(
          sb,
          fetchImpl,
          {
            draw_date: `eq.${opts.date}`,
            session_id: `eq.${opts.session}`,
            channel_id: `eq.${config.channel_id}`,
            status: 'eq.observing',
          },
          {
            payload_hash: payloadHash,
            result_detected_at: iso,
            updated_at: iso,
          }
        );
        return 'observing';
      }

      detectedAtIso = existing.result_detected_at || now.toISOString();
      claimedRow = await conditionalPatchDrawStrict(
        sb,
        fetchImpl,
        {
          draw_date: `eq.${opts.date}`,
          session_id: `eq.${opts.session}`,
          channel_id: `eq.${config.channel_id}`,
          status: 'eq.observing',
          payload_hash: `eq.${payloadHash}`,
        },
        {
          status: 'claiming' satisfies TelegramDrawPostStatus,
          attempts: (existing.attempts ?? 0) + 1,
          updated_at: now.toISOString(),
        }
      );
    } else if (existingStatus === 'failed') {
      detectedAtIso = existing.result_detected_at || now.toISOString();
      claimedRow = await conditionalPatchDrawStrict(
        sb,
        fetchImpl,
        {
          draw_date: `eq.${opts.date}`,
          session_id: `eq.${opts.session}`,
          channel_id: `eq.${config.channel_id}`,
          status: 'eq.failed',
          attempts: `eq.${existing.attempts ?? 0}`,
        },
        {
          status: 'claiming' satisfies TelegramDrawPostStatus,
          attempts: (existing.attempts ?? 0) + 1,
          payload_hash: payloadHash,
          updated_at: now.toISOString(),
        }
      );
    } else if (existingStatus === 'claiming') {
      detectedAtIso = existing.result_detected_at || now.toISOString();
      const staleFilters: Record<string, string> = {
        draw_date: `eq.${opts.date}`,
        session_id: `eq.${opts.session}`,
        channel_id: `eq.${config.channel_id}`,
        status: 'eq.claiming',
      };
      if (existing.updated_at) {
        staleFilters.updated_at = `eq.${existing.updated_at}`;
      }
      claimedRow = await conditionalPatchDrawStrict(sb, fetchImpl, staleFilters, {
        attempts: (existing.attempts ?? 0) + 1,
        updated_at: now.toISOString(),
      });
    }

    if (!claimedRow) {
      return 'already_posted';
    }

    const template = isKhmerSession(opts.session)
      ? config.kh_caption_template
      : config.vn_caption_template;
    const caption = formatTelegramCaption({
      template,
      dateISO: opts.date,
      session: opts.session,
      posts: recordToUse.posts,
    });

    let slipImageBuffer: Buffer | null = null;
    try {
      slipImageBuffer = renderServerResultSlipPng({
        dateISO: opts.date,
        session: opts.session,
        record: recordToUse,
        layout: config.image_layout ?? '4up',
      });
    } catch {
      slipImageBuffer = null;
    }

    const sent = slipImageBuffer
      ? await sendTelegramPhoto(fetchImpl, {
          botToken,
          channelId: config.channel_id,
          imageBuffer: slipImageBuffer,
          filename: `result-${opts.date}-${opts.session}.png`,
          caption: caption.slice(0, MAX_PHOTO_CAPTION_CHARS),
        })
      : await sendTelegramMessage(fetchImpl, {
          botToken,
          channelId: config.channel_id,
          text: buildTelegramFullResultText(recordToUse, opts.session, caption),
        });

    const finishNow = getNow();
    if (sent.ok) {
      const latencyMs = Math.max(0, finishNow.getTime() - Date.parse(detectedAtIso));
      await conditionalPatchDrawStrict(
        sb,
        fetchImpl,
        {
          draw_date: `eq.${opts.date}`,
          session_id: `eq.${opts.session}`,
          channel_id: `eq.${config.channel_id}`,
          status: 'eq.claiming',
        },
        {
          status: 'posted' satisfies TelegramDrawPostStatus,
          telegram_message_id: sent.messageId,
          caption_used: caption.slice(0, MAX_PHOTO_CAPTION_CHARS),
          posted_at: finishNow.toISOString(),
          latency_ms: Number.isFinite(latencyMs) ? latencyMs : 0,
          last_error: null,
          next_retry_at: null,
          updated_at: finishNow.toISOString(),
        }
      );
      terminalAutoPostCache.set(cacheKey, finishNow.getTime() + TERMINAL_CACHE_TTL_MS);
      return 'posted';
    }

    const attemptsNow = claimedRow.attempts ?? 1;
    const nextAttempts = sent.retryable ? attemptsNow : MAX_SEND_ATTEMPTS;
    const nextRetryAt =
      sent.retryable && attemptsNow < MAX_SEND_ATTEMPTS
        ? computeNextRetryAt(finishNow, attemptsNow, sent.retryAfterSec)
        : null;
    await conditionalPatchDrawStrict(
      sb,
      fetchImpl,
      {
        draw_date: `eq.${opts.date}`,
        session_id: `eq.${opts.session}`,
        channel_id: `eq.${config.channel_id}`,
        status: 'eq.claiming',
      },
      {
        status: 'failed' satisfies TelegramDrawPostStatus,
        attempts: nextAttempts,
        next_retry_at: nextRetryAt,
        last_error: sent.error || 'Telegram send failed',
        updated_at: finishNow.toISOString(),
      }
    );
    return 'failed';
  } catch {
    return 'failed';
  }
}

export default createTelegramResultBotHandler();
