import {
  getSessionPosts,
  isEveningTemplateSession,
  isKhmerSession,
  isSession12Lo,
  SESSION_CONFIGS,
  sessionHasKOnlyPost,
  type PostId,
  type SessionId,
  type WindowReferenceRecord,
} from '../src/types/pos.ts';
import {
  getExpectedStationCount,
  parseOfficialHtmlTables,
  parseOfficialLiveJson,
  parseOfficialRssFeed,
  type OfficialFeedParseResult,
  type OfficialResultsApiResponse,
} from '../src/utils/officialResultsParser.ts';
import { createEmptyChannelMatrixMap, getCycleTierSchema } from '../src/utils/settlementEngine.ts';
import { isLiveDrawWindow } from '../src/utils/drawSchedule.ts';
import { extractOrderedLoNumbers } from '../src/utils/telegramCaption.ts';

const LIVE_JSON_TIMEOUT_MS = 3500;
const FALLBACK_TIMEOUT_MS = 4500;
const LIVE_CACHE_TTL_MS = 3 * 1000; // near real-time one-by-one reveal during broadcast
const FINAL_CACHE_TTL_MS = 10 * 60 * 1000; // complete result: stable
const IDLE_CACHE_TTL_MS = 60 * 1000; // partial result outside the broadcast window
const NEGATIVE_CACHE_TTL_MS = 4 * 1000;
export const MAX_CACHE_ENTRIES = 200;
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB cap per upstream response
export const MAX_PAST_DAYS = 400;
export const MAX_FUTURE_DAYS = 1;

export function todayPhnomPenh(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Phnom_Penh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Validates that a YYYY-MM-DD date falls within [today - 400d, today + 1d] (Phnom Penh time). */
export function isDateInAllowedRange(date: string, now: Date = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const targetMs = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(targetMs)) return false;
  const todayMs = Date.parse(`${todayPhnomPenh(now)}T00:00:00Z`);
  const dayMs = 24 * 60 * 60 * 1000;
  const minMs = todayMs - MAX_PAST_DAYS * dayMs;
  const maxMs = todayMs + MAX_FUTURE_DAYS * dayMs;
  return targetMs >= minMs && targetMs <= maxMs;
}

/** Computes CDN Cache-Control policy based on result completeness and date. */
export function computeResultsCacheControl(
  payload: OfficialResultsApiResponse,
  date: string,
  now: Date = new Date()
): string {
  if (payload.status === 'UNAVAILABLE') {
    return 'public, s-maxage=3, stale-while-revalidate=5';
  }
  const today = todayPhnomPenh(now);
  if (date < today && payload.complete) {
    return 'public, s-maxage=86400, stale-while-revalidate=3600';
  }
  if (payload.complete) {
    return 'public, s-maxage=600, stale-while-revalidate=60';
  }
  return 'public, s-maxage=3, stale-while-revalidate=10';
}

export const ALLOWED_FEED_HOSTS = new Set([
  'live.xoso.com.vn',
  'live.xosodaiphat.com',
  'xoso.com.vn',
  'www.xoso.com.vn',
  'xosodaiphat.com',
  'www.xosodaiphat.com',
  'xskt.com.vn',
  'www.xskt.com.vn',
  'khmerlottery.cc',
  'www.khmerlottery.cc',
  'bkhlottery.cc',
  'www.bkhlottery.cc',
]);

const KH_NEW_SESSION_TIME_MATCH: Partial<Record<SessionId, string>> = {
  KH_NEW_0845: '08:45 AM',
  KH_NEW_1035: '10:35 AM',
  KH_NEW_1300: '01:00 PM',
  KH_NEW_1545: '03:45 PM',
  KH_NEW_1800: '06:00 PM',
  KH_NEW_1945: '07:45 PM',
};

interface BkhlotteryCandidate {
  code: 'tc' | 'mn' | 'mc' | 'kh';
  slot: string;
  label: string;
}

const BKHLOTTERY_VN_CANDIDATES: Partial<Record<SessionId, BkhlotteryCandidate[]>> = {
  VN_0930: [
    { code: 'tc', slot: '09:30 AM', label: 'Thinhnam 9:30 AM (bkhlottery.cc)' },
    { code: 'mn', slot: '09:30 AM', label: 'MN Lottery 9:30 AM (bkhlottery.cc)' },
  ],
  VN_1030: [
    { code: 'tc', slot: '10:30 AM', label: 'Thinhnam 10:30 AM (bkhlottery.cc)' },
    { code: 'mn', slot: '10:30 AM', label: 'MN Lottery 10:30 AM (bkhlottery.cc)' },
  ],
  VN_1130: [
    { code: 'tc', slot: '11:30 AM', label: 'Thinhnam 11:30 AM (bkhlottery.cc)' },
    { code: 'mn', slot: '11:30 AM', label: 'MN Lottery 11:30 AM (bkhlottery.cc)' },
  ],
  VN_1230: [
    { code: 'tc', slot: '12:30 PM', label: 'Thinhnam 12:30 PM (bkhlottery.cc)' },
    { code: 'mn', slot: '12:30 PM', label: 'MN Lottery 12:30 PM (bkhlottery.cc)' },
  ],
  VN_1314: [
    { code: 'tc', slot: '01:30 PM', label: 'VN 1:30 PM (bkhlottery.cc)' },
    { code: 'mn', slot: '01:30 PM', label: 'MN Lottery 1:30 PM (bkhlottery.cc)' },
  ],
  VN_1430: [
    { code: 'tc', slot: '02:30 PM', label: 'Thinhnam 2:30 PM (bkhlottery.cc)' },
    { code: 'mn', slot: '02:30 PM', label: 'MN Lottery 2:30 PM (bkhlottery.cc)' },
  ],
  VN_1530: [
    { code: 'tc', slot: '03:30 PM', label: 'Thinhnam 3:30 PM (bkhlottery.cc)' },
    { code: 'mn', slot: '03:30 PM', label: 'MN Lottery 3:30 PM (bkhlottery.cc)' },
  ],
  VN_1730: [
    { code: 'tc', slot: '05:30 PM', label: 'Thinhnam 5:30 PM (bkhlottery.cc)' },
    { code: 'mn', slot: '05:30 PM', label: 'MN Lottery 5:30 PM (bkhlottery.cc)' },
  ],
  VN_1915: [
    { code: 'tc', slot: '07:30 PM', label: 'Phía Đông 7:30 PM (bkhlottery.cc)' },
    { code: 'mn', slot: '07:30 PM', label: 'MN Lottery 7:30 PM (bkhlottery.cc)' },
  ],
  VN_2030: [
    { code: 'tc', slot: '08:30 PM', label: 'Phía Đông 8:30 PM (bkhlottery.cc)' },
    { code: 'mn', slot: '08:30 PM', label: 'MN Lottery 8:30 PM (bkhlottery.cc)' },
  ],
  PM_1630: [
    { code: 'mc', slot: '04:30 PM', label: 'MinhNgoc 4:30 PM (bkhlottery.cc)' },
  ],
  EV_1830: [
    { code: 'mc', slot: '06:30 PM', label: 'MinhNgoc 6:30 PM (bkhlottery.cc)' },
  ],
};

