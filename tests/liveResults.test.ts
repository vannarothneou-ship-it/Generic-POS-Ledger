import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseOfficialHtmlTables,
  parseOfficialLiveJson,
  parseOfficialRssFeed,
} from '../src/utils/officialResultsParser.ts';
import { derivePostsFromRegions } from '../src/utils/settlementEngine.ts';
import { isLiveDrawWindow } from '../src/utils/drawSchedule.ts';
import {
  clearResultsCache,
  getOfficialResults,
  isResultComplete,
} from '../server/officialResultsService.ts';

// Monday 2026-12-07: Hồ Chí Minh (S1) · Đồng Tháp (S2) · Cà Mau (S3). Same numbers as the app screenshot.
const MONDAY_HTML = `
<h2><a>XSMN</a>» <a>XSMN Thứ 2</a>» <a>XSMN 07/12/2026</a></h2>
<table>
<tr><th>Giải</th><th><a>Hồ Chí Minh</a></th><th><a>Đồng Tháp</a></th><th><a>Cà Mau</a></th></tr>
<tr><td>G.8</td><td>03</td><td>82</td><td>74</td></tr>
<tr><td>G.7</td><td>782</td><td>760</td><td>714</td></tr>
<tr><td>G.6</td><td>0048 5063 1088</td><td>5252 6334 1816</td><td>8810 9337 3980</td></tr>
<tr><td>G.5</td><td>3203</td><td>0987</td><td>2667</td></tr>
<tr><td>G.4</td><td>65080 30031 63947 52712 79544 62368 55093</td><td>33229 67799 72268 39141 67827 64108 76355</td><td>19852 26320 29027 97784 05172 80612 55049</td></tr>
<tr><td>G.3</td><td>92758 39772</td><td>64746 46963</td><td>87494 84028</td></tr>
<tr><td>G.2</td><td>47877</td><td>39741</td><td>61044</td></tr>
<tr><td>G.1</td><td>69553</td><td>88574</td><td>21292</td></tr>
<tr><td>G.ĐB</td><td>685104</td><td>449744</td><td>818412</td></tr>
</table>
<h3>Loto Hồ Chí Minh Thứ 2, 07/12/2026</h3>
<table><tr><th>Đầu</th><th>Loto</th></tr><tr><td>0</td><td>03, 04</td></tr></table>
<h2>XSMN 30/11/2026</h2>
<table><tr><th>Giải</th><th>Hồ Chí Minh</th></tr><tr><td>G.8</td><td>11</td></tr></table>
`;

// Minified HTML5 (omitted closing </tr>, </td>, </th>) as served by xosodaiphat.com / xoso.com.vn on Saturday (4 stations S1..S4)
const SATURDAY_MINIFIED_HTML5 = `
<h2><a href="/xsmn-05-12-2026.html">XSMN 05/12/2026</a></h2>
<table class="table-xsmn"><thead><tr><th>Giải<th><a>TPHCM</a><th><a>Long An</a><th><a>Bình Phước</a><th><a>Hậu Giang</a><tbody>
<tr><td>G.8<td><span>14</span><td><span>25</span><td><span>33</span><td><span>73</span>
<tr><td>G.7<td><span>792</span><td><span>413</span><td><span>839</span><td><span>901</span>
<tr><td>G.6<td><span>2342</span><span>0835</span><span>7903</span><td><span>7026</span><span>6397</span><span>4078</span><td><span>6519</span><span>6971</span><span>5617</span><td><span>7303</span><span>7179</span><span>2487</span>
<tr><td>G.5<td><span>4102</span><td><span>1122</span><td><span>3344</span><td><span>5566</span>
<tr><td>G.4<td><span>10001 10002 10003 10004 10005 10006 10007</span><td><span>20001 20002 20003 20004 20005 20006 20007</span><td><span>30001 30002 30003 30004 30005 30006 30007</span><td><span>40001 40002 40003 40004 40005 40006 40007</span>
<tr><td>G.3<td><span>51111 52222</span><td><span>53333 54444</span><td><span>55555 56666</span><td><span>57777 58888</span>
<tr><td>G.2<td><span>61111</span><td><span>62222</span><td><span>63333</span><td><span>64444</span>
<tr><td>G.1<td><span>71111</span><td><span>72222</span><td><span>73333</span><td><span>74444</span>
<tr><td>G.ĐB<td><span>067871</span><td><span>112233</span><td><span>223344</span><td><span>334455</span>
</table>
`;

