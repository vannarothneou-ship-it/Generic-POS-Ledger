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
  parseOfficialHtmlTables,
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

  // Seed EV_1830 orders must never include F, I, N
  for (const order of seed.orders) {
    if (order.session === 'EV_1830') {
      for (const line of order.lines) {
        assert.ok(
          !line.posts.some((p) => p === 'F' || p === 'I' || p === 'N'),
          `Unexpected F/I/N in EV_1830 order ${order.id}`
        );
      }
    }
  }
});

test('Session-specific post rules: F, I, N allowed at 4:30 PM only, excluded at 6:30 PM', () => {
  assert.deepEqual(getSessionPosts('PM_1630'), PM_POSTS);
  assert.deepEqual(getSessionPosts('EV_1830'), EV_POSTS);
  assert.equal(isPostAllowedInSession('F', 'PM_1630'), true);
  assert.equal(isPostAllowedInSession('I', 'PM_1630'), true);
  assert.equal(isPostAllowedInSession('N', 'PM_1630'), true);
  assert.equal(isPostAllowedInSession('F', 'EV_1830'), false);
  assert.equal(isPostAllowedInSession('I', 'EV_1830'), false);
  assert.equal(isPostAllowedInSession('N', 'EV_1830'), false);

  // Parser accepts F/I/N individually, FIN, and shorthand HO/ហូ -> [F, I, N] at 4:30 PM
  const pmF = parseSingleOrderLine('11-500 F', PM_POSTS, 'KHR', 4000, 'pm_f', undefined, 'CHANNEL', 'PM_1630');
  assert.ok(pmF.line);
  assert.deepEqual(pmF.line.posts, ['F']);

  const pmFin = parseSingleOrderLine('11-500 FIN', PM_POSTS, 'KHR', 4000, 'pm_fin', undefined, 'CHANNEL', 'PM_1630');
  assert.ok(pmFin.line);
  assert.deepEqual(pmFin.line.posts, ['F', 'I', 'N']);

  const pmHo = parseSingleOrderLine('11-500 HO', PM_POSTS, 'KHR', 4000, 'pm_ho', undefined, 'CHANNEL', 'PM_1630');
  assert.ok(pmHo.line);
  assert.deepEqual(pmHo.line.posts, ['F', 'I', 'N']);

  // Parser rejects F / I / N / FIN / HO / ហូ at 6:30 PM
  for (const blockedCode of ['F', 'I', 'N', 'FIN', 'HO', 'ហូ']) {
    const evRejected = parseSingleOrderLine(
      `55-500 ${blockedCode}`,
      ABCD_POSTS,
      'KHR',
      4000,
      `ev_${blockedCode}`,
      undefined,
      'CHANNEL',
      'EV_1830'
    );
    assert.equal(evRejected.line, undefined, `Expected ${blockedCode} to be rejected in EV_1830`);
    assert.ok(evRejected.error?.includes('6:30 PM'));
  }

  // ALL expands to 7 posts (A, B, C, D, F, I, N) in PM_1630 and 4 posts (ABCD) in EV_1830
  const pmAll = parseShorthandBatch('542-500 ALL', ABCD_POSTS, 'KHR', 4000, undefined, 'CHANNEL', 'PM_1630');
  assert.equal(pmAll.errors.length, 0);
  assert.deepEqual(pmAll.lines[0].posts, PM_POSTS);

  const evAll = parseShorthandBatch('542-500 ALL', ABCD_POSTS, 'KHR', 4000, undefined, 'CHANNEL', 'EV_1830');
  assert.equal(evAll.errors.length, 0);
  assert.deepEqual(evAll.lines[0].posts, EV_POSTS);

  // Interactive line edits guard EV_1830 against adding F/I/N
  const toggled = toggleLinePost(evAll.lines, evAll.lines[0].id, 'F', 4000, 'EV_1830');
  assert.deepEqual(toggled[0].posts, EV_POSTS);

  const loThenBack = toggleLineLoMode(
    toggleLineLoMode(evAll.lines, evAll.lines[0].id, ['F', 'A'], 4000, 'EV_1830'),
    evAll.lines[0].id,
    ['F', 'A'],
    4000,
    'EV_1830'
  );
  assert.deepEqual(loThenBack[0].posts, ['A']);
});