interface BkhlotteryGroupEntry {
  result_2d?: string;
  result_3d?: string;
  result_lo?: string;
}

interface BkhlotteryApiPayload {
  success?: boolean;
  groups?: Record<string, BkhlotteryGroupEntry>;
  loNumbers?: unknown[];
}

function cleanDigits(val?: string): string {
  return typeof val === 'string' ? val.replace(/\D/g, '') : '';
}

function parseBkhlotteryJson(
  body: string,
  date: string,
  session: SessionId,
  candidate: BkhlotteryCandidate,
  fetchedAt: string
): { record: WindowReferenceRecord; parsedCount: number; loCount: number } | null {
  let parsed: BkhlotteryApiPayload;
  try {
    parsed = JSON.parse(body) as BkhlotteryApiPayload;
  } catch {
    return null;
  }
  if (!parsed?.success || !parsed.groups || typeof parsed.groups !== 'object') {
    return null;
  }

  const g = parsed.groups;
  const posts = createEmptyChannelMatrixMap();
  const postOverrides: WindowReferenceRecord['postOverrides'] = {};
  let parsedCount = 0;

  if (isKhmerSession(session)) {
    for (const p of ['A', 'B', 'C', 'D'] as const) {
      const entry = g[p];
      const d2 = cleanDigits(entry?.result_2d).slice(-2);
      const d3 = cleanDigits(entry?.result_3d).slice(-3);
      if (d2 || d3) {
        posts[p] = { twoDigit: d2, threeDigit: d3 };
        postOverrides[p] = { twoDigit: d2, threeDigit: d3 };
        parsedCount += (d2 ? 1 : 0) + (d3 ? 1 : 0);
      }
    }
    if (parsedCount === 0) return null;
    return {
      parsedCount,
      loCount: 0,
      record: {
        key: `${date}_${session}`,
        date,
        session,
        status: 'DRAFT',
        posts,
        postOverrides,
        sourceLabel: candidate.label,
        fetchedAt,
        officialSourceMeta: {
          provider: candidate.label,
          feedStatus: 'LIVE',
          cached: false,
          regionLabel: SESSION_CONFIGS[session].sourceName,
        },
      },
    };
  }

  // VN Evening template sessions (6:30 PM XSMB, 7:15 PM Phía Đông, 8:30 PM Phía Đông):
  // A = 4x 2D & 3x 3D (A1..A4), B/C/D, NO F/I/N/K/P/O/Z, and 19 Lo (19 -> 1)
  if (isEveningTemplateSession(session)) {
    const a2List = ['A1', 'A2', 'A3', 'A4']
      .map((k) => cleanDigits(g[k]?.result_2d).slice(-2))
      .filter((v) => v.length === 2);
    const a3List = ['A1', 'A2', 'A3', 'A4']
      .map((k) => cleanDigits(g[k]?.result_3d).slice(-3))
      .filter((v) => v.length === 3);
    if (a2List.length > 0 || a3List.length > 0) {
      posts.A = {
        twoDigit: a2List[0] ?? '',
        threeDigit: a3List[0] ?? '',
        twoDigits: a2List,
        threeDigits: a3List,
      };
      postOverrides.A = { ...posts.A };
      parsedCount += a2List.length + a3List.length;
    }
    for (const p of ['B', 'C', 'D'] as const) {
      const d2 = cleanDigits(g[p]?.result_2d).slice(-2);
      const d3 = cleanDigits(g[p]?.result_3d).slice(-3);
      if (d2 || d3) {
        posts[p] = { twoDigit: d2, threeDigit: d3 };
        postOverrides[p] = { twoDigit: d2, threeDigit: d3 };
        parsedCount += (d2 ? 1 : 0) + (d3 ? 1 : 0);
      }
    }
    // Map LO1..LO19 directly to sequence 1..19 (EV_SEQUENCE_SLOTS displays 19 -> 1)
    const loBySeq: string[] = Array.from({ length: 19 }, (_, idx) => {
      const entry = g[`LO${idx + 1}`];
      const loRaw = cleanDigits(entry?.result_lo) || cleanDigits(entry?.result_3d);
      if (loRaw) parsedCount += 1;
      return loRaw;
    });
    if (parsedCount === 0) return null;
    const bCombined = posts.B.threeDigit && posts.B.twoDigit ? `${posts.B.threeDigit}${posts.B.twoDigit}`.slice(-5) : '';
    const cCombined = posts.C.threeDigit && posts.C.twoDigit ? `${posts.C.threeDigit}${posts.C.twoDigit}`.slice(-5) : '';
    const dCombined = posts.D.threeDigit && posts.D.twoDigit ? `${posts.D.threeDigit}${posts.D.twoDigit}`.slice(-5) : '';
    const regions: WindowReferenceRecord['regions'] = {
      S1: {
        id: 'S1',
        name: `${SESSION_CONFIGS[session].sourceName} · S1`,
        tiers: {
          primary: [bCombined],
          // EV_SEQUENCE_SLOTS: seq 19 = tier1[0], 18..17 = tier2[0..1], 16..11 = tier3[0..5], 10..7 = tier4[0..3], 6..1 = tier5[0..5]
          tier1: [loBySeq[18] || cCombined],
          tier2: [loBySeq[17] || dCombined, loBySeq[16] || ''],
          tier3: [loBySeq[15], loBySeq[14], loBySeq[13], loBySeq[12], loBySeq[11], loBySeq[10]],
          tier4: [loBySeq[9], loBySeq[8], loBySeq[7], loBySeq[6]],
          tier5: [loBySeq[5], loBySeq[4], loBySeq[3], loBySeq[2], loBySeq[1], loBySeq[0]],
          tier6: a3List.slice(0, 3),
          tier7: a2List.slice(0, 4),
        },
      },
    };
    const loCount = loBySeq.filter(Boolean).length;
    return {
      parsedCount,
      loCount,
      record: {
        key: `${date}_${session}`,
        date,
        session,
        status: 'DRAFT',
        posts,
        postOverrides,
        regions,
        activeMainRegionId: 'S1',
        sourceLabel: candidate.label,
        fetchedAt,
        officialSourceMeta: {
          provider: candidate.label,
          feedStatus: 'LIVE',
          cached: false,
          regionLabel: SESSION_CONFIGS[session].sourceName,
        },
      },
    };
  }

  // VN Daytime / Extra sessions
  // 10:30, 11:30, 1:15, 2:30 have A-N + K ONLY (no P, O, Z).
  // 9:30, 12:30, 5:30 (and 4:30 fallback) have full A-N + K, P, O, Z.
  const kOnly = sessionHasKOnlyPost(session);
  const vnPostKeys = kOnly
    ? (['A', 'B', 'C', 'D', 'F', 'I', 'N', 'K'] as const)
    : (['A', 'B', 'C', 'D', 'F', 'I', 'N', 'K', 'P', 'O', 'Z'] as const);
  for (const p of vnPostKeys) {
    const entry = g[p];
    const d2 = cleanDigits(entry?.result_2d).slice(-2);
    const d3 = cleanDigits(entry?.result_3d).slice(-3);
    if (d2 || d3) {
      posts[p] = { twoDigit: d2, threeDigit: d3 };
      postOverrides[p] = { twoDigit: d2, threeDigit: d3 };
      parsedCount += (d2 ? 1 : 0) + (d3 ? 1 : 0);
    }
  }
  const maxLo = session === 'VN_1314' ? 12 : 15;
  const loList: string[] = [];
  for (let i = 1; i <= maxLo; i++) {
    const loRaw = cleanDigits(g[`LO${i}`]?.result_lo) || cleanDigits(g[`LO${i}`]?.result_3d);
    if (loRaw) {
      loList.push(loRaw);
      parsedCount += 1;
    }
  }
  if (parsedCount === 0) return null;

  // For full K/P/O/Z sessions only, derive O, Z, P if omitted by upstream
  if (!kOnly) {
    if (!posts.O.twoDigit && !posts.O.threeDigit && posts.A.threeDigit.length === 3) {
      posts.O = { twoDigit: posts.A.threeDigit.slice(-2), threeDigit: posts.A.threeDigit };
      postOverrides.O = { ...posts.O };
    }
    if (!posts.Z.twoDigit && !posts.Z.threeDigit && loList[0] && loList[0].length >= 3) {
      posts.Z = { twoDigit: loList[0].slice(-2), threeDigit: loList[0].slice(-3) };
      postOverrides.Z = { ...posts.Z };
    }
    if (!posts.P.twoDigit && !posts.P.threeDigit && loList[14] && loList[14].length >= 3) {
      posts.P = { twoDigit: loList[14].slice(-2), threeDigit: loList[14].slice(-3) };
      postOverrides.P = { ...posts.P };
    }
  }

  // Populate S1 tiers (and S2/S3 for PM_1630 from F/I/N posts) so the Official Draw Board renders cleanly
  const primaryDigits = posts.B.threeDigit && posts.B.twoDigit
    ? `0${posts.B.threeDigit}${posts.B.twoDigit}`.slice(-6)
    : '';
  const regions: WindowReferenceRecord['regions'] = {
    S1: {
      id: 'S1',
      name: `${SESSION_CONFIGS[session].sourceName} · S1`,
      tiers: {
        tier8: [posts.A.twoDigit],
        tier7: [posts.A.threeDigit],
        tier6: [loList[0] ?? '', loList[1] ?? '', loList[2] ?? ''],
        tier5: [loList[3] ?? ''],
        tier4: [
          loList[4] ?? '',
          loList[5] ?? '',
          loList[6] ?? '',
          loList[7] ?? '',
          loList[8] ?? '',
          loList[9] ?? '',
          loList[10] ?? '',
        ],
        tier3: [loList[11] ?? '', loList[12] ?? ''],
        tier2: [loList[13] ?? ''],
        tier1: [loList[14] ?? ''],
        primary: [primaryDigits],
      },
    },
  };

  if (session === 'PM_1630') {
    if (posts.F.twoDigit || posts.F.threeDigit || posts.N.twoDigit || posts.N.threeDigit) {
      const s2Primary =
        posts.N.threeDigit && posts.N.twoDigit
          ? `0${posts.N.threeDigit}${posts.N.twoDigit}`.slice(-6)
          : '';
      regions.S2 = {
        id: 'S2',
        name: 'XSMN · S2',
        tiers: {
          tier8: [posts.F.twoDigit],
          tier7: [posts.F.threeDigit],
          primary: s2Primary ? [s2Primary] : [],
        },
      };
    }
    if (posts.I.twoDigit || posts.I.threeDigit) {
      regions.S3 = {
        id: 'S3',
        name: 'XSMN · S3',
        tiers: {
          tier8: [posts.I.twoDigit],
          tier7: [posts.I.threeDigit],
        },
      };
    }
  }

  return {
    parsedCount,
    loCount: loList.length,
    record: {
      key: `${date}_${session}`,
      date,
      session,
      status: 'DRAFT',
      posts,
      postOverrides,
      regions,
      activeMainRegionId: 'S1',
      sourceLabel: candidate.label,
      fetchedAt,
      officialSourceMeta: {
        provider: candidate.label,
        feedStatus: 'LIVE',
        cached: false,
        regionLabel: SESSION_CONFIGS[session].sourceName,
      },
    },
  };
}

