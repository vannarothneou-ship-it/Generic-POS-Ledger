import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeBatchBreakdownTotals,
  parseShorthandBatch,
  parseSingleBetLine,
} from '../src/utils/parser.ts';
import {
  buildGroupedPlainTextReceipt,
  formatReceiptLineLeft,
  groupTicketLinesForReceipt,
} from '../src/utils/invoiceFormatter.ts';
import {
  computeBuyerSettlementPreviews,
  derivePostsFromStations,
  extractLoPool,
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
  DrawResultRecord,
  StationDrawColumn,
  Ticket,
} from '../src/types/lottery.ts';

test('Parser: supports zero-space tokens, straight (-) vs perm (x/*), ហូ/HO vs F, ranges, and Lo', () => {
  const cases = [
    { input: '213x100B', code: '213x', bet: 100, perm: true, expanded: 6, posts: ['B'], gross: 600 },
    { input: '11-500A', code: '11', bet: 500, perm: false, expanded: 1, posts: ['A'], gross: 500 },
    { input: '888-500BCD', code: '888', bet: 500, perm: false, expanded: 1, posts: ['B', 'C', 'D'], gross: 1500 },
    { input: '988x200CD', code: '988x', bet: 200, perm: true, expanded: 3, posts: ['C', 'D'], gross: 1200 },
    { input: '21x200', code: '21x', bet: 200, perm: true, expanded: 2, posts: ABCD_POSTS, gross: 1600 },
    { input: '21*200', code: '21x', bet: 200, perm: true, expanded: 2, posts: ABCD_POSTS, gross: 1600 },
    { input: '21-200', code: '21', bet: 200, perm: false, expanded: 1, posts: ABCD_POSTS, gross: 800 },
    { input: '21 200', code: '21', bet: 200, perm: false, expanded: 1, posts: ABCD_POSTS, gross: 800 },
    { input: '34x500 cd', code: '34x', bet: 500, perm: true, expanded: 2, posts: ['C', 'D'], gross: 2000 },
    { input: '55 2$ F', code: '55', bet: 8000, perm: false, expanded: 1, posts: ['F'], gross: 8000 },
    { input: '55 2$ HO', code: '55', bet: 8000, perm: false, expanded: 1, posts: ['HO'], gross: 8000 },
    { input: '55 2$ ហូ', code: '55', bet: 8000, perm: false, expanded: 1, posts: ['HO'], gross: 8000 },
    { input: '20~29-500', code: '20~29', bet: 500, perm: false, expanded: 10, posts: ABCD_POSTS, gross: 20000 },
  ];

  for (const c of cases) {
    const res = parseSingleBetLine(c.input, ABCD_POSTS, 'KHR', 4000, 't');
    assert.ok(res.line, `Expected valid parse for "${c.input}", got error: ${res.error}`);
    assert.equal(res.line.normalizedCode, c.code);
    assert.equal(res.line.unitBetKHR, c.bet);
    assert.equal(res.line.isPermutation, c.perm);
    assert.equal(res.line.expandedNumbers.length, c.expanded);
    assert.deepEqual(res.line.posts, c.posts);
    assert.equal(res.line.lineGrossKHR, c.gross);
  }

  const loRes = parseSingleBetLine('68-500lo', ALL_POSTS, 'KHR', 4000, 'lo');
  assert.ok(loRes.line);
  assert.equal(loRes.line.betMode, 'LO');
  assert.equal(loRes.line.normalizedCode, '68');
  assert.equal(loRes.line.unitBetKHR, 500);
  assert.deepEqual(loRes.line.loStations, ['S1']);
  assert.equal(loRes.line.lineGrossKHR, 500);
});

test('Parser: expands 3D permutations with + and * suffixes cleanly', () => {
  const plusX = parseSingleBetLine('456+x500', ABCD_POSTS, 'KHR', 4000, 't');
  assert.ok(plusX.line);
  assert.equal(plusX.line.isPermutation, true);
  assert.equal(plusX.line.expandedNumbers.length, 6);
  assert.equal(plusX.line.unitBetKHR, 500);
  assert.equal(plusX.line.lineGrossKHR, 12000);

  const star = parseSingleBetLine('456*500', ABCD_POSTS, 'KHR', 4000, 't');
  assert.ok(star.line);
  assert.equal(star.line.isPermutation, true);
  assert.equal(star.line.expandedNumbers.length, 6);
  assert.equal(star.line.unitBetKHR, 500);
  assert.equal(star.line.lineGrossKHR, 12000);
});

