import type { SessionId } from '../src/types/pos.ts';
import {
  getExpectedStationCount,
  parseOfficialHtmlTables,
  parseOfficialRssFeed,
  type OfficialFeedParseResult,
  type OfficialResultsApiResponse,
} from '../src/utils/officialResultsParser.ts';
import { getCycleTierSchema } from '../src/utils/settlementEngine.ts';
import { isLiveDrawWindow } from '../src/utils/drawSchedule.ts';

const FETCH_TIMEOUT_MS = 6000;
const LIVE_CACHE_TTL_MS = 15 * 1000; // during the broadcast: near real time
const FINAL_CACHE_TTL_MS = 10 * 60 * 1000; // complete result: stable
const IDLE_CACHE_TTL_MS = 2 * 60 * 1000; // partial result outside the broadcast window
const NEGATIVE_CACHE_TTL_MS = 20 * 1000;

export const ALLOWED_FEED_HOSTS = new Set([
  'xskt.com.vn',
  'www.xskt.com.vn',
  'xosodaiphat.com',
  'www.xosodaiphat.com',
]);

export type FetchText = (url: string) => Promise<string>;

interface ResultSource {
  provider: string;
  label: string;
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
    provider: 'XSKT Official RSS',
    label: 'xskt.com.vn',
    urls: (_date, session) => [
      session === 'PM_1630'
        ? 'https://xskt.com.vn/rss-feed/mien-nam-xsmn.rss'
        : 'https://xskt.com.vn/rss-feed/mien-bac-xsmb.rss',
    ],
    parse: parseOfficialRssFeed,
  },
  {
    provider: 'Xổ Số Đại Phát (live tables)',
    label: 'xosodaiphat.com',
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
];

async function defaultFetchText(urlString: string): Promise<string> {
  const url = new URL(urlString);
  if (url.protocol !== 'https:' || !ALLOWED_FEED_HOSTS.has(url.hostname)) {
    throw new Error('Blocked request to non-allowlisted results host.');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url.toString(), {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Generic-POS-Ledger/1.1)',
        Accept: 'application/rss+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8',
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

export async function getOfficialResults(opts: GetResultsOptions): Promise<OfficialResultsApiResponse> {
  const { date, session } = opts;
  const now = opts.now ?? new Date();
  const fetchText = opts.fetchText ?? defaultFetchText;
  const key = `${date}_${session}`;

  if (!opts.refresh) {
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now.getTime()) {
      return { ...hit.payload, cached: true };
    }
  }

  const fetchedAt = now.toISOString();
  const sourcesTried: Array<{ provider: string; outcome: string }> = [];
  let best: { result: OfficialFeedParseResult; provider: string; label: string } | null = null;

  outer: for (const source of RESULT_SOURCES) {
    for (const url of source.urls(date, session)) {
      try {
        const body = await fetchText(url);
        const parsed = source.parse(body, date, session, source.provider);
        if (!parsed || filledSlots(parsed) === 0) {
          sourcesTried.push({ provider: source.provider, outcome: `no ${date} data at ${new URL(url).pathname}` });
          continue;
        }
        const filled = filledSlots(parsed);
        sourcesTried.push({ provider: source.provider, outcome: `parsed ${filled} slots` });
        if (!best || filled > filledSlots(best.result)) {
          best = { result: parsed, provider: source.provider, label: source.label };
        }
        if (isResultComplete(parsed, date, session)) break outer;
        break; // partial from this source: try the next source for a fuller table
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
  }

  const live = isLiveDrawWindow(date, session, now);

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
        ? 'The draw is on air but no source has published numbers yet. Retrying automatically.'
        : `No official ${session === 'PM_1630' ? '4:30 PM' : '6:30 PM'} results found for ${date} yet. Enter numbers manually or use Paste S1.`,
      sourcesTried,
    };
    cache.set(key, { expiresAt: now.getTime() + NEGATIVE_CACHE_TTL_MS, payload });
    return payload;
  }

  const complete = isResultComplete(best.result, date, session);
  const payload: OfficialResultsApiResponse = {
    status: 'LIVE',
    drawDate: date,
    session,
    fetchedAt,
    sourceLabel: `${best.provider} · ${best.result.regionLabel}`,
    provider: best.provider,
    cached: false,
    regionLabel: best.result.regionLabel,
    parsedCount: filledSlots(best.result),
    totalSlots:
      getCycleTierSchema(session).reduce((sum, t) => sum + t.count, 0) *
      getExpectedStationCount(date, session),
    stationCount: best.result.stationCount,
    expectedStationCount: best.result.expectedStationCount,
    complete,
    ...(complete ? {} : { warning: `Draw in progress or partial: ${filledSlots(best.result)} numbers so far.` }),
    record: best.result.record,
    sourcesTried,
  };
  const ttl = complete ? FINAL_CACHE_TTL_MS : live ? LIVE_CACHE_TTL_MS : IDLE_CACHE_TTL_MS;
  cache.set(key, { expiresAt: now.getTime() + ttl, payload });
  return payload;
}