function parseKhmerLotteryHtml(
  html: string,
  date: string,
  session: SessionId,
  fetchedAt: string
): WindowReferenceRecord | null {
  const targetTime = KH_NEW_SESSION_TIME_MATCH[session];
  if (!targetTime) return null;
  const rowRe =
    /<tr[^>]*>\s*<td[^>]*>([^<]+)<\/td>\s*<td[^>]*>(\d{5})<\/td>\s*<td[^>]*>(\d{5})<\/td>\s*<td[^>]*>(\d{5})<\/td>\s*<td[^>]*>(\d{5})<\/td>\s*<\/tr>/gi;
  let match: RegExpExecArray | null;
  while ((match = rowRe.exec(html)) !== null) {
    const rowTime = match[1].trim().toUpperCase().replace(/\s+/g, ' ');
    if (rowTime !== targetTime) continue;
    const [, , a5, b5, c5, d5] = match;
    const posts = createEmptyChannelMatrixMap();
    posts.A = { twoDigit: a5.slice(0, 2), threeDigit: a5.slice(2, 5) };
    posts.B = { twoDigit: b5.slice(0, 2), threeDigit: b5.slice(2, 5) };
    posts.C = { twoDigit: c5.slice(0, 2), threeDigit: c5.slice(2, 5) };
    posts.D = { twoDigit: d5.slice(0, 2), threeDigit: d5.slice(2, 5) };
    return {
      key: `${date}_${session}`,
      date,
      session,
      status: 'DRAFT',
      posts,
      postOverrides: { A: posts.A, B: posts.B, C: posts.C, D: posts.D },
      sourceLabel: `khmerlottery.cc · ${targetTime}`,
      fetchedAt,
      officialSourceMeta: {
        provider: 'Khmer Lottery Official (khmerlottery.cc)',
        feedStatus: 'LIVE',
        cached: false,
        regionLabel: SESSION_CONFIGS[session].sourceName,
      },
    };
  }
  return null;
}

