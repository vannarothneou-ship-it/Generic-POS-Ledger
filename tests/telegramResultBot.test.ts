import assert from 'node:assert/strict';
import test from 'node:test';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  clearResultsCache,
  getOfficialResults,
  isSessionRecordComplete,
  type GetResultsOptions,
} from '../server/officialResultsService.ts';
import {
  clearTelegramBotRateLimits,
  createTelegramResultBotHandler,
  MAX_SEND_ATTEMPTS,
  maybeAutoPostCompletedResult,
} from '../server/telegramResultBotHandler.ts';
import { renderServerResultSlipPng } from '../server/serverSlipPngRenderer.ts';
import { LIVE_WINDOWS } from '../src/utils/drawSchedule.ts';
import {
  DEFAULT_KH_CAPTION_TEMPLATE,
  DEFAULT_VN_CAPTION_TEMPLATE,
  type TelegramBotConfigRecord,
  type TelegramPostedDrawRecord,
} from '../src/utils/telegramCaption.ts';
import type { OfficialResultsApiResponse } from '../src/utils/officialResultsParser.ts';
import type { ChannelMatrixMap, PostId, SessionId, WindowReferenceRecord } from '../src/types/pos.ts';
import { createEmptyChannelMatrixMap } from '../src/utils/settlementEngine.ts';

// ── Test Harness (Fake Clock + Mocked Supabase CAS + Mocked Telegram + Auth) ─

function phnomPenhDate(dateISO: string, hhmmss: string): Date {
  return new Date(`${dateISO}T${hhmmss}+07:00`);
}

function makeMockRes() {
  const headers: Record<string, string> = {};
  let body = '';
  const res = {
    statusCode: 200,
    setHeader(name: string, val: string) {
      headers[name.toLowerCase()] = String(val);
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
    },
  };
  return {
    res: res as unknown as ServerResponse,
    headers,
    getBody: () => body,
    getJson: () => JSON.parse(body || '{}') as Record<string, unknown>,
  };
}

function makeReq(opts: {
  method?: string;
  url?: string;
  headers?: Record<string, string>;
  body?: unknown;
  ip?: string;
}): IncomingMessage & { body?: unknown } {
  const lowered: Record<string, string> = {};
  for (const [k, v] of Object.entries(opts.headers ?? {})) {
    lowered[k.toLowerCase()] = v;
  }
  return {
    method: opts.method ?? 'GET',
    url: opts.url ?? '/api/telegram-result-bot',
    headers: lowered,
    body: opts.body,
    socket: { remoteAddress: opts.ip ?? '10.0.0.1' },
  } as unknown as IncomingMessage & { body?: unknown };
}

interface MockTelegramCall {
  method: 'sendMessage' | 'sendPhoto';
  chatId: string;
  text: string;
  photoBytes?: Uint8Array;
}

class MockBotEnvironment {
  now: Date;
  config: TelegramBotConfigRecord;
  configRowExists = true;
  draws: TelegramPostedDrawRecord[] = [];
  telegramCalls: MockTelegramCall[] = [];
  telegramHandler?: (
    call: MockTelegramCall,
    attemptIdx: number
  ) => Response | Promise<Response>;
  supabaseFailStatus: number | null = null;
  sqlTablesMissing = false;
  enableStorageApi = false;
  storageBuckets = new Map<string, { public: boolean }>();
  storageObjects = new Map<string, string>();
  storageAuthHeadersSeen: Array<{ apikey: string | null; authorization: string | null }> = [];
  authUsers: Record<string, { id: string; email?: string }> = {
    'valid-admin-jwt': { id: 'admin-uuid-1', email: 'owner@example.com' },
    'valid-user-jwt': { id: 'regular-user-uuid', email: 'staff@example.com' },
  };
  env: NodeJS.ProcessEnv;
  private nextId = 1;
  private nextMsgId = 1000;

  constructor(initialNow: Date) {
    this.now = initialNow;
    this.config = {
      id: 'default',
      channel_id: '@vnresult168',
      enabled: true,
      image_layout: '4up',
      vn_caption_template: DEFAULT_VN_CAPTION_TEMPLATE,
      kh_caption_template: DEFAULT_KH_CAPTION_TEMPLATE,
      admin_user_ids: [],
      last_cron_at: null,
      last_heartbeat_alert_at: null,
    };
    this.env = {
      SUPABASE_URL: 'https://mock.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-key',
      TELEGRAM_BOT_TOKEN: '123456:MOCK_SECRET_TOKEN_XYZ',
      TELEGRAM_CRON_SECRET: 'super-secret-cron-token-32bytes',
      TELEGRAM_ADMIN_USER_IDS: 'admin-uuid-1,admin-uuid-2',
      TELEGRAM_CHANNEL_ID: '@vnresult168',
      TELEGRAM_OWNER_CHAT_ID: '999000111',
      TELEGRAM_STABILITY_MS: '10000',
    };
  }

  advanceSeconds(sec: number) {
    this.now = new Date(this.now.getTime() + sec * 1000);
  }

  advanceMinutes(min: number) {
    this.advanceSeconds(min * 60);
  }

  createFetch(): typeof fetch {
    return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const u = new URL(urlStr);
      const method = (init?.method ?? 'GET').toUpperCase();
      const headers = new Headers(init?.headers);

      // 1. Supabase Auth verification
      if (u.origin === 'https://mock.supabase.co' && u.pathname === '/auth/v1/user') {
        const auth = headers.get('authorization') || '';
        const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
        const user = this.authUsers[token];
        if (!user) {
          return new Response(JSON.stringify({ error: 'invalid_jwt' }), { status: 401 });
        }
        return new Response(JSON.stringify(user), { status: 200 });
      }

      // 2. Supabase REST (must use service role key!)
      if (u.origin === 'https://mock.supabase.co' && u.pathname.startsWith('/rest/v1/')) {
        if (headers.get('apikey') !== this.env.SUPABASE_SERVICE_ROLE_KEY) {
          return new Response(JSON.stringify({ message: 'Forbidden: anon not allowed' }), { status: 403 });
        }
        if (this.supabaseFailStatus) {
          return new Response(JSON.stringify({ message: 'Simulated DB outage' }), {
            status: this.supabaseFailStatus,
          });
        }
        if (this.sqlTablesMissing) {
          return new Response(
            JSON.stringify({
              code: 'PGRST205',
              message: "Could not find the table 'public.telegram_bot_config' in the schema cache",
            }),
            { status: 404 }
          );
        }

        const table = u.pathname.replace('/rest/v1/', '');

        if (table === 'telegram_bot_config') {
          if (method === 'GET') {
            return new Response(JSON.stringify(this.configRowExists ? [this.config] : []), { status: 200 });
          }
          if (method === 'PATCH') {
            const prefer = headers.get('prefer') || '';
            if (!this.configRowExists) {
              return new Response(prefer.includes('return=representation') ? JSON.stringify([]) : null, {
                status: prefer.includes('return=representation') ? 200 : 204,
              });
            }
            const adminFilter = u.searchParams.get('admin_user_ids');
            if (adminFilter === 'eq.{}' && (this.config.admin_user_ids?.length ?? 0) > 0) {
              return new Response(JSON.stringify([]), { status: 200 });
            }
            const patch = JSON.parse(String(init?.body || '{}')) as Partial<TelegramBotConfigRecord>;
            this.config = { ...this.config, ...patch };
            if (prefer.includes('return=representation')) {
              return new Response(JSON.stringify([this.config]), { status: 200 });
            }
            return new Response(null, { status: 204 });
          }
          if (method === 'POST') {
            const payload = JSON.parse(String(init?.body || '{}')) as Partial<TelegramBotConfigRecord>;
            this.config = { ...this.config, ...payload, id: 'default' };
            this.configRowExists = true;
            return new Response(JSON.stringify([this.config]), { status: 201 });
          }
        }

        if (table === 'telegram_posted_draws') {
          if (method === 'GET') {
            const filtered = this.filterRows(u.searchParams);
            return new Response(JSON.stringify(filtered), { status: 200 });
          }
          if (method === 'POST') {
            const payload = JSON.parse(String(init?.body || '{}')) as Partial<TelegramPostedDrawRecord>;
            const prefer = headers.get('prefer') || '';
            const existingIdx = this.draws.findIndex(
              (r) =>
                r.draw_date === payload.draw_date &&
                r.session_id === payload.session_id &&
                r.channel_id === payload.channel_id
            );
            if (existingIdx >= 0 && prefer.includes('ignore-duplicates')) {
              return new Response(JSON.stringify([]), { status: 201 });
            }
            const row: TelegramPostedDrawRecord = {
              id: `row-${this.nextId++}`,
              draw_date: String(payload.draw_date),
              session_id: String(payload.session_id),
              channel_id: String(payload.channel_id),
              status: payload.status ?? 'observing',
              attempts: payload.attempts ?? 0,
              next_retry_at: payload.next_retry_at ?? null,
              last_error: payload.last_error ?? null,
              payload_hash: payload.payload_hash ?? null,
              result_detected_at: payload.result_detected_at ?? null,
              telegram_message_id: payload.telegram_message_id ?? null,
              caption_used: payload.caption_used ?? null,
              posted_at: payload.posted_at ?? null,
              latency_ms: payload.latency_ms ?? null,
              partial_alerted_at: payload.partial_alerted_at ?? null,
              updated_at: payload.updated_at ?? this.now.toISOString(),
            };
            if (existingIdx >= 0) {
              this.draws[existingIdx] = row;
            } else {
              this.draws.push(row);
            }
            return new Response(JSON.stringify([row]), { status: 201 });
          }
          if (method === 'PATCH') {
            // Atomic synchronous filter + update (models Postgres row-level locking)
            const matched = this.filterRows(u.searchParams);
            const patch = JSON.parse(String(init?.body || '{}')) as Partial<TelegramPostedDrawRecord>;
            const updated: TelegramPostedDrawRecord[] = [];
            for (const row of matched) {
              Object.assign(row, patch);
              updated.push({ ...row });
            }
            return new Response(JSON.stringify(updated), { status: 200 });
          }
        }
      }

      // 2b. Supabase Storage API (opt-in simulation for zero-SQL private bucket fallback)
      if (this.enableStorageApi && u.origin === 'https://mock.supabase.co' && u.pathname.startsWith('/storage/v1/')) {
        const apikey = headers.get('apikey');
        const authorization = headers.get('authorization');
        this.storageAuthHeadersSeen.push({ apikey, authorization });
        if (apikey !== this.env.SUPABASE_SERVICE_ROLE_KEY) {
          return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });
        }
        if (this.env.SUPABASE_SERVICE_ROLE_KEY?.startsWith('sb_secret_') && authorization) {
          return new Response(
            JSON.stringify({ error: 'Invalid JWT: Authorization header must not be sent with sb_secret_ keys' }),
            { status: 400 }
          );
        }

