import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import test from 'node:test';
import {
  clearMockBakongPayments,
  computeEmvCrc16,
  generateDynamicBakongKhqr,
  registerMockBakongPayment,
  setBakongMockModeOverride,
  validateBakongRelayUrl,
} from '../src/lib/bakong/client';
import { verifyTicketDraft } from '../src/lib/finance-verifier';
import {
  DEFAULT_EXCHANGE_RATE_KHR,
  evaluateTicketPayout,
  khrToUsd,
  usdToKhr,
  verifyPaymentSettlementMatch,
} from '../src/lib/ledger-math';
import { resetSecurityFlagOverridesForTesting } from '../src/lib/security/guards';
import {
  setTelegramTransportForTesting,
  type TelegramTransport,
} from '../src/lib/telegram/client';
import {
  getTicketById,
  listAuditLogs,
  resetInMemoryTicketStoreForTesting,
} from '../src/lib/workflows/ticket-store';
import {
  handleCustomerTelegramUpdate,
  regenerateTicketKhqr,
  verifyTicketPayment,
} from '../src/lib/workflows/ticket-workflow';
import adminBotHealthHandler from '../server/adminBotHealthHandler';
import adminMarkPaidHandler from '../server/adminMarkPaidHandler';
import bakongVerifyHandler from '../server/bakongVerifyHandler';
import evaluateWinnersHandler from '../server/evaluateWinnersHandler';
import type { ApiRequest } from '../server/intakeAuth';
import telegramAdminWebhookHandler from '../server/telegramAdminWebhookHandler';
import telegramCustomerWebhookHandler from '../server/telegramCustomerWebhookHandler';

interface CapturedTelegramCall {
  botType: 'CUSTOMER' | 'ADMIN';
  method: string;
  payload: Record<string, unknown>;
  photoBuffer?: Buffer;
}

function createMockReqRes(options: {
  method: string;
  url?: string;
  headers?: Record<string, string>;
  body?: unknown;
  params?: Record<string, string>;
}) {
  const req = new EventEmitter() as ApiRequest;
  req.method = options.method;
  req.url = options.url ?? '/';
  req.headers = {};
  for (const [k, v] of Object.entries(options.headers ?? {})) {
    req.headers[k.toLowerCase()] = v;
  }
  req.body = options.body;
  req.params = options.params;

  let statusCode = 200;
  let responseBody = '';
  const responseHeaders: Record<string, string> = {};

  const res = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(val: number) {
      statusCode = val;
    },
    setHeader(name: string, value: string) {
      responseHeaders[name.toLowerCase()] = String(value);
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        responseBody += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      }
    },
  } as unknown as ServerResponse;

  return {
    req,
    res,
    getResult: () => ({
      status: statusCode,
      headers: responseHeaders,
      json: responseBody ? JSON.parse(responseBody) : null,
    }),
  };
}

function setupTestEnv() {
  resetInMemoryTicketStoreForTesting({ forceMemory: true });
  resetSecurityFlagOverridesForTesting();
  clearMockBakongPayments();
  setBakongMockModeOverride(true);

  process.env.TELEGRAM_CUSTOMER_BOT_TOKEN = '111111:customer_test_token';
  process.env.TELEGRAM_CUSTOMER_WEBHOOK_SECRET = 'cust_secret_super_strong_123';
  process.env.TELEGRAM_ADMIN_BOT_TOKEN = '222222:admin_test_token';
  process.env.TELEGRAM_ADMIN_WEBHOOK_SECRET = 'admin_secret_super_strong_456';
  process.env.TELEGRAM_ADMIN_CHAT_ID = '999000111';
  process.env.ADMIN_INTERNAL_SECRET = 'internal_admin_bearer_secret_789';
  process.env.BAKONG_ACCOUNT_ID = 'pos_merchant@aclb';
  process.env.DEFAULT_EXCHANGE_RATE_KHR = '4050';
  process.env.BOT_INTAKE_ENABLED = 'true';
  process.env.AUTO_PAYOUT_ALERTS_ENABLED = 'false';

  const sentCalls: CapturedTelegramCall[] = [];
  const transport: TelegramTransport = async (call) => {
    sentCalls.push({
      botType: call.botType,
      method: call.method,
      payload: call.payload,
      photoBuffer: call.photoBuffer,
    });
    return { ok: true, result: { message_id: sentCalls.length } };
  };
  setTelegramTransportForTesting(transport);
  return sentCalls;
}