export type FetchText = (url: string) => Promise<string>;

interface ResultSource {
  provider: string;
  label: string;
  tier: 'live' | 'fallback';
  urls: (date: string, session: SessionId) => string[];
  parse: (
    body: string,
    date: string,
    session: SessionId,
    provider: string
  ) => OfficialFeedParseResult | null;
}

function ddmmyyyy(date: string, sep: string): string {
  const [y, m, d] = date.split('-');
  return `${d}${sep}${m}${sep}${y}`;
}

function weekdaySlug(date: string): string {
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
  return dow === 0 ? 'chu-nhat-cn' : `thu-${dow + 1}`;
}

export const RESULT_SOURCES: ResultSource[] = [
  {
    provider: 'Xoso Live Feed',
    label: 'live.xoso.com.vn',
    tier: 'live',
    urls: (_date, session) => [
      session === 'PM_1630'
        ? 'https://live.xoso.com.vn/lotteryLive/2'
        : 'https://live.xoso.com.vn/lotteryLive/1',
    ],
    parse: parseOfficialLiveJson,
  },
  {
    provider: 'Đại Phát Live Feed',
    label: 'live.xosodaiphat.com',
    tier: 'live',
    urls: (_date, session) => [
      session === 'PM_1630'
        ? 'https://live.xosodaiphat.com/lotteryLive/2'
        : 'https://live.xosodaiphat.com/lotteryLive/1',
    ],
    parse: parseOfficialLiveJson,
  },
  {
    provider: 'Xổ Số Đại Phát (tables)',
    label: 'xosodaiphat.com',
    tier: 'fallback',
    urls: (date, session) => {
      const prefix = session === 'PM_1630' ? 'xsmn' : 'xsmb';
      const region = session === 'PM_1630' ? 'mien-nam' : 'mien-bac';
      return [
        `https://xosodaiphat.com/${prefix}-${ddmmyyyy(date, '-')}.html`,
        `https://xosodaiphat.com/${prefix}-xo-so-${region}.html`,
        `https://xosodaiphat.com/${prefix}-${weekdaySlug(date)}.html`,
      ];
    },
    parse: parseOfficialHtmlTables,
  },
  {
    provider: 'Xoso.com.vn (tables)',
    label: 'xoso.com.vn',
    tier: 'fallback',
    urls: (date, session) => {
      const prefix = session === 'PM_1630' ? 'xsmn' : 'xsmb';
      const region = session === 'PM_1630' ? 'mien-nam' : 'mien-bac';
      return [
        `https://xoso.com.vn/${prefix}-${ddmmyyyy(date, '-')}.html`,
        `https://xoso.com.vn/xo-so-${region}/${prefix}-p1.html`,
      ];
    },
    parse: parseOfficialHtmlTables,
  },
  {
    provider: 'XSKT Official RSS',
    label: 'xskt.com.vn',
    tier: 'fallback',
    urls: (_date, session) => [
      session === 'PM_1630'
        ? 'https://xskt.com.vn/rss-feed/mien-nam-xsmn.rss'
        : 'https://xskt.com.vn/rss-feed/mien-bac-xsmb.rss',
    ],
    parse: parseOfficialRssFeed,
  },
];

