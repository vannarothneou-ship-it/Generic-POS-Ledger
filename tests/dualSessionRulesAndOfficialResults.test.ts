import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_LO_RULE_BY_SESSION,
  DEFAULT_LO_RULE_CONFIG,
  DEFAULT_SETTINGS,
  createSeedDataset,
} from '../src/data/seedData.ts';
import {
  ABCD_POSTS,
  BatchOrder,
  EV_POSTS,
  PM_POSTS,
  WindowReferenceRecord,
  getSessionPosts,
  isPostAllowedInSession,
} from '../src/types/pos.ts';
import { parseShorthandBatch, parseSingleOrderLine } from '../src/utils/parser.ts';
import { toggleLineLoMode, toggleLinePost } from '../src/utils/posLineEdits.ts';
import {
  derivePostsFromRegions,
  extractLoPool,
  getLoDrawSlotCount,
  parseSessionPrizeText,
  settleSession,
} from '../src/utils/settlementEngine.ts';
import {
  formatVnDateVariants,
  parseOfficialResultText,
  parseOfficialRssFeed,
} from '../src/utils/officialResultsParser.ts';

test('Defaults: Light mode, Khmer (KM), and session-specific PER_DRAW Lo rules on initial load', () => {
  assert.equal(DEFAULT_SETTINGS.themeMode, 'light');
  assert.equal(DEFAULT_SETTINGS.languageMode, 'KM');
  assert.equal(DEFAULT_LO_RULE_CONFIG.preset, 'ALL_TIERS');
  assert.equal(DEFAULT_LO_RULE_BY_SESSION.PM_1630.billingMode, 'PER_DRAW');
  assert.equal(DEFAULT_LO_RULE_BY_SESSION.EV_1830.billingMode, 'PER_DRAW');
  assert.equal(getLoDrawSlotCount('PM_1630', 'TIER_2', DEFAULT_LO_RULE_BY_SESSION), 18);
  assert.equal(getLoDrawSlotCount('PM_1630', 'TIER_3', DEFAULT_LO_RULE_BY_SESSION), 17);
  assert.equal(getLoDrawSlotCount('EV_1830', 'TIER_2', DEFAULT_LO_RULE_BY_SESSION), 27);
  assert.equal(getLoDrawSlotCount('EV_1830', 'TIER_3', DEFAULT_LO_RULE_BY_SESSION), 23);

  const seed = createSeedDataset();
  assert.ok(seed.orders.length > 0);

  // Seed EV_1830 orders must never include PM-only posts ('ហូ', 'F', 'I', 'N')
  for (const order of seed.orders) {
    if (order.session === 'EV_1830') {
      for (const line of order.lines) {
        for (const pmOnly of ['ហូ', 'F', 'I', 'N'] as const) {
          assert.ok(!line.posts.includes(pmOnly), `Unexpected ${pmOnly} in EV_1830 order ${order.id}`);
        }
      }
    }
  }
});

