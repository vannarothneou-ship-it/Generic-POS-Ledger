import test from 'node:test';
import assert from 'node:assert/strict';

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
  computeOutstandingSettlementByOrder,
  computeCustomerSettlementPreviews,
  computeSessionMetrics,
  derivePostsFromRegions,
  extractStandardPool,
  settleSession,
} from '../src/utils/settlementEngine.ts';
import {
  computeSessionExposure,
  getPostExposureTotals,
  runMonteCarloSimulation,
} from '../src/utils/riskEngine.ts';
import {
  ABCD_POSTS,
  ALL_POSTS,
  BatchOrder,
  BuyerProfile,
  LedgerPayment,
  RegionCycleColumn,
  WindowReferenceRecord,
} from '../src/types/pos.ts';

test('Parser: supports zero-space tokens, exact (-) vs variant set (x/*), HO vs F, sequences, and Standard S', () => {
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
    { input: '55 2$ F', code: '55', rate: 8000, variant: false, expanded: 1, posts: ['F'], gross: 8000 },
    { input: '55 2$ HO', code: '55', rate: 8000, variant: false, expanded: 1, posts: ['HO'], gross: 8000 },
    { input: '55 2$ ហូ', code: '55', rate: 8000, variant: false, expanded: 1, posts: ['HO'], gross: 8000 },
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

  const stdRes = parseSingleOrderLine('68-500S', ALL_POSTS, 'KHR', 4000, 'std');
  assert.ok(stdRes.line);
  assert.equal(stdRes.line.allocationMode, 'STANDARD');
  assert.equal(stdRes.line.normalizedCode, '68');
  assert.equal(stdRes.line.unitRateKHR, 500);
  assert.deepEqual(stdRes.line.standardRegions, ['S1']);
  assert.equal(stdRes.line.lineGrossKHR, 500);
});

test('Parser: expands Tier-3 variant sets with + and * suffixes cleanly', () => {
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
});

test('Breakdown totals: computes entries, gross, discount, and net across 6 posts accurately', () => {
  const batch = parseShorthandBatch('542-500 ALL\n456+x500 CD', ABCD_POSTS, 'KHR', 4000);
  const totals = computeBatchBreakdownTotals(batch.lines, 20);
  // Line 1: 1 * 500 * 6 = 3,000 (6 entries)
  // Line 2: 6 * 500 * 2 = 6,000 (12 entries)
  assert.equal(totals.totalExpandedEntries, 18);
  assert.equal(totals.grossTotalKHR, 9000);
  assert.equal(totals.discountAmountKHR, 1800);
  assert.equal(totals.netTotalKHR, 7200);
});