        // GET /storage/v1/bucket/:id
        const bucketGetMatch = u.pathname.match(/^\/storage\/v1\/bucket\/([^/]+)$/);
        if (bucketGetMatch && method === 'GET') {
          const bucketId = decodeURIComponent(bucketGetMatch[1]);
          const bucket = this.storageBuckets.get(bucketId);
          if (!bucket) {
            return new Response(JSON.stringify({ statusCode: '404', error: 'Bucket not found' }), {
              status: 400,
            });
          }
          return new Response(JSON.stringify({ id: bucketId, name: bucketId, public: bucket.public }), {
            status: 200,
          });
        }

        // POST /storage/v1/bucket
        if (u.pathname === '/storage/v1/bucket' && method === 'POST') {
          const body = JSON.parse(String(init?.body || '{}')) as { id?: string; name?: string; public?: boolean };
          const id = body.id || body.name || '';
          if (this.storageBuckets.has(id)) {
            return new Response(JSON.stringify({ statusCode: '409', error: 'Duplicate' }), { status: 409 });
          }
          this.storageBuckets.set(id, { public: Boolean(body.public) });
          return new Response(JSON.stringify({ name: id }), { status: 200 });
        }

        // POST /storage/v1/object/list/:bucket
        const listMatch = u.pathname.match(/^\/storage\/v1\/object\/list\/([^/]+)$/);
        if (listMatch && method === 'POST') {
          const bucketId = decodeURIComponent(listMatch[1]);
          if (!this.storageBuckets.has(bucketId)) {
            return new Response(JSON.stringify({ statusCode: '404', error: 'Bucket not found' }), { status: 400 });
          }
          const body = JSON.parse(String(init?.body || '{}')) as { prefix?: string };
          const prefix = (body.prefix || '').replace(/^\/+|\/+$/g, '');
          const needle = prefix ? `${bucketId}/${prefix}/` : `${bucketId}/`;
          const names: Array<{ name: string }> = [];
          for (const key of this.storageObjects.keys()) {
            if (key.startsWith(needle)) {
              const rest = key.slice(needle.length);
              if (rest && !rest.includes('/')) {
                names.push({ name: rest });
              }
            }
          }
          return new Response(JSON.stringify(names), { status: 200 });
        }

        // GET / POST /storage/v1/object/:bucket/:path...
        const objMatch = u.pathname.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/);
        if (objMatch) {
          const bucketId = decodeURIComponent(objMatch[1]);
          const objPath = objMatch[2]
            .split('/')
            .map((s) => decodeURIComponent(s))
            .join('/');
          if (!this.storageBuckets.has(bucketId)) {
            return new Response(JSON.stringify({ statusCode: '404', error: 'Bucket not found' }), { status: 400 });
          }
          const fullKey = `${bucketId}/${objPath}`;
          if (method === 'GET') {
            const val = this.storageObjects.get(fullKey);
            if (val === undefined) {
              return new Response(JSON.stringify({ statusCode: '404', error: 'not_found' }), { status: 400 });
            }
            return new Response(val, { status: 200, headers: { 'Content-Type': 'application/json' } });
          }
          if (method === 'POST') {
            const upsert = (headers.get('x-upsert') || '').toLowerCase() === 'true';
            if (!upsert && this.storageObjects.has(fullKey)) {
              return new Response(
                JSON.stringify({ statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }),
                { status: 409 }
              );
            }
            this.storageObjects.set(fullKey, String(init?.body ?? ''));
            return new Response(JSON.stringify({ Key: fullKey }), { status: 200 });
          }
        }
      }

      // 3. Telegram Bot API
      if (u.origin === 'https://api.telegram.org') {
        const isPhoto = u.pathname.endsWith('/sendPhoto');
        let chatId = '';
        let text = '';
        let photoBytes: Uint8Array | undefined;
        if (isPhoto && init?.body instanceof FormData) {
          chatId = String(init.body.get('chat_id') ?? '');
          text = String(init.body.get('caption') ?? '');
          const photoField = init.body.get('photo');
          if (photoField instanceof Blob) {
            photoBytes = new Uint8Array(await photoField.arrayBuffer());
          }
        } else {
          const body = JSON.parse(String(init?.body || '{}')) as { chat_id?: string; text?: string };
          chatId = String(body.chat_id ?? '');
          text = String(body.text ?? '');
        }
        const call: MockTelegramCall = {
          method: isPhoto ? 'sendPhoto' : 'sendMessage',
          chatId,
          text,
          photoBytes,
        };
        const idx = this.telegramCalls.length;
        this.telegramCalls.push(call);
        if (this.telegramHandler) {
          return this.telegramHandler(call, idx);
        }
        return new Response(
          JSON.stringify({ ok: true, result: { message_id: this.nextMsgId++ } }),
          { status: 200 }
        );
      }

      throw new Error(`Unexpected fetch URL in mock test: ${urlStr}`);
    }) as typeof fetch;
  }

  private filterRows(params: URLSearchParams): TelegramPostedDrawRecord[] {
    return this.draws.filter((row) => {
      for (const [k, raw] of params.entries()) {
        if (k === 'order' || k === 'limit' || k === 'on_conflict') continue;
        if (!raw.startsWith('eq.')) continue;
        const expected = raw.slice(3);
        const actual = (row as unknown as Record<string, unknown>)[k];
        if (String(actual ?? '') !== expected) return false;
      }
      return true;
    });
  }
}

// ── Synthetic Complete / Partial Record Builders ─────────────────────────────

function makeCompleteVnDaytimeRecord(
  date: string,
  session: SessionId,
  opts: { loCount?: number; omitPost?: PostId; variant?: string } = {}
): WindowReferenceRecord {
  const posts: ChannelMatrixMap = createEmptyChannelMatrixMap();
  const v = opts.variant ?? '0';
  const allDayPosts: PostId[] = ['A', 'B', 'C', 'D', 'F', 'I', 'N', 'K', 'P', 'O', 'Z'];
  allDayPosts.forEach((p, idx) => {
    if (p === opts.omitPost) return;
    posts[p] = {
      twoDigit: String(idx).padStart(2, '0'),
      threeDigit: `${v}${String(idx).padStart(2, '0')}`,
    };
  });
  const totalLo = opts.loCount ?? (session === 'VN_1314' ? 12 : 15);
  const lo = Array.from({ length: 15 }, (_, i) =>
    i < totalLo ? `0${String(i + 1).padStart(2, '0')}${v}` : ''
  );
  return {
    key: `${date}_${session}`,
    date,
    session,
    status: 'DRAFT',
    posts,
    postOverrides: {},
    activeMainRegionId: 'S1',
    regions: {
      S1: {
        id: 'S1',
        name: `${session} · S1`,
        tiers: {
          tier8: [posts.A.twoDigit],
          tier7: [posts.A.threeDigit],
          tier6: [lo[0], lo[1], lo[2]],
          tier5: [lo[3]],
          tier4: [lo[4], lo[5], lo[6], lo[7], lo[8], lo[9], lo[10]],
          tier3: [lo[11], lo[12]],
          tier2: [lo[13]],
          tier1: [lo[14]],
          primary: [`0${v}1234`],
        },
      },
    },
  };
}