async function fetchTextWithTimeout(urlString: string, timeoutMs: number): Promise<string> {
  const url = new URL(urlString);
  if (url.protocol !== 'https:' || !ALLOWED_FEED_HOSTS.has(url.hostname)) {
    throw new Error('Blocked request to non-allowlisted results host.');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url.toString(), {
      signal: controller.signal,
      redirect: 'error',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Generic-POS-Ledger/1.2)',
        Accept: 'application/json, application/rss+xml, application/xml, text/html;q=0.9, */*;q=0.8',
        'Accept-Language': 'vi,en;q=0.8',
      },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const contentLength = Number(response.headers.get('content-length') ?? '0');
    if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
      throw new Error('Upstream response exceeded 2 MB limit.');
    }
    if (!response.body) {
      const text = await response.text();
      if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
        throw new Error('Upstream response exceeded 2 MB limit.');
      }
      return text;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_RESPONSE_BYTES) {
            await reader.cancel();
            throw new Error('Upstream response exceeded 2 MB limit.');
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, totalBytes).toString('utf8');
  } finally {
    clearTimeout(timeout);
  }
}

function filledSlots(result: OfficialFeedParseResult): number {
  let n = 0;
  for (const col of Object.values(result.record.regions ?? {})) {
    for (const arr of Object.values(col?.tiers ?? {})) {
      n += (arr ?? []).filter((v) => v && v.trim() !== '').length;
    }
  }
  return n;
}

/** Every expected station has every prize slot filled. */
export function isResultComplete(
  result: OfficialFeedParseResult,
  date: string,
  session: SessionId
): boolean {
  const perStation = getCycleTierSchema(session).reduce((sum, t) => sum + t.count, 0);
  const expected = getExpectedStationCount(date, session);
  const regions = Object.values(result.record.regions ?? {});
  if (regions.length < expected) return false;
  return filledSlots(result) >= perStation * expected;
}

function isTwoDigit(val?: string): boolean {
  return typeof val === 'string' && /^\d{2}$/.test(val.trim());
}

function isThreeDigit(val?: string): boolean {
  return typeof val === 'string' && /^\d{3}$/.test(val.trim());
}

function hasAllRequiredPosts(record: WindowReferenceRecord, requiredPosts: readonly PostId[]): boolean {
  for (const p of requiredPosts) {
    const entry = record.posts?.[p];
    if (!entry || !isTwoDigit(entry.twoDigit) || !isThreeDigit(entry.threeDigit)) {
      return false;
    }
  }
  return true;
}

/**
 * Strict session-aware completeness check derived directly from SESSION_CONFIGS /
 * getSessionPosts / Lo counts (replacing heuristic `parsedCount >= 24`).
 * - KH_NEW_*: all 4 posts A–D (2D + 3D).
 * - Evening template (EV_1830, VN_1915, VN_2030): Post A (4×2D & 3×3D), B–D (2D + 3D),
 *   primary prize, and all 19 Lo numbers (or full 27-slot XSMB tier schema).
 * - PM_1630: either full multi-station XSMN tier schema (all expected stations × 18 slots)
 *   OR bkhlottery single-station full 11 posts + primary + 15 Lo numbers.
 * - Daytime VN extra (VN_0930..VN_1730 incl. VN_1530, VN_1314): all session posts
 *   (11 posts A–Z for full-post sessions, 8 posts A–K for K-only sessions), primary prize,
 *   and all expected Lo numbers (12 for VN_1314, 15 for all others).
 */
export function isSessionRecordComplete(
  record: WindowReferenceRecord | undefined,
  date: string,
  session: SessionId,
  observedLoCount?: number
): boolean {
  if (!record) return false;

  if (isKhmerSession(session)) {
    return hasAllRequiredPosts(record, ['A', 'B', 'C', 'D']);
  }

  const s1Tiers = record.regions?.S1?.tiers;

  if (isEveningTemplateSession(session)) {
    const postA = record.posts?.A;
    const a2Count = (postA?.twoDigits ?? []).filter(isTwoDigit).length;
    const a3Count = (postA?.threeDigits ?? []).filter(isThreeDigit).length;
    const tier7Count = (s1Tiers?.tier7 ?? []).filter(isTwoDigit).length;
    const tier6Count = (s1Tiers?.tier6 ?? []).filter(isThreeDigit).length;
    const hasA = (a2Count >= 4 || tier7Count >= 4) && (a3Count >= 3 || tier6Count >= 3);
    if (!hasA) return false;
    if (!hasAllRequiredPosts(record, ['B', 'C', 'D'])) return false;
    const primary = s1Tiers?.primary?.[0]?.trim() ?? '';
    if (!/^\d{4,6}$/.test(primary)) return false;
    const loNumbers = extractOrderedLoNumbers(record, session);
    const filledLo = loNumbers.filter((v) => /^\d{3,6}$/.test(v)).length;
    if (filledLo < 19) return false;
    if (observedLoCount !== undefined && observedLoCount < 19) return false;
    return true;
  }

  if (session === 'PM_1630') {
    const perStation = getCycleTierSchema('PM_1630').reduce((sum, t) => sum + t.count, 0);
    const expectedStations = getExpectedStationCount(date, 'PM_1630');
    const regionValues = Object.values(record.regions ?? {});
    const allStationsFull =
      regionValues.length >= expectedStations &&
      regionValues.slice(0, expectedStations).every((col) => {
        const count = Object.values(col?.tiers ?? {}).reduce(
          (sum, arr) => sum + (arr ?? []).filter((v) => v && v.trim() !== '').length,
          0
        );
        return count >= perStation;
      });
    if (allStationsFull && hasAllRequiredPosts(record, ['A', 'B', 'C', 'D', 'F', 'I', 'N'])) {
      return true;
    }
    // Single-station MinhNgoc fallback (bkhlottery mc)
    const primary = s1Tiers?.primary?.[0]?.trim() ?? '';
    if (!/^\d{5,6}$/.test(primary)) return false;
    if (!hasAllRequiredPosts(record, ['A', 'B', 'C', 'D', 'F', 'I', 'N', 'K', 'P', 'O', 'Z'])) {
      return false;
    }
    const loNumbers = extractOrderedLoNumbers(record, session);
    const filledLo = loNumbers.filter((v) => /^\d{3,6}$/.test(v)).length;
    if (filledLo < 15) return false;
    if (observedLoCount !== undefined && observedLoCount < 15) return false;
    return true;
  }

  // VN Daytime Extra sessions (VN_0930..VN_1730 including VN_1530 and VN_1314)
  const requiredPosts = getSessionPosts(session);
  if (!hasAllRequiredPosts(record, requiredPosts)) return false;
  const primary = s1Tiers?.primary?.[0]?.trim() ?? '';
  if (!/^\d{5,6}$/.test(primary)) return false;
  const expectedLo = isSession12Lo(session) ? 12 : 15;
  const loNumbers = extractOrderedLoNumbers(record, session);
  const filledLo = loNumbers.filter((v) => /^\d{3,6}$/.test(v)).length;
  if (filledLo < expectedLo) return false;
  if (observedLoCount !== undefined && observedLoCount < expectedLo) return false;
  return true;
}

