import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ABCD_POSTS,
  ALL_POSTS,
  BatchOrder,
  BuyerProfile,
  LedgerPayment,
  RegionCycleColumn,
  WindowReferenceRecord,
} from '../src/types/pos.ts';
import {
  computeBatchBreakdownTotals,
  parseShorthandBatch,
  parseSingleOrderLine,
} from '../src/utils/parser.ts';
import {
  buildGroupedPlainTextReceipt,
  formatReceiptLineLeft,
  groupOrderLinesForReceipt,
} from '../src/utils/invoiceFormatter.ts';
import {
  allocateSettlementPayout,
  computeCustomerLedgerSummaries,
  computeCustomerSettlementPreviews,
  computeOutstandingSettlementByOrder,
  computeSessionMetrics,
  derivePostsFromRegions,
  EV_CYCLE_TIERS,
  EV_SEQUENCE_SLOTS,
  extractLoPool,
  getEveningSequenceNumber,
  parseSessionPrizeText,
  PM_CYCLE_TIERS,
  settleSession,
} from '../src/utils/settlementEngine.ts';
import {
  computeSessionExposure,
  getPostExposureTotals,
  runMonteCarloSimulation,
} from '../src/utils/riskEngine.ts';

test('Parser: supports zero-space tokens, exact (-) vs perm (x/*/+), canonical ហូ/ho, sequences, and Lo (ឡូ)', () => {
  const cases = [
    { input: '213x100B', code: '213x', rate: 100, variant: true, expanded: 6, posts: ['B'], gross: 600 },
    { input: '11-500A', code: '11', rate: 500, variant: false, expanded: 1, posts: ['A'], gross: 500 },
    { input: '888-500BCD', code: '888', rate: 500, variant: false, expanded: 1, posts: ['B', 'C', 'D'], gross: 1500 },
    { input: '988x200CD', code: '988x', rate: 200, variant: true, expanded: 3, posts: ['C', 'D'], gross: 1200 },
    { input: '21x200', code: '21x', rate: 200, variant: true, expanded: 2, posts: ABCD_POSTS, gross: 1600 },
    { input: '21*200', code: '21x', rate: 200, variant: true, expanded: 2, posts: ABCD_POSTS, gross: 1600 },
    { input: '21-200', code: '21', rate: 200, variant: false, expanded: 1, posts: ABCD_POSTS, gross: 800 },
    { input: '21 200', code: '21', rate: 200, variant: false, expanded: 1, posts: ABCD_POSTS, gross: 800 },
    { input: '34x500 cd', code: '34x', rate: 500, variant: true, expanded: 2, posts: ['C', 'D'], gross: 2000 },
    { input: '55 2$ HO', code: '55', rate: 8000, variant: false, expanded: 1, posts: ['ហូ'], gross: 8000 },
    { input: '55 2$ ho', code: '55', rate: 8000, variant: false, expanded: 1, posts: ['ហូ'], gross: 8000 },
    { input: '55 2$ ហូ', code: '55', rate: 8000, variant: false, expanded: 1, posts: ['ហូ'], gross: 8000 },
    { input: '20~29-500', code: '20~29', rate: 500, variant: false, expanded: 10, posts: ABCD_POSTS, gross: 20000 },
  ];

  for (const c of cases) {
    const res = parseSingleOrderLine(c.input, ABCD_POSTS, 'KHR', 4000, 't');
    assert.ok(res.line, `Expected valid parse for "${c.input}", got error: ${res.error}`);
    assert.equal(res.line.normalizedCode, c.code);
    assert.equal(res.line.unitRateKHR, c.rate);
    assert.equal(res.line.isVariantSet, c.variant);
    assert.equal(res.line.expandedNumbers.length, c.expanded);
    assert.deepEqual(res.line.posts, c.posts);
    assert.equal(res.line.lineGrossKHR, c.gross);
  }

  for (const loInput of ['68-500 lo', '68-500lo', '68-500 ឡូ', 'Lo: 68 500']) {
    const loRes = parseSingleOrderLine(loInput, ALL_POSTS, 'KHR', 4000, 'lo');
    assert.ok(loRes.line, `Expected valid Lo parse for "${loInput}", got error: ${loRes.error}`);
    assert.equal(loRes.line.allocationMode, 'LO');
    assert.equal(loRes.line.normalizedCode, '68');
    assert.equal(loRes.line.unitRateKHR, 500);
    assert.deepEqual(loRes.line.posts, []);
    assert.deepEqual(loRes.line.loRegions, ['S1']);
    assert.equal(loRes.line.lineGrossKHR, 500);
  }

  // Legacy 'F' and 'S' tokens are rejected
  assert.ok(parseSingleOrderLine('55 2$ F', ALL_POSTS, 'KHR', 4000, 'badF').error);
  assert.ok(parseSingleOrderLine('68-500S', ALL_POSTS, 'KHR', 4000, 'badS').error);
});