function makeCompleteKhRecord(date: string, session: SessionId, variant = '0'): WindowReferenceRecord {
  const posts = createEmptyChannelMatrixMap();
  (['A', 'B', 'C', 'D'] as const).forEach((p, idx) => {
    posts[p] = {
      twoDigit: `0${idx}`,
      threeDigit: `${variant}0${idx}`,
    };
  });
  return {
    key: `${date}_${session}`,
    date,
    session,
    status: 'DRAFT',
    posts,
    postOverrides: {},
  };
}

function makeBkhlotteryDaytimeJson(opts: {
  includePoz: boolean;
  loCount: number;
  omitPost?: string;
}): string {
  const groups: Record<string, { result_2d?: string; result_3d?: string; result_lo?: string }> = {};
  const postKeys = opts.includePoz
    ? ['A', 'B', 'C', 'D', 'F', 'I', 'N', 'K', 'P', 'O', 'Z']
    : ['A', 'B', 'C', 'D', 'F', 'I', 'N', 'K'];
  postKeys.forEach((p, i) => {
    if (p === opts.omitPost) return;
    groups[p] = {
      result_2d: String(i).padStart(2, '0'),
      result_3d: `0${String(i).padStart(2, '0')}`,
    };
  });
  for (let i = 1; i <= opts.loCount; i++) {
    groups[`LO${i}`] = { result_lo: `00${String(i).padStart(2, '0')}` };
  }
  return JSON.stringify({ success: true, groups });
}

// ── Tests ────────────────────────────────────────────────────────────────────

test('1. On-time ASAP delivery: posts once immediately after 2 identical complete polls (>= 10s apart) with latency', async () => {
  clearTelegramBotRateLimits();
  const mock = new MockBotEnvironment(phnomPenhDate('2026-12-11', '15:32:00'));
  const vn1530 = makeCompleteVnDaytimeRecord('2026-12-11', 'VN_1530');

  const handler = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: mock.env,
    getResults: async ({ date, session }) => {
      if (session === 'VN_1530') {
        return {
          status: 'LIVE',
          drawDate: date,
          session,
          fetchedAt: mock.now.toISOString(),
          sourceLabel: 'Thinhnam 3:30 PM',
          provider: 'bkhlottery.cc',
          cached: false,
          complete: true,
          record: vn1530,
        };
      }
      return {
        status: 'UNAVAILABLE',
        drawDate: date,
        session,
        fetchedAt: mock.now.toISOString(),
        sourceLabel: session,
        provider: 'mock',
        cached: false,
      };
    },
  });

  // Poll 1 at 15:32:00: detects complete result, enters 'observing' (0 Telegram posts yet)
  const r1 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    r1.res
  );
  assert.equal(r1.res.statusCode, 200);
  assert.deepEqual(r1.getJson().posted, []);
  assert.deepEqual(r1.getJson().observing, ['VN_1530']);
  assert.equal(mock.telegramCalls.length, 0);

  // Poll 2 at 15:32:15 (15s later >= 10s stability): confirms hash, posts ONCE with 15s latency!
  mock.advanceSeconds(15);
  const r2 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    r2.res
  );
  assert.equal(r2.res.statusCode, 200);
  assert.deepEqual(r2.getJson().posted, ['VN_1530']);
  assert.equal(mock.telegramCalls.length, 1);
  assert.equal(mock.telegramCalls[0].method, 'sendPhoto');
  assert.equal(mock.telegramCalls[0].chatId, '@vnresult168');
  // Valid 200-DPI 4-Up A4 PNG slip attached (2338×1654) + clean premade caption (no raw text dump)
  const photo = mock.telegramCalls[0].photoBytes;
  assert.ok(photo && photo.length > 20_000, 'Expected valid A4 slip PNG photo payload');
  assert.deepEqual(Array.from(photo.slice(0, 4)), [0x89, 0x50, 0x4e, 0x47]);
  const view = new DataView(photo.buffer, photo.byteOffset, photo.byteLength);
  assert.equal(view.getUint32(16), 2338);
  assert.equal(view.getUint32(20), 1654);
  assert.match(mock.telegramCalls[0].text, /A: 00-000 \| B: 01-001 \| C: 02-002 \| D: 03-003/);
  assert.doesNotMatch(mock.telegramCalls[0].text, /Lo \(15\):/);

  const row = mock.draws.find((d) => d.session_id === 'VN_1530');
  assert.equal(row?.status, 'posted');
  assert.equal(row?.latency_ms, 15_000);

  // Poll 3 at 15:32:30: already posted -> zero additional sends
  mock.advanceSeconds(15);
  const r3 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    r3.res
  );
  assert.deepEqual(r3.getJson().posted, []);
  assert.equal(mock.telegramCalls.length, 1);
});

test('2. Scheduler outage then recovery: late sessions (>20m past window) are skipped_late with zero upstream fetch, no burst', async () => {
  clearTelegramBotRateLimits();
  // Recovery at 13:35 UTC+7: KH_NEW_0845, VN_0930, VN_1030, KH_NEW_1035, VN_1130, VN_1230 are all >20m past end!
  // Only KH_NEW_1300 (ends 13:20 -> within 20m lookback) and VN_1314 (13:15-13:50 -> open) should be polled!
  const mock = new MockBotEnvironment(phnomPenhDate('2026-12-11', '13:35:00'));
  const fetchedSessions: SessionId[] = [];

  const handler = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: mock.env,
    getResults: async ({ date, session }) => {
      fetchedSessions.push(session);
      const record = session.startsWith('KH_')
        ? makeCompleteKhRecord(date, session)
        : makeCompleteVnDaytimeRecord(date, session);
      return {
        status: 'LIVE',
        drawDate: date,
        session,
        fetchedAt: mock.now.toISOString(),
        sourceLabel: session,
        provider: 'mock',
        cached: false,
        complete: true,
        record,
      };
    },
  });

  const r1 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    r1.res
  );
  const body1 = r1.getJson();
  const skippedLate = body1.skippedLate as string[];
  assert.ok(skippedLate.includes('KH_NEW_0845'));
  assert.ok(skippedLate.includes('VN_0930'));
  assert.ok(skippedLate.includes('VN_1030'));
  assert.ok(skippedLate.includes('VN_1130'));
  assert.ok(skippedLate.includes('VN_1230'));
  // Zero upstream fetches for late or future sessions!
  assert.deepEqual(fetchedSessions.sort(), ['KH_NEW_1300', 'VN_1314']);
  assert.equal(mock.telegramCalls.length, 0);

  // Confirm after 15s: only KH_NEW_1300 and VN_1314 post (<= 2 per run, separate KH and VN posts!)
  mock.advanceSeconds(15);
  const r2 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    r2.res
  );
  assert.deepEqual((r2.getJson().posted as string[]).sort(), ['KH_NEW_1300', 'VN_1314']);
  assert.equal(mock.telegramCalls.length, 2);
});

test('3. Two concurrent cron calls: atomic claim ensures exactly ONE Telegram send per session', async () => {
  clearTelegramBotRateLimits();
  const mock = new MockBotEnvironment(phnomPenhDate('2026-12-11', '15:35:00'));
  const vn1530 = makeCompleteVnDaytimeRecord('2026-12-11', 'VN_1530');

  const handler = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: mock.env,
    getResults: async ({ date, session }) => ({
      status: session === 'VN_1530' ? 'LIVE' : 'UNAVAILABLE',
      drawDate: date,
      session,
      fetchedAt: mock.now.toISOString(),
      sourceLabel: session,
      provider: 'mock',
      cached: false,
      complete: session === 'VN_1530',
      record: session === 'VN_1530' ? vn1530 : undefined,
    }),
  });

  // First poll observes
  const rObs = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    rObs.res
  );
  assert.equal(mock.telegramCalls.length, 0);

  // Advance 15s and fire TWO overlapping cron runs concurrently!
  mock.advanceSeconds(15);
  const rA = makeMockRes();
  const rB = makeMockRes();
  await Promise.all([
    handler(
      makeReq({
        method: 'POST',
        url: '/api/telegram-result-bot?action=cron',
        headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
        ip: '10.0.0.10',
      }),
      rA.res
    ),
    handler(
      makeReq({
        method: 'POST',
        url: '/api/telegram-result-bot?action=cron',
        headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
        ip: '10.0.0.11',
      }),
      rB.res
    ),
  ]);

  assert.equal(mock.telegramCalls.length, 1, 'Exactly one Telegram send across concurrent cron calls');
  const totalPosted =
    (rA.getJson().posted as string[]).length + (rB.getJson().posted as string[]).length;
  assert.equal(totalPosted, 1);
});

