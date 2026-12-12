import crypto from 'node:crypto';
import type { SessionId } from '../../types/pos';
import { parseAndVerifyCustomerTicket } from '../agents/ticket-parser';
import {
  generateDynamicBakongKhqr,
  getBakongModeStatus,
  KHQR_TTL_MS,
  verifyTransactionByMd5,
} from '../bakong/client';
import {
  DEFAULT_EXCHANGE_RATE_KHR,
  evaluateTicketPayout,
  getDefaultExchangeRateKhr,
  verifyPaymentSettlementMatch,
} from '../ledger-math';
import {
  checkRateLimit,
  getSystemFlags,
  setSystemFlagOverride,
} from '../security/guards';
import {
  answerTelegramCallbackQuery,
  escapeTelegramHtml,
  getTelegramAdminChatId,
  getTelegramBotToken,
  getTelegramFileBuffer,
  getTelegramWebhookSecret,
  sendTelegramMessage,
  sendTelegramPhoto,
  type TelegramUpdate,
} from '../telegram/client';
import type {
  AuditActorType,
  BotHealthSnapshot,
  DrawResultInput,
  FinanceVerificationResult,
  TicketRecord,
  TicketWinEvaluation,
  WinnerEvaluationSummary,
} from '../telegram-khqr-types';
import {
  appendAuditLog,
  atomicSettleTicketPayment,
  claimWebhookUpdateIdempotency,
  createTicketRecord,
  getResolvedStorageBackend,
  getTelegramSession,
  getTicketById,
  getTicketByMd5,
  listAuditLogs,
  listTickets,
  markTicketExpiredIfUnpaid,
  updateTicketKhqrAndStatus,
  updateTicketWinEvaluation,
  upsertTelegramSession,
} from './ticket-store';