test('Parser: expands 3D permutation sets with + and * suffixes cleanly', () => {
  const plusX = parseSingleOrderLine('456+x500', ABCD_POSTS, 'KHR', 4000, 't');
  assert.ok(plusX.line);
  assert.equal(plusX.line.isVariantSet, true);
  assert.equal(plusX.line.expandedNumbers.length, 6);
  assert.equal(plusX.line.unitRateKHR, 500);
  assert.equal(plusX.line.lineGrossKHR, 12000);

  const star = parseSingleOrderLine('456*500', ABCD_POSTS, 'KHR', 4000, 't');
  assert.ok(star.line);
  assert.equal(star.line.isVariantSet, true);
  assert.equal(star.line.expandedNumbers.length, 6);
  assert.equal(star.line.unitRateKHR, 500);
  assert.equal(star.line.lineGrossKHR, 12000);
});

test('Parser: inherits pinned channel and previous valid unit rate, falling back to Quick Rate', () => {
  const pinnedBatch = parseShorthandBatch('988x200CD\n542', ABCD_POSTS, 'KHR', 4000);
  assert.equal(pinnedBatch.errors.length, 0);
  assert.equal(pinnedBatch.lines.length, 2);
  assert.deepEqual(pinnedBatch.pinnedPosts, ['C', 'D']);
  assert.equal(pinnedBatch.lines[1].unitRateKHR, 200);
  assert.equal(pinnedBatch.lines[1].rateOrigin, 'INHERITED');
  assert.deepEqual(pinnedBatch.lines[1].posts, ['C', 'D']);
  assert.equal(pinnedBatch.lines[1].channelOrigin, 'PINNED');
  assert.equal(pinnedBatch.lines[1].lineGrossKHR, 400);

  const raw = [
    '542',        // First line unpriced -> falls back to Quick Rate (1,000), global ABCD
    '456+x500',   // Explicit 500 KHR, global ABCD
    '34 cd',      // Unpriced -> inherits 500 KHR, overrides posts C,D (becomes pinned)
    '12*2$',      // Explicit 2$ (8,000 KHR), inherits pinned C,D
    '88',         // Unpriced -> inherits 2$ (8,000 KHR) and pinned C,D
  ].join('\n');

  const batch = parseShorthandBatch(raw, ABCD_POSTS, 'KHR', 4000, {
    currency: 'KHR',
    originalAmount: 1000,
  });

  assert.equal(batch.errors.length, 0);
  assert.equal(batch.lines.length, 5);

  assert.equal(batch.lines[0].unitRateKHR, 1000);
  assert.equal(batch.lines[0].rateOrigin, 'QUICK_PRICE');
  assert.equal(batch.lines[0].channelOrigin, 'GLOBAL');

  assert.equal(batch.lines[1].unitRateKHR, 500);
  assert.equal(batch.lines[1].rateOrigin, 'EXPLICIT');

  assert.equal(batch.lines[2].unitRateKHR, 500);
  assert.equal(batch.lines[2].rateOrigin, 'INHERITED');
  assert.deepEqual(batch.lines[2].posts, ['C', 'D']);
  assert.equal(batch.lines[2].channelOrigin, 'EXPLICIT');

  assert.equal(batch.lines[3].currency, 'USD');
  assert.equal(batch.lines[3].originalAmount, 2);
  assert.equal(batch.lines[3].unitRateKHR, 8000);
  assert.deepEqual(batch.lines[3].posts, ['C', 'D']);
  assert.equal(batch.lines[3].channelOrigin, 'PINNED');

  assert.equal(batch.lines[4].currency, 'USD');
  assert.equal(batch.lines[4].originalAmount, 2);
  assert.equal(batch.lines[4].unitRateKHR, 8000);
  assert.equal(batch.lines[4].rateOrigin, 'INHERITED');
  assert.deepEqual(batch.lines[4].posts, ['C', 'D']);
  assert.equal(batch.lines[4].channelOrigin, 'PINNED');

  // Performance budget: parsing a 25-line batch completes < 2ms steady-state
  const benchRaw = Array.from({ length: 25 }, (_, idx) => `${String(10 + idx).padStart(2, '0')}x500`).join('\n');
  parseShorthandBatch(benchRaw, ALL_POSTS, 'KHR', 4000); // JIT warm-up
  const t0 = performance.now();
  const benchRes = parseShorthandBatch(benchRaw, ALL_POSTS, 'KHR', 4000);
  const elapsedMs = performance.now() - t0;
  assert.equal(benchRes.lines.length, 25);
  assert.ok(elapsedMs < 2, `Expected warm batch parse < 2ms, took ${elapsedMs.toFixed(2)}ms`);
});