test('4. Fail-closed dedupe: missing service-role key or Supabase error returns 503 with zero posts', async () => {
  clearTelegramBotRateLimits();
  const mock = new MockBotEnvironment(phnomPenhDate('2026-12-11', '15:35:00'));

  // Case A: service-role key missing (even when anon key IS set!)
  const envNoServiceKey: NodeJS.ProcessEnv = {
    ...mock.env,
    SUPABASE_SERVICE_ROLE_KEY: '',
    SUPABASE_ANON_KEY: 'anon-key-must-never-be-used',
    VITE_SUPABASE_ANON_KEY: 'anon-key-must-never-be-used',
  };
  const hNoKey = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: envNoServiceKey,
  });
  const rNoKey = makeMockRes();
  await hNoKey(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    rNoKey.res
  );
  assert.equal(rNoKey.res.statusCode, 503);
  assert.equal(mock.telegramCalls.length, 0);

  // Case B: Supabase REST returns 500
  mock.supabaseFailStatus = 500;
  const hDbErr = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: mock.env,
  });
  const rDbErr = makeMockRes();
  await hDbErr(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    rDbErr.res
  );
  assert.equal(rDbErr.res.statusCode, 503);
  assert.equal(mock.telegramCalls.length, 0);
});

test('5. Partial results never post; changing hash resets stability; stuck partial alerts owner once after 15m', async () => {
  clearTelegramBotRateLimits();
  // VN_1530 window ends at 15:50 -> 15m after end is 16:05
  const mock = new MockBotEnvironment(phnomPenhDate('2026-12-11', '15:40:00'));
  let currentRecord = makeCompleteVnDaytimeRecord('2026-12-11', 'VN_1530', { loCount: 14 });
  let currentComplete = false;

  const handler = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: mock.env,
    getResults: async ({ date, session }) => {
      if (session !== 'VN_1530') {
        return {
          status: 'UNAVAILABLE',
          drawDate: date,
          session,
          fetchedAt: mock.now.toISOString(),
          sourceLabel: session,
          provider: 'mock',
          cached: false,
        };
      }
      return {
        status: 'LIVE',
        drawDate: date,
        session,
        fetchedAt: mock.now.toISOString(),
        sourceLabel: 'VN_1530',
        provider: 'mock',
        cached: false,
        complete: currentComplete,
        record: currentRecord,
      };
    },
  });

  // 14 of 15 Lo numbers: strict completeness rejects it even though > 24 slots are filled!
  assert.equal(isSessionRecordComplete(currentRecord, '2026-12-11', 'VN_1530'), false);

  const rPartial = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    rPartial.res
  );
  assert.equal(mock.telegramCalls.length, 0);

  // Advance to 16:06 (16m past 15:50 window end, scheduler healthy) while still partial -> alerts OWNER once, NOT channel!
  mock.now = phnomPenhDate('2026-12-11', '16:06:00');
  mock.config.last_cron_at = phnomPenhDate('2026-12-11', '16:05:45').toISOString();
  const rAlert1 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    rAlert1.res
  );
  assert.equal(mock.telegramCalls.length, 1);
  assert.equal(mock.telegramCalls[0].chatId, '999000111', 'Alert goes to owner chat, not channel');
  assert.match(mock.telegramCalls[0].text, /Partial result alert/i);

  // Second poll while still partial -> does NOT spam owner again
  mock.advanceSeconds(30);
  const rAlert2 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    rAlert2.res
  );
  assert.equal(mock.telegramCalls.length, 1);

  // Now complete result arrives (variant A), then mutates to variant B before stabilizing -> must wait!
  currentRecord = makeCompleteVnDaytimeRecord('2026-12-11', 'VN_1530', { loCount: 15, variant: '1' });
  currentComplete = true;
  mock.advanceSeconds(15);
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    makeMockRes().res
  );
  assert.equal(mock.telegramCalls.length, 1);

  // Variant mutates on next poll -> resets hash timer, still no channel post!
  currentRecord = makeCompleteVnDaytimeRecord('2026-12-11', 'VN_1530', { loCount: 15, variant: '2' });
  mock.advanceSeconds(15);
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    makeMockRes().res
  );
  assert.equal(mock.telegramCalls.length, 1);

  // Variant B holds steady for 15s -> NOW posts to channel!
  mock.advanceSeconds(15);
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    makeMockRes().res
  );
  assert.equal(mock.telegramCalls.length, 2);
  assert.equal(mock.telegramCalls[1].chatId, '@vnresult168');
});

test('6. VN_1530 (11 posts + 15 Lo) & VN_1314 (8 posts + 12 Lo) strict completeness & LIVE_WINDOWS via officialResultsService', async () => {
  clearResultsCache();
  assert.deepEqual(LIVE_WINDOWS.VN_1530, { start: 15 * 60 + 15, end: 15 * 60 + 50 });

  const requestedUrls: string[] = [];
  // VN_1530 with only 14 Lo (even though > 24 total parsed values!) -> incomplete
  const partial1530 = await getOfficialResults({
    date: '2026-12-11',
    session: 'VN_1530',
    refresh: true,
    fetchText: async (url) => {
      requestedUrls.push(url);
      return makeBkhlotteryDaytimeJson({ includePoz: true, loCount: 14 });
    },
  });
  assert.ok(requestedUrls[0].includes('code=tc&slot=03%3A30%20PM'), 'VN_1530 queries 03:30 PM tc slot');
  assert.equal(partial1530.complete, false, 'VN_1530 with 14/15 Lo must be incomplete');

  // VN_1530 with 11 posts + 15 Lo -> complete!
  const full1530 = await getOfficialResults({
    date: '2026-12-11',
    session: 'VN_1530',
    refresh: true,
    fetchText: async () => makeBkhlotteryDaytimeJson({ includePoz: true, loCount: 15 }),
  });
  assert.equal(full1530.complete, true, 'VN_1530 with 11 posts + 15 Lo must be complete');

  // VN_1314 with 11/12 Lo -> incomplete; with 12/12 Lo -> complete!
  const partial1314 = await getOfficialResults({
    date: '2026-12-11',
    session: 'VN_1314',
    refresh: true,
    fetchText: async () => makeBkhlotteryDaytimeJson({ includePoz: false, loCount: 11 }),
  });
  assert.equal(partial1314.complete, false, 'VN_1314 with 11/12 Lo must be incomplete');

  const full1314 = await getOfficialResults({
    date: '2026-12-11',
    session: 'VN_1314',
    refresh: true,
    fetchText: async () => makeBkhlotteryDaytimeJson({ includePoz: false, loCount: 12 }),
  });
  assert.equal(full1314.complete, true, 'VN_1314 with 8 posts + 12 Lo must be complete');
});

