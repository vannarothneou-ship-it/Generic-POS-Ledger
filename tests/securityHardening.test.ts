import assert from 'node:assert/strict';
import test from 'node:test';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  clearResultsCache,
  computeResultsCacheControl,
  getOfficialResults,
  isDateInAllowedRange,
} from '../server/officialResultsService.ts';
import {
  clearAiSummaryRateLimits,
  createAiSummaryHandler,
} from '../server/aiSummaryHandler.ts';
import {
  clearInvoiceSealRateLimits,
  computeHmacSealHex,
  createInvoiceSealHandler,
  verifyHmacSealHex,
} from '../server/invoiceSealHandler.ts';
import {
  buildInvoiceVerificationPayload,
  buildServerSealBody,
  verifyInvoiceQrPayload,
} from '../src/utils/invoiceSecurity.ts';
import {
  clearFxRateCache,
  createFxRateHandler,
} from '../server/fxRateHandler.ts';
import {
  clearTelegramRateLimits,
  createTelegramClosingHandler,
  formatTelegramClosingMessage,
} from '../server/telegramClosingHandler.ts';
import {
  decryptBackupWithPassphrase,
  encryptBackupWithPassphrase,
  serializeVerifiedBackup,
  verifyAndParseBackup,
} from '../src/services/backup.ts';
import { createSeedDataset, DEFAULT_SETTINGS } from '../src/data/seedData.ts';
import type { BatchOrder } from '../src/types/pos.ts';

function makeMockRes() {
  const headers: Record<string, string> = {};
  let body = '';
  const res = {
    statusCode: 200,
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = String(v);
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
    },
  } as unknown as ServerResponse;
  return {
    res,
    headers,
    getJson: () => JSON.parse(body) as Record<string, unknown>,
  };
}

function makeSampleOrder(overrides: Partial<BatchOrder> = {}): BatchOrder {
  return {
    id: 'VN0930-261211-1',
    date: '2026-12-11',
    session: 'VN_0930',
    buyerId: 'walk-in',
    buyerName: 'Walk-in Cash',
    discountPercent: 0,
    rateFactorT2: 75,
    rateFactorT3: 650,
    paymentMode: 'CASH',
    lines: [
      {
        id: 'line-1',
        rawInput: '73=10000',
        normalizedCode: '73',
        skuTier: 'TIER_2',
        allocationMode: 'CHANNEL',
        isVariantSet: false,
        isSequence: false,
        posts: ['A'],
        expandedNumbers: ['73'],
        originalAmount: 10000,
        currency: 'KHR',
        unitRateKHR: 10000,
        lineGrossKHR: 10000,
      },
    ],
    totalExpandedEntries: 1,
    grossTotalKHR: 10000,
    discountAmountKHR: 0,
    netTotalKHR: 10000,
    paidAmountKHR: 10000,
    status: 'ACTIVE',
    version: 1,
    revisions: [],
    createdAt: '2026-12-11T02:00:00.000Z',
    updatedAt: '2026-12-11T02:00:00.000Z',
    ...overrides,
  };
}

test('S-3: isDateInAllowedRange clamps dates to [today-400d, today+1d]', () => {
  const now = new Date('2026-12-11T05:00:00.000Z');
  assert.equal(isDateInAllowedRange('2026-12-11', now), true);
  assert.equal(isDateInAllowedRange('2026-12-12', now), true);
  assert.equal(isDateInAllowedRange('2026-12-13', now), false);
  assert.equal(isDateInAllowedRange('2025-11-06', now), true);
  assert.equal(isDateInAllowedRange('2024-01-01', now), false);
  assert.equal(isDateInAllowedRange('0001-01-01', now), false);
  assert.equal(isDateInAllowedRange('9999-12-31', now), false);
});