test('HTML table fallback parses all three Monday stations so F, I and N have results', () => {
  const parsed = parseOfficialHtmlTables(MONDAY_HTML, '2026-12-07', 'PM_1630', 'test');
  assert.ok(parsed);
  assert.equal(parsed.stationCount, 3);
  assert.equal(parsed.expectedStationCount, 3);
  assert.equal(parsed.record.regions?.S2?.name, 'Đồng Tháp');

  const posts = derivePostsFromRegions(parsed.record.regions, 'PM_1630', {}, 'S1');
  assert.deepEqual(posts.A, { twoDigit: '03', threeDigit: '782' });
  assert.equal(posts.B.twoDigit, '85');
  assert.equal(posts.B.threeDigit, '104');
  assert.equal(posts.C.twoDigit, '04');
  assert.equal(posts.C.threeDigit, '851');
  assert.equal(posts.D.twoDigit, '84');
  assert.equal(posts.D.threeDigit, '510');
  assert.deepEqual(posts.F, { twoDigit: '82', threeDigit: '760' });
  assert.deepEqual(posts.I, { twoDigit: '74', threeDigit: '714' });
  assert.deepEqual(posts.N, { twoDigit: '49', threeDigit: '744' }); // 3-station Monday: Post N derives from S2 Đồng Tháp ĐB B-split
  assert.equal(isResultComplete(parsed, '2026-12-07', 'PM_1630'), true);
});

test('Minified HTML5 Saturday 4-station table parses S1..S4 so Post N gets Hậu Giang results', () => {
  const parsed = parseOfficialHtmlTables(SATURDAY_MINIFIED_HTML5, '2026-12-05', 'PM_1630', 'test');
  assert.ok(parsed);
  assert.equal(parsed.stationCount, 4);
  assert.equal(parsed.expectedStationCount, 4);
  assert.equal(parsed.record.regions?.S4?.name, 'Hậu Giang');
  const posts = derivePostsFromRegions(parsed.record.regions, 'PM_1630', {}, 'S1');
  assert.deepEqual(posts.A, { twoDigit: '14', threeDigit: '792' });
  assert.deepEqual(posts.F, { twoDigit: '25', threeDigit: '413' });
  assert.deepEqual(posts.I, { twoDigit: '33', threeDigit: '839' });
  assert.deepEqual(posts.N, { twoDigit: '73', threeDigit: '901' });
  assert.equal(isResultComplete(parsed, '2026-12-05', 'PM_1630'), true);
});

test('Live JSON feed parses partial one-by-one draws and Saturday 4-station S4 draws', () => {
  const partialLiveJson = JSON.stringify([
    {
      CrDateTime: 'Thứ 7, 05/12/2026',
      LotteryName: 'Hậu Giang',
      LotPrizes: [
        { Prize: 'G.8', Range: '73' },
        { Prize: 'G.7', Range: '...' },
      ],
    },
    {
      CrDateTime: 'Thứ 7, 05/12/2026',
      LotteryName: 'TP. HCM',
      LotPrizes: [
        { Prize: 'G.8', Range: '14' },
        { Prize: 'G.7', Range: '792' },
        { Prize: 'G.6', Range: '2342 - ... - ...' },
      ],
    },
    {
      CrDateTime: 'Thứ 7, 05/12/2026',
      LotteryName: 'Long An',
      LotPrizes: [{ Prize: 'G.8', Range: '25' }],
    },
    {
      CrDateTime: 'Thứ 7, 05/12/2026',
      LotteryName: 'Bình Phước',
      LotPrizes: [{ Prize: 'G.8', Range: '33' }],
    },
  ]);

  const parsed = parseOfficialLiveJson(partialLiveJson, '2026-12-05', 'PM_1630', 'Xoso Live Feed');
  assert.ok(parsed);
  assert.equal(parsed.parsedCount, 6);
  assert.equal(parsed.totalSlots, 72);
  assert.equal(parsed.stationCount, 4);
  assert.equal(parsed.record.regions?.S1?.name, 'TP. HCM');
  assert.equal(parsed.record.regions?.S4?.name, 'Hậu Giang');
  assert.deepEqual(parsed.record.posts.A, { twoDigit: '14', threeDigit: '792' });
  assert.deepEqual(parsed.record.posts.N, { twoDigit: '73', threeDigit: '' });
  assert.equal(isResultComplete(parsed, '2026-12-05', 'PM_1630'), false);
});

test('HTML table parser ignores other dates and returns null when the date is absent', () => {
  assert.equal(parseOfficialHtmlTables(MONDAY_HTML, '2026-12-08', 'PM_1630', 'test'), null);
});

test('RSS feed with one item per station keeps S2/S3 (the F post no longer comes back empty)', () => {
  const rss = `<rss><channel>
    <item><title>Kết quả xổ số Hồ Chí Minh ngày 07-12-2026</title><link>https://x/ngay-7-12-2026</link>
      <description>8: 03 7: 782 6: 0048 5063 1088 5: 3203 4: 65080 30031 63947 52712 79544 62368 55093 3: 92758 39772 2: 47877 1: 69553 ĐB: 685104</description></item>
    <item><title>Kết quả xổ số Đồng Tháp ngày 07-12-2026</title><link>https://x/ngay-7-12-2026</link>
      <description>8: 82 7: 760 6: 5252 6334 1816 5: 0987 4: 33229 67799 72268 39141 67827 64108 76355 3: 64746 46963 2: 39741 1: 88574 ĐB: 449744</description></item>
    <item><title>Kết quả xổ số Cà Mau ngày 07-12-2026</title><link>https://x/ngay-7-12-2026</link>
      <description>8: 74 7: 714 6: 8810 9337 3980 5: 2667 4: 19852 26320 29027 97784 05172 80612 55049 3: 87494 84028 2: 61044 1: 21292 ĐB: 818412</description></item>
  </channel></rss>`;
  const parsed = parseOfficialRssFeed(rss, '2026-12-07', 'PM_1630', 'test');
  assert.ok(parsed);
  assert.equal(parsed.stationCount, 3);
  const posts = derivePostsFromRegions(parsed.record.regions, 'PM_1630', {}, 'S1');
  assert.deepEqual(posts.F, { twoDigit: '82', threeDigit: '760' });
  assert.deepEqual(posts.I, { twoDigit: '74', threeDigit: '714' });
});