test('7. Security: fail-closed cron secret, header-only, admin JWT allow-list, channelId override ignored, size caps', async () => {
  clearTelegramBotRateLimits();
  const mock = new MockBotEnvironment(phnomPenhDate('2026-12-11', '15:35:00'));

  // 7a. Cron fails closed (503) if TELEGRAM_CRON_SECRET is missing
  const hNoSecret = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: { ...mock.env, TELEGRAM_CRON_SECRET: '' },
  });
  const rNoSecret = makeMockRes();
  await hNoSecret(makeReq({ method: 'GET', url: '/api/telegram-result-bot?action=cron' }), rNoSecret.res);
  assert.equal(rNoSecret.res.statusCode, 503);

  const handler = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: mock.env,
  });

  // 7b. Cron rejects query-string ?secret= (must be header-only!)
  const rQuerySecret = makeMockRes();
  await handler(
    makeReq({
      method: 'GET',
      url: `/api/telegram-result-bot?action=cron&secret=${mock.env.TELEGRAM_CRON_SECRET}`,
    }),
    rQuerySecret.res
  );
  assert.equal(rQuerySecret.res.statusCode, 401);

  // 7c. Cron rejects wrong header secret
  const rWrongSecret = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': 'wrong-secret' },
    }),
    rWrongSecret.res
  );
  assert.equal(rWrongSecret.res.statusCode, 401);

  // 7d. Anonymous GET ?action=status rejected (401; templates not leaked)
  const rAnonStatus = makeMockRes();
  await handler(makeReq({ method: 'GET', url: '/api/telegram-result-bot?action=status' }), rAnonStatus.res);
  assert.equal(rAnonStatus.res.statusCode, 401);
  assert.equal(rAnonStatus.getJson().config, undefined);

  // 7e. Valid non-admin JWT rejected (403)
  const rNonAdminStatus = makeMockRes();
  await handler(
    makeReq({
      method: 'GET',
      url: '/api/telegram-result-bot?action=status',
      headers: { authorization: 'Bearer valid-user-jwt' },
    }),
    rNonAdminStatus.res
  );
  assert.equal(rNonAdminStatus.res.statusCode, 403);

  // 7f. Anonymous POST post-now rejected (401)
  const rAnonPost = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      body: { action: 'post-now', session: 'VN_1530', date: '2026-12-11', channelId: '@evil' },
    }),
    rAnonPost.res
  );
  assert.equal(rAnonPost.res.statusCode, 401);
  assert.equal(mock.telegramCalls.length, 0);

  // 7g. Admin POST post-now IGNORES body.channelId override and sends strictly to server config channel
  const rAdminPost = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-admin-jwt' },
      body: {
        action: 'post-now',
        session: 'VN_1530',
        date: '2026-12-11',
        channelId: '@attacker_hijack_channel',
        caption: 'Manual test post',
      },
    }),
    rAdminPost.res
  );
  assert.equal(rAdminPost.res.statusCode, 200);
  assert.equal(rAdminPost.getJson().channelId, '@vnresult168');
  assert.equal(mock.telegramCalls.length, 1);
  assert.equal(mock.telegramCalls[0].chatId, '@vnresult168');

  // 7h. Oversized caption & invalid image rejected
  const rHugeCaption = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-admin-jwt' },
      body: {
        action: 'post-now',
        session: 'VN_1530',
        date: '2026-12-11',
        caption: 'x'.repeat(4001),
        force: true,
      },
    }),
    rHugeCaption.res
  );
  assert.equal(rHugeCaption.res.statusCode, 400);

  const rBadImg = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-admin-jwt' },
      body: {
        action: 'post-now',
        session: 'VN_1530',
        date: '2026-12-11',
        caption: 'Hi',
        imageBase64: Buffer.from('not-a-png-file').toString('base64'),
        force: true,
      },
    }),
    rBadImg.res
  );
  assert.equal(rBadImg.res.statusCode, 400);
});

test('8. Telegram 429 retry_after, 5xx bounded retries, and heartbeat >10m gap alert', async () => {
  clearTelegramBotRateLimits();
  const mock = new MockBotEnvironment(phnomPenhDate('2026-12-11', '15:32:00'));
  // Simulate a 15-minute scheduler gap prior to this cron run
  mock.config.last_cron_at = phnomPenhDate('2026-12-11', '15:17:00').toISOString();

  const vn1530 = makeCompleteVnDaytimeRecord('2026-12-11', 'VN_1530');
  let channelAttempts = 0;

  mock.telegramHandler = (call) => {
    if (call.chatId === '999000111') {
      return new Response(JSON.stringify({ ok: true, result: { message_id: 9001 } }), { status: 200 });
    }
    channelAttempts += 1;
    if (channelAttempts === 1) {
      return new Response(
        JSON.stringify({ ok: false, description: 'Too Many Requests', parameters: { retry_after: 45 } }),
        { status: 429 }
      );
    }
    if (channelAttempts === 2) {
      return new Response(JSON.stringify({ ok: false, description: 'Bad Gateway' }), { status: 502 });
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 2001 } }), { status: 200 });
  };

  const handler = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: mock.env,
    getResults: async ({ date, session }) => ({
      status: session === 'VN_1530' ? 'LIVE' : 'UNAVAILABLE',
      drawDate: date,
      session,
      fetchedAt: mock.now.toISOString(),
      sourceLabel: session,
      provider: 'mock',
      cached: false,
      complete: session === 'VN_1530',
      record: session === 'VN_1530' ? vn1530 : undefined,
    }),
  });

  // Poll 1: triggers heartbeat alert to owner + observes VN_1530
  const r1 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    r1.res
  );
  assert.equal(r1.getJson().heartbeatAlertSent, true);

  // Poll 2 (+15s): sends -> hits Telegram 429 retry_after=45s
  mock.advanceSeconds(15);
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    makeMockRes().res
  );
  assert.equal(channelAttempts, 1);
  assert.equal(mock.draws.find((d) => d.session_id === 'VN_1530')?.status, 'failed');

  // Poll 3 (+20s, BEFORE 45s retry_after expires): must NOT retry yet!
  mock.advanceSeconds(20);
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    makeMockRes().res
  );
  assert.equal(channelAttempts, 1, 'Honors Telegram 429 retry_after before retrying');

  // Poll 4 (+30s, total 50s > 45s): retries -> hits 502 (attempt 2, schedules backoff)
  mock.advanceSeconds(30);
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    makeMockRes().res
  );
  assert.equal(channelAttempts, 2);

  // Poll 5 (+40s, past 30s exponential backoff): retries -> succeeds!
  mock.advanceSeconds(40);
  const r5 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    r5.res
  );
  assert.equal(channelAttempts, 3);
  assert.deepEqual(r5.getJson().posted, ['VN_1530']);
  assert.equal(mock.draws.find((d) => d.session_id === 'VN_1530')?.status, 'posted');

  // Bounded retries check: permanent 502s stop after MAX_SEND_ATTEMPTS
  clearTelegramBotRateLimits();
  const mockBound = new MockBotEnvironment(phnomPenhDate('2026-12-11', '15:36:00'));
  let failCalls = 0;
  mockBound.telegramHandler = () => {
    failCalls += 1;
    return new Response(JSON.stringify({ ok: false, description: 'Internal error' }), { status: 500 });
  };
  const hBound = createTelegramResultBotHandler({
    fetchImpl: mockBound.createFetch(),
    now: () => mockBound.now,
    env: mockBound.env,
    getResults: async ({ date, session }: GetResultsOptions) => ({
      status: session === 'KH_NEW_1545' ? 'LIVE' : 'UNAVAILABLE',
      drawDate: date,
      session,
      fetchedAt: mockBound.now.toISOString(),
      sourceLabel: session,
      provider: 'mock',
      cached: false,
      complete: session === 'KH_NEW_1545',
      record: session === 'KH_NEW_1545' ? makeCompleteKhRecord(date, 'KH_NEW_1545') : undefined,
    }),
  });
  for (let i = 0; i < MAX_SEND_ATTEMPTS + 4; i++) {
    await hBound(
      makeReq({
        method: 'POST',
        url: '/api/telegram-result-bot?action=cron',
        headers: { 'x-cron-secret': mockBound.env.TELEGRAM_CRON_SECRET! },
        ip: `10.0.1.${i}`,
      }),
      makeMockRes().res
    );
    mockBound.advanceMinutes(6);
  }
  assert.equal(failCalls, MAX_SEND_ATTEMPTS, 'Stops retrying after MAX_SEND_ATTEMPTS');
});

test('9. One-time first-run admin claim locks after first user, and TELEGRAM_ADMIN_USER_IDS (UUID or email) overrides DB claim', async () => {
  clearTelegramBotRateLimits();
  const mock = new MockBotEnvironment(phnomPenhDate('2026-12-11', '15:35:00'));
  // Simulate deployment where TELEGRAM_ADMIN_USER_IDS is NOT set yet
  delete mock.env.TELEGRAM_ADMIN_USER_IDS;

  const handler = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: mock.env,
  });

  // 9a. Anonymous caller still rejected with 401 (never leaks config or claim)
  const rAnon = makeMockRes();
  await handler(makeReq({ method: 'GET', url: '/api/telegram-result-bot?action=status' }), rAnon.res);
  assert.equal(rAnon.res.statusCode, 401);
  assert.equal(rAnon.getJson().config, undefined);

  // 9b. First signed-in user gets 403 with needsAdminClaim=true and their verified userId
  const rNeedsClaim = makeMockRes();
  await handler(
    makeReq({
      method: 'GET',
      url: '/api/telegram-result-bot?action=status',
      headers: { authorization: 'Bearer valid-admin-jwt' },
    }),
    rNeedsClaim.res
  );
  assert.equal(rNeedsClaim.res.statusCode, 403);
  assert.equal(rNeedsClaim.getJson().needsAdminClaim, true);
  assert.equal(rNeedsClaim.getJson().currentUserId, 'admin-uuid-1');
  assert.equal(rNeedsClaim.getJson().currentUserEmail, 'owner@example.com');
  assert.equal(rNeedsClaim.getJson().config, undefined);

  // 9c. First signed-in user atomically claims admin access -> 200
  const rClaim1 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-admin-jwt' },
      body: { action: 'claim-admin' },
    }),
    rClaim1.res
  );
  assert.equal(rClaim1.res.statusCode, 200);
  assert.equal(rClaim1.getJson().claimedUserId, 'admin-uuid-1');

  // 9d. Claimed admin now accesses live status -> 200
  const rStatusOk = makeMockRes();
  await handler(
    makeReq({
      method: 'GET',
      url: '/api/telegram-result-bot?action=status',
      headers: { authorization: 'Bearer valid-admin-jwt' },
    }),
    rStatusOk.res
  );
  assert.equal(rStatusOk.res.statusCode, 200);
  assert.equal(rStatusOk.getJson().ok, true);

  // 9e. Second signed-in user CANNOT claim admin (locked!) and CANNOT view status
  const rClaim2 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-user-jwt' },
      body: { action: 'claim-admin' },
    }),
    rClaim2.res
  );
  assert.equal(rClaim2.res.statusCode, 403);

  const rOtherStatus = makeMockRes();
  await handler(
    makeReq({
      method: 'GET',
      url: '/api/telegram-result-bot?action=status',
      headers: { authorization: 'Bearer valid-user-jwt' },
    }),
    rOtherStatus.res
  );
  assert.equal(rOtherStatus.res.statusCode, 403);
  assert.equal(rOtherStatus.getJson().needsAdminClaim, undefined);

  // 9f. Setting TELEGRAM_ADMIN_USER_IDS (even by verified email) overrides DB-claimed admin
  const envEmailHandler = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: { ...mock.env, TELEGRAM_ADMIN_USER_IDS: 'staff@example.com' },
  });
  const rStaffAllowed = makeMockRes();
  await envEmailHandler(
    makeReq({
      method: 'GET',
      url: '/api/telegram-result-bot?action=status',
      headers: { authorization: 'Bearer valid-user-jwt' },
    }),
    rStaffAllowed.res
  );
  assert.equal(rStaffAllowed.res.statusCode, 200);

  const rPrevBlocked = makeMockRes();
  await envEmailHandler(
    makeReq({
      method: 'GET',
      url: '/api/telegram-result-bot?action=status',
      headers: { authorization: 'Bearer valid-admin-jwt' },
    }),
    rPrevBlocked.res
  );
  assert.equal(rPrevBlocked.res.statusCode, 403);
});