test('Breakdown totals: computes entries, gross, discount, and net across 5 canonical posts accurately', () => {
  const batch = parseShorthandBatch('542-500 ALL\n456+x500 CD', ABCD_POSTS, 'KHR', 4000);
  const totals = computeBatchBreakdownTotals(batch.lines, 20);
  // Line 1: 1 * 500 * 5 (ហូ, A, B, C, D) = 2,500 (5 entries)
  // Line 2: 6 * 500 * 2 (C, D) = 6,000 (12 entries)
  assert.equal(totals.totalExpandedEntries, 17);
  assert.equal(totals.grossTotalKHR, 8500);
  assert.equal(totals.discountAmountKHR, 1700);
  assert.equal(totals.netTotalKHR, 6800);
});

test('Receipt formatter: groups lines by canonical post or Lo (ឡូ) and formats monospace lines cleanly', () => {
  const batch = parseShorthandBatch(
    '542-500 ALL\n456+x500 ALL\n34-1000 CD\n68-500 lo',
    ALL_POSTS,
    'KHR',
    4000
  );

  const groups = groupOrderLinesForReceipt(batch.lines);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].headerLabel, '[ POST: ហូ, A, B, C, D ]');
  assert.equal(groups[0].lines.length, 2);
  assert.equal(groups[1].headerLabel, '[ POST: C, D ]');
  assert.equal(groups[2].headerLabel, '[ Lo (ឡូ) ]');

  assert.equal(formatReceiptLineLeft(batch.lines[0]), '542 x 500');
  assert.equal(formatReceiptLineLeft(batch.lines[1]), '456x(6) x 500');
  assert.equal(formatReceiptLineLeft(batch.lines[2]), '34 x 1,000');
  assert.equal(formatReceiptLineLeft(batch.lines[3]), '68 x 500');

  const discountedOrder: BatchOrder = {
    id: 'PM-0099',
    date: '2026-12-04',
    session: 'PM_1630',
    buyerId: 'b_sokha',
    buyerName: 'Sokha',
    discountPercent: 20,
    rateFactorT2: 80,
    rateFactorT3: 700,
    paymentMode: 'CREDIT',
    lines: batch.lines,
    totalExpandedEntries: 38,
    grossTotalKHR: 20000,
    discountAmountKHR: 4000,
    netTotalKHR: 16000,
    paidAmountKHR: 0,
    status: 'ACTIVE',
    version: 1,
    revisions: [],
    createdAt: '2026-12-04T08:00:00.000Z',
    updatedAt: '2026-12-04T08:00:00.000Z',
  };

  const txtDiscounted = buildGroupedPlainTextReceipt(discountedOrder, 'POS & Lottery Ledger', 4000);
  assert.ok(txtDiscounted.includes('Invoice #PM-0099 · 4:30 PM'));
  assert.ok(txtDiscounted.includes('[ POST: ហូ, A, B, C, D ]'));
  assert.ok(txtDiscounted.includes('[ POST: C, D ]'));
  assert.ok(txtDiscounted.includes('[ Lo (ឡូ) ]'));
  assert.ok(txtDiscounted.includes('  542 x 500'));
  assert.ok(txtDiscounted.includes('  456x(6) x 500'));
  assert.ok(txtDiscounted.includes('Gross: 20,000 ៛ | Disc (20%): -4,000 ៛'));
  assert.ok(txtDiscounted.includes('TOTAL · CREDIT · ជំពាក់'));
  assert.ok(txtDiscounted.includes('16,000 ៛ · $4.00'));
  assert.ok(!txtDiscounted.includes('2 លេខ'));
  assert.ok(!txtDiscounted.includes('1 combo'));
  assert.ok(!txtDiscounted.includes('Total Entries'));

  const noDiscountOrder: BatchOrder = {
    ...discountedOrder,
    discountPercent: 0,
    discountAmountKHR: 0,
    netTotalKHR: 20000,
    paymentMode: 'CASH',
    paidAmountKHR: 20000,
    version: 2,
  };
  const txtNoDiscount = buildGroupedPlainTextReceipt(noDiscountOrder, 'POS & Lottery Ledger', 4000);
  assert.ok(txtNoDiscount.includes('Invoice #PM-0099 · 4:30 PM · v2'));
  assert.ok(txtNoDiscount.includes('TOTAL · PAID · CASH'));
  assert.ok(txtNoDiscount.includes('20,000 ៛ · $5.00'));
  assert.ok(!txtNoDiscount.includes('Gross:'));
  assert.ok(!txtNoDiscount.includes('Disc ('));
});