test('Session-specific post rules: ហូ, F, I, N allowed at 4:30 PM only and strictly excluded at 6:30 PM', () => {
  assert.deepEqual(getSessionPosts('PM_1630'), PM_POSTS);
  assert.deepEqual(getSessionPosts('EV_1830'), EV_POSTS);
  for (const pmPost of ['ហូ', 'F', 'I', 'N'] as const) {
    assert.equal(isPostAllowedInSession(pmPost, 'PM_1630'), true);
    assert.equal(isPostAllowedInSession(pmPost, 'EV_1830'), false);
  }

  // Parser accepts ហូ / HO and F / I / N / FIN at 4:30 PM
  const pmHo = parseSingleOrderLine('11-500 HO', PM_POSTS, 'KHR', 4000, 'pm_ho', undefined, 'CHANNEL', 'PM_1630');
  assert.ok(pmHo.line);
  assert.deepEqual(pmHo.line.posts, ['ហូ']);

  const pmFin = parseSingleOrderLine('25-500 FIN', PM_POSTS, 'KHR', 4000, 'pm_fin', undefined, 'CHANNEL', 'PM_1630');
  assert.ok(pmFin.line);
  assert.deepEqual(pmFin.line.posts, ['F', 'I', 'N']);
  assert.equal(pmFin.line.lineGrossKHR, 1500);

  // Parser rejects ហូ / HO and F / I / N at 6:30 PM
  const evHo = parseSingleOrderLine('11-500 HO', EV_POSTS, 'KHR', 4000, 'ev_ho', undefined, 'CHANNEL', 'EV_1830');
  assert.equal(evHo.line, undefined);
  assert.ok(evHo.error?.includes('6:30 PM'));

  const evHoKh = parseSingleOrderLine('11-500 ហូ', EV_POSTS, 'KHR', 4000, 'ev_hokh', undefined, 'CHANNEL', 'EV_1830');
  assert.equal(evHoKh.line, undefined);
  assert.ok(evHoKh.error?.includes('6:30 PM'));

  for (const pmOnlyCode of ['F', 'I', 'N', 'FIN']) {
    const pmSingle = parseSingleOrderLine(
      `55-500 ${pmOnlyCode}`,
      PM_POSTS,
      'KHR',
      4000,
      `pm_${pmOnlyCode}`,
      undefined,
      'CHANNEL',
      'PM_1630'
    );
    assert.ok(pmSingle.line, `Expected ${pmOnlyCode} to be accepted in PM_1630`);

    const evRejected = parseSingleOrderLine(
      `55-500 ${pmOnlyCode}`,
      ABCD_POSTS,
      'KHR',
      4000,
      `ev_${pmOnlyCode}`,
      undefined,
      'CHANNEL',
      'EV_1830'
    );
    assert.equal(evRejected.line, undefined, `Expected ${pmOnlyCode} to be rejected in EV_1830`);
  }

  // ALL expands to 8 posts in PM_1630 and 4 posts (ABCD) in EV_1830
  const pmAll = parseShorthandBatch('542-500 ALL', ABCD_POSTS, 'KHR', 4000, undefined, 'CHANNEL', 'PM_1630');
  assert.equal(pmAll.errors.length, 0);
  assert.deepEqual(pmAll.lines[0].posts, PM_POSTS);

  const evAll = parseShorthandBatch('542-500 ALL', ABCD_POSTS, 'KHR', 4000, undefined, 'CHANNEL', 'EV_1830');
  assert.equal(evAll.errors.length, 0);
  assert.deepEqual(evAll.lines[0].posts, EV_POSTS);

  // Interactive line edits guard EV_1830 against adding PM-only posts
  for (const pmOnly of ['ហូ', 'F', 'I', 'N'] as const) {
    const toggled = toggleLinePost(evAll.lines, evAll.lines[0].id, pmOnly, 4000, 'EV_1830');
    assert.deepEqual(toggled[0].posts, EV_POSTS);
  }

  const loThenBack = toggleLineLoMode(
    toggleLineLoMode(evAll.lines, evAll.lines[0].id, ['ហូ', 'A', 'F'], 4000, 'EV_1830'),
    evAll.lines[0].id,
    ['ហូ', 'A', 'F'],
    4000,
    'EV_1830'
  );
  assert.deepEqual(loThenBack[0].posts, ['A']);
});

test('Session-differentiated Lo billing: 18x/17x (4:30 PM) vs 27x/23x (6:30 PM) and FLAT_UNIT mode', () => {
  const pm2d = parseSingleOrderLine('68-500lo', PM_POSTS, 'KHR', 4000, 'pm2d', undefined, 'CHANNEL', 'PM_1630').line!;
  const pm3d = parseSingleOrderLine('123-500lo', PM_POSTS, 'KHR', 4000, 'pm3d', undefined, 'CHANNEL', 'PM_1630').line!;
  assert.equal(pm2d.loSlotCount, 18);
  assert.equal(pm2d.lineGrossKHR, 9000);
  assert.equal(pm3d.loSlotCount, 17);
  assert.equal(pm3d.lineGrossKHR, 8500);

  const ev2d = parseSingleOrderLine('68-500lo', EV_POSTS, 'KHR', 4000, 'ev2d', undefined, 'CHANNEL', 'EV_1830').line!;
  const ev3d = parseSingleOrderLine('123-500lo', EV_POSTS, 'KHR', 4000, 'ev3d', undefined, 'CHANNEL', 'EV_1830').line!;
  assert.equal(ev2d.loSlotCount, 27);
  assert.equal(ev2d.lineGrossKHR, 13500);
  assert.equal(ev3d.loSlotCount, 23);
  assert.equal(ev3d.lineGrossKHR, 11500);

  const flat2d = parseSingleOrderLine(
    '68-500lo',
    PM_POSTS,
    'KHR',
    4000,
    'flat2d',
    undefined,
    'CHANNEL',
    'PM_1630',
    { ...DEFAULT_LO_RULE_CONFIG, billingMode: 'FLAT_UNIT' }
  ).line!;
  assert.equal(flat2d.loSlotCount, 1);
  assert.equal(flat2d.lineGrossKHR, 500);
});