test('S-3: computeResultsCacheControl returns state-specific CDN cache headers', () => {
  const now = new Date('2026-12-11T09:30:00.000Z');
  const base = {
    status: 'LIVE' as const,
    drawDate: '2026-12-11',
    session: 'PM_1630' as const,
    fetchedAt: now.toISOString(),
    sourceLabel: 'XSMN',
    provider: 'test',
    cached: false,
  };
  assert.match(computeResultsCacheControl({ ...base, complete: false }, '2026-12-11', now), /s-maxage=3/);
  assert.match(computeResultsCacheControl({ ...base, complete: true }, '2026-12-11', now), /s-maxage=600/);
  assert.match(computeResultsCacheControl({ ...base, complete: true }, '2026-12-10', now), /s-maxage=86400/);
});

test('S-3: getOfficialResults deduplicates concurrent in-flight requests', async () => {
  clearResultsCache();
  let fetchCalls = 0;
  const mockFetch = async () => {
    fetchCalls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return JSON.stringify({ success: false });
  };
  const now = new Date('2026-12-11T03:00:00.000Z');
  const [a, b, c] = await Promise.all([
    getOfficialResults({ date: '2026-12-11', session: 'VN_0930', fetchText: mockFetch, now }),
    getOfficialResults({ date: '2026-12-11', session: 'VN_0930', fetchText: mockFetch, now }),
    getOfficialResults({ date: '2026-12-11', session: 'VN_0930', fetchText: mockFetch, now }),
  ]);
  assert.equal(a.drawDate, '2026-12-11');
  assert.equal(b.drawDate, '2026-12-11');
  assert.equal(c.drawDate, '2026-12-11');
  // VN_0930 has 2 candidates (tc, mn); single-flight ensures all 3 concurrent callers share 1 pass (2 calls, not 6)
  assert.equal(fetchCalls, 2);
});

test('S-2: aiSummaryHandler validates schema and returns 400 on malformed body', async () => {
  clearAiSummaryRateLimits();
  const handler = createAiSummaryHandler();
  const { res, getJson } = makeMockRes();
  const req = {
    method: 'POST',
    headers: {},
    socket: { remoteAddress: '127.0.0.1' },
    body: { lang: 'INVALID_LANG', insights: { windowDays: -5 } },
  } as unknown as IncomingMessage & { body?: unknown };
  await handler(req, res);
  assert.equal(res.statusCode, 400);
  assert.equal((getJson().error as { code: string }).code, 'INVALID_BODY');
});