test('Session-differentiated Lo billing: 18x/17x (4:30 PM, scalable by stationScope) vs 27x/23x (6:30 PM) and FLAT_UNIT mode', () => {
  const pm2d = parseSingleOrderLine('68-500lo', PM_POSTS, 'KHR', 4000, 'pm2d', undefined, 'CHANNEL', 'PM_1630').line!;
  const pm3d = parseSingleOrderLine('123-500lo', PM_POSTS, 'KHR', 4000, 'pm3d', undefined, 'CHANNEL', 'PM_1630').line!;
  assert.equal(pm2d.loSlotCount, 18);
  assert.equal(pm2d.lineGrossKHR, 9000);
  assert.equal(pm3d.loSlotCount, 17);
  assert.equal(pm3d.lineGrossKHR, 8500);

  // Multi-station S1..S4 support at 4:30 PM
  const pmAllStations = parseSingleOrderLine(
    '68-500lo S1 S2 S3',
    PM_POSTS,
    'KHR',
    4000,
    'pm3s',
    undefined,
    'CHANNEL',
    'PM_1630'
  ).line!;
  assert.deepEqual(pmAllStations.loRegions, ['S1', 'S2', 'S3']);
  assert.equal(pmAllStations.loSlotCount, 54);
  assert.equal(pmAllStations.lineGrossKHR, 27000);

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
  assert.equal(settled.totalSettlementKHR, 1_130_000);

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

  const allPool = extractLoPool(pmSheet.regions, ['S1'], DEFAULT_LO_RULE_CONFIG);
  assert.equal(
    allPool.find((e) => e.skuTier === 'TIER_2' && e.number === '68')?.matchCount,
    3
  );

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

  const settled2DOnly = settleSession([order], win, {
    preset: 'TOP_PRIZES_ONLY',
    allow2D: true,
    allow3D: false,
    includedTiers: ['primary', 'tier1'],
    channelLabel: '2D Top',
  });
  assert.equal(settled2DOnly.totalSettlementKHR, 80_000);
});