test('10. Verified admin can view status & manually push without SUPABASE_SERVICE_ROLE_KEY while cron stays fail-closed; envChecklist never leaks to anonymous', async () => {
  clearTelegramBotRateLimits();
  const mock = new MockBotEnvironment(phnomPenhDate('2026-12-11', '15:35:00'));
  const partialEnv: NodeJS.ProcessEnv = {
    ...mock.env,
    SUPABASE_SERVICE_ROLE_KEY: '',
    SUPABASE_ANON_KEY: 'mock-anon-key',
  };

  const handler = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: partialEnv,
  });

  // 10a. Anonymous status gets 401 and NEVER receives envChecklist
  const rAnon = makeMockRes();
  await handler(makeReq({ method: 'GET', url: '/api/telegram-result-bot?action=status' }), rAnon.res);
  assert.equal(rAnon.res.statusCode, 401);
  assert.equal(rAnon.getJson().envChecklist, undefined);

  // 10b. Verified allow-listed admin gets 200 with storageConfigured=false & boolean envChecklist
  const rStatus = makeMockRes();
  await handler(
    makeReq({
      method: 'GET',
      url: '/api/telegram-result-bot?action=status',
      headers: { authorization: 'Bearer valid-admin-jwt' },
    }),
    rStatus.res
  );
  assert.equal(rStatus.res.statusCode, 200);
  assert.equal(rStatus.getJson().storageConfigured, false);
  const checklist = rStatus.getJson().envChecklist as Record<string, boolean>;
  assert.equal(checklist.telegramBotToken, true);
  assert.equal(checklist.telegramAdminUserIds, true);
  assert.equal(checklist.supabaseServiceRoleKey, false);

  // 10c. Verified allow-listed admin CAN manually push (strictly to server TELEGRAM_CHANNEL_ID, ignoring body.channelId)
  const rPush = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-admin-jwt' },
      body: {
        action: 'post-now',
        session: 'VN_1530',
        date: '2026-12-11',
        channelId: '@attacker_channel',
        caption: 'Manual push without service role key',
      },
    }),
    rPush.res
  );
  assert.equal(rPush.res.statusCode, 200);
  assert.equal(rPush.getJson().channelId, '@vnresult168');
  assert.equal(rPush.getJson().storageRecorded, false);
  assert.equal(mock.telegramCalls.length, 1);
  assert.equal(mock.telegramCalls[0].chatId, '@vnresult168');

  // 10d. 24/7 cron STILL fails closed (503, zero additional Telegram calls) without SUPABASE_SERVICE_ROLE_KEY
  const rCron = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': partialEnv.TELEGRAM_CRON_SECRET! },
    }),
    rCron.res
  );
  assert.equal(rCron.res.statusCode, 503);
  assert.equal(mock.telegramCalls.length, 1);
});

test('11. Supports Supabase sb_secret_ keys without Bearer JWT header and surfaces missing-migration hint on status', async () => {
  clearTelegramBotRateLimits();
  const mock = new MockBotEnvironment(phnomPenhDate('2026-12-11', '15:35:00'));
  mock.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_mock_opaque_key_12345';

  const seenRestHeaders: Array<{ apikey: string | null; auth: string | null }> = [];
  const baseFetch = mock.createFetch();
  const spyFetch: typeof fetch = async (input, init) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.includes('/rest/v1/')) {
      const h = new Headers(init?.headers);
      seenRestHeaders.push({ apikey: h.get('apikey'), auth: h.get('authorization') });
    }
    return baseFetch(input, init);
  };

  const handler = createTelegramResultBotHandler({
    fetchImpl: spyFetch,
    now: () => mock.now,
    env: mock.env,
  });

  const rOk = makeMockRes();
  await handler(
    makeReq({
      method: 'GET',
      url: '/api/telegram-result-bot?action=status',
      headers: { authorization: 'Bearer valid-admin-jwt' },
    }),
    rOk.res
  );
  assert.equal(rOk.res.statusCode, 200);
  assert.ok(seenRestHeaders.length > 0);
  for (const h of seenRestHeaders) {
    assert.equal(h.apikey, 'sb_secret_mock_opaque_key_12345');
    assert.equal(h.auth, null, 'sb_secret_ key must NOT be sent in Authorization Bearer header');
  }

  // Missing-migration PostgREST 400 error unlocks status & manual push with schemaNeedsMigration=true while cron stays 503
  const hMissingCol = createTelegramResultBotHandler({
    fetchImpl: async (input, init) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.includes('/rest/v1/telegram_posted_draws')) {
        return new Response(
          JSON.stringify({ code: '42703', message: 'column telegram_posted_draws.updated_at does not exist' }),
          { status: 400 }
        );
      }
      return baseFetch(input, init);
    },
    now: () => mock.now,
    env: mock.env,
  });
  const rHint = makeMockRes();
  await hMissingCol(
    makeReq({
      method: 'GET',
      url: '/api/telegram-result-bot?action=status',
      headers: { authorization: 'Bearer valid-admin-jwt' },
    }),
    rHint.res
  );
  assert.equal(rHint.res.statusCode, 200);
  assert.equal(rHint.getJson().schemaNeedsMigration, true);
  assert.equal(rHint.getJson().storageConfigured, false);
  assert.equal(rHint.getJson().botConfigured, true);

  const rManualPush = makeMockRes();
  await hMissingCol(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-admin-jwt' },
      body: {
        action: 'post-now',
        session: 'VN_1530',
        date: '2026-12-11',
        caption: 'Manual push before migration',
      },
    }),
    rManualPush.res
  );
  assert.equal(rManualPush.res.statusCode, 200);
  assert.equal(rManualPush.getJson().storageRecorded, false);
  assert.equal(mock.telegramCalls.length, 1);

  const rCronBlocked = makeMockRes();
  await hMissingCol(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot?action=cron',
      headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
    }),
    rCronBlocked.res
  );
  assert.equal(rCronBlocked.res.statusCode, 503);
  assert.equal(mock.telegramCalls.length, 1);
});