test('1. Deterministic ledger math: USD <-> KHR @ 4,050, bet bounds, settlement match & payout math', () => {
  assert.equal(DEFAULT_EXCHANGE_RATE_KHR, 4050);
  assert.equal(usdToKhr(10, 4050), 40500);
  assert.equal(khrToUsd(40500, 4050), 10);

  assert.equal(
    verifyPaymentSettlementMatch({
      expectedAmount: 10000,
      expectedCurrency: 'KHR',
      settledAmount: 10000,
      settledCurrency: 'KHR',
    }).ok,
    true
  );
  assert.equal(
    verifyPaymentSettlementMatch({
      expectedAmount: 10000,
      expectedCurrency: 'KHR',
      settledAmount: 10000,
      settledCurrency: 'USD',
    }).ok,
    false
  );
  assert.equal(
    verifyPaymentSettlementMatch({
      expectedAmount: 10000,
      expectedCurrency: 'KHR',
      settledAmount: 9500,
      settledCurrency: 'KHR',
    }).ok,
    false
  );

  // Supports both { twoD, threeD } and POS { t2, t3 }
  const payout = evaluateTicketPayout(
    [
      {
        channel: 'A',
        number: '12',
        digitType: '2D',
        amount: 1000,
        currency: 'KHR',
        amountKhr: 1000,
        amountUsd: 0.25,
        slotMultiplier: 1,
        grossKhr: 1000,
        grossUsd: 0.25,
      },
      {
        channel: 'B',
        number: '456',
        digitType: '3D',
        amount: 500,
        currency: 'KHR',
        amountKhr: 500,
        amountUsd: 0.12,
        slotMultiplier: 1,
        grossKhr: 500,
        grossUsd: 0.12,
      },
    ],
    {
      posts: {
        A: { t2: '12', t3: '999' },
        B: { twoD: '88', threeD: '456' },
      },
    }
  );
  assert.equal(payout.winStatus, 'WON_UNPAID');
  assert.equal(payout.payoutAmountKhr, 1000 * 80 + 500 * 700);
  assert.equal(payout.matchedLines.length, 2);
});

test('2. Two-layer Finance Verifier enforces bet bounds and adds Layer 2 advisory notes without altering totals', async () => {
  const rejected = await verifyTicketDraft(
    [
      { channel: 'INVALID_CH', number: '12', amount: 1000, currency: 'KHR' },
      { channel: 'A', number: '12', amount: 50, currency: 'KHR' }, // below 100 KHR minimum
      { channel: 'A', number: '12', amount: -500, currency: 'KHR' },
      { channel: 'A', number: '9999', amount: Number.NaN, currency: 'KHR' },
    ],
    { enableAiAnomalyReview: false }
  );
  assert.equal(rejected.ok, false);
  assert.ok(rejected.errors.some((e) => e.code === 'INVALID_CHANNEL'));
  assert.ok(rejected.errors.some((e) => e.code === 'STAKE_OUT_OF_BOUNDS'));
  assert.ok(rejected.errors.some((e) => e.code === 'INVALID_AMOUNT'));
  assert.ok(rejected.errors.some((e) => e.code === 'INVALID_NUMBER_FORMAT'));

  const flagged = await verifyTicketDraft(
    [{ channel: 'A', number: '77', amount: 900_000, currency: 'KHR' }],
    { parserConfidence: 0.7, enableAiAnomalyReview: false }
  );
  assert.equal(flagged.ok, true);
  assert.equal(flagged.totals.expectedAmountKhr, 900_000);
  assert.equal(flagged.totals.exposureSplitRequired, true);
  assert.ok(flagged.anomalyNotes.some((n) => n.code === 'LOW_EXTRACTION_CONFIDENCE'));
  assert.ok(flagged.anomalyNotes.some((n) => n.code === 'TICKET_STAKE_SPIKE'));
});

