import type { SessionId } from '../src/types/pos.ts';
import {
  getExpectedStationCount,
  parseOfficialHtmlTables,
  parseOfficialLiveJson,
  parseOfficialRssFeed,
  type OfficialFeedParseResult,
  type OfficialResultsApiResponse,
} from '../src/utils/officialResultsParser.ts';
import { getCycleTierSchema } from '../src/utils/settlementEngine.ts';
import { isLiveDrawWindow } from '../src/utils/drawSchedule.ts';

const LIVE_JSON_TIMEOUT_MS = 3500;
const FALLBACK_TIMEOUT_MS = 4500;
const LIVE_CACHE_TTL_MS = 3 * 1000; // near real-time one-by-one reveal during broadcast
const FINAL_CACHE_TTL_MS = 10 * 60 * 1000; // complete result: stable
const IDLE_CACHE_TTL_MS = 60 * 1000; // partial result outside the broadcast window
const NEGATIVE_CACHE_TTL_MS = 4 * 1000;

export const ALLOWED_FEED_HOSTS = new Set([
  'live.xoso.com.vn',
  'live.xosodaiphat.com',
  'xoso.com.vn',
  'www.xoso.com.vn',
  'xosodaiphat.com',
  'www.xosodaiphat.com',
  'xskt.com.vn',
  'www.xskt.com.vn',
]);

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
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Generic-POS-Ledger/1.2)',
        Accept: 'application/json, application/rss+xml, application/xml, text/html;q=0.9, */*;q=0.8',
        'Accept-Language': 'vi,en;q=0.8',
      },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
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

interface CacheEntry {
  expiresAt: number;
  payload: OfficialResultsApiResponse;
}
const cache = new Map<string, CacheEntry>();

export function clearResultsCache(): void {
  cache.clear();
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
      // Partial result from this source: stop probing secondary URLs on same host.
      return bestLocal;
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
      return { ...hit.payload, cached: true };
    }
  }

  const liveFetcher: FetchText =
    opts.fetchText ?? ((url) => fetchTextWithTimeout(url, LIVE_JSON_TIMEOUT_MS));
  const fallbackFetcher: FetchText =
    opts.fetchText ?? ((url) => fetchTextWithTimeout(url, FALLBACK_TIMEOUT_MS));

  const fetchedAt = now.toISOString();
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
    cache.set(key, { expiresAt: now.getTime() + NEGATIVE_CACHE_TTL_MS, payload });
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
  cache.set(key, { expiresAt: now.getTime() + ttl, payload });
  return payload;
}