test('S1-only 5-post derivation (PM & EV), Lo (ឡូ) multi-hit pool, settlement, and exposure engine', () => {
  const pmRegions: Partial<Record<'S1', RegionCycleColumn>> = {
    S1: {
      id: 'S1',
      name: 'S1 Draw Sheet (4:30 PM)',
      tiers: {
        tier8: ['68'],
        tier7: ['468'],
        tier6: ['1268', '9919', '3344'],
        tier1: ['990711'],
        primary: ['551234'],
      },
    },
  };

  const derivedPm = derivePostsFromRegions(pmRegions, 'PM_1630');
  assert.deepEqual(derivedPm['ហូ'], { twoDigit: '11', threeDigit: '711' });
  assert.deepEqual(derivedPm.A, { twoDigit: '68', threeDigit: '468' });
  assert.deepEqual(derivedPm.B, { twoDigit: '68', threeDigit: '268' });
  assert.deepEqual(derivedPm.C, { twoDigit: '19', threeDigit: '919' });
  assert.deepEqual(derivedPm.D, { twoDigit: '34', threeDigit: '234' });

  const evRegions: Partial<Record<'S1', RegionCycleColumn>> = {
    S1: {
      id: 'S1',
      name: 'S1 Draw Sheet (6:30 PM)',
      tiers: {
        primary: ['81234'],
        tier1: ['77512'],
        tier6: ['101', '202', '303'],
        tier7: ['41', '42', '43', '44'],
      },
    },
  };
  const derivedEv = derivePostsFromRegions(evRegions, 'EV_1830');
  assert.deepEqual(derivedEv['ហូ'], { twoDigit: '12', threeDigit: '512' });
  assert.deepEqual(derivedEv.A, { twoDigit: '41', threeDigit: '101' });
  assert.deepEqual(derivedEv.B, { twoDigit: '42', threeDigit: '202' });
  assert.deepEqual(derivedEv.C, { twoDigit: '43', threeDigit: '303' });
  assert.deepEqual(derivedEv.D, { twoDigit: '44', threeDigit: '234' });

  const overriddenPm = derivePostsFromRegions(pmRegions, 'PM_1630', {
    D: { twoDigit: '99', threeDigit: '999' },
  });
  assert.deepEqual(overriddenPm.D, { twoDigit: '99', threeDigit: '999' });

  const pool = extractLoPool(pmRegions, ['S1']);
  const s1_68 = pool.find((e) => e.regionId === 'S1' && e.skuTier === 'TIER_2' && e.number === '68');
  // S1 has '68' in tier8 ('68'), tier7 ('468'), tier6 ('1268') => 3 exact matches
  assert.ok(s1_68);
  assert.equal(s1_68.matchCount, 3);

  const loLine = parseSingleOrderLine('68-500 lo', ALL_POSTS, 'KHR', 4000, 'lo1').line!;
  const hoLine = parseSingleOrderLine('11-1000 ហូ', ALL_POSTS, 'KHR', 4000, 'ho1').line!;
  const postCLine = parseSingleOrderLine('19-1000 C', ALL_POSTS, 'KHR', 4000, 'c1').line!;

  const order: BatchOrder = {
    id: 'PM-0100',
    date: '2026-12-04',
    session: 'PM_1630',
    buyerId: 'b_sokha',
    buyerName: 'Sokha',
    discountPercent: 0,
    rateFactorT2: 80,
    rateFactorT3: 700,
    paymentMode: 'CASH',
    lines: [loLine, hoLine, postCLine],
    totalExpandedEntries: 3,
    grossTotalKHR: 2500,
    discountAmountKHR: 0,
    netTotalKHR: 2500,
    paidAmountKHR: 2500,
    status: 'ACTIVE',
    version: 1,
    revisions: [],
    createdAt: '2026-12-04T08:00:00.000Z',
    updatedAt: '2026-12-04T08:00:00.000Z',
  };

  const windowRecord: WindowReferenceRecord = {
    key: '2026-12-04_PM_1630',
    date: '2026-12-04',
    session: 'PM_1630',
    posts: overriddenPm,
    regions: pmRegions,
    postOverrides: { D: { twoDigit: '99', threeDigit: '999' } },
    status: 'CONFIRMED',
  };

  const settled = settleSession([order], windowRecord);
  assert.equal(settled.matchedOrders.length, 1);

  const matched = settled.matchedOrders[0];
  // Lo (ឡូ) 68 matched 3 times on S1 => 3 * 500 * 80 = 120,000
  // ហូ 11 matched 1 time => 1,000 * 80 = 80,000
  // C 19 matched 1 time => 1,000 * 80 = 80,000
  // Total = 280,000 KHR
  const loHit = matched.matches.find((m) => m.allocationMode === 'LO');
  const hoHit = matched.matches.find((m) => m.allocationMode === 'CHANNEL' && m.post === 'ហូ');
  const cHit = matched.matches.find((m) => m.allocationMode === 'CHANNEL' && m.post === 'C');
  assert.ok(loHit);
  assert.ok(hoHit);
  assert.ok(cHit);
  assert.equal(loHit.matchMultiplierCount, 3);
  assert.equal(loHit.settlementKHR, 120_000);
  assert.equal(hoHit.settlementKHR, 80_000);
  assert.equal(cHit.settlementKHR, 80_000);
  assert.equal(matched.totalRebateKHR, 280_000);

  const previews = computeCustomerSettlementPreviews(settled.settlements);
  assert.equal(previews.length, 1);
  assert.equal(previews[0].loRebateKHR, 120_000);
  assert.equal(previews[0].channelRebateKHR, 160_000);
  assert.equal(previews[0].netSettlementToBuyerKHR, 280_000);

  const exposures = computeSessionExposure([order], 50_000);
  const channelTotals = getPostExposureTotals(exposures);
  assert.equal(channelTotals['ហូ'].volumeKHR, 1000);
  assert.equal(channelTotals['ហូ'].maxLiabilityKHR, 80_000);
  assert.equal(channelTotals.C.volumeKHR, 1000);
  assert.equal(channelTotals.LO.volumeKHR, 500);

  const mc = runMonteCarloSimulation([order], 500);
  assert.equal(mc.runs, 500);
  assert.equal(mc.totalNetCollectedKHR, 2500);
  assert.ok(mc.buckets.length > 0);
});