test('3. Timing-safe webhook secret verification rejects bad tokens with 401 and records WEBHOOK_AUTH_FAILED audit log', async () => {
  setupTestEnv();

  const badCustomer = createMockReqRes({
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'wrong_secret' },
    body: { update_id: 1001, message: { message_id: 1, chat: { id: 555 }, text: '/start' } },
  });
  await telegramCustomerWebhookHandler(badCustomer.req, badCustomer.res);
  assert.equal(badCustomer.getResult().status, 401);

  const missingAdmin = createMockReqRes({
    method: 'POST',
    headers: {},
    body: { update_id: 2001, message: { message_id: 1, chat: { id: 999000111 }, text: '/health' } },
  });
  await telegramAdminWebhookHandler(missingAdmin.req, missingAdmin.res);
  assert.equal(missingAdmin.getResult().status, 401);

  const logs = await listAuditLogs(10);
  assert.equal(logs.filter((l) => l.eventType === 'WEBHOOK_AUTH_FAILED').length, 2);
});

test('4. Strict webhook idempotency ignores duplicate (CUSTOMER, update_id) with zero duplicate side effects', async () => {
  const sentCalls = setupTestEnv();
  const payload = {
    update_id: 50001,
    message: {
      message_id: 10,
      chat: { id: 777001 },
      from: { id: 777001, first_name: 'Sokha' },
      text: 'A 12 2000',
    },
  };

  const first = createMockReqRes({
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'cust_secret_super_strong_123' },
    body: payload,
  });
  await telegramCustomerWebhookHandler(first.req, first.res);
  assert.equal(first.getResult().status, 200);
  assert.equal(first.getResult().json.duplicate, false);
  const callsAfterFirst = sentCalls.length;
  assert.equal(callsAfterFirst, 1);

  const replay = createMockReqRes({
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'cust_secret_super_strong_123' },
    body: payload,
  });
  await telegramCustomerWebhookHandler(replay.req, replay.res);
  assert.equal(replay.getResult().status, 200);
  assert.equal(replay.getResult().json.duplicate, true);
  assert.equal(sentCalls.length, callsAfterFirst);
});