test('12. Admin auto-tick runs 18-session deduped auto-push and save-config upserts premade caption templates across devices', async () => {
  clearTelegramBotRateLimits();
  const mock = new MockBotEnvironment(phnomPenhDate('2026-12-11', '15:35:00'));
  // Simulate a fresh Supabase table where telegram_bot_config default row was never seeded
  mock.configRowExists = false;

  const vn1530 = makeCompleteVnDaytimeRecord('2026-12-11', 'VN_1530');
  const handler = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: mock.env,
    getResults: async ({ date, session }) => ({
      status: session === 'VN_1530' ? 'LIVE' : 'UNAVAILABLE',
      drawDate: date,
      session,
      fetchedAt: mock.now.toISOString(),
      sourceLabel: session,
      provider: 'mock',
      cached: false,
      complete: session === 'VN_1530',
      record: session === 'VN_1530' ? vn1530 : undefined,
    }),
  });

  // 12a. Anonymous & non-admin callers cannot trigger auto-tick
  const rAnonTick = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      body: { action: 'auto-tick' },
    }),
    rAnonTick.res
  );
  assert.equal(rAnonTick.res.statusCode, 401);

  const rNonAdminTick = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-user-jwt' },
      body: { action: 'auto-tick' },
    }),
    rNonAdminTick.res
  );
  assert.equal(rNonAdminTick.res.statusCode, 403);

  // 12b. Admin saves custom premade descriptions on Desktop even when default row was missing -> upserts cleanly
  const customVnTemplate = 'DESKTOP_MOBILE_SYNC_VN {{time}} {{date}}\n{{results_block}}';
  const customKhTemplate = 'DESKTOP_MOBILE_SYNC_KH {{time}} {{date}}\n{{results_block}}';
  const rSave = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-admin-jwt' },
      body: {
        action: 'save-config',
        channel_id: '@vnresult168',
        enabled: true,
        image_layout: 'single',
        vn_caption_template: customVnTemplate,
        kh_caption_template: customKhTemplate,
      },
    }),
    rSave.res
  );
  assert.equal(rSave.res.statusCode, 200);
  assert.equal(mock.configRowExists, true);

  // Mobile/Tablet loads status -> gets the exact same premade templates & layout
  const rStatus = makeMockRes();
  await handler(
    makeReq({
      method: 'GET',
      url: '/api/telegram-result-bot?action=status',
      headers: { authorization: 'Bearer valid-admin-jwt' },
    }),
    rStatus.res
  );
  assert.equal(rStatus.res.statusCode, 200);
  const loadedCfg = rStatus.getJson().config as TelegramBotConfigRecord;
  assert.equal(loadedCfg.vn_caption_template, customVnTemplate);
  assert.equal(loadedCfg.kh_caption_template, customKhTemplate);
  assert.equal(loadedCfg.image_layout, 'single');

  // 12c. Verified Admin auto-tick Poll 1 observes VN_1530 (does not post before stability)
  const rTick1 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-admin-jwt' },
      body: { action: 'auto-tick' },
    }),
    rTick1.res
  );
  assert.equal(rTick1.res.statusCode, 200);
  assert.deepEqual(rTick1.getJson().posted, []);
  assert.equal(mock.telegramCalls.length, 0);
  assert.ok(mock.config.last_cron_at, 'auto-tick updates heartbeat timestamp');

  // Poll 2 (+15s): hash stabilized -> posts ONCE using the synced custom premade description!
  mock.advanceSeconds(15);
  const rTick2 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-admin-jwt' },
      body: { action: 'auto-tick' },
    }),
    rTick2.res
  );
  assert.equal(rTick2.res.statusCode, 200);
  assert.deepEqual(rTick2.getJson().posted, ['VN_1530']);
  assert.equal(mock.telegramCalls.length, 1);
  assert.ok(mock.telegramCalls[0].text.includes('DESKTOP_MOBILE_SYNC_VN'));

  // Poll 3 (+15s): already posted -> strictly deduped, never posts twice
  mock.advanceSeconds(15);
  const rTick3 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-admin-jwt' },
      body: { action: 'auto-tick' },
    }),
    rTick3.res
  );
  assert.equal(rTick3.res.statusCode, 200);
  assert.deepEqual(rTick3.getJson().posted, []);
  assert.equal(mock.telegramCalls.length, 1);
});

test('13. Table-driven maybeAutoPostCompletedResult posts once after 2-poll fresh stability check and stays fail-closed when unconfigured', async () => {
  clearTelegramBotRateLimits();
  const mock = new MockBotEnvironment(phnomPenhDate('2026-12-11', '19:46:00'));
  const kh1945 = makeCompleteKhRecord('2026-12-11', 'KH_NEW_1945');
  const livePayload: OfficialResultsApiResponse = {
    status: 'LIVE',
    drawDate: '2026-12-11',
    session: 'KH_NEW_1945',
    fetchedAt: mock.now.toISOString(),
    sourceLabel: 'Khmer Lottery · 7:45 PM',
    provider: 'mock',
    cached: false,
    complete: true,
    record: kh1945,
  };

  // 13a. Fails closed with zero network calls when service role key is missing
  const sDisabled = await maybeAutoPostCompletedResult({
    date: '2026-12-11',
    session: 'KH_NEW_1945',
    payload: livePayload,
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: { ...mock.env, SUPABASE_SERVICE_ROLE_KEY: '' },
  });
  assert.equal(sDisabled, 'disabled');
  assert.equal(mock.telegramCalls.length, 0);

  // 13b. Historical dates are ignored (outside_window)
  const sPast = await maybeAutoPostCompletedResult({
    date: '2026-12-10',
    session: 'KH_NEW_1945',
    payload: { ...livePayload, drawDate: '2026-12-10' },
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: mock.env,
  });
  assert.equal(sPast, 'outside_window');
  assert.equal(mock.telegramCalls.length, 0);

  let freshFetchCount = 0;
  const mockGetResults = async ({ date, session, refresh }: GetResultsOptions) => {
    assert.equal(refresh, true, 'Poll #2 must bypass cache with refresh=true');
    freshFetchCount += 1;
    return { ...livePayload, drawDate: date, session };
  };

  // 13c. Poll #1 (result just appeared on the table) -> observing
  const s1 = await maybeAutoPostCompletedResult({
    date: '2026-12-11',
    session: 'KH_NEW_1945',
    payload: livePayload,
    fetchImpl: mock.createFetch(),
    getResults: mockGetResults,
    now: () => mock.now,
    env: mock.env,
  });
  assert.equal(s1, 'observing');
  assert.equal(mock.telegramCalls.length, 0);
  assert.equal(freshFetchCount, 0);

  // 13d. Poll before stabilityMs (5s < 10s) -> still observing
  mock.advanceSeconds(5);
  const sEarly = await maybeAutoPostCompletedResult({
    date: '2026-12-11',
    session: 'KH_NEW_1945',
    payload: livePayload,
    fetchImpl: mock.createFetch(),
    getResults: mockGetResults,
    now: () => mock.now,
    env: mock.env,
  });
  assert.equal(sEarly, 'observing');
  assert.equal(mock.telegramCalls.length, 0);

  // 13e. Poll #2 after stabilityMs (+7s => 12s >= 10s) -> verifies fresh upstream & posts ONCE!
  mock.advanceSeconds(7);
  const s2 = await maybeAutoPostCompletedResult({
    date: '2026-12-11',
    session: 'KH_NEW_1945',
    payload: livePayload,
    fetchImpl: mock.createFetch(),
    getResults: mockGetResults,
    now: () => mock.now,
    env: mock.env,
  });
  assert.equal(s2, 'posted');
  assert.equal(freshFetchCount, 1);
  assert.equal(mock.telegramCalls.length, 1);
  assert.equal(mock.telegramCalls[0].chatId, '@vnresult168');

  // 13f. Poll #3 -> already_posted (never posts twice!)
  mock.advanceSeconds(15);
  const s3 = await maybeAutoPostCompletedResult({
    date: '2026-12-11',
    session: 'KH_NEW_1945',
    payload: livePayload,
    fetchImpl: mock.createFetch(),
    getResults: mockGetResults,
    now: () => mock.now,
    env: mock.env,
  });
  assert.equal(s3, 'already_posted');
  assert.equal(mock.telegramCalls.length, 1);
});