function createSettlementGuardOrder(overrides: Partial<BatchOrder> = {}): BatchOrder {
  const line = parseSingleOrderLine('68-1000 ហូ', ALL_POSTS, 'KHR', 4000, 'settlement-guard-line').line!;
  return {
    id: 'PM-GUARD-1',
    date: '2026-12-05',
    session: 'PM_1630',
    buyerId: 'buyer-guard',
    buyerName: 'Guard Test',
    discountPercent: 0,
    rateFactorT2: 80,
    rateFactorT3: 700,
    paymentMode: 'CREDIT',
    lines: [line],
    totalExpandedEntries: 1,
    grossTotalKHR: 1000,
    discountAmountKHR: 0,
    netTotalKHR: 1000,
    paidAmountKHR: 0,
    status: 'ACTIVE',
    version: 1,
    revisions: [],
    createdAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:00.000Z',
    ...overrides,
  };
}

test('Settlement integrity rejects overpaid credit orders instead of masking the corrupt balance', () => {
  const order = createSettlementGuardOrder({ paidAmountKHR: 1001 });
  assert.throws(
    () => settleSession([order], undefined),
    /overpaid/
  );
});

test('Settlement integrity rejects duplicate active order IDs before calculating liabilities', () => {
  const first = createSettlementGuardOrder();
  const duplicate = createSettlementGuardOrder({ buyerId: 'another-buyer' });
  assert.throws(
    () => settleSession([first, duplicate], undefined),
    /Duplicate active order ID/
  );
});

test('Session metrics use safe KHR aggregation and reject overflow instead of silently rounding', () => {
  const amount = 5_000_000_000_000_000;
  const first = createSettlementGuardOrder({
    id: 'PM-LARGE-1',
    paymentMode: 'CASH',
    grossTotalKHR: amount,
    netTotalKHR: amount,
    paidAmountKHR: amount,
  });
  const second = createSettlementGuardOrder({
    id: 'PM-LARGE-2',
    paymentMode: 'CASH',
    grossTotalKHR: amount,
    netTotalKHR: amount,
    paidAmountKHR: amount,
  });
  assert.throws(
    () => computeSessionMetrics('2026-12-05', 'PM_1630', [first, second]),
    /safe integer/
  );
});