test('5. E2E Customer Bot -> Dynamic KHQR -> Atomic Settlement + immutable audit_logs trail', async () => {
  const sentCalls = setupTestEnv();

  const intakeRes = await handleCustomerTelegramUpdate(
    {
      update_id: 60001,
      message: {
        message_id: 1,
        chat: { id: 888101 },
        from: { id: 888101, first_name: 'Dara' },
        text: 'A 12 2000\nB 456 1$',
      },
    },
    { defaultDrawDate: '2026-12-12', defaultSessionId: 'PM_1630', forceDeterministicShorthand: true }
  );
  assert.equal(intakeRes.action, 'draft_confirmation_sent');

  const confirmRes = await handleCustomerTelegramUpdate(
    {
      update_id: 60002,
      callback_query: {
        id: 'cb_confirm_1',
        from: { id: 888101, first_name: 'Dara' },
        message: { message_id: 2, chat: { id: 888101 } },
        data: 'CONFIRM_TICKET',
      },
    },
    { defaultDrawDate: '2026-12-12', defaultSessionId: 'PM_1630' }
  );
  assert.equal(confirmRes.action, 'ticket_created_khqr_sent');
  assert.ok(confirmRes.ticketId);

  const ticket = (await getTicketById(confirmRes.ticketId!))!;
  assert.match(ticket.ticketCode, /^#PM-\d{4}$/);
  assert.equal(ticket.source, 'TELEGRAM_BOT');
  assert.equal(ticket.paymentStatus, 'UNPAID');
  assert.equal(ticket.winStatus, 'PENDING_DRAW');
  assert.equal(ticket.expectedAmountKhr, 2000 + 4050);
  assert.match(ticket.khqrMd5 ?? '', /^[a-f0-9]{32}$/);
  const prefix = ticket.khqrString!.slice(0, -4);
  assert.equal(ticket.khqrString!.slice(-4), computeEmvCrc16(prefix));

  const photoCall = sentCalls.find((c) => c.botType === 'CUSTOMER' && c.method === 'sendPhoto');
  assert.ok(photoCall?.photoBuffer && photoCall.photoBuffer.length > 100);

  registerMockBakongPayment({
    md5: ticket.khqrMd5!,
    amount: ticket.expectedAmount,
    currency: ticket.expectedCurrency,
  });

  const beforeVerifyCount = sentCalls.length;
  const [v1, v2] = await Promise.all([
    verifyTicketPayment({ md5: ticket.khqrMd5! }),
    verifyTicketPayment({ md5: ticket.khqrMd5! }),
  ]);

  assert.deepEqual([v1.status, v2.status].sort(), ['ALREADY_PAID', 'PAID']);

  const newCalls = sentCalls.slice(beforeVerifyCount);
  assert.equal(newCalls.filter((c) => c.botType === 'CUSTOMER' && c.method === 'sendMessage').length, 1);
  assert.equal(newCalls.filter((c) => c.botType === 'ADMIN' && c.method === 'sendMessage').length, 1);

  const logs = await listAuditLogs(20);
  const eventTypes = logs.map((l) => l.eventType);
  assert.ok(eventTypes.includes('TICKET_CREATED'));
  assert.ok(eventTypes.includes('KHQR_GENERATED'));
  assert.ok(eventTypes.includes('BAKONG_PAID'));
});

test('6. Amount mismatch is blocked, logged to AMOUNT_MISMATCH_BLOCKED, and alerts Admin Bot', async () => {
  const sentCalls = setupTestEnv();

  await handleCustomerTelegramUpdate(
    {
      update_id: 70001,
      message: { message_id: 1, chat: { id: 888202 }, text: 'A 34 10000' },
    },
    { forceDeterministicShorthand: true }
  );
  const confirm = await handleCustomerTelegramUpdate({
    update_id: 70002,
    callback_query: {
      id: 'cb_2',
      from: { id: 888202, first_name: 'Bopha' },
      message: { message_id: 2, chat: { id: 888202 } },
      data: 'CONFIRM_TICKET',
    },
  });
  const ticket = (await getTicketById(confirm.ticketId!))!;

  registerMockBakongPayment({
    md5: ticket.khqrMd5!,
    amount: 5000,
    currency: 'KHR',
  });

  const verifyRes = await verifyTicketPayment({ ticketId: ticket.id });
  assert.equal(verifyRes.ok, false);
  assert.equal(verifyRes.status, 'MISMATCH');
  assert.equal((await getTicketById(ticket.id))?.paymentStatus, 'UNPAID');

  const logs = await listAuditLogs(20);
  assert.ok(logs.some((l) => l.eventType === 'AMOUNT_MISMATCH_BLOCKED'));
  assert.ok(
    sentCalls.some(
      (c) =>
        c.botType === 'ADMIN' &&
        String(c.payload.text || '').includes('FINANCE VERIFIER ALERT')
    )
  );
});

test('7. Expired KHQR (>10 min) logs KHQR_EXPIRED, transitions to EXPIRED, and Regenerate QR issues fresh MD5', async () => {
  setupTestEnv();

  await handleCustomerTelegramUpdate(
    {
      update_id: 80001,
      message: { message_id: 1, chat: { id: 888303 }, text: 'C 99 5000' },
    },
    { forceDeterministicShorthand: true }
  );
  const confirm = await handleCustomerTelegramUpdate({
    update_id: 80002,
    callback_query: {
      id: 'cb_3',
      from: { id: 888303, first_name: 'Kosal' },
      message: { message_id: 2, chat: { id: 888303 } },
      data: 'CONFIRM_TICKET',
    },
  });
  const ticket = (await getTicketById(confirm.ticketId!))!;
  const originalMd5 = ticket.khqrMd5!;

  const elevenMinsLater = Date.now() + 11 * 60 * 1000;
  const expiredCheck = await verifyTicketPayment({
    ticketId: ticket.id,
    nowMs: elevenMinsLater,
  });
  assert.equal(expiredCheck.status, 'EXPIRED');
  assert.equal((await getTicketById(ticket.id))?.paymentStatus, 'EXPIRED');

  const logs = await listAuditLogs(20);
  assert.ok(logs.some((l) => l.eventType === 'KHQR_EXPIRED'));

  const regen = await regenerateTicketKhqr({ ticketId: ticket.id, sendToCustomer: true });
  assert.equal(regen.ok, true);
  assert.equal(regen.ticket?.paymentStatus, 'UNPAID');
  assert.notEqual(regen.ticket?.khqrMd5, originalMd5);
});

test('8. Rate limiting blocks >10 customer chat hits/60s and >20 /api/bakong/verify hits/60s (429 + RATE_LIMIT_HIT)', async () => {
  setupTestEnv();

  // Customer chat rate limit (10 / 60s)
  for (let i = 1; i <= 10; i += 1) {
    const res = await handleCustomerTelegramUpdate({
      update_id: 81000 + i,
      message: { message_id: i, chat: { id: 444555 }, text: '/help' },
    });
    assert.equal(Boolean(res.rateLimited), false);
  }
  const eleventh = await handleCustomerTelegramUpdate({
    update_id: 81011,
    message: { message_id: 11, chat: { id: 444555 }, text: '/help' },
  });
  assert.equal(eleventh.rateLimited, true);

  // /api/bakong/verify rate limit (20 / 60s -> 21st returns HTTP 429)
  const fakeMd5 = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  for (let i = 1; i <= 20; i += 1) {
    const call = createMockReqRes({
      method: 'POST',
      url: '/api/bakong/verify',
      body: { md5: fakeMd5 },
    });
    await bakongVerifyHandler(call.req, call.res);
    assert.equal(call.getResult().status, 404);
  }
  const twentyFirst = createMockReqRes({
    method: 'POST',
    url: '/api/bakong/verify',
    body: { md5: fakeMd5 },
  });
  await bakongVerifyHandler(twentyFirst.req, twentyFirst.res);
  assert.equal(twentyFirst.getResult().status, 429);

  const logs = await listAuditLogs(30);
  assert.ok(logs.filter((l) => l.eventType === 'RATE_LIMIT_HIT').length >= 2);
});

test('9. Kill switches (/pause_intake, /resume_intake) and unauthorized Admin Bot chat ID rejection', async () => {
  setupTestEnv();

  // Unauthorized Admin Bot chat ID rejected with 403 + WEBHOOK_AUTH_FAILED
  const intruder = createMockReqRes({
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'admin_secret_super_strong_456' },
    body: {
      update_id: 91001,
      message: { message_id: 1, chat: { id: 123456789 }, text: '/pause_intake' },
    },
  });
  await telegramAdminWebhookHandler(intruder.req, intruder.res);
  assert.equal(intruder.getResult().status, 403);

  // Real admin pauses intake via /pause_intake
  const pause = createMockReqRes({
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'admin_secret_super_strong_456' },
    body: {
      update_id: 91002,
      message: { message_id: 2, chat: { id: 999000111 }, text: '/pause_intake' },
    },
  });
  await telegramAdminWebhookHandler(pause.req, pause.res);
  assert.equal(pause.getResult().status, 200);
  assert.equal(pause.getResult().json.action, 'intake_paused');

  // Customer intake is paused
  const blockedIntake = await handleCustomerTelegramUpdate(
    {
      update_id: 91003,
      message: { message_id: 3, chat: { id: 777999 }, text: 'A 12 2000' },
    },
    { forceDeterministicShorthand: true }
  );
  assert.equal(blockedIntake.intakePaused, true);

  // Admin resumes intake via /resume_intake
  const resume = createMockReqRes({
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'admin_secret_super_strong_456' },
    body: {
      update_id: 91004,
      message: { message_id: 4, chat: { id: 999000111 }, text: '/resume_intake' },
    },
  });
  await telegramAdminWebhookHandler(resume.req, resume.res);
  assert.equal(resume.getResult().json.action, 'intake_resumed');

  const resumedIntake = await handleCustomerTelegramUpdate(
    {
      update_id: 91005,
      message: { message_id: 5, chat: { id: 777999 }, text: 'A 12 2000' },
    },
    { forceDeterministicShorthand: true }
  );
  assert.equal(resumedIntake.action, 'draft_confirmation_sent');
});