test('6:30 PM EV_1830 matching (IMG_2160): Post A checks 4x G.7 & 3x G.6, B/C/D match verified G.ĐB splits', () => {
  const evSheet = parseSessionPrizeText(
    [
      'G.ĐB: 90016',
      'G.1: 77598',
      'G.6: 303 630 854',
      'G.7: 99 79 92 62',
    ].join('\n'),
    'EV_1830'
  );

  // Verified IMG_2160 (05-12-2026 6:30 PM): B=90/016, C=16/900, D=96/001
  assert.deepEqual(evSheet.posts.A, {
    twoDigit: '99',
    threeDigit: '303',
    twoDigits: ['99', '79', '92', '62'],
    threeDigits: ['303', '630', '854'],
  });
  assert.deepEqual(evSheet.posts.B, { twoDigit: '90', threeDigit: '016' });
  assert.deepEqual(evSheet.posts.C, { twoDigit: '16', threeDigit: '900' });
  assert.deepEqual(evSheet.posts.D, { twoDigit: '96', threeDigit: '001' });

  const lineA2 = parseSingleOrderLine('79-500 A', EV_POSTS, 'KHR', 4000, 'a2', undefined, 'CHANNEL', 'EV_1830').line!;
  const lineA3 = parseSingleOrderLine('854-500 A', EV_POSTS, 'KHR', 4000, 'a3', undefined, 'CHANNEL', 'EV_1830').line!;
  const lineB = parseSingleOrderLine('016-500 B', EV_POSTS, 'KHR', 4000, 'b3', undefined, 'CHANNEL', 'EV_1830').line!;
  const lineC = parseSingleOrderLine('16-500 C', EV_POSTS, 'KHR', 4000, 'c2', undefined, 'CHANNEL', 'EV_1830').line!;
  const lineD = parseSingleOrderLine('001-500 D', EV_POSTS, 'KHR', 4000, 'd3', undefined, 'CHANNEL', 'EV_1830').line!;

  const order: BatchOrder = {
    id: 'EV-0901',
    date: '2026-12-05',
    session: 'EV_1830',
    buyerId: 'b_sokha',
    buyerName: 'Sokha',
    discountPercent: 0,
    rateFactorT2: 80,
    rateFactorT3: 700,
    paymentMode: 'CASH',
    lines: [lineA2, lineA3, lineB, lineC, lineD],
    totalExpandedEntries: 5,
    grossTotalKHR: 2500,
    discountAmountKHR: 0,
    netTotalKHR: 2500,
    paidAmountKHR: 2500,
    status: 'ACTIVE',
    version: 1,
    revisions: [],
    createdAt: '2026-12-05T10:00:00.000Z',
    updatedAt: '2026-12-05T10:00:00.000Z',
  };

  const windowRecord: WindowReferenceRecord = {
    key: '2026-12-05_EV_1830',
    date: '2026-12-05',
    session: 'EV_1830',
    posts: evSheet.posts,
    regions: evSheet.regions,
    status: 'CONFIRMED',
  };

  const settled = settleSession([order], windowRecord);
  // A2 ('79' in G.7): 500 * 80 = 40,000
  // A3 ('854' in G.6): 500 * 700 = 350,000
  // B3 ('016' from 90016): 500 * 700 = 350,000
  // C2 ('16' from 90016): 500 * 80 = 40,000
  // D3 ('001' from 90016): 500 * 700 = 350,000
  assert.equal(settled.totalSettlementKHR, 1_130_000);

  // Strict session/date isolation: mismatched window date/session cannot settle EV orders
  const wrongSessionWindow: WindowReferenceRecord = {
    ...windowRecord,
    key: '2026-12-05_PM_1630',
    session: 'PM_1630',
  };
  assert.throws(() => settleSession([order], wrongSessionWindow), /selected settlement window/i);
});