test('Receipt formatter: groups lines by post, omits repeated post suffix, and right-aligns grand total', () => {
  const batch = parseShorthandBatch(
    '542-500 ALL\n456+x500 ALL\n34-1000 CD\n68-500 S',
    ALL_POSTS,
    'KHR',
    4000
  );

  const groups = groupOrderLinesForReceipt(batch.lines);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].headerLabel, 'POST ហូABCDF');
  assert.equal(groups[0].lines.length, 2);
  assert.equal(groups[1].headerLabel, 'POST CD');
  assert.equal(groups[2].headerLabel, 'STD S1');

  assert.equal(formatReceiptLineLeft(batch.lines[0]), '542 × 500');
  assert.equal(formatReceiptLineLeft(batch.lines[1]), '456x (6) × 500');
  assert.equal(formatReceiptLineLeft(batch.lines[2]), '34 × 1,000');
  assert.equal(formatReceiptLineLeft(batch.lines[3]), '68 × 500');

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
    totalExpandedEntries: 21,
    grossTotalKHR: 23500,
    discountAmountKHR: 4700,
    netTotalKHR: 18800,
    paidAmountKHR: 0,
    status: 'ACTIVE',
    version: 1,
    revisions: [],
    createdAt: '2026-12-04T08:00:00.000Z',
    updatedAt: '2026-12-04T08:00:00.000Z',
  };

  const txtDiscounted = buildGroupedPlainTextReceipt(discountedOrder, 'Generic-POS-Pro Ledger', 4000);
  assert.ok(txtDiscounted.includes('Invoice #PM-0099 · 4:30 PM'));
  assert.ok(txtDiscounted.includes('POST ហូABCDF'));
  assert.ok(txtDiscounted.includes('POST CD'));
  assert.ok(txtDiscounted.includes('STD S1'));
  assert.ok(txtDiscounted.includes('  542 × 500'));
  assert.ok(txtDiscounted.includes('  456x (6) × 500'));
  assert.ok(txtDiscounted.includes('Gross: 23,500 ៛ | Disc (20%): -4,700 ៛'));
  assert.ok(txtDiscounted.includes('TOTAL · CREDIT · ជំពាក់'));
  assert.ok(txtDiscounted.includes('18,800 ៛ · $4.70'));
  assert.ok(!txtDiscounted.includes('2 លេខ'));
  assert.ok(!txtDiscounted.includes('1 combo'));
  assert.ok(!txtDiscounted.includes('Total Entries'));

  const noDiscountOrder: BatchOrder = {
    ...discountedOrder,
    discountPercent: 0,
    discountAmountKHR: 0,
    netTotalKHR: 23500,
    paymentMode: 'CASH',
    paidAmountKHR: 23500,
    version: 2,
  };
  const txtNoDiscount = buildGroupedPlainTextReceipt(noDiscountOrder, 'Generic-POS-Pro Ledger', 4000);
  assert.ok(txtNoDiscount.includes('Invoice #PM-0099 · 4:30 PM · v2'));
  assert.ok(txtNoDiscount.includes('TOTAL · PAID · CASH'));
  assert.ok(txtNoDiscount.includes('23,500 ៛ · $5.88'));
  assert.ok(!txtNoDiscount.includes('Gross:'));
  assert.ok(!txtNoDiscount.includes('Disc ('));
});

