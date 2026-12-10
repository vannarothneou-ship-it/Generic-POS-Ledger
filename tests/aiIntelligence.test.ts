import test from 'node:test';
import assert from 'node:assert/strict';

import { ABCD_POSTS, type BatchOrder, type BuyerProfile, type WindowReferenceRecord } from '../src/types/pos.ts';
import { parseSingleOrderLine } from '../src/utils/parser.ts';
import { computeHistoricalDrawAnalytics } from '../src/utils/historicalAnalytics.ts';
import { detectDraftAnomalies } from '../src/utils/entryAnomalyGuard.ts';
import { buildDeterministicDailyBrief, computeRollingLedgerInsights } from '../src/utils/ledgerInsights.ts';

function makeWindow(date: string, a2: string, b2: string, seed = 10): WindowReferenceRecord {
  const pad = (n: number) => String(n % 100).padStart(2, '0');
  return {
    key: `${date}_PM_1630`,
    date,
    session: 'PM_1630',
    status: 'CONFIRMED',
    posts: {
      A: { twoDigit: a2, threeDigit: '123' },
      B: { twoDigit: b2, threeDigit: '456' },
      C: { twoDigit: pad(seed + 1), threeDigit: '777' },
      D: { twoDigit: pad(seed + 2), threeDigit: '888' },
      F: { twoDigit: pad(seed + 3), threeDigit: '999' },
      I: { twoDigit: pad(seed + 4), threeDigit: '111' },
      N: { twoDigit: pad(seed + 5), threeDigit: '222' },
      K: { twoDigit: '', threeDigit: '' },
      P: { twoDigit: '', threeDigit: '' },
      O: { twoDigit: '', threeDigit: '' },
      Z: { twoDigit: '', threeDigit: '' },
    },
  };
}

const buyer: BuyerProfile = {
  id: 'buyer_ai',
  name: 'Agent Dara',
  role: 'AGENT',
  discountPercent: 10,
  rateFactorT2: 80,
  rateFactorT3: 700,
  defaultPaymentMode: 'CASH',
  allowCreditOverflow: true,
  sessionBudgetLimitKHR: null,
  createdAt: '2026-12-01T00:00:00.000Z',
};

function makeOrder(id: string, shorthand: string, createdAt: string): BatchOrder {
  const line = parseSingleOrderLine(shorthand, ABCD_POSTS, 'KHR', 4000, 'ln1', undefined, 'CHANNEL', 'PM_1630').line!;
  const gross = line.lineGrossKHR;
  const discount = Math.round((gross * 10) / 100);
  return {
    id,
    date: '2026-12-09',
    session: 'PM_1630',
    buyerId: buyer.id,
    buyerName: buyer.name,
    discountPercent: 10,
    rateFactorT2: 80,
    rateFactorT3: 700,
    paymentMode: 'CASH',
    lines: [line],
    totalExpandedEntries: line.expandedNumbers.length * line.posts.length,
    grossTotalKHR: gross,
    discountAmountKHR: discount,
    netTotalKHR: gross - discount,
    paidAmountKHR: gross - discount,
    status: 'ACTIVE',
    version: 1,
    revisions: [],
    createdAt,
    updatedAt: createdAt,
  };
}

test('Historical draw analytics: calculates frequency, overdue gaps, repeat rate, and disclaimer', () => {
  const results: Record<string, WindowReferenceRecord> = {
    '2026-12-07_PM_1630': makeWindow('2026-12-07', '68', '34', 10),
    '2026-12-08_PM_1630': makeWindow('2026-12-08', '68', '45', 20),
    '2026-12-09_PM_1630': makeWindow('2026-12-09', '68', '56', 30),
  };
  const stats = computeHistoricalDrawAnalytics(results, 'PM_1630', 30);
  assert.equal(stats.drawCount, 3);
  assert.equal(stats.hot2D[0].number, '68');
  assert.equal(stats.hot2D[0].count, 3);
  assert.equal(stats.hot2D[0].drawsSinceLastSeen, 0);
  assert.equal(stats.repeatRatePct, 100);
  assert.match(stats.disclaimerEn, /do not predict/i);
});

test('Entry anomaly guard: flags duplicate batch within 5 minutes and intra-batch 10x numpad typo', () => {
  const nowMs = Date.parse('2026-12-09T10:02:00.000Z');
  const recentOrder = makeOrder('PM-DUP001', '68-500A', '2026-12-09T10:00:00.000Z');

  const dupLine = parseSingleOrderLine('68-500A', ABCD_POSTS, 'KHR', 4000, 'd1', undefined, 'CHANNEL', 'PM_1630').line!;
  const dupWarnings = detectDraftAnomalies([dupLine], buyer.id, [recentOrder], nowMs);
  assert.ok(dupWarnings.some((w) => w.code === 'DUPLICATE_BATCH'));

  const l1 = parseSingleOrderLine('11-500A', ABCD_POSTS, 'KHR', 4000, 't1', undefined, 'CHANNEL', 'PM_1630').line!;
  const l2 = parseSingleOrderLine('22-500A', ABCD_POSTS, 'KHR', 4000, 't2', undefined, 'CHANNEL', 'PM_1630').line!;
  const l3 = parseSingleOrderLine('33-50000A', ABCD_POSTS, 'KHR', 4000, 't3', undefined, 'CHANNEL', 'PM_1630').line!;
  const typoWarnings = detectDraftAnomalies([l1, l2, l3], buyer.id, [], nowMs);
  assert.ok(typoWarnings.some((w) => w.code === 'NUMPAD_TYPO'));
});

test('Rolling ledger insights: aggregates sales, margin, channel shares, and offline daily brief', () => {
  const order = makeOrder('PM-INS001', '68-1000A', '2026-12-09T09:00:00.000Z');
  const win = makeWindow('2026-12-09', '00', '11');
  const insights = computeRollingLedgerInsights(
    [order],
    { [win.key]: win },
    [],
    [buyer],
    '2026-12-09',
    7
  );
  assert.equal(insights.totalNetSalesKHR, 900);
  assert.equal(insights.totalSettlementKHR, 0);
  assert.equal(insights.totalMarginKHR, 900);
  assert.equal(insights.channelShares.find((c) => c.channel === 'ABCD')?.sharePct, 100);

  const brief = buildDeterministicDailyBrief(insights, 'EN');
  assert.match(brief, /7-day net sales/);
  assert.match(brief, /900/);
});