test('Configurable Lo rules: TOP_PRIZES_ONLY & allow3D/CUSTOM_TIERS filter Lo pool & settlement', () => {
  const pmSheet = parseSessionPrizeText(
    [
      'G.8: 68',
      'G.7: 468',
      'G.6: 1268 9919 3344',
      'G.1: 99711',
      'Special: 551234',
    ].join('\n'),
    'PM_1630'
  );

  // Default ALL_TIERS matches '68' across tier8, tier7, tier6 => 3 hits
  const allPool = extractLoPool(pmSheet.regions, ['S1'], DEFAULT_LO_RULE_CONFIG);
  assert.equal(
    allPool.find((e) => e.skuTier === 'TIER_2' && e.number === '68')?.matchCount,
    3
  );

  // TOP_PRIZES_ONLY checks primary & tier1 only => '68' has 0 hits, '34' has 1 hit
  const topOnlyPool = extractLoPool(pmSheet.regions, ['S1'], {
    preset: 'TOP_PRIZES_ONLY',
    allow2D: true,
    allow3D: false,
    includedTiers: ['primary', 'tier1'],
    channelLabel: 'Top only',
  });
  assert.equal(topOnlyPool.some((e) => e.number === '68'), false);
  assert.equal(topOnlyPool.some((e) => e.skuTier === 'TIER_2' && e.number === '34'), true);
  assert.equal(topOnlyPool.some((e) => e.skuTier === 'TIER_3'), false);

  const loLine2 = parseSingleOrderLine('34-1000 lo', PM_POSTS, 'KHR', 4000, 'l2', undefined, 'CHANNEL', 'PM_1630').line!;
  const loLine3 = parseSingleOrderLine('234-1000 lo', PM_POSTS, 'KHR', 4000, 'l3', undefined, 'CHANNEL', 'PM_1630').line!;
  const order: BatchOrder = {
    id: 'PM-0902',
    date: '2026-12-05',
    session: 'PM_1630',
    buyerId: 'b_sokha',
    buyerName: 'Sokha',
    discountPercent: 0,
    rateFactorT2: 80,
    rateFactorT3: 700,
    paymentMode: 'CASH',
    lines: [loLine2, loLine3],
    totalExpandedEntries: 35,
    grossTotalKHR: 35000,
    discountAmountKHR: 0,
    netTotalKHR: 35000,
    paidAmountKHR: 35000,
    status: 'ACTIVE',
    version: 1,
    revisions: [],
    createdAt: '2026-12-05T08:00:00.000Z',
    updatedAt: '2026-12-05T08:00:00.000Z',
  };
  const win: WindowReferenceRecord = {
    key: '2026-12-05_PM_1630',
    date: '2026-12-05',
    session: 'PM_1630',
    posts: derivePostsFromRegions(pmSheet.regions, 'PM_1630'),
    regions: pmSheet.regions,
    status: 'CONFIRMED',
  };

  // With allow3D: false, only 2D '34' settles (80,000), ignoring 3D '234'
  const settled2DOnly = settleSession([order], win, {
    preset: 'TOP_PRIZES_ONLY',
    allow2D: true,
    allow3D: false,
    includedTiers: ['primary', 'tier1'],
    channelLabel: '2D Top',
  });
  assert.equal(settled2DOnly.totalSettlementKHR, 80_000);
});