test('Customer ledger rejects settlement payouts recorded with the wrong sign', () => {
  const buyer: BuyerProfile = {
    id: 'buyer-guard',
    name: 'Guard Test',
    role: 'AGENT',
    discountPercent: 0,
    rateFactorT2: 80,
    rateFactorT3: 700,
    defaultPaymentMode: 'CREDIT',
    allowCreditOverflow: false,
    sessionBudgetLimitKHR: null,
    createdAt: '2026-12-05T00:00:00.000Z',
  };
  const invalidPayout: LedgerPayment = {
    id: 'pay-invalid-payout',
    date: '2026-12-05',
    buyerId: buyer.id,
    buyerName: buyer.name,
    amountKHR: 5000,
    direction: 'PAY_SETTLEMENT',
    note: 'Invalid positive payout',
    createdAt: '2026-12-05T00:00:00.000Z',
  };

  assert.throws(
    () => computeCustomerLedgerSummaries([buyer], [], {}, [invalidPayout]),
    /must have a negative amount/
  );
});

test('Settlement payouts allocate only confirmed net due and reduce the customer ledger once', () => {
  const order = createSettlementGuardOrder();
  const buyer: BuyerProfile = {
    id: 'buyer-guard',
    name: 'Guard Test',
    role: 'AGENT',
    discountPercent: 0,
    rateFactorT2: 80,
    rateFactorT3: 700,
    defaultPaymentMode: 'CREDIT',
    allowCreditOverflow: false,
    sessionBudgetLimitKHR: null,
    createdAt: '2026-12-05T00:00:00.000Z',
  };
  const posts = Object.fromEntries(
    ALL_POSTS.map((post) => [post, { twoDigit: post === 'ហូ' ? '68' : '', threeDigit: '' }])
  ) as WindowReferenceRecord['posts'];
  const windowResult: WindowReferenceRecord = {
    key: '2026-12-05_PM_1630',
    date: '2026-12-05',
    session: 'PM_1630',
    posts,
    status: 'CONFIRMED',
  };
  const windows = { [windowResult.key]: windowResult };

  const initialDue = computeOutstandingSettlementByOrder([order], windows, []);
  assert.equal(initialDue.get(order.id), 79_000);

  const partial = allocateSettlementPayout([order], windows, [], buyer.id, 20_000);
  assert.deepEqual(partial.allocations, [{ orderId: order.id, amountKHR: 20_000 }]);
  const partialPayment: LedgerPayment = {
    id: 'payout-partial',
    date: '2026-12-05',
    buyerId: buyer.id,
    buyerName: buyer.name,
    amountKHR: -20_000,
    direction: 'PAY_SETTLEMENT',
    allocations: partial.allocations,
    note: 'Partial settlement',
    createdAt: '2026-12-05T01:00:00.000Z',
  };
  const remaining = computeOutstandingSettlementByOrder([order], windows, [partialPayment]);
  assert.equal(remaining.get(order.id), 59_000);

  const summary = computeCustomerLedgerSummaries(
    [buyer],
    [order],
    windows,
    [partialPayment]
  )[0];
  assert.equal(summary.unsettledCreditKHR, 60_000);
  assert.equal(summary.settlementsPaidKHR, 20_000);
  assert.equal(summary.netBalanceDueFromBuyerKHR, -59_000);

  const fullPayout: LedgerPayment = {
    ...partialPayment,
    id: 'payout-full',
    amountKHR: -79_000,
    allocations: [{ orderId: order.id, amountKHR: 79_000 }],
  };
  assert.equal(
    computeOutstandingSettlementByOrder(
      [{ ...order, settlementCleared: true }],
      windows,
      [fullPayout]
    ).get(order.id),
    0
  );

  assert.throws(
    () => allocateSettlementPayout([order], windows, [partialPayment], buyer.id, 59_001),
    /exceeds/
  );
  assert.throws(
    () => allocateSettlementPayout([order], windows, [partialPayment], 'another-buyer', 1),
    /exceeds/
  );
});