test('S-2: aiSummaryHandler enforces rate limits with 429', async () => {
  clearAiSummaryRateLimits();
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const handler = createAiSummaryHandler({ nowMs: () => 1_700_000_000_000 });
    for (let i = 0; i < 12; i++) {
      const { res } = makeMockRes();
      const req = {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.10' },
        body: { lang: 'KM' },
      } as unknown as IncomingMessage & { body?: unknown };
      await handler(req, res);
      assert.equal(res.statusCode, 200);
    }
    const { res, headers, getJson } = makeMockRes();
    const req = {
      method: 'POST',
      headers: { 'x-forwarded-for': '203.0.113.10' },
      body: { lang: 'KM' },
    } as unknown as IncomingMessage & { body?: unknown };
    await handler(req, res);
    assert.equal(res.statusCode, 429);
    assert.equal((getJson().error as { code: string }).code, 'RATE_LIMITED');
    assert.ok(Number(headers['retry-after']) >= 1);
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test('S-1: invoiceSealHandler signs and verifies GPL2 HMAC-SHA256 seals', async () => {
  clearInvoiceSealRateLimits();
  const secret = 'test-super-secret-hmac-key-2026-xyz';
  const handler = createInvoiceSealHandler({ getSecret: () => secret });
  const order = makeSampleOrder();
  const { body } = buildServerSealBody(order);

  // Sign
  const signMock = makeMockRes();
  await handler(
    {
      method: 'POST',
      headers: { 'x-forwarded-for': '198.51.100.1' },
      body: { action: 'sign', body },
    } as unknown as IncomingMessage & { body?: unknown },
    signMock.res
  );
  assert.equal(signMock.res.statusCode, 200);
  const signJson = signMock.getJson();
  assert.equal(signJson.ok, true);
  assert.equal(signJson.algorithm, 'HMAC-SHA256');
  const sealCode = String(signJson.sealCode);
  assert.equal(sealCode, computeHmacSealHex(body, secret));
  assert.equal(verifyHmacSealHex(body, sealCode, secret), true);
  assert.equal(verifyHmacSealHex(body, '0000000000000000', secret), false);

  // Verify via handler
  const verifyMock = makeMockRes();
  await handler(
    {
      method: 'POST',
      headers: { 'x-forwarded-for': '198.51.100.1' },
      body: { action: 'verify', payload: String(signJson.payload) },
    } as unknown as IncomingMessage & { body?: unknown },
    verifyMock.res
  );
  assert.equal(verifyMock.res.statusCode, 200);
  assert.equal(verifyMock.getJson().valid, true);

  // Verify client integration for GPL2 (server-signed) and GPL1 (offline-local)
  const signedOrder = makeSampleOrder({ serverSealCode: sealCode });
  const built = buildInvoiceVerificationPayload(signedOrder);
  assert.equal(built.isServerSigned, true);
  assert.ok(built.payload.startsWith('GPL2|'));

  const verifiedServer = verifyInvoiceQrPayload(built.payload, [signedOrder], {
    nowMs: Date.parse('2026-12-11T05:00:00.000Z'),
    serverHmacValid: true,
  });
  assert.equal(verifiedServer.status, 'AUTHENTIC');
  assert.equal(verifiedServer.verificationTier, 'SERVER_HMAC');

  const forgedServer = verifyInvoiceQrPayload(built.payload, [signedOrder], {
    nowMs: Date.parse('2026-12-11T05:00:00.000Z'),
    serverHmacValid: false,
  });
  assert.equal(forgedServer.status, 'TAMPERED');

  // Offline GPL1 match is clearly labeled OFFLINE_LOCAL and works on VN_0930
  const offlineBuilt = buildInvoiceVerificationPayload(order);
  assert.equal(offlineBuilt.isServerSigned, false);
  const offlineRes = verifyInvoiceQrPayload(offlineBuilt.payload, [order], {
    nowMs: Date.parse('2026-12-11T05:00:00.000Z'),
  });
  assert.equal(offlineRes.status, 'AUTHENTIC');
  assert.equal(offlineRes.verificationTier, 'OFFLINE_LOCAL');
});

test('S-5 / 2L: verified backup detects SHA-256 tampering and AES-GCM passphrase encryption round-trips', async () => {
  const snapshot = { ...createSeedDataset(), settings: DEFAULT_SETTINGS };
  const verifiedJson = await serializeVerifiedBackup(snapshot, '2026-12-11T04:00:00.000Z');
  const parsed = await verifyAndParseBackup(verifiedJson);
  assert.ok(parsed.integritySha256 && parsed.integritySha256.length === 64);
  assert.equal(parsed.snapshot.buyers.length, snapshot.buyers.length);

  // Tamper with a single character in snapshot while leaving integritySha256 intact
  const tamperedObj = JSON.parse(verifiedJson) as Record<string, unknown>;
  (tamperedObj.snapshot as { settings: { exchangeRateKHRPerUSD: number } }).settings.exchangeRateKHRPerUSD += 1;
  await assert.rejects(() => verifyAndParseBackup(JSON.stringify(tamperedObj)), /SHA-256 mismatch/);

  // Passphrase AES-256-GCM encryption round-trip
  const encrypted = await encryptBackupWithPassphrase(snapshot, 'strong-pass-2026', '2026-12-11T04:00:00.000Z');
  assert.ok(!encrypted.includes(snapshot.buyers[0].name));
  const decrypted = await decryptBackupWithPassphrase(encrypted, 'strong-pass-2026');
  assert.equal(decrypted.snapshot.buyers.length, snapshot.buyers.length);
  await assert.rejects(() => decryptBackupWithPassphrase(encrypted, 'wrong-pass-2026'), /Wrong passphrase/);
});

test('2A: fxRateHandler fetches NBC rate and falls back safely on invalid/offline responses', async () => {
  clearFxRateCache();
  const handler = createFxRateHandler({
    fetchImpl: (async () =>
      ({
        ok: true,
        json: async () => ({ rate: 4054.2, date: '2026-12-11' }),
      }) as Response) as typeof fetch,
    now: () => new Date('2026-12-11T04:00:00.000Z'),
  });
  const okMock = makeMockRes();
  await handler({ method: 'GET', headers: {} } as unknown as IncomingMessage, okMock.res);
  assert.equal(okMock.res.statusCode, 200);
  const json = okMock.getJson();
  assert.equal(json.rateKHRPerUSD, 4054);
  assert.equal(json.source, 'nbc-live');

  // Offline fallback
  clearFxRateCache();
  const fallbackHandler = createFxRateHandler({
    fetchImpl: (async () => {
      throw new Error('network down');
    }) as typeof fetch,
    now: () => new Date('2026-12-11T04:00:00.000Z'),
  });
  const fbMock = makeMockRes();
  await fallbackHandler({ method: 'GET', headers: {} } as unknown as IncomingMessage, fbMock.res);
  assert.equal(fbMock.res.statusCode, 200);
  assert.equal(fbMock.getJson().source, 'fallback');
  assert.equal(fbMock.getJson().rateKHRPerUSD, 4050);
});

test('2H: telegramClosingHandler formats closing summary and validates config/payload', async () => {
  clearTelegramRateLimits();
  // Unconfigured returns 503 cleanly
  const unconfigured = createTelegramClosingHandler({ getConfig: () => ({}) });
  const unconfMock = makeMockRes();
  await unconfigured(
    {
      method: 'POST',
      headers: { 'x-forwarded-for': '198.51.100.20' },
      body: {
        date: '2026-12-11',
        sessionLabel: 'VN + ខ្មែរ',
        grossKHR: 1_000_000,
        netKHR: 850_000,
        payoutKHR: 200_000,
        profitKHR: 650_000,
        ticketCount: 15,
        winnerCount: 2,
        rateKHRPerUSD: 4050,
      },
    } as unknown as IncomingMessage & { body?: unknown },
    unconfMock.res
  );
  assert.equal(unconfMock.res.statusCode, 503);

  // Configured sends formatted Khmer/English summary
  let capturedBody = '';
  const configured = createTelegramClosingHandler({
    getConfig: () => ({ token: 'bot-token-test', chatId: '-100123456' }),
    fetchImpl: (async (_url, init) => {
      capturedBody = String(init?.body ?? '');
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch,
  });
  const okMock = makeMockRes();
  await configured(
    {
      method: 'POST',
      headers: { 'x-forwarded-for': '198.51.100.21' },
      body: {
        date: '2026-12-11',
        sessionLabel: 'VN + ខ្មែរ',
        grossKHR: 1_000_000,
        netKHR: 850_000,
        payoutKHR: 200_000,
        profitKHR: 650_000,
        ticketCount: 15,
        winnerCount: 2,
        rateKHRPerUSD: 4050,
      },
    } as unknown as IncomingMessage & { body?: unknown },
    okMock.res
  );
  assert.equal(okMock.res.statusCode, 200);
  assert.equal(okMock.getJson().sent, true);
  assert.match(capturedBody, /Daily Closing/);
  assert.match(capturedBody, /650,000/);

  const formatted = formatTelegramClosingMessage({
    date: '2026-12-11',
    sessionLabel: '4:30 PM',
    grossKHR: 500_000,
    netKHR: 400_000,
    payoutKHR: 500_000,
    profitKHR: -100_000,
    ticketCount: 5,
    rateKHRPerUSD: 4000,
  });
  assert.match(formatted, /🔴/);
  assert.match(formatted, /-100,000 ៛/);
});