interface CacheEntry {
  expiresAt: number;
  payload: OfficialResultsApiResponse;
}
const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<OfficialResultsApiResponse>>();

function setCacheEntry(key: string, entry: CacheEntry): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, entry);
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

export function getResultsCacheSize(): number {
  return cache.size;
}

export function clearResultsCache(): void {
  cache.clear();
  inFlight.clear();
}

export interface GetResultsOptions {
  date: string;
  session: SessionId;
  refresh?: boolean;
  fetchText?: FetchText;
  now?: Date;
}

interface CandidateHit {
  result: OfficialFeedParseResult;
  provider: string;
  label: string;
  filled: number;
}

async function querySource(
  source: ResultSource,
  date: string,
  session: SessionId,
  fetcher: FetchText,
  sourcesTried: Array<{ provider: string; outcome: string }>
): Promise<CandidateHit | null> {
  let bestLocal: CandidateHit | null = null;
  for (const url of source.urls(date, session)) {
    try {
      const body = await fetcher(url);
      const parsed = source.parse(body, date, session, source.provider);
      if (!parsed || filledSlots(parsed) === 0) {
        sourcesTried.push({ provider: source.provider, outcome: `no ${date} data at ${new URL(url).pathname}` });
        continue;
      }
      const filled = filledSlots(parsed);
      sourcesTried.push({ provider: source.provider, outcome: `parsed ${filled} slots` });
      if (!bestLocal || filled > bestLocal.filled) {
        bestLocal = { result: parsed, provider: source.provider, label: source.label, filled };
      }
      if (isResultComplete(parsed, date, session)) return bestLocal;
      // Partial result (e.g. missing S4 on Saturday): keep probing remaining URLs on same host.
    } catch (error) {
      const msg =
        error instanceof Error && error.name === 'AbortError'
          ? 'timed out'
          : error instanceof Error
            ? error.message
            : 'failed';
      sourcesTried.push({ provider: source.provider, outcome: `${msg} (${new URL(url).pathname})` });
    }
  }
  return bestLocal;
}

export async function getOfficialResults(opts: GetResultsOptions): Promise<OfficialResultsApiResponse> {
  const { date, session } = opts;
  const now = opts.now ?? new Date();
  const key = `${date}_${session}`;

  if (!opts.refresh) {
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now.getTime()) {
      // Touch LRU recency
      cache.delete(key);
      cache.set(key, hit);
      return { ...hit.payload, cached: true };
    }
    const existingFlight = inFlight.get(key);
    if (existingFlight) {
      return existingFlight;
    }
  }

  const flight = fetchOfficialResultsUncached(opts, now, key).finally(() => {
    if (inFlight.get(key) === flight) {
      inFlight.delete(key);
    }
  });
  inFlight.set(key, flight);
  return flight;
}