test('Official XSMN (16:30 with S1 + F/I/N stations) and XSMB (18:30) RSS feed parsing', () => {
  assert.ok(formatVnDateVariants('2026-12-05').includes('05/12/2026'));

  const xsmnXml = `<?xml version="1.0" encoding="utf-8"?>
    <rss version="2.0"><channel>
      <item>
        <title>Kết quả xổ số Miền Nam ngày 05/12/2026</title>
        <description><![CDATA[
          [TP. HCM] ĐB: 067871 G1: 37371 G2: 24365 G3: 57180 - 06760 G4: 13845 - 63963 - 66451 - 71575 - 50606 - 29489 - 49895 G5: 6401 G6: 2342 - 0835 - 7903 G7: 792 G8: 14
          [Long An] ĐB: 653843 G1: 11223 G7: 413 G8: 25
          [Bình Phước] ĐB: 123456 G7: 777 G8: 33
          [Hậu Giang] ĐB: 654321 G7: 888 G8: 44
        ]]></description>
      </item>
    </channel></rss>`;

  const pmParsed = parseOfficialRssFeed(xsmnXml, '2026-12-05', 'PM_1630', 'xskt.com.vn');
  assert.ok(pmParsed);
  assert.equal(pmParsed.parsedCount, 18);
  assert.equal(pmParsed.record.session, 'PM_1630');
  assert.equal(pmParsed.record.date, '2026-12-05');
  assert.deepEqual(pmParsed.record.posts['ហូ'], { twoDigit: '71', threeDigit: '371' });
  assert.deepEqual(pmParsed.record.posts.A, { twoDigit: '14', threeDigit: '792' });
  // Verified IMG_2161 (S1 ĐB = 067871 => db5 = 67871): B=67/871, C=71/678, D=61/787
  assert.deepEqual(pmParsed.record.posts.B, { twoDigit: '67', threeDigit: '871' });
  assert.deepEqual(pmParsed.record.posts.C, { twoDigit: '71', threeDigit: '678' });
  assert.deepEqual(pmParsed.record.posts.D, { twoDigit: '61', threeDigit: '787' });
  // F/I/N station columns extracted (default STATION_G8_G7)
  assert.deepEqual(pmParsed.record.posts.F, { twoDigit: '25', threeDigit: '413' });
  assert.deepEqual(pmParsed.record.posts.I, { twoDigit: '33', threeDigit: '777' });
  assert.deepEqual(pmParsed.record.posts.N, { twoDigit: '44', threeDigit: '888' });
  assert.equal(pmParsed.record.regions?.F?.name.includes('Long An'), true);
  assert.equal(pmParsed.record.regions?.I?.name.includes('Bình Phước'), true);
  assert.equal(pmParsed.record.regions?.N?.name.includes('Hậu Giang'), true);

  // Also verify SLIP_S2_MIRROR derivation mode matches IMG_2161 printed slip (N = S2 ĐB5 B-split 53-843)
  const mirrored = derivePostsFromRegions(pmParsed.record.regions, 'PM_1630', undefined, 'SLIP_S2_MIRROR');
  assert.deepEqual(mirrored.F, { twoDigit: '25', threeDigit: '413' });
  assert.deepEqual(mirrored.N, { twoDigit: '53', threeDigit: '843' });

  const xsmbXml = `<?xml version="1.0" encoding="utf-8"?>
    <rss version="2.0"><channel>
      <item>
        <title>Kết quả xổ số Miền Bắc ngày 05/12/2026</title>
        <description><![CDATA[
          ĐB: 90016 G1: 77598 G2: 50001 - 50002 G3: 40001 - 40002 - 40003 - 40004 - 40005 - 40006 G4: 3001 - 3002 - 3003 - 3004 G5: 2041 - 2002 - 2003 - 2004 - 2005 - 9136 G6: 303 - 630 - 854 G7: 99 - 79 - 92 - 62
        ]]></description>
      </item>
    </channel></rss>`;

  const evParsed = parseOfficialRssFeed(xsmbXml, '2026-12-05', 'EV_1830', 'xskt.com.vn');
  assert.ok(evParsed);
  assert.equal(evParsed.parsedCount, 27);
  assert.equal(evParsed.record.session, 'EV_1830');
  assert.deepEqual(evParsed.record.posts['ហូ'], { twoDigit: '', threeDigit: '' });
  assert.deepEqual(evParsed.record.posts.F, { twoDigit: '', threeDigit: '' });
  assert.deepEqual(evParsed.record.posts.B, { twoDigit: '90', threeDigit: '016' });
  assert.deepEqual(evParsed.record.posts.C, { twoDigit: '16', threeDigit: '900' });
  assert.deepEqual(evParsed.record.posts.D, { twoDigit: '96', threeDigit: '001' });

  const unmatched = parseOfficialRssFeed(xsmbXml, '2026-12-01', 'EV_1830', 'xskt.com.vn');
  assert.equal(unmatched, null);

  const manualText = parseOfficialResultText('G.ĐB: 90123 G.7: 11 22 33 44', '2026-12-05', 'EV_1830');
  assert.equal(manualText.parsedCount, 5);
  assert.deepEqual(manualText.record.posts.B, { twoDigit: '90', threeDigit: '123' });
  assert.deepEqual(manualText.record.posts.C, { twoDigit: '23', threeDigit: '901' });
  assert.deepEqual(manualText.record.posts.D, { twoDigit: '93', threeDigit: '012' });
});