test('10. SSRF relay guard + Admin routes (required reason on mark-paid, Winner Eval, NOTIFY_WINNER & /exposure)', async () => {
  const sentCalls = setupTestEnv();

  assert.throws(() => validateBakongRelayUrl('http://relay.example.com/verify'));
  assert.throws(() => validateBakongRelayUrl('https://127.0.0.1/verify'));
  assert.throws(() => validateBakongRelayUrl('https://169.254.169.254/latest/meta-data'));
  assert.equal(validateBakongRelayUrl('https://kh-relay.example.com/v1/check').hostname, 'kh-relay.example.com');

  const khqr = await generateDynamicBakongKhqr({
    amount: 5.5,
    currency: 'USD',
    billNumber: 'PM-1234',
  });
  assert.ok(khqr.khqrString.includes('5303840'));

  // Unauthenticated admin calls rejected with 401
  const unauthHealth = createMockReqRes({ method: 'GET', url: '/api/admin/bot-health' });
  await adminBotHealthHandler(unauthHealth.req, unauthHealth.res);
  assert.equal(unauthHealth.getResult().status, 401);

  // Create ticket
  await handleCustomerTelegramUpdate(
    {
      update_id: 96001,
      message: { message_id: 1, chat: { id: 888404 }, from: { id: 888404, first_name: 'Vanna' }, text: 'A 88 2000' },
    },
    { defaultDrawDate: '2026-12-12', defaultSessionId: 'PM_1630', forceDeterministicShorthand: true }
  );
  const confirm = await handleCustomerTelegramUpdate({
    update_id: 96002,
    callback_query: {
      id: 'cb_4',
      from: { id: 888404, first_name: 'Vanna' },
      message: { message_id: 2, chat: { id: 888404 } },
      data: 'CONFIRM_TICKET',
    },
  });
  const ticketId = confirm.ticketId!;

  // Manual mark-paid WITHOUT reason note -> 400 Bad Request
  const markPaidNoReason = createMockReqRes({
    method: 'POST',
    url: `/api/admin/tickets/${ticketId}/mark-paid`,
    params: { id: ticketId },
    headers: { authorization: 'Bearer internal_admin_bearer_secret_789' },
    body: {},
  });
  await adminMarkPaidHandler(markPaidNoReason.req, markPaidNoReason.res);
  assert.equal(markPaidNoReason.getResult().status, 400);

  // Manual mark-paid WITH reason note -> 200 + ADMIN_MANUAL_PAID audit log
  const markPaidOk = createMockReqRes({
    method: 'POST',
    url: `/api/admin/tickets/${ticketId}/mark-paid`,
    params: { id: ticketId },
    headers: { authorization: 'Bearer internal_admin_bearer_secret_789' },
    body: { reason: 'Verified ABA transfer ref #55210' },
  });
  await adminMarkPaidHandler(markPaidOk.req, markPaidOk.res);
  assert.equal(markPaidOk.getResult().status, 200);
  assert.equal(markPaidOk.getResult().json.ticket.paymentStatus, 'PAID');

  // Evaluate Winners
  const evalReq = createMockReqRes({
    method: 'POST',
    url: '/api/agents/evaluate-winners',
    headers: { authorization: 'Bearer internal_admin_bearer_secret_789' },
    body: {
      drawDate: '2026-12-12',
      sessionId: 'PM_1630',
      result: { posts: { A: { t2: '88', t3: '123' } } },
    },
  });
  await evaluateWinnersHandler(evalReq.req, evalReq.res);
  assert.equal(evalReq.getResult().status, 200);
  assert.equal(evalReq.getResult().json.summary.winnerCount, 1);
  assert.equal(evalReq.getResult().json.summary.totalPayoutKhr, 160_000);

  // Admin Bot inline NOTIFY_WINNER:<ticket_id> callback
  const notifyCb = createMockReqRes({
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'admin_secret_super_strong_456' },
    body: {
      update_id: 96003,
      callback_query: {
        id: 'admin_cb_single',
        from: { id: 999000111, first_name: 'Boss' },
        message: { message_id: 50, chat: { id: 999000111 } },
        data: `NOTIFY_WINNER:${ticketId}`,
      },
    },
  });
  await telegramAdminWebhookHandler(notifyCb.req, notifyCb.res);
  assert.equal(notifyCb.getResult().status, 200);
  assert.equal(notifyCb.getResult().json.action, 'winner_notified_single');

  assert.ok(
    sentCalls.some(
      (c) =>
        c.botType === 'CUSTOMER' &&
        String(c.payload.chat_id) === '888404' &&
        String(c.payload.text || '').includes('CONGRATULATIONS')
    )
  );

  // Admin Bot /exposure command
  const exposureCmd = createMockReqRes({
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'admin_secret_super_strong_456' },
    body: {
      update_id: 96004,
      message: { message_id: 51, chat: { id: 999000111 }, text: '/exposure' },
    },
  });
  await telegramAdminWebhookHandler(exposureCmd.req, exposureCmd.res);
  assert.equal(exposureCmd.getResult().json.action, 'exposure_sent');

  // Verify audit_logs contains ADMIN_MANUAL_PAID, WINNER_EVALUATED, WINNER_NOTIFIED
  const logs = await listAuditLogs(30);
  const types = logs.map((l) => l.eventType);
  assert.ok(types.includes('ADMIN_MANUAL_PAID'));
  assert.ok(types.includes('WINNER_EVALUATED'));
  assert.ok(types.includes('WINNER_NOTIFIED'));
});