test('Legacy unallocated settlement payouts remain informational until manually reconciled', () => {
  const order = createSettlementGuardOrder();
  const buyer: BuyerProfile = {
    id: 'buyer-guard',
    name: 'Guard Test',
    role: 'AGENT',
    discountPercent: 0,
    rateFactorT2: 80,
    rateFactorT3: 700,
    defaultPaymentMode: 'CREDIT',
    allowCreditOverflow: false,
    sessionBudgetLimitKHR: null,
    createdAt: '2026-12-05T00:00:00.000Z',
  };
  const posts = Object.fromEntries(
    ALL_POSTS.map((post) => [post, { twoDigit: post === 'ហូ' ? '68' : '', threeDigit: '' }])
  ) as WindowReferenceRecord['posts'];
  const windowResult: WindowReferenceRecord = {
    key: '2026-12-05_PM_1630',
    date: '2026-12-05',
    session: 'PM_1630',
    posts,
    status: 'CONFIRMED',
  };
  const legacyPayout: LedgerPayment = {
    id: 'legacy-payout',
    date: '2026-12-05',
    buyerId: buyer.id,
    buyerName: buyer.name,
    amountKHR: -9_000,
    direction: 'PAY_SETTLEMENT',
    note: 'Legacy payout',
    createdAt: '2026-12-05T01:00:00.000Z',
  };
  assert.equal(
    computeOutstandingSettlementByOrder([order], { [windowResult.key]: windowResult }, [legacyPayout]).get(order.id),
    79_000
  );
  const clearedOrder = { ...order, settlementCleared: true };
  assert.equal(
    computeOutstandingSettlementByOrder([clearedOrder], { [windowResult.key]: windowResult }, [legacyPayout]).get(order.id),
    undefined
  );
});

test('Settlement payout allocation preserves customer-level credit netting across orders', () => {
  const first = createSettlementGuardOrder();
  const second = createSettlementGuardOrder({
    id: 'PM-GUARD-2',
    grossTotalKHR: 159_000,
    netTotalKHR: 159_000,
  });
  const posts = Object.fromEntries(
    ALL_POSTS.map((post) => [post, { twoDigit: post === 'ហូ' ? '68' : '', threeDigit: '' }])
  ) as WindowReferenceRecord['posts'];
  const windowResult: WindowReferenceRecord = {
    key: '2026-12-05_PM_1630',
    date: '2026-12-05',
    session: 'PM_1630',
    posts,
    status: 'CONFIRMED',
  };
  const windows = { [windowResult.key]: windowResult };

  const outstanding = computeOutstandingSettlementByOrder([first, second], windows, []);
  assert.equal(outstanding.get(first.id) ?? 0, 0);
  assert.equal(outstanding.get(second.id) ?? 0, 0);
  assert.throws(
    () => allocateSettlementPayout([first, second], windows, [], first.buyerId, 1),
    /exceeds/
  );
});