async function fetchOfficialResultsUncached(
  opts: GetResultsOptions,
  now: Date,
  key: string
): Promise<OfficialResultsApiResponse> {
  const { date, session } = opts;

  const liveFetcher: FetchText =
    opts.fetchText ?? ((url) => fetchTextWithTimeout(url, LIVE_JSON_TIMEOUT_MS));
  const fallbackFetcher: FetchText =
    opts.fetchText ?? ((url) => fetchTextWithTimeout(url, FALLBACK_TIMEOUT_MS));

  const fetchedAt = now.toISOString();

  // 1. Live Khmer Lottery Official Fetch (khmerlottery.cc)
  if (isKhmerSession(session)) {
    const cfg = SESSION_CONFIGS[session];

    // Khmer Old (ឆ្នោតខ្មែរចាស់) has DIFFERENT results from Khmer New (khmerlottery.cc / bkhlottery.cc).
    // Never copy Khmer New numbers into Khmer Old.
    if (session.startsWith('KH_OLD_')) {
      return {
        status: 'UNAVAILABLE',
        drawDate: date,
        session,
        fetchedAt,
        sourceLabel: cfg.sourceName,
        provider: 'Khmer Old Official (Manual / Telegram)',
        cached: false,
        warning: `ឆ្នោតខ្មែរចាស់ (${cfg.windowTimeLabel}) មានលទ្ធផលផ្សេងពីឆ្នោតខ្មែរថ្មី (khmerlottery.cc) និងមិនមាន API សាធារណៈទេ។ សូមបញ្ចូលលេខ A–D ដោយផ្ទាល់ ឬចុច «ទិន្នន័យគំរូ»។`,
        sourcesTried: [
          { provider: 'khmer-old', outcome: 'distinct draw from khmerlottery.cc (manual entry)' },
        ],
      };
    }

    // Khmer New (ឆ្នោតខ្មែរថ្មី): primary khmerlottery.cc, fallback bkhlottery.cc (code=kh)
    const khSourcesTried: Array<{ provider: string; outcome: string }> = [];
    try {
      const html = await fallbackFetcher(
        `https://khmerlottery.cc/api/render_results.php?date=${encodeURIComponent(date)}`
      );
      const record = parseKhmerLotteryHtml(html, date, session, fetchedAt);
      if (record) {
        khSourcesTried.push({ provider: 'khmerlottery.cc', outcome: 'parsed A-D live' });
        const isComplete = isSessionRecordComplete(record, date, session);
        const payload: OfficialResultsApiResponse = {
          status: 'LIVE',
          drawDate: date,
          session,
          fetchedAt,
          sourceLabel: record.sourceLabel ?? cfg.sourceName,
          provider: 'Khmer New Official (khmerlottery.cc)',
          cached: false,
          complete: isComplete,
          record,
          sourcesTried: khSourcesTried,
        };
        const ttl = isComplete ? FINAL_CACHE_TTL_MS : LIVE_CACHE_TTL_MS;
        setCacheEntry(key, { expiresAt: now.getTime() + ttl, payload });
        return payload;
      }
      khSourcesTried.push({ provider: 'khmerlottery.cc', outcome: `no ${cfg.windowTimeLabel} row yet` });
    } catch (err) {
      khSourcesTried.push({
        provider: 'khmerlottery.cc',
        outcome: err instanceof Error ? err.message : 'fetch failed',
      });
    }

    // Fallback to bkhlottery.cc for Khmer New
    const targetSlot = KH_NEW_SESSION_TIME_MATCH[session];
    if (targetSlot) {
      const bkhCandidate: BkhlotteryCandidate = {
        code: 'kh',
        slot: targetSlot,
        label: `Khmer New · ${targetSlot} (bkhlottery.cc)`,
      };
      try {
        const bkhUrl = `https://bkhlottery.cc/app-result/api/fetch_live_result.php?code=kh&slot=${encodeURIComponent(targetSlot)}&date=${encodeURIComponent(date)}`;
        const body = await fallbackFetcher(bkhUrl);
        const hit = parseBkhlotteryJson(body, date, session, bkhCandidate, fetchedAt);
        if (hit) {
          khSourcesTried.push({ provider: 'bkhlottery.cc (kh)', outcome: `parsed ${hit.parsedCount} values` });
          const isComplete = isSessionRecordComplete(hit.record, date, session, hit.loCount);
          const payload: OfficialResultsApiResponse = {
            status: 'LIVE',
            drawDate: date,
            session,
            fetchedAt,
            sourceLabel: hit.record.sourceLabel ?? cfg.sourceName,
            provider: bkhCandidate.label,
            cached: false,
            parsedCount: hit.parsedCount,
            complete: isComplete,
            record: hit.record,
            sourcesTried: khSourcesTried,
          };
          const ttl = isComplete ? FINAL_CACHE_TTL_MS : LIVE_CACHE_TTL_MS;
          setCacheEntry(key, { expiresAt: now.getTime() + ttl, payload });
          return payload;
        }
        khSourcesTried.push({ provider: 'bkhlottery.cc (kh)', outcome: 'no result yet' });
      } catch (err) {
        khSourcesTried.push({
          provider: 'bkhlottery.cc (kh)',
          outcome: err instanceof Error ? err.message : 'fetch failed',
        });
      }
    }

    const waitingPayload: OfficialResultsApiResponse = {
      status: 'UNAVAILABLE',
      drawDate: date,
      session,
      fetchedAt,
      sourceLabel: cfg.sourceName,
      provider: 'Khmer New Official (khmerlottery.cc / bkhlottery.cc)',
      cached: false,
      warning: `No published Khmer New draw yet for ${cfg.windowTimeLabel} on ${date}. Enter numbers manually or tap Sample.`,
      sourcesTried: khSourcesTried,
    };
    setCacheEntry(key, { expiresAt: now.getTime() + NEGATIVE_CACHE_TTL_MS, payload: waitingPayload });
    return waitingPayload;
  }

  // 2. Regional Extra VN Sessions (Thinhnam 10:30/2:30, VN 11:30/1:14, Phía Đông 7:15/8:30)
  // Fetched live from bkhlottery.cc (TC Thinhnam primary, MN fallback) with full A-Z + Lo1-Lo15!
  if (session !== 'PM_1630' && session !== 'EV_1830') {
    const cfg = SESSION_CONFIGS[session];
    const candidates = BKHLOTTERY_VN_CANDIDATES[session] ?? [];
    const extraSourcesTried: Array<{ provider: string; outcome: string }> = [];

    for (const cand of candidates) {
      const bkhUrl = `https://bkhlottery.cc/app-result/api/fetch_live_result.php?code=${encodeURIComponent(cand.code)}&slot=${encodeURIComponent(cand.slot)}&date=${encodeURIComponent(date)}`;
      try {
        const body = await fallbackFetcher(bkhUrl);
        const hit = parseBkhlotteryJson(body, date, session, cand, fetchedAt);
        if (hit) {
          extraSourcesTried.push({ provider: cand.label, outcome: `parsed ${hit.parsedCount} values` });
          const isComplete = isSessionRecordComplete(hit.record, date, session, hit.loCount);
          const expectedLo = isEveningTemplateSession(session) ? 19 : isSession12Lo(session) ? 12 : 15;
          const expectedPostsCount = isEveningTemplateSession(session) ? 13 : getSessionPosts(session).length * 2;
          const payload: OfficialResultsApiResponse = {
            status: 'LIVE',
            drawDate: date,
            session,
            fetchedAt,
            sourceLabel: cand.label,
            provider: cand.label,
            cached: false,
            regionLabel: cfg.sourceName,
            parsedCount: hit.parsedCount,
            totalSlots: expectedPostsCount + expectedLo,
            stationCount: 1,
            expectedStationCount: 1,
            complete: isComplete,
            record: hit.record,
            sourcesTried: extraSourcesTried,
          };
          const ttl = isComplete ? FINAL_CACHE_TTL_MS : LIVE_CACHE_TTL_MS;
          setCacheEntry(key, { expiresAt: now.getTime() + ttl, payload });
          return payload;
        }
        extraSourcesTried.push({ provider: cand.label, outcome: 'no draw yet for slot/date' });
      } catch (err) {
        extraSourcesTried.push({
          provider: cand.label,
          outcome: err instanceof Error ? err.message : 'fetch failed',
        });
      }
    }

    const waitingExtra: OfficialResultsApiResponse = {
      status: 'UNAVAILABLE',
      drawDate: date,
      session,
      fetchedAt,
      sourceLabel: cfg.sourceName,
      provider: 'bkhlottery.cc (Thinhnam / MN)',
      cached: false,
      warning: `មិនទាន់មានលទ្ធផល ${cfg.sourceName} សម្រាប់ថ្ងៃ ${date} ទេ។ សូមរង់ចាំម៉ោងចេញឆ្នោត ឬបញ្ចូលលេខដោយដៃ។`,
      sourcesTried: extraSourcesTried,
    };
    setCacheEntry(key, { expiresAt: now.getTime() + NEGATIVE_CACHE_TTL_MS, payload: waitingExtra });
    return waitingExtra;
  }
  const sourcesTried: Array<{ provider: string; outcome: string }> = [];
  let best: CandidateHit | null = null;

  const pickBetter = (current: CandidateHit | null, hit: CandidateHit | null): CandidateHit | null => {
    if (!hit) return current;
    if (!current || hit.filled > current.filled) {
      return hit;
    }
    return current;
  };

  // Tier 1: Ultra-fast live JSON endpoints (~80-150ms, one-by-one real-time updates) raced in parallel.
  const liveSources = RESULT_SOURCES.filter((s) => s.tier === 'live');
  const liveHits = await Promise.all(
    liveSources.map((src) => querySource(src, date, session, liveFetcher, sourcesTried))
  );
  for (const hit of liveHits) {
    best = pickBetter(best, hit);
  }

  // If Tier 1 already has a complete draw, OR we are inside the live draw window and Tier 1 has live
  // partial numbers streaming in, return immediately without waiting for slower full-page HTML/RSS!
  const live = isLiveDrawWindow(date, session, now);
  const tier1Sufficient =
    best !== null && (isResultComplete(best.result, date, session) || live);

  // Tier 2: Parallel HTML5 tables + RSS fallback (historical dates, 4-province Saturday archive, or backup).
  if (!tier1Sufficient) {
    const fallbackSources = RESULT_SOURCES.filter((s) => s.tier === 'fallback');
    const fallbackHits = await Promise.all(
      fallbackSources.map((src) => querySource(src, date, session, fallbackFetcher, sourcesTried))
    );
    for (const hit of fallbackHits) {
      best = pickBetter(best, hit);
    }
  }

  // Tier 3: bkhlottery.cc MinhNgoc fallback when .vn domains are blocked or unavailable
  if (!best) {
    const mcCandidates = BKHLOTTERY_VN_CANDIDATES[session] ?? [];
    for (const cand of mcCandidates) {
      const bkhUrl = `https://bkhlottery.cc/app-result/api/fetch_live_result.php?code=${encodeURIComponent(cand.code)}&slot=${encodeURIComponent(cand.slot)}&date=${encodeURIComponent(date)}`;
      try {
        const body = await fallbackFetcher(bkhUrl);
        const hit = parseBkhlotteryJson(body, date, session, cand, fetchedAt);
        if (hit) {
          sourcesTried.push({ provider: cand.label, outcome: `parsed ${hit.parsedCount} values (fallback)` });
          const isComplete = isSessionRecordComplete(hit.record, date, session, hit.loCount);
          const payload: OfficialResultsApiResponse = {
            status: 'LIVE',
            drawDate: date,
            session,
            fetchedAt,
            sourceLabel: cand.label,
            provider: cand.label,
            cached: false,
            regionLabel: session === 'PM_1630' ? 'XSMN · 4:30 PM' : 'XSMB · 6:30 PM',
            parsedCount: hit.parsedCount,
            totalSlots: session === 'PM_1630' ? 37 : 32,
            stationCount: 1,
            expectedStationCount: 1,
            complete: isComplete,
            record: hit.record,
            sourcesTried,
          };
          const ttl = isComplete ? FINAL_CACHE_TTL_MS : LIVE_CACHE_TTL_MS;
          setCacheEntry(key, { expiresAt: now.getTime() + ttl, payload });
          return payload;
        }
        sourcesTried.push({ provider: cand.label, outcome: 'no draw yet' });
      } catch (err) {
        sourcesTried.push({
          provider: cand.label,
          outcome: err instanceof Error ? err.message : 'fetch failed',
        });
      }
    }
  }

  if (!best) {
    const payload: OfficialResultsApiResponse = {
      status: 'UNAVAILABLE',
      drawDate: date,
      session,
      fetchedAt,
      sourceLabel: session === 'PM_1630' ? 'XSMN · 4:30 PM' : 'XSMB · 6:30 PM',
      provider: RESULT_SOURCES.map((s) => s.label).join(' / '),
      cached: false,
      warning: live
        ? 'The draw is on air — waiting for the first balls. Auto-refreshing every 4s.'
        : `No official ${session === 'PM_1630' ? '4:30 PM' : '6:30 PM'} results found for ${date} yet. Enter numbers manually or enable Live Watch.`,
      sourcesTried,
    };
    setCacheEntry(key, { expiresAt: now.getTime() + NEGATIVE_CACHE_TTL_MS, payload });
    return payload;
  }

  const chosen: CandidateHit = best;
  const complete = isResultComplete(chosen.result, date, session);
  const totalSlots =
    getCycleTierSchema(session).reduce((sum, t) => sum + t.count, 0) *
    getExpectedStationCount(date, session);

  const payload: OfficialResultsApiResponse = {
    status: 'LIVE',
    drawDate: date,
    session,
    fetchedAt,
    sourceLabel: `${chosen.provider} · ${chosen.result.regionLabel}`,
    provider: chosen.provider,
    cached: false,
    regionLabel: chosen.result.regionLabel,
    parsedCount: chosen.filled,
    totalSlots,
    stationCount: chosen.result.stationCount,
    expectedStationCount: chosen.result.expectedStationCount,
    complete,
    ...(complete
      ? {}
      : { warning: `Live draw in progress: ${chosen.filled}/${totalSlots} numbers revealed so far.` }),
    record: chosen.result.record,
    sourcesTried,
  };
  const ttl = complete ? FINAL_CACHE_TTL_MS : live ? LIVE_CACHE_TTL_MS : IDLE_CACHE_TTL_MS;
  setCacheEntry(key, { expiresAt: now.getTime() + ttl, payload });
  return payload;
}