test('Reference derivation (distinct HO & F), Standard pool, multi-match settlement, and 7-channel exposure engine', () => {
  const regions: Partial<Record<'S1' | 'S2' | 'S3', RegionCycleColumn>> = {
    S1: {
      id: 'S1',
      name: 'Region 01',
      tiers: {
        tier8: ['68'],
        tier7: ['468'],
        tier6: ['1268', '9911', '3344'],
        tier1: ['990711'],
        primary: ['551234'],
      },
    },
    S2: {
      id: 'S2',
      name: 'Region 02',
      tiers: {
        tier8: ['19'],
        tier7: ['819'],
        primary: ['770542'],
      },
    },
    S3: {
      id: 'S3',
      name: 'Region 03',
      tiers: {
        tier8: ['88'],
        tier7: ['288'],
      },
    },
  };

  const derived = derivePostsFromRegions(regions, 'PM_1630', {
    D: { twoDigit: '99', threeDigit: '999' },
  });
  assert.equal(derived.HO.twoDigit, '11');
  assert.equal(derived.HO.threeDigit, '711');
  assert.equal(derived.A.twoDigit, '68');
  assert.equal(derived.A.threeDigit, '468');
  assert.equal(derived.B.twoDigit, '19');
  assert.equal(derived.B.threeDigit, '819');
  assert.equal(derived.C.twoDigit, '88');
  assert.equal(derived.C.threeDigit, '288');
  assert.equal(derived.F.twoDigit, '42');
  assert.equal(derived.F.threeDigit, '542');
  assert.equal(derived.D.twoDigit, '99');
  assert.equal(derived.D.threeDigit, '999');

  const pool = extractStandardPool(regions, ['S1', 'S2', 'S3']);
  const s1_68 = pool.find((e) => e.regionId === 'S1' && e.skuTier === 'TIER_2' && e.number === '68');
  // S1 has '68' in tier8 ('68'), tier7 ('468'), tier6 ('1268') => 3 exact matches
  assert.ok(s1_68);
  assert.equal(s1_68.matchCount, 3);

  const stdLine = parseSingleOrderLine('68-500 S', ALL_POSTS, 'KHR', 4000, 'std1').line!;
  const hoLine = parseSingleOrderLine('11-1000 HO', ALL_POSTS, 'KHR', 4000, 'ho1').line!;
  const postBLine = parseSingleOrderLine('19-1000 B', ALL_POSTS, 'KHR', 4000, 'b1').line!;
  const postFLine = parseSingleOrderLine('42-500 F', ALL_POSTS, 'KHR', 4000, 'f1').line!;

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
    lines: [stdLine, hoLine, postBLine, postFLine],
    totalExpandedEntries: 4,
    grossTotalKHR: 3000,
    discountAmountKHR: 0,
    netTotalKHR: 3000,
    paidAmountKHR: 3000,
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
    posts: derived,
    regions,
    postOverrides: { D: { twoDigit: '99', threeDigit: '999' } },
    status: 'CONFIRMED',
  };

  const settled = settleSession([order], windowRecord);
  assert.equal(settled.matchedOrders.length, 1);

  const matched = settled.matchedOrders[0];
  // Standard S 68 matched 3 times on S1 => 3 * 500 * 80 = 120,000
  // HO 11 matched 1 time => 1,000 * 80 = 80,000
  // B 19 matched 1 time => 1,000 * 80 = 80,000
  // F 42 matched 1 time => 500 * 80 = 40,000
  // Total = 320,000 KHR
  const stdHit = matched.matches.find((m) => m.allocationMode === 'STANDARD');
  const hoHit = matched.matches.find((m) => m.allocationMode === 'CHANNEL' && m.post === 'HO');
  const fHit = matched.matches.find((m) => m.allocationMode === 'CHANNEL' && m.post === 'F');
  assert.ok(stdHit);
  assert.ok(hoHit);
  assert.ok(fHit);
  assert.equal(stdHit.matchMultiplierCount, 3);
  assert.equal(stdHit.settlementKHR, 120_000);
  assert.equal(hoHit.settlementKHR, 80_000);
  assert.equal(fHit.settlementKHR, 40_000);
  assert.equal(matched.totalRebateKHR, 320_000);

  const previews = computeCustomerSettlementPreviews(settled.settlements);
  assert.equal(previews.length, 1);
  assert.equal(previews[0].standardRebateKHR, 120_000);
  assert.equal(previews[0].channelRebateKHR, 200_000);
  assert.equal(previews[0].netSettlementToBuyerKHR, 320_000);

  // 7-channel allocation exposure + Monte Carlo verification
  const exposures = computeSessionExposure([order], 50_000);
  const channelTotals = getPostExposureTotals(exposures);
  assert.equal(channelTotals.HO.volumeKHR, 1000);
  assert.equal(channelTotals.HO.maxLiabilityKHR, 80_000);
  assert.equal(channelTotals.B.volumeKHR, 1000);
  assert.equal(channelTotals.F.volumeKHR, 500);
  assert.equal(channelTotals.STANDARD.volumeKHR, 500);

  const mc = runMonteCarloSimulation([order], 500);
  assert.equal(mc.runs, 500);
  assert.equal(mc.totalNetCollectedKHR, 3000);
  assert.ok(mc.buckets.length > 0);
});


function createSettlementGuardOrder(overrides: Partial<BatchOrder> = {}): BatchOrder {
  const line = parseSingleOrderLine('68-1000 HO', ALL_POSTS, 'KHR', 4000, 'settlement-guard-line').line!;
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
    ALL_POSTS.map((post) => [post, { twoDigit: post === 'HO' ? '68' : '', threeDigit: '' }])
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
  assert.equal(summary.unsettledCreditKHR, 59_000);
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
    ALL_POSTS.map((post) => [post, { twoDigit: post === 'HO' ? '68' : '', threeDigit: '' }])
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
    ALL_POSTS.map((post) => [post, { twoDigit: post === 'HO' ? '68' : '', threeDigit: '' }])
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