function todayIsoPhnomPenh(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Phnom_Penh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getActiveExchangeRate(): number {
  const envVal = Number(process.env.DEFAULT_EXCHANGE_RATE_KHR);
  return getDefaultExchangeRateKhr(
    Number.isFinite(envVal) && envVal > 0 ? envVal : DEFAULT_EXCHANGE_RATE_KHR
  );
}

function formatMoneyPair(khr: number, usd: number, primary: 'KHR' | 'USD'): string {
  const khrStr = `${Math.round(khr).toLocaleString('en-US')} KHR`;
  const usdStr = `$${usd.toFixed(2)}`;
  return primary === 'USD' ? `${usdStr} (${khrStr})` : `${khrStr} (${usdStr})`;
}

function formatCustomerDisplayName(from?: {
  first_name?: string;
  last_name?: string;
  username?: string;
}): string {
  if (!from) return 'Telegram Customer';
  const full = [from.first_name, from.last_name].filter(Boolean).join(' ').trim();
  if (full) return full;
  if (from.username) return `@${from.username}`;
  return 'Telegram Customer';
}

function buildDraftSummaryMessage(
  verification: FinanceVerificationResult,
  drawDate: string,
  sessionId: SessionId
): string {
  const linesPreview = verification.normalizedLines
    .slice(0, 20)
    .map(
      (l, i) =>
        `${i + 1}. <b>${escapeTelegramHtml(l.channel)}</b> <code>${escapeTelegramHtml(l.number)}</code> × ${l.amount.toLocaleString('en-US')} ${l.currency}${l.slotMultiplier > 1 ? ` (×${l.slotMultiplier})` : ''}`
    )
    .join('\n');

  const moreNote =
    verification.normalizedLines.length > 20
      ? `\n<i>... +${verification.normalizedLines.length - 20} more lines</i>`
      : '';

  const totalLine = formatMoneyPair(
    verification.totals.expectedAmountKhr,
    verification.totals.expectedAmountUsd,
    verification.totals.expectedCurrency
  );

  const flags = [...verification.warnings, ...verification.anomalyNotes];
  const flagBlock =
    flags.length > 0
      ? `\n\n<b>Notes:</b>\n${flags
          .slice(0, 4)
          .map((f) => `• ${escapeTelegramHtml(f.message)}`)
          .join('\n')}`
      : '';

  return [
    `<b>Ticket Draft Ready (${escapeTelegramHtml(drawDate)} · ${escapeTelegramHtml(sessionId)})</b>`,
    linesPreview + moreNote,
    '',
    `<b>Total Due:</b> ${escapeTelegramHtml(totalLine)}`,
    `<i>FX: 1 USD = ${verification.totals.exchangeRateKhrPerUsd.toLocaleString('en-US')} KHR</i>`,
    flagBlock,
    '',
    'Tap <b>Confirm & Pay KHQR</b> to lock your ticket and receive a 10-minute Bakong KHQR.',
  ]
    .filter(Boolean)
    .join('\n');
}

async function sendAdminPaymentConfirmedAlert(
  ticket: TicketRecord,
  note?: string
): Promise<void> {
  const adminChatId = getTelegramAdminChatId();
  if (!adminChatId) return;

  const flagText =
    ticket.verifierFlags.length > 0
      ? `\n\n<b>Verifier Flags (${ticket.verifierFlags.length}):</b>\n${ticket.verifierFlags
          .slice(0, 5)
          .map((f) => `• [${escapeTelegramHtml(f.code)}] ${escapeTelegramHtml(f.message)}`)
          .join('\n')}`
      : '';

  const text = [
    `<b>PAYMENT CONFIRMED — ${escapeTelegramHtml(ticket.ticketCode)}</b>`,
    `Customer: ${escapeTelegramHtml(ticket.customerName || ticket.telegramChatId || 'POS')}`,
    `Session: ${escapeTelegramHtml(ticket.drawDate)} · ${escapeTelegramHtml(ticket.sessionId)}`,
    `Lines: ${ticket.lines.length}`,
    `Settled: <b>${escapeTelegramHtml(
      formatMoneyPair(ticket.expectedAmountKhr, ticket.expectedAmountUsd, ticket.expectedCurrency)
    )}</b>`,
    note ? `Method: ${escapeTelegramHtml(note)}` : '',
    flagText,
  ]
    .filter(Boolean)
    .join('\n');

  await sendTelegramMessage({
    botType: 'ADMIN',
    chatId: adminChatId,
    text,
  });
}

async function sendAdminAnomalyAlert(ticket: TicketRecord, reason: string): Promise<void> {
  const adminChatId = getTelegramAdminChatId();
  if (!adminChatId) return;

  const text = [
    `<b>FINANCE VERIFIER ALERT — ${escapeTelegramHtml(ticket.ticketCode)}</b>`,
    `Customer: ${escapeTelegramHtml(ticket.customerName || ticket.telegramChatId || 'POS')}`,
    `Reason: ${escapeTelegramHtml(reason)}`,
    `Expected: ${escapeTelegramHtml(
      formatMoneyPair(ticket.expectedAmountKhr, ticket.expectedAmountUsd, ticket.expectedCurrency)
    )}`,
    `Status: <b>${escapeTelegramHtml(ticket.paymentStatus)}</b>`,
  ].join('\n');

  await sendTelegramMessage({
    botType: 'ADMIN',
    chatId: adminChatId,
    text,
    replyMarkup: {
      inline_keyboard: [
        [
          {
            text: `Manual Mark Paid (${ticket.ticketCode})`,
            callback_data: `ADMIN_MARK_PAID:${ticket.id}`,
          },
        ],
      ],
    },
  });
}

async function sendCustomerReceipt(ticket: TicketRecord): Promise<void> {
  if (!ticket.telegramChatId) return;

  const linesText = ticket.lines
    .slice(0, 15)
    .map(
      (l) =>
        `• <b>${escapeTelegramHtml(l.channel)}</b> <code>${escapeTelegramHtml(l.number)}</code> — ${l.grossKhr.toLocaleString('en-US')} KHR`
    )
    .join('\n');

  const text = [
    `<b>OFFICIAL RECEIPT — ${escapeTelegramHtml(ticket.ticketCode)}</b>`,
    `Status: <b>PAID</b>`,
    `Draw: ${escapeTelegramHtml(ticket.drawDate)} · ${escapeTelegramHtml(ticket.sessionId)}`,
    `Paid: <b>${escapeTelegramHtml(
      formatMoneyPair(ticket.expectedAmountKhr, ticket.expectedAmountUsd, ticket.expectedCurrency)
    )}</b>`,
    '',
    linesText,
    '',
    'Thank you! We will alert you automatically once winning payouts are approved.',
  ].join('\n');

  await sendTelegramMessage({
    botType: 'CUSTOMER',
    chatId: ticket.telegramChatId,
    text,
  });
}

/**
 * Issues or regenerates a 10-minute dynamic Bakong KHQR for an UNPAID/EXPIRED ticket,
 * writes KHQR_GENERATED to immutable audit_logs, and sends the QR PNG to the customer.
 */
export async function regenerateTicketKhqr(params: {
  ticketId: string;
  sendToCustomer?: boolean;
  actorType?: AuditActorType;
  actorId?: string | null;
}): Promise<{ ok: boolean; ticket?: TicketRecord; error?: string }> {
  const existing = await getTicketById(params.ticketId);
  if (!existing) {
    return { ok: false, error: 'Ticket not found.' };
  }
  if (existing.paymentStatus === 'PAID') {
    return { ok: false, error: 'Ticket is already PAID.' };
  }
  if (existing.paymentStatus === 'CANCELED') {
    return { ok: false, error: 'Canceled ticket cannot regenerate KHQR.' };
  }

  const nonce = crypto.randomBytes(2).toString('hex');
  const khqr = await generateDynamicBakongKhqr({
    amount: existing.expectedAmount,
    currency: existing.expectedCurrency,
    billNumber: existing.ticketCode.replace(/^#/, ''),
    ttlMs: KHQR_TTL_MS,
    nonce,
  });

  const updated = await updateTicketKhqrAndStatus({
    ticketId: existing.id,
    khqrString: khqr.khqrString,
    khqrMd5: khqr.md5,
    khqrExpiresAt: khqr.expiresAtIso,
    paymentStatus: 'UNPAID',
  });

  if (!updated) {
    return { ok: false, error: 'Could not update ticket KHQR (ticket may already be settled).' };
  }

  await appendAuditLog({
    eventType: 'KHQR_GENERATED',
    actorType: params.actorType ?? 'CUSTOMER_TG',
    actorId: params.actorId ?? existing.telegramChatId,
    ticketId: updated.id,
    beforeState: {
      paymentStatus: existing.paymentStatus,
      khqrMd5: existing.khqrMd5,
      khqrExpiresAt: existing.khqrExpiresAt,
    },
    afterState: {
      paymentStatus: updated.paymentStatus,
      khqrMd5: updated.khqrMd5,
      khqrExpiresAt: updated.khqrExpiresAt,
    },
    metadata: {
      ticketCode: updated.ticketCode,
      amount: updated.expectedAmount,
      currency: updated.expectedCurrency,
    },
  });

  if (params.sendToCustomer !== false && updated.telegramChatId) {
    await sendTelegramPhoto({
      botType: 'CUSTOMER',
      chatId: updated.telegramChatId,
      photoBuffer: khqr.pngBuffer,
      filename: `${updated.ticketCode.replace(/[^A-Za-z0-9_-]/g, '')}_khqr.png`,
      caption: [
        `<b>Bakong KHQR — ${escapeTelegramHtml(updated.ticketCode)}</b>`,
        `Amount: <b>${escapeTelegramHtml(
          formatMoneyPair(
            updated.expectedAmountKhr,
            updated.expectedAmountUsd,
            updated.expectedCurrency
          )
        )}</b>`,
        `Valid for <b>10 minutes</b> (expires ${escapeTelegramHtml(khqr.expiresAtIso.slice(11, 19))} UTC).`,
        'After scanning & paying, tap <b>Check Payment</b> below.',
      ].join('\n'),
      replyMarkup: {
        inline_keyboard: [
          [
            { text: 'Check Payment', callback_data: `CHECK_PAY:${updated.id}` },
            { text: 'Regenerate QR', callback_data: `REGENERATE_QR:${updated.id}` },
          ],
        ],
      },
    });
  }

  return { ok: true, ticket: updated };
}

/**
 * Verifies Bakong payment for a ticket (by ticketId or khqrMd5) with:
 *   - 10-minute KHQR expiration check (UNPAID -> EXPIRED + KHQR_EXPIRED audit log)
 *   - Layer 1 currency/amount verification (mismatch -> AMOUNT_MISMATCH_BLOCKED + Admin alert)
 *   - Atomic conditional UNPAID -> PAID transition (only winning caller writes BAKONG_PAID & dispatches receipt/alert)
 */
export async function verifyTicketPayment(params: {
  ticketId?: string;
  md5?: string;
  nowMs?: number;
  mockAutoApprove?: boolean;
  actorType?: AuditActorType;
  actorId?: string | null;
}): Promise<{
  ok: boolean;
  status: 'PAID' | 'ALREADY_PAID' | 'EXPIRED' | 'PENDING' | 'MISMATCH' | 'NOT_FOUND' | 'ERROR';
  ticket?: TicketRecord;
  message: string;
  dispatchedSideEffects?: boolean;
}> {
  const ticket = params.ticketId
    ? await getTicketById(params.ticketId)
    : params.md5
      ? await getTicketByMd5(params.md5)
      : null;

  if (!ticket) {
    return { ok: false, status: 'NOT_FOUND', message: 'Ticket not found for given ID or MD5.' };
  }

  if (ticket.paymentStatus === 'PAID') {
    return {
      ok: true,
      status: 'ALREADY_PAID',
      ticket,
      message: `Ticket ${ticket.ticketCode} is already PAID.`,
      dispatchedSideEffects: false,
    };
  }

  if (ticket.paymentStatus === 'CANCELED') {
    return { ok: false, status: 'ERROR', ticket, message: 'Ticket has been canceled.' };
  }

  const nowMs = params.nowMs ?? Date.now();
  const expiresMs = ticket.khqrExpiresAt ? Date.parse(ticket.khqrExpiresAt) : 0;

  if (ticket.paymentStatus === 'EXPIRED' || (expiresMs > 0 && nowMs > expiresMs)) {
    const wasUnpaid = ticket.paymentStatus === 'UNPAID';
    const expiredTicket = (await markTicketExpiredIfUnpaid(ticket.id)) ?? ticket;
    if (wasUnpaid) {
      await appendAuditLog({
        eventType: 'KHQR_EXPIRED',
        actorType: params.actorType ?? 'BAKONG_API',
        actorId: params.actorId ?? ticket.telegramChatId,
        ticketId: ticket.id,
        beforeState: { paymentStatus: 'UNPAID', khqrExpiresAt: ticket.khqrExpiresAt },
        afterState: { paymentStatus: 'EXPIRED' },
        metadata: { ticketCode: ticket.ticketCode },
      });
    }
    return {
      ok: false,
      status: 'EXPIRED',
      ticket: expiredTicket,
      message: `KHQR for ${ticket.ticketCode} expired after 10 minutes. Please regenerate a fresh QR.`,
    };
  }

  if (!ticket.khqrMd5) {
    return { ok: false, status: 'ERROR', ticket, message: 'Ticket has no active KHQR MD5.' };
  }

  const bakongRes = await verifyTransactionByMd5(ticket.khqrMd5, {
    ...(params.mockAutoApprove
      ? {
          mockAutoApprove: {
            amount: ticket.expectedAmount,
            currency: ticket.expectedCurrency,
          },
        }
      : {}),
  });

  if (!bakongRes.paid) {
    return {
      ok: false,
      status: bakongRes.status === 'PENDING' ? 'PENDING' : 'ERROR',
      ticket,
      message: bakongRes.message,
    };
  }

  const matchCheck = verifyPaymentSettlementMatch({
    expectedAmount: ticket.expectedAmount,
    expectedCurrency: ticket.expectedCurrency,
    settledAmount: bakongRes.amount,
    settledCurrency: bakongRes.currency,
  });

  if (!matchCheck.ok) {
    await appendAuditLog({
      eventType: 'AMOUNT_MISMATCH_BLOCKED',
      actorType: 'BAKONG_API',
      actorId: bakongRes.fromAccountId ?? null,
      ticketId: ticket.id,
      beforeState: {
        expectedAmount: ticket.expectedAmount,
        expectedCurrency: ticket.expectedCurrency,
        paymentStatus: ticket.paymentStatus,
      },
      afterState: {
        paymentStatus: ticket.paymentStatus,
      },
      metadata: {
        ticketCode: ticket.ticketCode,
        reportedAmount: bakongRes.amount,
        reportedCurrency: bakongRes.currency,
        reason: matchCheck.reason,
      },
    });
    await sendAdminAnomalyAlert(
      ticket,
      `Bakong settlement mismatch blocked: ${matchCheck.reason ?? 'amount/currency mismatch'}`
    );
    return {
      ok: false,
      status: 'MISMATCH',
      ticket,
      message: matchCheck.reason || 'Payment amount or currency did not match expected invoice.',
    };
  }

  const settled = await atomicSettleTicketPayment({
    ticketId: ticket.id,
    settledAmount: bakongRes.amount as number,
    settledCurrency: bakongRes.currency as 'KHR' | 'USD',
  });

  if (!settled) {
    const refreshed = (await getTicketById(ticket.id)) ?? ticket;
    return {
      ok: true,
      status: 'ALREADY_PAID',
      ticket: refreshed,
      message: `Ticket ${refreshed.ticketCode} was already settled by another request.`,
      dispatchedSideEffects: false,
    };
  }

  await appendAuditLog({
    eventType: 'BAKONG_PAID',
    actorType: 'BAKONG_API',
    actorId: bakongRes.fromAccountId ?? params.actorId ?? null,
    ticketId: settled.id,
    beforeState: { paymentStatus: 'UNPAID' },
    afterState: {
      paymentStatus: 'PAID',
      settledAmount: settled.settledAmount,
      settledCurrency: settled.settledCurrency,
      paidAt: settled.paidAt,
    },
    metadata: {
      ticketCode: settled.ticketCode,
      source: bakongRes.source,
      transactionHash: bakongRes.transactionHash ?? null,
    },
  });

  if (settled.telegramChatId) {
    await upsertTelegramSession({
      chatId: settled.telegramChatId,
      customerName: settled.customerName,
      state: 'IDLE',
      activeTicketId: null,
      draftPayload: null,
    });
  }

  await Promise.all([
    sendCustomerReceipt(settled),
    sendAdminPaymentConfirmedAlert(settled, `Bakong KHQR (${bakongRes.source})`),
  ]);

  return {
    ok: true,
    status: 'PAID',
    ticket: settled,
    message: `Payment verified and ticket ${settled.ticketCode} settled.`,
    dispatchedSideEffects: true,
  };
}

/**
 * Privileged Admin manual payment override (requires reason note logged to audit_logs).
 */
export async function manualMarkTicketPaid(params: {
  ticketId: string;
  actorType: 'ADMIN_TG' | 'POS_UI';
  actorLabel: string;
  reason: string;
}): Promise<{ ok: boolean; ticket?: TicketRecord; message: string }> {
  const cleanReason = String(params.reason || '').trim();
  if (cleanReason.length < 3) {
    return { ok: false, message: 'A reason note (min 3 characters) is required for manual payment override.' };
  }

  const existing = await getTicketById(params.ticketId);
  if (!existing) {
    return { ok: false, message: 'Ticket not found.' };
  }
  if (existing.paymentStatus === 'PAID') {
    return { ok: true, ticket: existing, message: `Ticket ${existing.ticketCode} is already PAID.` };
  }

  const settled = await atomicSettleTicketPayment({
    ticketId: existing.id,
    settledAmount: existing.expectedAmount,
    settledCurrency: existing.expectedCurrency,
    allowFromExpiredOverride: true,
  });

  if (!settled) {
    return { ok: false, message: 'Ticket could not be marked PAID (already updated).' };
  }

  await appendAuditLog({
    eventType: 'ADMIN_MANUAL_PAID',
    actorType: params.actorType,
    actorId: params.actorLabel,
    ticketId: settled.id,
    beforeState: { paymentStatus: existing.paymentStatus },
    afterState: {
      paymentStatus: 'PAID',
      settledAmount: settled.settledAmount,
      settledCurrency: settled.settledCurrency,
      paidAt: settled.paidAt,
    },
    metadata: {
      ticketCode: settled.ticketCode,
      reason: cleanReason,
    },
  });

  await Promise.all([
    sendCustomerReceipt(settled),
    sendAdminPaymentConfirmedAlert(
      settled,
      `Manual Admin Override by ${params.actorLabel} (${cleanReason})`
    ),
  ]);

  return {
    ok: true,
    ticket: settled,
    message: `Ticket ${settled.ticketCode} marked PAID via admin override.`,
  };
}

/**
 * Evaluates all PAID tickets with win_status = 'PENDING_DRAW' for (drawDate, sessionId),
 * logs WINNER_EVALUATED, alerts Admin Bot with inline approval buttons, and respects
 * AUTO_PAYOUT_ALERTS_ENABLED kill switch.
 */
export async function evaluateSessionWinners(params: {
  drawDate: string;
  sessionId: SessionId;
  result: DrawResultInput;
  rateFactorT2?: number;
  rateFactorT3?: number;
  actorType?: AuditActorType;
  actorId?: string | null;
}): Promise<WinnerEvaluationSummary> {
  const paidTickets = await listTickets({
    drawDate: params.drawDate,
    sessionId: params.sessionId,
    paymentStatus: 'PAID',
    winStatus: 'PENDING_DRAW',
    limit: 300,
  });

  const winners: TicketWinEvaluation[] = [];
  let loserCount = 0;
  let totalPayoutKhr = 0;
  let totalPayoutUsd = 0;

  for (const ticket of paidTickets) {
    const evalRes = evaluateTicketPayout(ticket.lines, params.result, {
      rateFactorT2: params.rateFactorT2,
      rateFactorT3: params.rateFactorT3,
      exchangeRateKhrPerUsd: ticket.exchangeRateKhrPerUsd,
    });

    await updateTicketWinEvaluation({
      ticketId: ticket.id,
      winStatus: evalRes.winStatus,
      payoutAmountKhr: evalRes.payoutAmountKhr,
      payoutAmountUsd: evalRes.payoutAmountUsd,
    });

    if (evalRes.winStatus === 'WON_UNPAID') {
      totalPayoutKhr += evalRes.payoutAmountKhr;
      totalPayoutUsd = Math.round((totalPayoutUsd + evalRes.payoutAmountUsd) * 100) / 100;
      winners.push({
        ticketId: ticket.id,
        ticketCode: ticket.ticketCode,
        telegramChatId: ticket.telegramChatId,
        customerName: ticket.customerName,
        winStatus: 'WON_UNPAID',
        payoutAmountKhr: evalRes.payoutAmountKhr,
        payoutAmountUsd: evalRes.payoutAmountUsd,
        matchedLines: evalRes.matchedLines,
      });
    } else {
      loserCount += 1;
    }
  }

  await appendAuditLog({
    eventType: 'WINNER_EVALUATED',
    actorType: params.actorType ?? 'SYSTEM_CRON',
    actorId: params.actorId ?? null,
    metadata: {
      drawDate: params.drawDate,
      sessionId: params.sessionId,
      evaluatedCount: paidTickets.length,
      winnerCount: winners.length,
      totalPayoutKhr,
      totalPayoutUsd,
    },
  });

  let autoNotifiedCount = 0;
  const flags = getSystemFlags();
  if (flags.autoPayoutAlertsEnabled && winners.length > 0) {
    const autoRes = await notifyApprovedWinners({
      drawDate: params.drawDate,
      sessionId: params.sessionId,
      actorType: 'SYSTEM_CRON',
      actorId: 'AUTO_PAYOUT_ALERTS_ENABLED',
    });
    autoNotifiedCount = autoRes.notifiedCount;
  }

  let adminAlertSent = false;
  const adminChatId = getTelegramAdminChatId();
  if (adminChatId) {
    const winnerLines =
      winners.length > 0
        ? winners
            .slice(0, 15)
            .map(
              (w) =>
                `• <b>${escapeTelegramHtml(w.ticketCode)}</b> (${escapeTelegramHtml(
                  w.customerName || w.telegramChatId || 'POS'
                )}): <b>${w.payoutAmountKhr.toLocaleString('en-US')} KHR</b> ($${w.payoutAmountUsd.toFixed(2)})`
            )
            .join('\n')
        : '<i>No winning tickets in this session.</i>';

    const text = [
      `<b>WINNER PAYOUT SUMMARY — ${escapeTelegramHtml(params.drawDate)} · ${escapeTelegramHtml(params.sessionId)}</b>`,
      `Evaluated Paid Tickets: ${paidTickets.length}`,
      `Winners: <b>${winners.length}</b> | Lost: ${loserCount}`,
      `Total Payout: <b>${totalPayoutKhr.toLocaleString('en-US')} KHR</b> ($${totalPayoutUsd.toFixed(2)})`,
      autoNotifiedCount > 0
        ? `Auto-Alert Sent: <b>${autoNotifiedCount}</b> (AUTO_PAYOUT_ALERTS_ENABLED=true)`
        : 'Approval Required: Tap below to notify winners.',
      '',
      winnerLines,
    ].join('\n');

    const buttons =
      winners.length > 0
        ? [
            ...winners.slice(0, 4).map((w) => [
              {
                text: `Notify ${w.ticketCode} (${w.payoutAmountKhr.toLocaleString('en-US')} KHR)`,
                callback_data: `NOTIFY_WINNER:${w.ticketId}`,
              },
            ]),
            [
              {
                text: `Approve & Notify All (${winners.length})`,
                callback_data: `notify_winners:${params.drawDate}:${params.sessionId}`,
              },
            ],
            [
              {
                text: 'Mark All WON_PAID',
                callback_data: `settle_winners:${params.drawDate}:${params.sessionId}`,
              },
            ],
          ]
        : undefined;

    const res = await sendTelegramMessage({
      botType: 'ADMIN',
      chatId: adminChatId,
      text,
      ...(buttons ? { replyMarkup: { inline_keyboard: buttons } } : {}),
    });
    adminAlertSent = Boolean(res.ok);
  }

  return {
    drawDate: params.drawDate,
    sessionId: params.sessionId,
    evaluatedCount: paidTickets.length,
    winnerCount: winners.length,
    loserCount,
    totalPayoutKhr,
    totalPayoutUsd,
    winners,
    adminAlertSent,
    autoNotifiedCount,
  };
}

/**
 * Dispatches approved winner notices via Customer Bot and logs WINNER_NOTIFIED.
 */
export async function notifyApprovedWinners(params: {
  ticketId?: string;
  drawDate?: string;
  sessionId?: SessionId;
  actorType?: AuditActorType;
  actorId?: string | null;
}): Promise<{ notifiedCount: number; skippedCount: number }> {
  const candidates = params.ticketId
    ? (() => [] as TicketRecord[])()
    : await listTickets({
        drawDate: params.drawDate,
        sessionId: params.sessionId,
        paymentStatus: 'PAID',
        limit: 300,
      });

  if (params.ticketId) {
    const single = await getTicketById(params.ticketId);
    if (single) candidates.push(single);
  }

  let notifiedCount = 0;
  let skippedCount = 0;

  for (const ticket of candidates) {
    if (
      (ticket.winStatus !== 'WON_UNPAID' && ticket.winStatus !== 'WON_PAID') ||
      ticket.winnerNotifiedAt ||
      !ticket.telegramChatId
    ) {
      skippedCount += 1;
      continue;
    }

    const res = await sendTelegramMessage({
      botType: 'CUSTOMER',
      chatId: ticket.telegramChatId,
      text: [
        `<b>CONGRATULATIONS! WINNING TICKET ${escapeTelegramHtml(ticket.ticketCode)}</b>`,
        `Session: ${escapeTelegramHtml(ticket.drawDate)} · ${escapeTelegramHtml(ticket.sessionId)}`,
        `Approved Payout: <b>${ticket.payoutAmountKhr.toLocaleString('en-US')} KHR</b> ($${ticket.payoutAmountUsd.toFixed(2)})`,
        '',
        'Please contact our counter or reply with your Bakong account to receive your payout.',
      ].join('\n'),
    });

    if (res.ok) {
      const notifiedIso = new Date().toISOString();
      await updateTicketWinEvaluation({
        ticketId: ticket.id,
        winStatus: ticket.winStatus,
        payoutAmountKhr: ticket.payoutAmountKhr,
        payoutAmountUsd: ticket.payoutAmountUsd,
        winnerNotifiedAt: notifiedIso,
      });
      await appendAuditLog({
        eventType: 'WINNER_NOTIFIED',
        actorType: params.actorType ?? 'ADMIN_TG',
        actorId: params.actorId ?? null,
        ticketId: ticket.id,
        afterState: { winnerNotifiedAt: notifiedIso },
        metadata: {
          ticketCode: ticket.ticketCode,
          payoutAmountKhr: ticket.payoutAmountKhr,
          payoutAmountUsd: ticket.payoutAmountUsd,
        },
      });
      notifiedCount += 1;
    } else {
      skippedCount += 1;
    }
  }

  return { notifiedCount, skippedCount };
}

export async function markSessionWinnersSettled(params: {
  drawDate: string;
  sessionId: SessionId;
}): Promise<number> {
  const tickets = await listTickets({
    drawDate: params.drawDate,
    sessionId: params.sessionId,
    paymentStatus: 'PAID',
    limit: 300,
  });
  let count = 0;
  for (const ticket of tickets) {
    if (ticket.winStatus === 'WON_UNPAID') {
      await updateTicketWinEvaluation({
        ticketId: ticket.id,
        winStatus: 'WON_PAID',
        payoutAmountKhr: ticket.payoutAmountKhr,
        payoutAmountUsd: ticket.payoutAmountUsd,
      });
      count += 1;
    }
  }
  return count;
}

export async function sendAdminShiftClosingSummary(drawDate?: string): Promise<{
  ok: boolean;
  summaryText: string;
}> {
  const targetDate = drawDate || todayIsoPhnomPenh();
  const tickets = await listTickets({ drawDate: targetDate, limit: 300 });
  const paid = tickets.filter((t) => t.paymentStatus === 'PAID');
  const unpaid = tickets.filter((t) => t.paymentStatus === 'UNPAID');
  const expired = tickets.filter((t) => t.paymentStatus === 'EXPIRED');
  const winners = paid.filter((t) => t.winStatus === 'WON_UNPAID' || t.winStatus === 'WON_PAID');
  const totalInKhr = paid.reduce((acc, t) => acc + t.expectedAmountKhr, 0);
  const totalOutKhr = winners.reduce((acc, t) => acc + t.payoutAmountKhr, 0);
  const netKhr = totalInKhr - totalOutKhr;

  const summaryText = [
    `<b>SHIFT CLOSING SUMMARY — ${escapeTelegramHtml(targetDate)}</b>`,
    `Paid Tickets: <b>${paid.length}</b> | Unpaid: ${unpaid.length} | Expired: ${expired.length}`,
    `Gross Collection: <b>${totalInKhr.toLocaleString('en-US')} KHR</b>`,
    `Winning Payouts: <b>${totalOutKhr.toLocaleString('en-US')} KHR</b> (${winners.length} ticket(s))`,
    `Net Position: <b>${netKhr >= 0 ? '+' : ''}${netKhr.toLocaleString('en-US')} KHR</b>`,
  ].join('\n');

  const adminChatId = getTelegramAdminChatId();
  if (!adminChatId) {
    return { ok: false, summaryText };
  }

  const res = await sendTelegramMessage({
    botType: 'ADMIN',
    chatId: adminChatId,
    text: summaryText,
  });
  return { ok: Boolean(res.ok), summaryText };
}

/**
 * Customer Bot webhook orchestrator:
 *   1. Deduplicate (CUSTOMER, update_id)
 *   2. Enforce per-chat rate limit (10 requests / 60s)
 *   3. Enforce BOT_INTAKE_ENABLED kill switch on intake & ticket creation
 */
export async function handleCustomerTelegramUpdate(
  update: TelegramUpdate,
  options: {
    defaultSessionId?: SessionId;
    defaultDrawDate?: string;
    forceDeterministicShorthand?: boolean;
  } = {}
): Promise<{
  duplicate: boolean;
  rateLimited?: boolean;
  intakePaused?: boolean;
  action: string;
  ticketId?: string;
}> {
  const chatIdRaw =
    update.message?.chat?.id ?? update.callback_query?.message?.chat?.id ?? null;
  const chatId = chatIdRaw !== null ? String(chatIdRaw) : null;

  const claimed = await claimWebhookUpdateIdempotency('CUSTOMER', update.update_id, chatId);
  if (!claimed) {
    return { duplicate: true, action: 'duplicate_ignored' };
  }

  if (chatId) {
    const allowed = await checkRateLimit(`tg_customer:${chatId}`, 10, 60, {
      actorType: 'CUSTOMER_TG',
      actorId: chatId,
    });
    if (!allowed) {
      await sendTelegramMessage({
        botType: 'CUSTOMER',
        chatId,
        text: 'Too many requests in a short window. Please wait a moment and try again.',
      });
      return { duplicate: false, rateLimited: true, action: 'rate_limited' };
    }
  }

  const flags = getSystemFlags();

  // 1. Handle inline callbacks
  if (update.callback_query && chatId) {
    const cb = update.callback_query;
    const data = String(cb.data || '');

    if (data === 'CANCEL_TICKET' || data === 'draft_cancel') {
      await upsertTelegramSession({
        chatId,
        customerName: formatCustomerDisplayName(cb.from),
        username: cb.from.username ?? null,
        state: 'IDLE',
        activeTicketId: null,
        draftPayload: null,
      });
      await answerTelegramCallbackQuery({
        botType: 'CUSTOMER',
        callbackQueryId: cb.id,
        text: 'Draft canceled.',
      });
      await sendTelegramMessage({
        botType: 'CUSTOMER',
        chatId,
        text: 'Draft canceled. Send new numbers or a slip photo anytime.',
      });
      return { duplicate: false, action: 'draft_canceled' };
    }

    if (data === 'CONFIRM_TICKET' || data === 'draft_confirm') {
      if (!flags.botIntakeEnabled) {
        await answerTelegramCallbackQuery({
          botType: 'CUSTOMER',
          callbackQueryId: cb.id,
          text: 'Ticket intake is temporarily paused by operator.',
        });
        return { duplicate: false, intakePaused: true, action: 'intake_paused' };
      }

      const session = await getTelegramSession(chatId);
      if (!session?.draftPayload || !session.draftPayload.verification.ok) {
        await answerTelegramCallbackQuery({
          botType: 'CUSTOMER',
          callbackQueryId: cb.id,
          text: 'No active draft found. Please send your numbers again.',
        });
        return { duplicate: false, action: 'draft_missing' };
      }

      const { draft, verification, customerName } = session.draftPayload;
      const allFlags = [...verification.warnings, ...verification.anomalyNotes];

      const ticket = await createTicketRecord({
        source: 'TELEGRAM_BOT',
        telegramChatId: chatId,
        customerName: customerName || formatCustomerDisplayName(cb.from),
        sessionId: draft.sessionId,
        drawDate: draft.drawDate,
        lines: verification.normalizedLines,
        expectedAmount: verification.totals.expectedAmount,
        expectedCurrency: verification.totals.expectedCurrency,
        exchangeRateKhrPerUsd: verification.totals.exchangeRateKhrPerUsd,
        expectedAmountKhr: verification.totals.expectedAmountKhr,
        expectedAmountUsd: verification.totals.expectedAmountUsd,
        verifierFlags: allFlags,
      });

      await appendAuditLog({
        eventType: 'TICKET_CREATED',
        actorType: 'CUSTOMER_TG',
        actorId: chatId,
        ticketId: ticket.id,
        afterState: {
          ticketCode: ticket.ticketCode,
          paymentStatus: ticket.paymentStatus,
          expectedAmount: ticket.expectedAmount,
          expectedCurrency: ticket.expectedCurrency,
        },
        metadata: {
          lineCount: ticket.lines.length,
          verifierFlagCount: allFlags.length,
        },
      });

      const qrResult = await regenerateTicketKhqr({
        ticketId: ticket.id,
        sendToCustomer: true,
        actorType: 'CUSTOMER_TG',
        actorId: chatId,
      });

      await upsertTelegramSession({
        chatId,
        customerName: ticket.customerName,
        username: cb.from.username ?? null,
        state: 'AWAITING_PAYMENT',
        activeTicketId: ticket.id,
        draftPayload: null,
      });

      await answerTelegramCallbackQuery({
        botType: 'CUSTOMER',
        callbackQueryId: cb.id,
        text: `Ticket ${ticket.ticketCode} created! Scan KHQR within 10 mins.`,
      });

      if (verification.anomalyNotes.length > 0) {
        await sendAdminAnomalyAlert(
          qrResult.ticket ?? ticket,
          verification.anomalyNotes.map((f) => f.message).join(' | ')
        );
      }

      return { duplicate: false, action: 'ticket_created_khqr_sent', ticketId: ticket.id };
    }

    if (data.startsWith('CHECK_PAY:') || data.startsWith('check_pay:')) {
      const ticketId = data.includes('CHECK_PAY:')
        ? data.slice('CHECK_PAY:'.length)
        : data.slice('check_pay:'.length);

      const allowedVerify = await checkRateLimit(`khqr_verify:${ticketId}`, 20, 60, {
        actorType: 'CUSTOMER_TG',
        actorId: chatId,
        ticketId,
      });
      if (!allowedVerify) {
        await answerTelegramCallbackQuery({
          botType: 'CUSTOMER',
          callbackQueryId: cb.id,
          text: 'Please wait a moment before checking payment again.',
        });
        return { duplicate: false, rateLimited: true, action: 'verify_rate_limited', ticketId };
      }

      const verify = await verifyTicketPayment({
        ticketId,
        actorType: 'CUSTOMER_TG',
        actorId: chatId,
      });
      await answerTelegramCallbackQuery({
        botType: 'CUSTOMER',
        callbackQueryId: cb.id,
        text: verify.status === 'PAID' ? 'Payment confirmed!' : verify.message.slice(0, 180),
      });

      if (verify.status === 'EXPIRED') {
        await sendTelegramMessage({
          botType: 'CUSTOMER',
          chatId,
          text: `KHQR for <b>${escapeTelegramHtml(verify.ticket?.ticketCode || '')}</b> expired (10-minute limit). Tap below to generate a fresh QR:`,
          replyMarkup: {
            inline_keyboard: [
              [{ text: 'Regenerate QR', callback_data: `REGENERATE_QR:${ticketId}` }],
            ],
          },
        });
      } else if (verify.status === 'PENDING') {
        await sendTelegramMessage({
          botType: 'CUSTOMER',
          chatId,
          text: `Payment for <b>${escapeTelegramHtml(verify.ticket?.ticketCode || '')}</b> is not confirmed yet. Please wait a few seconds after Bakong transfer and tap <b>Check Payment</b> again.`,
          replyMarkup: {
            inline_keyboard: [
              [
                { text: 'Check Payment', callback_data: `CHECK_PAY:${ticketId}` },
                { text: 'Regenerate QR', callback_data: `REGENERATE_QR:${ticketId}` },
              ],
            ],
          },
        });
      } else if (verify.status === 'MISMATCH') {
        await sendTelegramMessage({
          botType: 'CUSTOMER',
          chatId,
          text: `Payment amount or currency did not match invoice <b>${escapeTelegramHtml(verify.ticket?.ticketCode || '')}</b>. Our operator has been alerted to assist you.`,
        });
      }
      return { duplicate: false, action: `check_pay_${verify.status.toLowerCase()}`, ticketId };
    }

    if (data.startsWith('REGENERATE_QR:') || data.startsWith('regen_qr:')) {
      const ticketId = data.includes('REGENERATE_QR:')
        ? data.slice('REGENERATE_QR:'.length)
        : data.slice('regen_qr:'.length);
      const regen = await regenerateTicketKhqr({
        ticketId,
        sendToCustomer: true,
        actorType: 'CUSTOMER_TG',
        actorId: chatId,
      });
      await answerTelegramCallbackQuery({
        botType: 'CUSTOMER',
        callbackQueryId: cb.id,
        text: regen.ok ? 'Fresh 10-minute KHQR sent!' : regen.error || 'Could not regenerate QR.',
      });
      return {
        duplicate: false,
        action: regen.ok ? 'khqr_regenerated' : 'khqr_regen_failed',
        ticketId,
      };
    }

    await answerTelegramCallbackQuery({
      botType: 'CUSTOMER',
      callbackQueryId: cb.id,
      text: 'Unknown action.',
    });
    return { duplicate: false, action: 'unknown_callback' };
  }

  // 2. Handle customer messages
  if (!update.message || !chatId) {
    return { duplicate: false, action: 'ignored_empty_update' };
  }

  const msg = update.message;
  const text = (msg.text || msg.caption || '').trim();
  const customerName = formatCustomerDisplayName(msg.from);

  if (text === '/start' || text === '/help') {
    await sendTelegramMessage({
      botType: 'CUSTOMER',
      chatId,
      text: [
        '<b>Welcome to Automated Ticket Intake & Bakong KHQR</b>',
        'Send your lottery numbers as text (e.g. <code>A 12 1000</code>, <code>B 456 2$</code>, <code>Lo 88 2k</code>) or send a clear photo of your handwritten slip.',
        'We will verify every line, send a preview for confirmation, and issue a 10-minute Bakong KHQR.',
      ].join('\n\n'),
    });
    return { duplicate: false, action: 'welcome_sent' };
  }

  if (!flags.botIntakeEnabled) {
    await sendTelegramMessage({
      botType: 'CUSTOMER',
      chatId,
      text: 'Ticket intake is temporarily paused by the counter operator. Existing unpaid tickets can still check payment status.',
    });
    return { duplicate: false, intakePaused: true, action: 'intake_paused' };
  }

  let imageBuffer: Buffer | undefined;
  let imageMimeType: string | undefined;

  if (Array.isArray(msg.photo) && msg.photo.length > 0) {
    const largestPhoto = msg.photo[msg.photo.length - 1];
    try {
      const downloaded = await getTelegramFileBuffer({
        botType: 'CUSTOMER',
        fileId: largestPhoto.file_id,
      });
      if (downloaded) {
        imageBuffer = downloaded.buffer;
        imageMimeType = downloaded.mimeType;
      }
    } catch (err) {
      await sendTelegramMessage({
        botType: 'CUSTOMER',
        chatId,
        text: escapeTelegramHtml(
          err instanceof Error
            ? err.message
            : 'Could not download slip photo. Please try a smaller image (max 5 MB).'
        ),
      });
      return { duplicate: false, action: 'photo_download_error' };
    }
  }

  const sessionId: SessionId = options.defaultSessionId ?? 'PM_1630';
  const drawDate = options.defaultDrawDate ?? todayIsoPhnomPenh();

  const { draft, verification } = await parseAndVerifyCustomerTicket({
    text,
    imageBuffer,
    imageMimeType,
    sessionId,
    drawDate,
    forceDeterministicShorthand: options.forceDeterministicShorthand,
    verifyOptions: {
      exchangeRateKhrPerUsd: getActiveExchangeRate(),
    },
  });

  if (!verification.ok) {
    const errList = verification.errors
      .slice(0, 5)
      .map((e) => `• ${escapeTelegramHtml(e.message)}`)
      .join('\n');
    await sendTelegramMessage({
      botType: 'CUSTOMER',
      chatId,
      text: [
        '<b>Could not validate your ticket lines:</b>',
        errList || '• No valid channel/number/amount lines detected.',
        '',
        'Example format: <code>A 12 1000</code> or <code>B 456 2$</code>',
      ].join('\n'),
    });
    return { duplicate: false, action: 'verification_rejected' };
  }

  await upsertTelegramSession({
    chatId,
    customerName,
    username: msg.from?.username ?? null,
    state: 'AWAITING_CONFIRMATION',
    activeTicketId: null,
    draftPayload: { draft, verification, customerName, username: msg.from?.username ?? null },
  });

  await sendTelegramMessage({
    botType: 'CUSTOMER',
    chatId,
    text: buildDraftSummaryMessage(verification, drawDate, sessionId),
    replyMarkup: {
      inline_keyboard: [
        [
          { text: 'Confirm & Pay KHQR', callback_data: 'CONFIRM_TICKET' },
          { text: 'Cancel', callback_data: 'CANCEL_TICKET' },
        ],
      ],
    },
  });

  return { duplicate: false, action: 'draft_confirmation_sent' };
}

/**
 * Admin Bot webhook orchestrator:
 *   - Strictly verifies chatId === TELEGRAM_ADMIN_CHAT_ID (logs WEBHOOK_AUTH_FAILED if mismatched)
 *   - Supports /today, /unpaid, /exposure, /pause_intake, /resume_intake, /closing, /health
 *   - Supports NOTIFY_WINNER:<ticket_id>, ADMIN_MARK_PAID:<ticket_id>, notify_winners, settle_winners
 */
export async function handleAdminTelegramUpdate(
  update: TelegramUpdate
): Promise<{ duplicate: boolean; authorized: boolean; action: string }> {
  const chatIdRaw =
    update.message?.chat?.id ?? update.callback_query?.message?.chat?.id ?? null;
  const chatId = chatIdRaw !== null ? String(chatIdRaw) : null;

  const claimed = await claimWebhookUpdateIdempotency('ADMIN', update.update_id, chatId);
  if (!claimed) {
    return { duplicate: true, authorized: true, action: 'duplicate_ignored' };
  }

  const configuredAdminChat = getTelegramAdminChatId();
  if (!configuredAdminChat || !chatId || chatId !== configuredAdminChat) {
    await appendAuditLog({
      eventType: 'WEBHOOK_AUTH_FAILED',
      actorType: 'ADMIN_TG',
      actorId: chatId,
      metadata: {
        reason: 'unauthorized_admin_chat_id',
        receivedChatId: chatId,
      },
    });
    return { duplicate: false, authorized: false, action: 'unauthorized_admin_chat' };
  }

  if (update.callback_query) {
    const cb = update.callback_query;
    const data = String(cb.data || '');

    if (data.startsWith('NOTIFY_WINNER:')) {
      const ticketId = data.slice('NOTIFY_WINNER:'.length);
      const res = await notifyApprovedWinners({
        ticketId,
        actorType: 'ADMIN_TG',
        actorId: formatCustomerDisplayName(cb.from),
      });
      await answerTelegramCallbackQuery({
        botType: 'ADMIN',
        callbackQueryId: cb.id,
        text: res.notifiedCount > 0 ? 'Winner notified!' : 'Already notified or ineligible.',
      });
      return { duplicate: false, authorized: true, action: 'winner_notified_single' };
    }

    if (data.startsWith('notify_winners:')) {
      const [, drawDate, sessionId] = data.split(':');
      const res = await notifyApprovedWinners({
        drawDate,
        sessionId: sessionId as SessionId,
        actorType: 'ADMIN_TG',
        actorId: formatCustomerDisplayName(cb.from),
      });
      await answerTelegramCallbackQuery({
        botType: 'ADMIN',
        callbackQueryId: cb.id,
        text: `Notified ${res.notifiedCount} winner(s).`,
      });
      await sendTelegramMessage({
        botType: 'ADMIN',
        chatId,
        text: `Winner notifications dispatched for <b>${escapeTelegramHtml(drawDate)} · ${escapeTelegramHtml(sessionId)}</b>: <b>${res.notifiedCount}</b> sent (${res.skippedCount} skipped).`,
      });
      return { duplicate: false, authorized: true, action: 'winners_notified' };
    }

    if (data.startsWith('settle_winners:')) {
      const [, drawDate, sessionId] = data.split(':');
      const settledCount = await markSessionWinnersSettled({
        drawDate,
        sessionId: sessionId as SessionId,
      });
      await answerTelegramCallbackQuery({
        botType: 'ADMIN',
        callbackQueryId: cb.id,
        text: `Marked ${settledCount} winning ticket(s) WON_PAID.`,
      });
      return { duplicate: false, authorized: true, action: 'winners_settled' };
    }

    if (data.startsWith('ADMIN_MARK_PAID:') || data.startsWith('admin_mark_paid:')) {
      const ticketId = data.includes('ADMIN_MARK_PAID:')
        ? data.slice('ADMIN_MARK_PAID:'.length)
        : data.slice('admin_mark_paid:'.length);
      const res = await manualMarkTicketPaid({
        ticketId,
        actorType: 'ADMIN_TG',
        actorLabel: formatCustomerDisplayName(cb.from),
        reason: 'Approved via Telegram Admin Bot inline button',
      });
      await answerTelegramCallbackQuery({
        botType: 'ADMIN',
        callbackQueryId: cb.id,
        text: res.message.slice(0, 180),
      });
      return {
        duplicate: false,
        authorized: true,
        action: res.ok ? 'manual_paid_ok' : 'manual_paid_failed',
      };
    }

    await answerTelegramCallbackQuery({
      botType: 'ADMIN',
      callbackQueryId: cb.id,
      text: 'Unknown admin action.',
    });
    return { duplicate: false, authorized: true, action: 'unknown_admin_callback' };
  }

  const text = (update.message?.text || '').trim();
  const actorLabel = formatCustomerDisplayName(update.message?.from);

  if (text.startsWith('/pause_intake')) {
    setSystemFlagOverride('botIntakeEnabled', false);
    await appendAuditLog({
      eventType: 'KILL_SWITCH_TOGGLED',
      actorType: 'ADMIN_TG',
      actorId: actorLabel,
      afterState: { botIntakeEnabled: false },
      metadata: { command: '/pause_intake' },
    });
    await sendTelegramMessage({
      botType: 'ADMIN',
      chatId,
      text: '<b>KILL SWITCH ACTIVE:</b> Customer Bot ticket intake is now <b>PAUSED</b>.',
    });
    return { duplicate: false, authorized: true, action: 'intake_paused' };
  }

  if (text.startsWith('/resume_intake')) {
    setSystemFlagOverride('botIntakeEnabled', true);
    await appendAuditLog({
      eventType: 'KILL_SWITCH_TOGGLED',
      actorType: 'ADMIN_TG',
      actorId: actorLabel,
      afterState: { botIntakeEnabled: true },
      metadata: { command: '/resume_intake' },
    });
    await sendTelegramMessage({
      botType: 'ADMIN',
      chatId,
      text: '<b>INTAKE RESUMED:</b> Customer Bot ticket intake is now <b>ENABLED</b>.',
    });
    return { duplicate: false, authorized: true, action: 'intake_resumed' };
  }

  if (text.startsWith('/today') || text.startsWith('/closing')) {
    await sendAdminShiftClosingSummary();
    return { duplicate: false, authorized: true, action: 'shift_closing_sent' };
  }

  if (text.startsWith('/unpaid')) {
    const unpaid = await listTickets({ paymentStatus: 'UNPAID', limit: 20 });
    const lines =
      unpaid.length > 0
        ? unpaid
            .map(
              (t) =>
                `• <b>${escapeTelegramHtml(t.ticketCode)}</b> (${escapeTelegramHtml(t.customerName || 'TG')}): ${t.expectedAmountKhr.toLocaleString('en-US')} KHR`
            )
            .join('\n')
        : '<i>No pending UNPAID tickets.</i>';
    await sendTelegramMessage({
      botType: 'ADMIN',
      chatId,
      text: `<b>UNPAID TICKETS (${unpaid.length})</b>\n${lines}`,
    });
    return { duplicate: false, authorized: true, action: 'unpaid_sent' };
  }

  if (text.startsWith('/exposure')) {
    const paidToday = await listTickets({
      drawDate: todayIsoPhnomPenh(),
      paymentStatus: 'PAID',
      limit: 300,
    });
    const byNum = new Map<string, number>();
    for (const t of paidToday) {
      for (const l of t.lines) {
        const key = `${l.digitType} ${l.number}`;
        byNum.set(key, (byNum.get(key) ?? 0) + l.grossKhr);
      }
    }
    const top = Array.from(byNum.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);
    const body =
      top.length > 0
        ? top
            .map(([k, v], i) => `${i + 1}. <code>${k}</code> — <b>${v.toLocaleString('en-US')} KHR</b>`)
            .join('\n')
        : '<i>No paid exposure recorded today.</i>';
    await sendTelegramMessage({
      botType: 'ADMIN',
      chatId,
      text: `<b>TOP EXPOSURE (${escapeTelegramHtml(todayIsoPhnomPenh())})</b>\n${body}`,
    });
    return { duplicate: false, authorized: true, action: 'exposure_sent' };
  }

  if (text.startsWith('/health') || text.startsWith('/status')) {
    const snap = await getBotHealthSnapshot();
    await sendTelegramMessage({
      botType: 'ADMIN',
      chatId,
      text: [
        '<b>POS Bot & Security Health</b>',
        `Storage: <code>${snap.storageBackend}</code>`,
        `Intake: <b>${snap.systemFlags.botIntakeEnabled ? 'ENABLED' : 'PAUSED'}</b>`,
        `Auto Payout Alerts: <b>${snap.systemFlags.autoPayoutAlertsEnabled ? 'ON' : 'OFF'}</b>`,
        `Bakong Mode: <code>${snap.bakongMode}</code>`,
        `Paid: <b>${snap.stats.paidTickets}</b> | Unpaid: ${snap.stats.unpaidTickets} | Expired: ${snap.stats.expiredTickets}`,
      ].join('\n'),
    });
    return { duplicate: false, authorized: true, action: 'health_sent' };
  }

  return { duplicate: false, authorized: true, action: 'admin_message_ignored' };
}

export async function getBotHealthSnapshot(): Promise<BotHealthSnapshot> {
  const [tickets, auditLogs] = await Promise.all([
    listTickets({ limit: 150 }),
    listAuditLogs(60),
  ]);
  const bakong = getBakongModeStatus();
  const flags = getSystemFlags();
  const geminiKey = (process.env.GEMINI_API_KEY || process.env.LLM_API_KEY || '').trim();

  let unpaidTickets = 0;
  let paidTickets = 0;
  let expiredTickets = 0;
  let flaggedTickets = 0;
  let winningTickets = 0;
  let totalPaidKhr = 0;
  let totalPaidUsd = 0;
  let totalPayoutKhr = 0;
  let totalPayoutUsd = 0;

  for (const t of tickets) {
    if (t.paymentStatus === 'UNPAID') unpaidTickets += 1;
    else if (t.paymentStatus === 'PAID') {
      paidTickets += 1;
      totalPaidKhr += t.expectedAmountKhr;
      totalPaidUsd = Math.round((totalPaidUsd + t.expectedAmountUsd) * 100) / 100;
    } else if (t.paymentStatus === 'EXPIRED') expiredTickets += 1;

    if (t.verifierFlags.length > 0) flaggedTickets += 1;
    if (t.winStatus === 'WON_UNPAID' || t.winStatus === 'WON_PAID') {
      winningTickets += 1;
      totalPayoutKhr += t.payoutAmountKhr;
      totalPayoutUsd = Math.round((totalPayoutUsd + t.payoutAmountUsd) * 100) / 100;
    }
  }

  return {
    ok: true,
    timestamp: new Date().toISOString(),
    storageBackend: getResolvedStorageBackend(),
    exchangeRateKhrPerUsd: getActiveExchangeRate(),
    customerBotConfigured: Boolean(getTelegramBotToken('CUSTOMER')),
    customerWebhookSecretConfigured: Boolean(getTelegramWebhookSecret('CUSTOMER')),
    adminBotConfigured: Boolean(getTelegramBotToken('ADMIN')),
    adminWebhookSecretConfigured: Boolean(getTelegramWebhookSecret('ADMIN')),
    adminChatIdConfigured: Boolean(getTelegramAdminChatId()),
    geminiConfigured: Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY'),
    bakongMode: bakong.mode,
    bakongMockMode: bakong.mockMode,
    bakongRelayConfigured: bakong.relayConfigured,
    bakongReachable: bakong.mode !== 'unconfigured',
    systemFlags: flags,
    stats: {
      totalTickets: tickets.length,
      unpaidTickets,
      paidTickets,
      expiredTickets,
      flaggedTickets,
      winningTickets,
      totalPaidKhr,
      totalPaidUsd,
      totalPayoutKhr,
      totalPayoutUsd,
    },
    tickets,
    auditLogs,
  };
}