test('Parser: inherits sticky channel and previous valid bet amount, falling back to Quick Price', () => {
  const stickyBatch = parseShorthandBatch('988x200CD\n542', ABCD_POSTS, 'KHR', 4000);
  assert.equal(stickyBatch.errors.length, 0);
  assert.equal(stickyBatch.lines.length, 2);
  assert.deepEqual(stickyBatch.stickyPosts, ['C', 'D']);
  assert.equal(stickyBatch.lines[1].unitBetKHR, 200);
  assert.equal(stickyBatch.lines[1].betOrigin, 'INHERITED');
  assert.deepEqual(stickyBatch.lines[1].posts, ['C', 'D']);
  assert.equal(stickyBatch.lines[1].channelOrigin, 'STICKY');
  assert.equal(stickyBatch.lines[1].lineGrossKHR, 400);

  const raw = [
    '542',        // First line unpriced -> falls back to Quick Price (1,000), global ABCD
    '456+x500',   // Explicit 500 KHR, global ABCD
    '34 cd',      // Unpriced -> inherits 500 KHR, overrides posts C,D (becomes sticky)
    '12*2$',      // Explicit 2$ (8,000 KHR), inherits sticky C,D
    '88',         // Unpriced -> inherits 2$ (8,000 KHR) and sticky C,D
  ].join('\n');

  const batch = parseShorthandBatch(raw, ABCD_POSTS, 'KHR', 4000, {
    currency: 'KHR',
    originalAmount: 1000,
  });

  assert.equal(batch.errors.length, 0);
  assert.equal(batch.lines.length, 5);

  assert.equal(batch.lines[0].unitBetKHR, 1000);
  assert.equal(batch.lines[0].betOrigin, 'QUICK_PRICE');
  assert.equal(batch.lines[0].channelOrigin, 'GLOBAL');

  assert.equal(batch.lines[1].unitBetKHR, 500);
  assert.equal(batch.lines[1].betOrigin, 'EXPLICIT');

  assert.equal(batch.lines[2].unitBetKHR, 500);
  assert.equal(batch.lines[2].betOrigin, 'INHERITED');
  assert.deepEqual(batch.lines[2].posts, ['C', 'D']);
  assert.equal(batch.lines[2].channelOrigin, 'EXPLICIT');

  assert.equal(batch.lines[3].currency, 'USD');
  assert.equal(batch.lines[3].originalAmount, 2);
  assert.equal(batch.lines[3].unitBetKHR, 8000);
  assert.deepEqual(batch.lines[3].posts, ['C', 'D']);
  assert.equal(batch.lines[3].channelOrigin, 'STICKY');

  assert.equal(batch.lines[4].currency, 'USD');
  assert.equal(batch.lines[4].originalAmount, 2);
  assert.equal(batch.lines[4].unitBetKHR, 8000);
  assert.equal(batch.lines[4].betOrigin, 'INHERITED');
  assert.deepEqual(batch.lines[4].posts, ['C', 'D']);
  assert.equal(batch.lines[4].channelOrigin, 'STICKY');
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
    '542-500 ALL\n456+x500 ALL\n34-1000 CD\n68-500 lo',
    ALL_POSTS,
    'KHR',
    4000
  );

  const groups = groupTicketLinesForReceipt(batch.lines);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].headerLabel, 'POST ហូABCDF');
  assert.equal(groups[0].lines.length, 2);
  assert.equal(groups[1].headerLabel, 'POST CD');
  assert.equal(groups[2].headerLabel, 'ឡូ S1');

  assert.equal(formatReceiptLineLeft(batch.lines[0]), '542 × 500');
  assert.equal(formatReceiptLineLeft(batch.lines[1]), '456x (6) × 500');
  assert.equal(formatReceiptLineLeft(batch.lines[2]), '34 × 1,000');
  assert.equal(formatReceiptLineLeft(batch.lines[3]), '68 × 500');

  const discountedTicket: Ticket = {
    id: 'PM-0099',
    date: '2026-12-04',
    session: 'PM_1630',
    buyerId: 'b_sokha',
    buyerName: 'Sokha',
    discountPercent: 20,
    multiplier2D: 80,
    multiplier3D: 700,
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

  const txtDiscounted = buildGroupedPlainTextReceipt(discountedTicket, 'Generic-POS-Pro Ledger', 4000);
  assert.ok(txtDiscounted.includes('Invoice #PM-0099 · 4:30 PM'));
  assert.ok(txtDiscounted.includes('POST ហូABCDF'));
  assert.ok(txtDiscounted.includes('POST CD'));
  assert.ok(txtDiscounted.includes('ឡូ S1'));
  assert.ok(txtDiscounted.includes('  542 × 500'));
  assert.ok(txtDiscounted.includes('  456x (6) × 500'));
  assert.ok(txtDiscounted.includes('Gross: 23,500 ៛ | Disc (20%): -4,700 ៛'));
  assert.ok(txtDiscounted.includes('TOTAL · CREDIT · ជំពាក់'));
  assert.ok(txtDiscounted.includes('18,800 ៛ · $4.70'));
  assert.ok(!txtDiscounted.includes('2 លេខ'));
  assert.ok(!txtDiscounted.includes('1 combo'));
  assert.ok(!txtDiscounted.includes('Total Entries'));
  assert.ok(!txtDiscounted.includes('Payout Rates'));

  const noDiscountTicket: Ticket = {
    ...discountedTicket,
    discountPercent: 0,
    discountAmountKHR: 0,
    netTotalKHR: 23500,
    paymentMode: 'CASH',
    paidAmountKHR: 23500,
    version: 2,
  };
  const txtNoDiscount = buildGroupedPlainTextReceipt(noDiscountTicket, 'Generic-POS-Pro Ledger', 4000);
  assert.ok(txtNoDiscount.includes('Invoice #PM-0099 · 4:30 PM · v2'));
  assert.ok(txtNoDiscount.includes('TOTAL · PAID · CASH'));
  assert.ok(txtNoDiscount.includes('23,500 ៛ · $5.88'));
  assert.ok(!txtNoDiscount.includes('Gross:'));
  assert.ok(!txtNoDiscount.includes('Disc ('));
});