test('Official XSMN (16:30 glued markers + weekday sorting S1..S4) and XSMB (18:30) RSS feed parsing', () => {
  assert.ok(formatVnDateVariants('2026-12-05').includes('05/12/2026'));

  // Saturday (2026-12-05): alphabetical order in xskt RSS ([Bình Phước]..[Hậu Giang]..[TP. HCM]..[Long An])
  // PLUS glued tier digits without spaces (0678711: 373954... 7928: 14)
  const xsmnXml = `<?xml version="1.0" encoding="utf-8"?>
    <rss version="2.0"><channel>
      <item>
        <title>Kết quả xổ số Miền Nam ngày 05/12/2026</title>
        <link>https://xskt.com.vn/xsmn/ngay-5-12-2026</link>
        <description><![CDATA[
          [Bình Phước] ĐB: 1234561: 998872: 112233: 44556 - 445574: 10001 - 10002 - 10003 - 10004 - 10005 - 10006 - 100075: 60016: 2001 - 2002 - 20037: 7778: 33
          [Hậu Giang] ĐB: 6543211: 887767: 8888: 44
          [TP. HCM] ĐB: 0678711: 479542: 579113: 51506 - 419834: 52329 - 76522 - 44252 - 37464 - 73940 - 20370 - 471455: 64016: 2342 - 0835 - 79037: 7928: 14
          [Long An] ĐB: 6538431: 112237: 4138: 25
        ]]></description>
      </item>
    </channel></rss>`;

  const pmParsed = parseOfficialRssFeed(xsmnXml, '2026-12-05', 'PM_1630', 'xskt.com.vn');
  assert.ok(pmParsed);
  assert.equal(pmParsed.parsedCount, 18);
  assert.equal(pmParsed.record.session, 'PM_1630');
  assert.equal(pmParsed.record.date, '2026-12-05');
  assert.equal(pmParsed.record.regions?.S1?.name, 'TP. HCM');
  assert.equal(pmParsed.record.regions?.S2?.name, 'Long An');
  assert.equal(pmParsed.record.regions?.S3?.name, 'Bình Phước');
  assert.equal(pmParsed.record.regions?.S4?.name, 'Hậu Giang');

  // Verified IMG_2161: S1 A=14/792, ĐB=067871 -> B=67/871, C=71/678, D=61/787; F=S2(25/413), I=S3(33/777), N=S4(44/888)
  assert.deepEqual(pmParsed.record.posts.A, { twoDigit: '14', threeDigit: '792' });
  assert.deepEqual(pmParsed.record.posts.B, { twoDigit: '67', threeDigit: '871' });
  assert.deepEqual(pmParsed.record.posts.C, { twoDigit: '71', threeDigit: '678' });
  assert.deepEqual(pmParsed.record.posts.D, { twoDigit: '61', threeDigit: '787' });
  assert.deepEqual(pmParsed.record.posts.F, { twoDigit: '25', threeDigit: '413' });
  assert.deepEqual(pmParsed.record.posts.I, { twoDigit: '33', threeDigit: '777' });
  assert.deepEqual(pmParsed.record.posts.N, { twoDigit: '44', threeDigit: '888' });

  // Main station switch updates derived A/B/C/D and F/I/N from non-main stations cleanly
  const longAnMain = derivePostsFromRegions(pmParsed.record.regions, 'PM_1630', undefined, 'S2');
  assert.deepEqual(longAnMain.A, { twoDigit: '25', threeDigit: '413' });
  assert.deepEqual(longAnMain.F, { twoDigit: '14', threeDigit: '792' });
  assert.deepEqual(longAnMain.I, { twoDigit: '33', threeDigit: '777' });
  assert.deepEqual(longAnMain.N, { twoDigit: '44', threeDigit: '888' });

  // Friday (2026-12-04): 3 stations [Bình Dương] [Trà Vinh] [Vĩnh Long] -> Vĩnh Long (S1), Bình Dương (S2->F), Trà Vinh (S3->I), S4 pruned
  const friXml = `<?xml version="1.0" encoding="utf-8"?>
    <rss version="2.0"><channel>
      <item>
        <title>Kết quả xổ số Miền Nam ngày 04/12/2026</title>
        <description><![CDATA[
          [Bình Dương] ĐB: 5607431: 619517: 8678: 26
          [Trà Vinh] ĐB: 1475361: 093077: 0458: 88
          [Vĩnh Long] ĐB: 7744571: 355997: 6148: 16
        ]]></description>
      </item>
    </channel></rss>`;
  const friParsed = parseOfficialRssFeed(friXml, '2026-12-04', 'PM_1630', 'xskt.com.vn');
  assert.ok(friParsed);
  assert.equal(friParsed.record.regions?.S1?.name, 'Vĩnh Long');
  assert.equal(friParsed.record.regions?.S2?.name, 'Bình Dương');
  assert.equal(friParsed.record.regions?.S3?.name, 'Trà Vinh');
  assert.equal(friParsed.record.regions?.S4, undefined);
  assert.deepEqual(friParsed.record.posts.A, { twoDigit: '16', threeDigit: '614' });
  assert.deepEqual(friParsed.record.posts.F, { twoDigit: '26', threeDigit: '867' });
  assert.deepEqual(friParsed.record.posts.I, { twoDigit: '88', threeDigit: '045' });
  // Friday (2026-12-04): 3 stations -> S2 Bình Dương ĐB (560743) derives Post N = 60 / 743
  assert.deepEqual(friParsed.record.posts.N, { twoDigit: '60', threeDigit: '743' });

  const xsmbXml = `<?xml version="1.0" encoding="utf-8"?>
    <rss version="2.0"><channel>
      <item>
        <title>Kết quả xổ số Miền Bắc ngày 05/12/2026</title>
        <description><![CDATA[
          ĐB: 900161: 775982: 94557 - 510943: 25054 - 20412 - 85989 - 67758 - 09456 - 301124: 1470 - 8516 - 4765 - 60665: 5719 - 2475 - 0873 - 6488 - 7062 - 91366: 303 - 630 - 8547: 99 - 79 - 92 - 62
        ]]></description>
      </item>
    </channel></rss>`;

  const evParsed = parseOfficialRssFeed(xsmbXml, '2026-12-05', 'EV_1830', 'xskt.com.vn');
  assert.ok(evParsed);
  assert.equal(evParsed.parsedCount, 27);
  assert.equal(evParsed.record.session, 'EV_1830');
  assert.deepEqual(evParsed.record.posts.F, { twoDigit: '', threeDigit: '' });
  assert.deepEqual(evParsed.record.posts.I, { twoDigit: '', threeDigit: '' });
  assert.deepEqual(evParsed.record.posts.N, { twoDigit: '', threeDigit: '' });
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

test('Official XSMN HTML table parsing: 4-station Saturday (05/12/2026) with date inside table and Thứ bảy header', () => {
  const html = `
    <html><body>
      <table>
        <tr>
          <th>Thứ bảy</th>
          <th><a href="/xshcm">TP. HCM</a></th>
          <th><a href="/xsla">Long An</a></th>
          <th><a href="/xsbp">Bình Phước</a></th>
          <th><a href="/xshg">Hậu Giang</a></th>
        </tr>
        <tr>
          <td>05/12/2026</td>
          <td>XSHCM - 12A7</td>
          <td>XSLA - 12K1</td>
          <td>XSBP - 12K1-N26</td>
          <td>XSHG - K1T12</td>
        </tr>
        <tr><td>Giải tám</td><td>14</td><td>25</td><td>33</td><td>73</td></tr>
        <tr><td>Giải bảy</td><td>792</td><td>413</td><td>839</td><td>901</td></tr>
        <tr><td>Giải sáu</td><td>2342 0835 7903</td><td>7026 6397 4078</td><td>6519 6971 5617</td><td>7303 7179 2487</td></tr>
        <tr><td>Giải năm</td><td>6401</td><td>6033</td><td>0632</td><td>3609</td></tr>
        <tr><td>Giải tư</td><td>52329 76522 44252 37464 73940 20370 47145</td><td>54469 02243 10751 53008 13947 67144 95082</td><td>10130 65403 41379 38503 28233 11039 00751</td><td>95465 77562 57646 07883 65289 72704 41501</td></tr>
        <tr><td>Giải ba</td><td>51506 41983</td><td>89597 13825</td><td>25860 20199</td><td>65018 87832</td></tr>
        <tr><td>Giải nhì</td><td>57911</td><td>23471</td><td>05742</td><td>82709</td></tr>
        <tr><td>Giải nhất</td><td>47954</td><td>89691</td><td>64384</td><td>10260</td></tr>
        <tr><td>Giải Đặc Biệt</td><td>067871</td><td>253843</td><td>565472</td><td>670134</td></tr>
      </table>
    </body></html>
  `;

  const parsed = parseOfficialHtmlTables(html, '2026-12-05', 'PM_1630', 'minhngoc-style');
  assert.ok(parsed, 'Expected Saturday 4-station HTML table to parse');
  assert.equal(parsed.stationCount, 4);
  assert.equal(parsed.expectedStationCount, 4);
  assert.equal(parsed.record.regions?.S1?.name, 'TP. HCM');
  assert.equal(parsed.record.regions?.S2?.name, 'Long An');
  assert.equal(parsed.record.regions?.S3?.name, 'Bình Phước');
  assert.equal(parsed.record.regions?.S4?.name, 'Hậu Giang');
  assert.deepEqual(parsed.record.regions?.S4?.tiers.primary, ['670134']);
  assert.deepEqual(parsed.record.posts.A, { twoDigit: '14', threeDigit: '792' });
  assert.deepEqual(parsed.record.posts.F, { twoDigit: '25', threeDigit: '413' });
  assert.deepEqual(parsed.record.posts.I, { twoDigit: '33', threeDigit: '839' });
  assert.deepEqual(parsed.record.posts.N, { twoDigit: '73', threeDigit: '901' });
});

test('Daily Post N derivation on 3-station weekday (Tuesday 08/12/2026): derives Post N from S2 ĐB B-split', () => {
  const html = `
    <html><body>
      <table>
        <tr>
          <th>Thứ ba</th>
          <th>Bến Tre</th>
          <th>Vũng Tàu</th>
          <th>Bạc Liêu</th>
        </tr>
        <tr><td>08/12/2026</td><td>XSBT</td><td>XSVT</td><td>XSBL</td></tr>
        <tr><td>Giải tám</td><td>61</td><td>20</td><td>59</td></tr>
        <tr><td>Giải bảy</td><td>252</td><td>924</td><td>617</td></tr>
        <tr><td>Giải sáu</td><td>8551 0225 3510</td><td>9615 9668 9330</td><td>3644 3304 2477</td></tr>
        <tr><td>Giải năm</td><td>4264</td><td>3939</td><td>0561</td></tr>
        <tr><td>Giải tư</td><td>05437 92457 95299 00785 42609 18560 76295</td><td>54678 28273 89712 98189 45282 69973 65220</td><td>20282 19458 50461 66101 20305 32850 38762</td></tr>
        <tr><td>Giải ba</td><td>79395 88912</td><td>64963 54678</td><td>18328 50522</td></tr>
        <tr><td>Giải nhì</td><td>46472</td><td>39414</td><td>20857</td></tr>
        <tr><td>Giải nhất</td><td>64615</td><td>40382</td><td>48130</td></tr>
        <tr><td>Giải Đặc Biệt</td><td>106515</td><td>808562</td><td>751744</td></tr>
      </table>
    </body></html>
  `;

  const parsed = parseOfficialHtmlTables(html, '2026-12-08', 'PM_1630', 'minhngoc-style');
  assert.ok(parsed);
  assert.equal(parsed.stationCount, 3);
  assert.deepEqual(parsed.record.posts.A, { twoDigit: '61', threeDigit: '252' });
  assert.deepEqual(parsed.record.posts.B, { twoDigit: '06', threeDigit: '515' });
  assert.deepEqual(parsed.record.posts.C, { twoDigit: '15', threeDigit: '065' });
  assert.deepEqual(parsed.record.posts.D, { twoDigit: '05', threeDigit: '651' });
  assert.deepEqual(parsed.record.posts.F, { twoDigit: '20', threeDigit: '924' });
  assert.deepEqual(parsed.record.posts.I, { twoDigit: '59', threeDigit: '617' });
  assert.deepEqual(parsed.record.posts.N, { twoDigit: '08', threeDigit: '562' });
});