test('Session-adaptive 4:30 PM & 6:30 PM tier schemas, 19->1 evening sequence, and prize sheet parser', () => {
  assert.deepEqual(
    PM_CYCLE_TIERS.map((t) => `${t.label}:${t.digits}x${t.count}`),
    ['G.8:2x1', 'G.7:3x1', 'G.6:4x3', 'G.5:4x1', 'G.4:5x7', 'G.3:5x2', 'G.2:5x1', 'G.1:5x1', 'Special:6x1']
  );
  assert.deepEqual(
    EV_CYCLE_TIERS.map((t) => `${t.label}:${t.digits}x${t.count}`),
    ['G.7:2x4', 'G.6:3x3', 'G.5:4x6', 'G.4:4x4', 'G.3:5x6', 'G.2:5x2', 'G.1:5x1', 'G.ĐB:5x1']
  );
  assert.equal(EV_SEQUENCE_SLOTS.length, 19);
  assert.equal(EV_SEQUENCE_SLOTS[0].sequenceNumber, 19);
  assert.equal(EV_SEQUENCE_SLOTS[0].tierLabel, 'G.5');
  assert.equal(EV_SEQUENCE_SLOTS[18].sequenceNumber, 1);
  assert.equal(EV_SEQUENCE_SLOTS[18].tierLabel, 'G.1');
  assert.equal(getEveningSequenceNumber('tier5', 0), 19);
  assert.equal(getEveningSequenceNumber('tier1', 0), 1);
  assert.equal(getEveningSequenceNumber('tier7', 0), null);

  // 1) Labeled 4:30 PM S1 sheet
  const pmSheet = parseSessionPrizeText(
    [
      'G.8: 68',
      'G.7: 468',
      'G.6: 1268 9919 3344',
      'G.5: 5511',
      'G.4: 10001 10002 10003 10004 10005 10006 10007',
      'G.3: 20001 20002',
      'G.2: 30001',
      'G.1: 99711',
      'Special: 551234',
    ].join('\n'),
    'PM_1630'
  );
  assert.equal(pmSheet.parsedCount, 18);
  assert.equal(pmSheet.totalSlots, 18);
  assert.equal(pmSheet.warnings.length, 0);
  assert.deepEqual(pmSheet.posts['ហូ'], { twoDigit: '11', threeDigit: '711' });
  assert.deepEqual(pmSheet.posts.A, { twoDigit: '68', threeDigit: '468' });
  assert.deepEqual(pmSheet.posts.B, { twoDigit: '68', threeDigit: '268' });
  assert.deepEqual(pmSheet.posts.C, { twoDigit: '19', threeDigit: '919' });
  assert.deepEqual(pmSheet.posts.D, { twoDigit: '34', threeDigit: '234' });

  // 2) Descending raw 6:30 PM S1 sheet (G.ĐB -> G.7, 27 prizes)
  const evRawDescending = [
    '81234', // G.ĐB
    '77512', // G.1
    '50001', '50002', // G.2
    '40001', '40002', '40003', '40004', '40005', '40006', // G.3
    '3001', '3002', '3003', '3004', // G.4
    '2041', '2002', '2003', '2004', '2005', '2006', // G.5
    '101', '202', '303', // G.6
    '41', '42', '43', '44', // G.7
  ].join(' ');
  const evSheet = parseSessionPrizeText(evRawDescending, 'EV_1830');
  assert.equal(evSheet.parsedCount, 27);
  assert.equal(evSheet.totalSlots, 27);
  assert.equal(evSheet.warnings.length, 0);
  assert.deepEqual(evSheet.posts['ហូ'], { twoDigit: '12', threeDigit: '512' });
  assert.deepEqual(evSheet.posts.A, { twoDigit: '41', threeDigit: '101' });
  assert.deepEqual(evSheet.posts.B, { twoDigit: '42', threeDigit: '202' });
  assert.deepEqual(evSheet.posts.C, { twoDigit: '43', threeDigit: '303' });
  assert.deepEqual(evSheet.posts.D, { twoDigit: '44', threeDigit: '234' });

  // 3) Numbered 19->1 sequence parsing for EV_1830 + Lo multi-hit settlement
  const evNumbered = parseSessionPrizeText(
    [
      'G.7: 41 42 43 44',
      'G.6: 101 202 303',
      '19) 2041',
      '1) 77512',
      'G.ĐB: 81234',
    ].join('\n'),
    'EV_1830'
  );
  assert.equal(evNumbered.regions.S1?.tiers.tier5?.[0], '2041');
  assert.equal(evNumbered.regions.S1?.tiers.tier1?.[0], '77512');

  const evLoLine = parseSingleOrderLine('41-500 lo', ALL_POSTS, 'KHR', 4000, 'ev_lo').line!;
  const evDLine = parseSingleOrderLine('234-1000 D', ALL_POSTS, 'KHR', 4000, 'ev_d').line!;
  const evOrder: BatchOrder = {
    id: 'EV-0200',
    date: '2026-12-05',
    session: 'EV_1830',
    buyerId: 'b_sokha',
    buyerName: 'Sokha',
    discountPercent: 0,
    rateFactorT2: 80,
    rateFactorT3: 700,
    paymentMode: 'CASH',
    lines: [evLoLine, evDLine],
    totalExpandedEntries: 2,
    grossTotalKHR: 1500,
    discountAmountKHR: 0,
    netTotalKHR: 1500,
    paidAmountKHR: 1500,
    status: 'ACTIVE',
    version: 1,
    revisions: [],
    createdAt: '2026-12-05T10:00:00.000Z',
    updatedAt: '2026-12-05T10:00:00.000Z',
  };
  const evWindow: WindowReferenceRecord = {
    key: '2026-12-05_EV_1830',
    date: '2026-12-05',
    session: 'EV_1830',
    posts: evSheet.posts,
    regions: evSheet.regions,
    status: 'CONFIRMED',
  };
  const evSettled = settleSession([evOrder], evWindow);
  // Lo '41' hits twice (G.7[1] '41' and G.5[1] '2041') => 2 * 500 * 80 = 80,000
  // Post D 3D '234' hits G.ĐB '81234' => 1,000 * 700 = 700,000
  assert.equal(evSettled.totalSettlementKHR, 780_000);
});