test('Draw derivation (distinct HO & F), Lo pool, multi-hit settlement, and 7-channel risk engine', () => {
  const stations: Partial<Record<'S1' | 'S2' | 'S3', StationDrawColumn>> = {
    S1: {
      id: 'S1',
      name: 'Station 1',
      prizes: {
        eighth: ['68'],
        seventh: ['468'],
        sixth: ['1268', '9911', '3344'],
        first: ['990711'],
        special: ['551234'],
      },
    },
    S2: {
      id: 'S2',
      name: 'Station 2',
      prizes: {
        eighth: ['19'],
        seventh: ['819'],
        special: ['770542'],
      },
    },
    S3: {
      id: 'S3',
      name: 'Station 3',
      prizes: {
        eighth: ['88'],
        seventh: ['288'],
      },
    },
  };

  const derived = derivePostsFromStations(stations, 'PM_1630', {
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

  const pool = extractLoPool(stations, ['S1', 'S2', 'S3']);
  const s1_68 = pool.find((e) => e.stationId === 'S1' && e.betType === '2D' && e.number === '68');
  // S1 has '68' in eighth ('68'), seventh ('468'), sixth ('1268') => 3 exact hits
  assert.ok(s1_68);
  assert.equal(s1_68.hitCount, 3);

  const loLine = parseSingleBetLine('68-500 lo', ALL_POSTS, 'KHR', 4000, 'lo1').line!;
  const hoLine = parseSingleBetLine('11-1000 HO', ALL_POSTS, 'KHR', 4000, 'ho1').line!;
  const postBLine = parseSingleBetLine('19-1000 B', ALL_POSTS, 'KHR', 4000, 'b1').line!;
  const postFLine = parseSingleBetLine('42-500 F', ALL_POSTS, 'KHR', 4000, 'f1').line!;

  const ticket: Ticket = {
    id: 'PM-0100',
    date: '2026-12-04',
    session: 'PM_1630',
    buyerId: 'b_sokha',
    buyerName: 'Sokha',
    discountPercent: 0,
    multiplier2D: 80,
    multiplier3D: 700,
    paymentMode: 'CASH',
    lines: [loLine, hoLine, postBLine, postFLine],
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

  const drawRecord: DrawResultRecord = {
    key: '2026-12-04_PM_1630',
    date: '2026-12-04',
    session: 'PM_1630',
    posts: derived,
    stations,
    postOverrides: { D: { twoDigit: '99', threeDigit: '999' } },
    status: 'CONFIRMED',
  };

  const settled = settleSession([ticket], drawRecord);
  assert.equal(settled.winners.length, 1);

  const w = settled.winners[0];
  // Lo 68 hit 3 times on S1 => 3 * 500 * 80 = 120,000
  // HO 11 hit 1 time => 1,000 * 80 = 80,000
  // B 19 hit 1 time => 1,000 * 80 = 80,000
  // F 42 hit 1 time => 500 * 80 = 40,000
  // Total = 320,000 KHR
  const loHit = w.hits.find((h) => h.betMode === 'LO');
  const hoHit = w.hits.find((h) => h.betMode === 'POST' && h.post === 'HO');
  const fHit = w.hits.find((h) => h.betMode === 'POST' && h.post === 'F');
  assert.ok(loHit);
  assert.ok(hoHit);
  assert.ok(fHit);
  assert.equal(loHit.hitMultiplierCount, 3);
  assert.equal(loHit.payoutKHR, 120_000);
  assert.equal(hoHit.payoutKHR, 80_000);
  assert.equal(fHit.payoutKHR, 40_000);
  assert.equal(w.totalWinningsKHR, 320_000);

  const previews = computeBuyerSettlementPreviews(settled.settlements);
  assert.equal(previews.length, 1);
  assert.equal(previews[0].loWinningsKHR, 120_000);
  assert.equal(previews[0].postWinningsKHR, 200_000);
  assert.equal(previews[0].netPayableToBuyerKHR, 320_000);

  // 7-channel risk exposure + Monte Carlo verification
  const exposures = computeSessionExposure([ticket], 50_000);
  const channelTotals = getPostExposureTotals(exposures);
  assert.equal(channelTotals.HO.stakeKHR, 1000);
  assert.equal(channelTotals.HO.maxPayoutKHR, 80_000);
  assert.equal(channelTotals.B.stakeKHR, 1000);
  assert.equal(channelTotals.F.stakeKHR, 500);
  assert.equal(channelTotals.LO.stakeKHR, 500);

  const mc = runMonteCarloSimulation([ticket], 500);
  assert.equal(mc.runs, 500);
  assert.equal(mc.totalNetCollectedKHR, 3000);
  assert.ok(mc.buckets.length > 0);
});