test('14. Zero-SQL automatic private Supabase Storage fallback: provisions private bucket, syncs templates across devices, supports sb_secret_ keys, and atomically dedupes concurrent posts', async () => {
  clearTelegramBotRateLimits();
  const mock = new MockBotEnvironment(phnomPenhDate('2026-12-11', '15:32:00'));
  mock.sqlTablesMissing = true;
  mock.enableStorageApi = true;
  mock.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_mock_opaque_service_key_xyz';

  const vn1530 = makeCompleteVnDaytimeRecord('2026-12-11', 'VN_1530');
  const kh1545 = makeCompleteKhRecord('2026-12-11', 'KH_NEW_1545');
  const handler = createTelegramResultBotHandler({
    fetchImpl: mock.createFetch(),
    now: () => mock.now,
    env: mock.env,
    getResults: async ({ date, session }) => ({
      status: session === 'VN_1530' ? 'LIVE' : 'UNAVAILABLE',
      drawDate: date,
      session,
      fetchedAt: mock.now.toISOString(),
      sourceLabel: session,
      provider: 'mock',
      cached: false,
      complete: session === 'VN_1530',
      record: session === 'VN_1530' ? vn1530 : undefined,
    }),
  });

  // 14a. GET ?action=status with missing SQL tables auto-provisions private bucket -> storageConfigured=true, NO SQL banner!
  const rStatus1 = makeMockRes();
  await handler(
    makeReq({
      method: 'GET',
      url: '/api/telegram-result-bot?action=status',
      headers: { authorization: 'Bearer valid-admin-jwt' },
    }),
    rStatus1.res
  );
  assert.equal(rStatus1.res.statusCode, 200);
  assert.equal(rStatus1.getJson().storageConfigured, true);
  assert.equal(rStatus1.getJson().schemaNeedsMigration, undefined);
  assert.deepEqual(mock.storageBuckets.get('telegram-bot-state'), { public: false });
  assert.ok(
    mock.storageAuthHeadersSeen.length > 0 &&
      mock.storageAuthHeadersSeen.every((h) => h.apikey === 'sb_secret_mock_opaque_service_key_xyz' && !h.authorization),
    'sb_secret_ key must send apikey only without Authorization header on Storage API'
  );

  // 14b. Desktop saves custom VN/KH premade descriptions -> Mobile reads exact same templates from private Storage
  const syncedVn = 'ZERO_SQL_VN_HEADER · {session_kh} · {date_kh}';
  const syncedKh = 'ZERO_SQL_KH_HEADER · {session_kh} · {date_kh}';
  const rSave = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-admin-jwt' },
      body: {
        action: 'save-config',
        channel_id: '@vnresult168',
        enabled: true,
        image_layout: '4up',
        vn_caption_template: syncedVn,
        kh_caption_template: syncedKh,
      },
    }),
    rSave.res
  );
  assert.equal(rSave.res.statusCode, 200);

  const rMobileStatus = makeMockRes();
  await handler(
    makeReq({
      method: 'GET',
      url: '/api/telegram-result-bot?action=status',
      headers: { authorization: 'Bearer valid-admin-jwt' },
    }),
    rMobileStatus.res
  );
  assert.equal(rMobileStatus.res.statusCode, 200);
  const mobileCfg = rMobileStatus.getJson().config as TelegramBotConfigRecord;
  assert.equal(mobileCfg.vn_caption_template, syncedVn);
  assert.equal(mobileCfg.kh_caption_template, syncedKh);

  // 14c. Auto-tick Poll #1 observes VN_1530
  const rTick1 = makeMockRes();
  await handler(
    makeReq({
      method: 'POST',
      url: '/api/telegram-result-bot',
      headers: { authorization: 'Bearer valid-admin-jwt' },
      body: { action: 'auto-tick', session: 'VN_1530' },
    }),
    rTick1.res
  );
  assert.equal(rTick1.res.statusCode, 200);
  assert.deepEqual(rTick1.getJson().observing, ['VN_1530']);
  assert.equal(mock.telegramCalls.length, 0);

  // 14d. Two CONCURRENT Poll #2 runners race after 15s -> atomic .lock (x-upsert: false) ensures EXACTLY ONE Telegram message!
  mock.advanceSeconds(15);
  const rRaceA = makeMockRes();
  const rRaceB = makeMockRes();
  await Promise.all([
    handler(
      makeReq({
        method: 'POST',
        url: '/api/telegram-result-bot?action=cron',
        headers: { 'x-cron-secret': mock.env.TELEGRAM_CRON_SECRET! },
        ip: '10.0.9.1',
      }),
      rRaceA.res
    ),
    handler(
      makeReq({
        method: 'POST',
        url: '/api/telegram-result-bot',
        headers: { authorization: 'Bearer valid-admin-jwt' },
        body: { action: 'auto-tick', session: 'VN_1530' },
        ip: '10.0.9.2',
      }),
      rRaceB.res
    ),
  ]);
  assert.equal(mock.telegramCalls.length, 1, 'Concurrent Poll #2 runners must never double-post in Storage mode');
  assert.ok(mock.telegramCalls[0].text.includes('ZERO_SQL_VN_HEADER'));

  // 14e. Status reflects recentPosts and live last_cron_at
  const rAfter = makeMockRes();
  await handler(
    makeReq({
      method: 'GET',
      url: '/api/telegram-result-bot?action=status',
      headers: { authorization: 'Bearer valid-admin-jwt' },
    }),
    rAfter.res
  );
  assert.equal(rAfter.res.statusCode, 200);
  const recent = rAfter.getJson().recentPosts as TelegramPostedDrawRecord[];
  const vn1530Row = recent.find((r) => r.session_id === 'VN_1530');
  assert.ok(vn1530Row, 'VN_1530 should be recorded in recentPosts');
  assert.equal(vn1530Row.status, 'posted');
  assert.ok(recent.some((r) => r.status === 'skipped_late'), 'Earlier past-window sessions marked skipped_late');
  assert.ok((rAfter.getJson().config as TelegramBotConfigRecord).last_cron_at);

  // 14f. Table-driven maybeAutoPostCompletedResult also works end-to-end in Zero-SQL Storage mode
  mock.now = phnomPenhDate('2026-12-11', '15:46:00');
  const khPayload: OfficialResultsApiResponse = {
    status: 'LIVE',
    drawDate: '2026-12-11',
    session: 'KH_NEW_1545',
    fetchedAt: mock.now.toISOString(),
    sourceLabel: 'Khmer 3:45 PM',
    provider: 'mock',
    cached: false,
    complete: true,
    record: kh1545,
  };
  const kh1 = await maybeAutoPostCompletedResult({
    date: '2026-12-11',
    session: 'KH_NEW_1545',
    payload: khPayload,
    fetchImpl: mock.createFetch(),
    getResults: async () => khPayload,
    now: () => mock.now,
    env: mock.env,
  });
  assert.equal(kh1, 'observing');
  mock.advanceSeconds(12);
  const kh2 = await maybeAutoPostCompletedResult({
    date: '2026-12-11',
    session: 'KH_NEW_1545',
    payload: khPayload,
    fetchImpl: mock.createFetch(),
    getResults: async () => khPayload,
    now: () => mock.now,
    env: mock.env,
  });
  assert.equal(kh2, 'posted');
  assert.equal(mock.telegramCalls.length, 2);
  assert.equal(mock.telegramCalls[1].method, 'sendPhoto');
  assert.ok(mock.telegramCalls[1].text.includes('ZERO_SQL_KH_HEADER'));
});

test('15. Server-side A4 slip PNG renderer produces valid PNGs for Daytime VN, Evening VN, Khmer, and Single layouts', () => {
  const assertPngDimensions = (buf: Buffer, expectedW: number, expectedH: number) => {
    assert.ok(buf.length > 10_000, `Expected non-empty PNG > 10KB, got ${buf.length}`);
    assert.deepEqual(Array.from(buf.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(buf.readUInt32BE(16), expectedW);
    assert.equal(buf.readUInt32BE(20), expectedH);
  };

  const vnDay = makeCompleteVnDaytimeRecord('2026-12-12', 'VN_0930');
  const kh = makeCompleteKhRecord('2026-12-12', 'KH_NEW_0845');
  const evPosts = createEmptyChannelMatrixMap();
  evPosts.A = { twoDigit: '07', threeDigit: '225', twoDigits: ['07', '97', '75', '15'], threeDigits: ['225', '340', '206'] };
  evPosts.B = { twoDigit: '33', threeDigit: '572' };
  evPosts.C = { twoDigit: '72', threeDigit: '335' };
  evPosts.D = { twoDigit: '32', threeDigit: '357' };
  const evRec: WindowReferenceRecord = {
    key: '2026-12-12_VN_1915',
    date: '2026-12-12',
    session: 'VN_1915',
    status: 'DRAFT',
    posts: evPosts,
    postOverrides: {},
    activeMainRegionId: 'S1',
    regions: {
      S1: {
        id: 'S1',
        name: 'S1',
        tiers: {
          tier1: ['5967'],
          tier2: ['0914', '3164'],
          tier3: ['8364', '9105', '8058', '2389', '9283', '7593'],
          tier4: ['0072', '0535', '9810', '4215'],
          tier5: ['0360', '5580', '4489', '2978', '5658', '1850'],
        },
      },
    },
  };

  assertPngDimensions(
    renderServerResultSlipPng({ dateISO: '2026-12-12', session: 'VN_0930', record: vnDay, layout: '4up' }),
    2338,
    1654
  );
  assertPngDimensions(
    renderServerResultSlipPng({ dateISO: '2026-12-12', session: 'VN_1915', record: evRec, layout: '4up' }),
    2338,
    1654
  );
  assertPngDimensions(
    renderServerResultSlipPng({ dateISO: '2026-12-12', session: 'KH_NEW_0845', record: kh, layout: '4up' }),
    2338,
    1654
  );
  assertPngDimensions(
    renderServerResultSlipPng({ dateISO: '2026-12-12', session: 'VN_0930', record: vnDay, layout: 'single' }),
    760,
    1580
  );
  assertPngDimensions(
    renderServerResultSlipPng({ dateISO: '2026-12-12', session: 'KH_NEW_0845', record: kh, layout: 'single' }),
    760,
    920
  );
});