test('6:30 PM XSMB table parses into the single S1 column and keeps F/I/N empty', () => {
  const html = `<h2>XSMB 07/12/2026</h2><table>
    <tr><td>ĐB</td><td>96344</td></tr><tr><td>G.1</td><td>48372</td></tr>
    <tr><td>G.2</td><td>79169 60628</td></tr>
    <tr><td>G.3</td><td>00040 93587 29286 25046 73831 44264</td></tr>
    <tr><td>G.4</td><td>2183 7599 9013 0091</td></tr>
    <tr><td>G.5</td><td>9974 1433 3507 5017 5786 3959</td></tr>
    <tr><td>G.6</td><td>286 256 022</td></tr>
    <tr><td>G.7</td><td>24 21 46 31</td></tr></table>`;
  const parsed = parseOfficialHtmlTables(html, '2026-12-07', 'EV_1830', 'test');
  assert.ok(parsed);
  assert.equal(parsed.parsedCount, 27);
  const posts = derivePostsFromRegions(parsed.record.regions, 'EV_1830', {}, 'S1');
  assert.equal(posts.B.twoDigit, '96');
  assert.deepEqual(posts.F, { twoDigit: '', threeDigit: '' });
  assert.deepEqual(posts.A.twoDigits, ['24', '21', '46', '31']);
  assert.deepEqual(posts.A.threeDigits, ['286', '256', '022']);
});

test('service falls through to fallback HTML source and caches; partial live draws are flagged incomplete', async () => {
  clearResultsCache();
  const calls: string[] = [];
  const fetchText = async (url: string) => {
    calls.push(url);
    if (url.includes('live.') || url.includes('xskt.com.vn')) throw new Error('HTTP 403');
    return MONDAY_HTML;
  };
  const now = new Date('2026-12-07T09:30:00Z'); // 16:30 in Phnom Penh: inside the live window
  const res = await getOfficialResults({ date: '2026-12-07', session: 'PM_1630', fetchText, now });
  assert.equal(res.status, 'LIVE');
  assert.equal(res.complete, true);
  assert.equal(res.stationCount, 3);
  assert.equal(res.sourcesTried?.some((s) => s.outcome.includes('403')), true);

  const again = await getOfficialResults({ date: '2026-12-07', session: 'PM_1630', fetchText, now });
  assert.equal(again.cached, true);

  clearResultsCache();
  const partialHtml = `<h2>XSMN 07/12/2026</h2><table><tr><th>Giải</th><th>Hồ Chí Minh</th><th>Đồng Tháp</th><th>Cà Mau</th></tr>
    <tr><td>G.8</td><td>03</td><td>82</td><td></td></tr><tr><td>G.7</td><td>782</td><td></td><td></td></tr></table>`;
  const partial = await getOfficialResults({
    date: '2026-12-07',
    session: 'PM_1630',
    fetchText: async (url) => {
      if (url.includes('live.')) return '[]';
      return partialHtml;
    },
    now,
  });
  assert.equal(partial.status, 'LIVE');
  assert.equal(partial.complete, false);
  assert.ok(partial.warning);
});

test('service reports UNAVAILABLE with per-source diagnostics when every source fails', async () => {
  clearResultsCache();
  const res = await getOfficialResults({
    date: '2026-12-07',
    session: 'EV_1830',
    fetchText: async () => {
      throw new Error('network down');
    },
  });
  assert.equal(res.status, 'UNAVAILABLE');
  assert.ok((res.sourcesTried?.length ?? 0) >= 2);
});

test('live draw windows follow Phnom Penh time for 4:30 and 6:30 sessions', () => {
  const at = (iso: string) => new Date(iso);
  assert.equal(isLiveDrawWindow('2026-12-07', 'PM_1630', at('2026-12-07T09:20:00Z')), true); // 16:20
  assert.equal(isLiveDrawWindow('2026-12-07', 'PM_1630', at('2026-12-07T11:00:00Z')), false); // 18:00
  assert.equal(isLiveDrawWindow('2026-12-07', 'EV_1830', at('2026-12-07T11:30:00Z')), true); // 18:30
  assert.equal(isLiveDrawWindow('2026-12-06', 'EV_1830', at('2026-12-07T11:30:00Z')), false); // other date
});
