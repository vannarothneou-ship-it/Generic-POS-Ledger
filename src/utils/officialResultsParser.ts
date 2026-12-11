import { PM_STATION_REGIONS } from '../types/pos.ts';
import type {
  BatchTierKey,
  OfficialSourceMeta,
  RegionCycleColumn,
  RegionId,
  SessionId,
  WindowReferenceRecord,
} from '../types/pos.ts';
import {
  createEmptyRegions,
  derivePostsFromRegions,
  getCycleTierSchema,
  getWindowKey,
} from './settlementEngine.ts';

export interface OfficialFeedParseResult {
  record: WindowReferenceRecord;
  parsedCount: number;
  totalSlots: number;
  warnings: string[];
  regionLabel: string;
  /** Stations that contributed at least one number (PM only; EV is always 0 or 1). */
  stationCount: number;
  /** Stations the official weekday schedule says are drawing (PM) or 1 (EV). */
  expectedStationCount: number;
}

export interface OfficialResultsApiResponse {
  status: 'LIVE' | 'CACHED' | 'UNAVAILABLE';
  drawDate: string;
  session: SessionId;
  fetchedAt: string;
  sourceLabel: string;
  provider: string;
  cached: boolean;
  regionLabel?: string;
  parsedCount?: number;
  totalSlots?: number;
  stationCount?: number;
  expectedStationCount?: number;
  /** True when every expected station has every prize slot filled. */
  complete?: boolean;
  warning?: string;
  record?: WindowReferenceRecord;
  /** Per-source outcome, newest attempt last. Helps diagnose a failing deployment. */
  sourcesTried?: Array<{ provider: string; outcome: string }>;
  /** Server-side Telegram auto-post state when a live complete draw is detected. */
  telegramAutoStatus?: 'observing' | 'posted' | 'already_posted' | 'outside_window' | 'disabled' | 'failed';
}

/**
 * Formats YYYY-MM-DD into Vietnam RSS date & link tokens:
 * - "DD/MM/YYYY" / "DD-MM-YYYY" / "D-M-YYYY" / "DD/MM" / "DD-MM"
 */
export function formatVnDateVariants(isoDate: string): string[] {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return [];
  const [, yyyy, mm, dd] = m;
  const dNum = String(Number(dd));
  const mNum = String(Number(mm));
  return Array.from(
    new Set([
      `${dd}/${mm}/${yyyy}`,
      `${dd}-${mm}-${yyyy}`,
      `${dNum}-${mNum}-${yyyy}`,
      `${dNum}/${mNum}/${yyyy}`,
      `${dd}/${mm}`,
      `${dd}-${mm}`,
    ])
  );
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractRssItems(
  xml: string
): Array<{ title: string; link: string; description: string }> {
  const items: Array<{ title: string; link: string; description: string }> = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i);
    items.push({
      title: decodeHtmlEntities(titleMatch?.[1] ?? ''),
      link: decodeHtmlEntities(linkMatch?.[1] ?? ''),
      description: decodeHtmlEntities(descMatch?.[1] ?? ''),
    });
  }
  return items;
}

function normalizeTokenDigits(raw: string, expectedDigits: number): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length > expectedDigits) return digits.slice(-expectedDigits);
  return digits.padStart(expectedDigits, '0');
}

function assignTierDigits(
  col: RegionCycleColumn,
  tierKey: BatchTierKey,
  tokens: string[],
  expectedDigits: number,
  expectedCount: number
): number {
  const arr = Array.from({ length: expectedCount }, (_, idx) => {
    const tok = tokens[idx];
    return tok ? normalizeTokenDigits(tok, expectedDigits) : '';
  });
  col.tiers[tierKey] = arr;
  return arr.filter(Boolean).length;
}

function normalizeProvinceSlug(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Official XSMN weekday draw order (Sunday=0 .. Saturday=6).
 * S1 is always index 0 (Main station on Cambodia 4:30 PM slip).
 */
const XSMN_WEEKDAY_SCHEDULES: Record<number, string[][]> = {
  0: [['tien giang'], ['kien giang'], ['da lat', 'lam dong']],
  1: [['ho chi minh', 'tp hcm', 'tphcm'], ['dong thap'], ['ca mau']],
  2: [['ben tre'], ['vung tau', 'ba ria vung tau'], ['bac lieu']],
  3: [['dong nai'], ['can tho'], ['soc trang']],
  4: [['tay ninh'], ['an giang'], ['binh thuan']],
  5: [['vinh long'], ['binh duong'], ['tra vinh']],
  6: [['ho chi minh', 'tp hcm', 'tphcm'], ['long an'], ['binh phuoc'], ['hau giang']],
};

export function getExpectedStationCount(drawDate: string, session: SessionId): number {
  if (session !== 'PM_1630') return 1;
  const timestamp = Date.parse(`${drawDate}T12:00:00Z`);
  if (!Number.isFinite(timestamp)) return 3;
  return XSMN_WEEKDAY_SCHEDULES[new Date(timestamp).getUTCDay()]?.length ?? 3;
}

function getXsmnScheduleRank(provinceName: string, drawDate: string): number {
  const timestamp = Date.parse(`${drawDate}T12:00:00Z`);
  if (!Number.isFinite(timestamp)) return 999;
  const dow = new Date(timestamp).getUTCDay();
  const orderList = XSMN_WEEKDAY_SCHEDULES[dow] ?? [];
  const slug = normalizeProvinceSlug(provinceName);
  const idx = orderList.findIndex((aliases) =>
    aliases.some((alias) => slug.includes(alias) || alias.includes(slug))
  );
  return idx >= 0 ? idx : 999;
}

function parseSingleStationMarkers(
  rawText: string,
  col: RegionCycleColumn,
  session: SessionId
): number {
  const schema = getCycleTierSchema(session);
  const specByKey = new Map(schema.map((s) => [s.key, s]));

  // Normalize tier labels, then split glued digit-to-tier markers (e.g. "0678711: 479542: ... 7928: 14")
  const normalized = decodeHtmlEntities(rawText)
    .replace(/Giải\s*đặc\s*biệt/gi, 'ĐB')
    .replace(/Đặc\s*biệt/gi, 'ĐB')
    .replace(/G\.?\s*ĐB/gi, 'ĐB')
    .replace(/G\.?\s*DB/gi, 'ĐB')
    .replace(/\bDB\b/gi, 'ĐB')
    .replace(/Giải\s*([1-8])/gi, 'G$1')
    .replace(/\bG\.?\s*([1-8])\b/gi, 'G$1')
    .replace(/(\d)(ĐB|G[1-8]|[1-8])(\s*:(?:\s|$))/gi, '$1\n$2$3');

  const markerRegex = /(?:^|[\s;|])(ĐB|G[1-8]|[1-8])\s*:/gi;
  const markers: Array<{ key: BatchTierKey; contentStart: number; markerStart: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = markerRegex.exec(normalized)) !== null) {
    const label = m[1].toUpperCase();
    let tierKey: BatchTierKey | null = null;
    if (label === 'ĐB') {
      tierKey = 'primary';
    } else {
      const n = Number(label.replace('G', ''));
      if (n === 8 && session !== 'PM_1630') {
        tierKey = null;
      } else if (n >= 1 && n <= 8) {
        tierKey = `tier${n}` as BatchTierKey;
      }
    }
    if (tierKey) {
      markers.push({
        key: tierKey,
        markerStart: m.index,
        contentStart: m.index + m[0].length,
      });
    }
  }

  let parsedCount = 0;
  for (let i = 0; i < markers.length; i++) {
    const cur = markers[i];
    const nextStart = i + 1 < markers.length ? markers[i + 1].markerStart : normalized.length;
    const segment = normalized.slice(cur.contentStart, nextStart);
    const spec = specByKey.get(cur.key);
    if (!spec) continue;
    const tokens = segment.match(/\d{2,6}/g) ?? [];
    if (tokens.length > 0) {
      parsedCount += assignTierDigits(col, cur.key, tokens, spec.digits, spec.count);
    }
  }
  return parsedCount;
}

/**
 * Parses official XSMN (4:30 PM Southern) or XSMB (6:30 PM Northern) RSS/text snippets
 * into a canonical WindowReferenceRecord keyed strictly by (date, session).
 * For PM_1630 multi-province blocks "[Bình Phước] ... [Hồ Chí Minh] ... [Hậu Giang] ... [Long An]",
 * sorts provinces according to the official weekday draw schedule and maps them to S1..S4.
 */
export function parseOfficialResultText(
  rawText: string,
  drawDate: string,
  session: SessionId,
  options: {
    provider?: string;
    regionLabel?: string;
    feedStatus?: OfficialSourceMeta['feedStatus'];
    cached?: boolean;
    fetchedAt?: string;
  } = {}
): OfficialFeedParseResult {
  const schema = getCycleTierSchema(session);
  const totalSlots = schema.reduce((s, t) => s + t.count, 0);
  const regions = createEmptyRegions(session);
  const s1 = regions.S1!;
  let regionLabel =
    options.regionLabel ??
    (session === 'PM_1630' ? 'XSMN (4:30 PM Official)' : 'XSMB (6:30 PM Official)');
  s1.name = regionLabel;

  const warnings: string[] = [];
  let parsedCount = 0;
  let stationCount = 0;

  if (session === 'PM_1630') {
    const decoded = decodeHtmlEntities(rawText);
    const stationRegex = /\[([^\]]+)\]\s*([\s\S]*?)(?=\[[^\]]+\]|$)/g;
    const rawBlocks: Array<{ province: string; body: string; originalIdx: number }> = [];
    let sm: RegExpExecArray | null;
    while ((sm = stationRegex.exec(decoded)) !== null) {
      rawBlocks.push({
        province: sm[1].trim(),
        body: sm[2].trim(),
        originalIdx: rawBlocks.length,
      });
    }

    if (rawBlocks.length > 0) {
      const sortedBlocks = [...rawBlocks].sort((a, b) => {
        const ra = getXsmnScheduleRank(a.province, drawDate);
        const rb = getXsmnScheduleRank(b.province, drawDate);
        if (ra !== rb) return ra - rb;
        return a.originalIdx - b.originalIdx;
      });

      const usedRegions = new Set<RegionId>();
      sortedBlocks.slice(0, PM_STATION_REGIONS.length).forEach((blk, idx) => {
        const rid = PM_STATION_REGIONS[idx];
        usedRegions.add(rid);
        const col = regions[rid];
        if (!col) return;
        col.name = blk.province;
        const count = parseSingleStationMarkers(blk.body, col, session);
        if (count > 0) stationCount += 1;
        if (rid === 'S1') {
          parsedCount = count;
          if (!options.regionLabel || options.regionLabel.startsWith('XSMN ·')) {
            regionLabel = `XSMN · ${blk.province}`;
          }
        }
      });

      // Prune unused station columns (e.g. S4 on 3-station weekdays Mon-Fri/Sun)
      for (const rid of PM_STATION_REGIONS) {
        if (!usedRegions.has(rid)) {
          delete regions[rid];
        }
      }
    } else {
      parsedCount = parseSingleStationMarkers(rawText, s1, session);
      if (parsedCount > 0) stationCount = 1;
    }
  } else {
    parsedCount = parseSingleStationMarkers(rawText, s1, session);
    if (parsedCount > 0) stationCount = 1;
  }

  if (parsedCount === 0) {
    warnings.push(
      `No official ${session === 'PM_1630' ? 'XSMN (4:30 PM)' : 'XSMB (6:30 PM)'} prize numbers detected for ${drawDate}.`
    );
  } else if (parsedCount < totalSlots) {
    warnings.push(`Parsed ${parsedCount}/${totalSlots} official draw slots.`);
  }

  const fetchedAt = options.fetchedAt ?? new Date().toISOString();
  const provider = options.provider ?? 'Official Feed';
  const activeMainRegionId: RegionId = 'S1';
  const posts = derivePostsFromRegions(regions, session, {}, activeMainRegionId);

  const record: WindowReferenceRecord = {
    key: getWindowKey(drawDate, session),
    date: drawDate,
    session,
    posts,
    regions,
    postOverrides: {},
    activeMainRegionId,
    status: parsedCount > 0 ? 'DRAFT' : 'UNENTERED',
    sourceLabel: `${provider} · ${regionLabel}`,
    fetchedAt,
    officialSourceMeta: {
      provider,
      feedStatus: options.feedStatus ?? (parsedCount > 0 ? 'LIVE' : 'UNAVAILABLE'),
      cached: Boolean(options.cached),
      regionLabel,
      ...(warnings.length > 0 ? { warning: warnings[0] } : {}),
    },
  };

  return {
    record,
    parsedCount,
    totalSlots,
    warnings,
    regionLabel,
    stationCount,
    expectedStationCount: getExpectedStationCount(drawDate, session),
  };
}

/**
 * Parses an official XSMN/XSMB RSS XML document, selecting the item matching `drawDate`.
 * Matches date strings in <title>, <link> (e.g. ngay-5-12-2026), or <description>.
 */
export function parseOfficialRssFeed(
  xml: string,
  drawDate: string,
  session: SessionId,
  provider: string
): OfficialFeedParseResult | null {
  const items = extractRssItems(xml);
  if (items.length === 0) return null;

  const dateVariants = formatVnDateVariants(drawDate);
  const matchingItems = items.filter((item) => {
    const haystack = `${item.title} ${item.link} ${item.description}`;
    return dateVariants.some((variant) => haystack.includes(variant));
  });

  if (matchingItems.length === 0) {
    return null;
  }

  let regionLabel = session === 'PM_1630' ? 'XSMN · S1' : 'XSMB · S1';

  if (session === 'EV_1830') {
    const titleStation = matchingItems[0].title.replace(/kết quả xổ số miền bắc/i, '').trim();
    if (titleStation) {
      regionLabel = `XSMB · ${titleStation}`;
    }
    return parseOfficialResultText(matchingItems[0].description, drawDate, session, {
      provider,
      regionLabel,
      feedStatus: 'LIVE',
      cached: false,
    });
  }

  // 4:30 PM: some feeds publish ONE item per station instead of one combined item.
  // Using only the first matching item silently drops S2/S3/S4, which is why the
  // F, I and N posts came back empty. Merge every matching item into one
  // "[Province] ..." document so each station keeps its own column.
  const merged = matchingItems
    .map((item) => {
      if (/\[[^\]]+\]/.test(item.description)) return item.description;
      const station = item.title
        .replace(/^.*?(?:xổ số|xo so|xsmn|kqxsmn)\s*(?:miền nam|mien nam)?\s*/i, '')
        .replace(new RegExp(dateVariants.map((v) => v.replace(/[/-]/g, '\\$&')).join('|'), 'g'), '')
        .replace(/[-–:|]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return station ? `[${station}] ${item.description}` : item.description;
    })
    .join(' ');

  return parseOfficialResultText(merged, drawDate, session, {
    provider,
    regionLabel,
    feedStatus: 'LIVE',
    cached: false,
  });
}

function mapPrizeLabelToTier(rawLabel: string, session: SessionId): BatchTierKey | null {
  const cleaned = rawLabel
    .normalize('NFC')
    .replace(/giải/gi, '')
    .replace(/\./g, '')
    .trim()
    .toUpperCase();
  if (
    cleaned === 'ĐB' ||
    cleaned === 'DB' ||
    cleaned === 'DB6' ||
    cleaned === 'ĐB6' ||
    cleaned === 'GĐB' ||
    cleaned === 'GDB' ||
    cleaned.startsWith('ĐẶC') ||
    cleaned.startsWith('DAC')
  ) {
    return 'primary';
  }
  const numMatch = cleaned.match(/^G?([1-8])$/);
  let n: number | null = numMatch ? Number(numMatch[1]) : null;
  if (n === null) {
    const wordAscii = cleaned
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/Đ/g, 'D');
    const vnWordMap: Record<string, number> = {
      NHAT: 1,
      NHI: 2,
      BA: 3,
      TU: 4,
      BON: 4,
      NAM: 5,
      SAU: 6,
      BAY: 7,
      TAM: 8,
    };
    n = vnWordMap[wordAscii] ?? null;
  }
  if (n === null) return null;
  if (n === 8 && session !== 'PM_1630') return null;
  return `tier${n}` as BatchTierKey;
}

interface LotteryLivePrizeItem {
  Prize?: string;
  Range?: string;
}

interface LotteryLiveStationItem {
  CrDateTime?: string;
  LotteryName?: string;
  LotteryCode?: string;
  Status?: string | number;
  LotPrizes?: LotteryLivePrizeItem[];
}

/**
 * Parses the lightweight real-time JSON payload served by Vietnamese live draw endpoints
 * (live.xoso.com.vn/lotteryLive/{1|2} and live.xosodaiphat.com/lotteryLive/{1|2}).
 * Updates prize-by-prize during active broadcasts so numbers appear one by one.
 */
export function parseOfficialLiveJson(
  body: string,
  drawDate: string,
  session: SessionId,
  provider: string
): OfficialFeedParseResult | null {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(body);
  } catch {
    return null;
  }
  if (!Array.isArray(parsedJson) || parsedJson.length === 0) return null;

  const dateVariants = formatVnDateVariants(drawDate);
  const matching = (parsedJson as LotteryLiveStationItem[]).filter((item) => {
    const dt = String(item?.CrDateTime ?? '');
    return dt.length > 0 && dateVariants.some((variant) => dt.includes(variant));
  });
  if (matching.length === 0) return null;

  const schema = getCycleTierSchema(session);
  const specByKey = new Map(schema.map((spec) => [spec.key, spec]));
  const totalSlotsPerStation = schema.reduce((sum, t) => sum + t.count, 0);
  const regions = createEmptyRegions(session);
  const warnings: string[] = [];
  let stationCount = 0;
  let regionLabel = session === 'PM_1630' ? 'XSMN · S1' : 'XSMB · S1';

  const extractRangeTokens = (range: string, expectedDigits: number): string[] => {
    // Live feeds separate prize slots with "-" and use "...", "x", "?" or empty for undrawn slots.
    const parts = range.split(/[-–|]+/);
    if (parts.length > 1) {
      return parts.map((p) => {
        const digits = p.replace(/\D/g, '');
        return digits.length >= Math.min(2, expectedDigits) ? digits : '';
      });
    }
    return range.match(/\d{2,6}/g) ?? [];
  };

  if (session === 'PM_1630') {
    const sorted = [...matching].sort((a, b) => {
      const ra = getXsmnScheduleRank(String(a.LotteryName ?? ''), drawDate);
      const rb = getXsmnScheduleRank(String(b.LotteryName ?? ''), drawDate);
      return ra - rb;
    });

    const used = new Set<RegionId>();
    sorted.slice(0, PM_STATION_REGIONS.length).forEach((item, idx) => {
      const rid = PM_STATION_REGIONS[idx];
      const col = regions[rid];
      if (!col) return;
      used.add(rid);
      const name = String(item.LotteryName ?? '').trim();
      if (name) col.name = name;
      let count = 0;
      for (const prize of item.LotPrizes ?? []) {
        const tier = mapPrizeLabelToTier(String(prize?.Prize ?? ''), session);
        if (!tier) continue;
        const spec = specByKey.get(tier);
        if (!spec) continue;
        const tokens = extractRangeTokens(String(prize?.Range ?? ''), spec.digits);
        if (tokens.some(Boolean)) {
          count += assignTierDigits(col, tier, tokens, spec.digits, spec.count);
        }
      }
      if (count > 0) stationCount += 1;
      if (rid === 'S1' && col.name) {
        regionLabel = `XSMN · ${col.name}`;
      }
    });

    for (const rid of PM_STATION_REGIONS) {
      if (!used.has(rid)) delete regions[rid];
    }
  } else {
    const item = matching[0];
    const s1 = regions.S1!;
    const name = String(item.LotteryName ?? '').trim();
    regionLabel = name ? `XSMB · ${name}` : 'XSMB · S1';
    s1.name = regionLabel;
    let count = 0;
    for (const prize of item.LotPrizes ?? []) {
      const tier = mapPrizeLabelToTier(String(prize?.Prize ?? ''), session);
      if (!tier) continue;
      const spec = specByKey.get(tier);
      if (!spec) continue;
      const tokens = extractRangeTokens(String(prize?.Range ?? ''), spec.digits);
      if (tokens.some(Boolean)) {
        count += assignTierDigits(s1, tier, tokens, spec.digits, spec.count);
      }
    }
    if (count > 0) stationCount = 1;
  }

  const parsedCount = Object.values(regions).reduce(
    (sum, col) =>
      sum +
      Object.values(col?.tiers ?? {}).reduce(
        (n, arr) => n + (arr ?? []).filter((v) => v && v.trim() !== '').length,
        0
      ),
    0
  );
  if (parsedCount === 0) return null;

  const expected = getExpectedStationCount(drawDate, session);
  const expectedSlots = totalSlotsPerStation * (session === 'PM_1630' ? expected : 1);
  if (parsedCount < expectedSlots) {
    warnings.push(`Live draw in progress: ${parsedCount}/${expectedSlots} numbers revealed.`);
  }

  const activeMainRegionId: RegionId = 'S1';
  const record: WindowReferenceRecord = {
    key: getWindowKey(drawDate, session),
    date: drawDate,
    session,
    posts: derivePostsFromRegions(regions, session, {}, activeMainRegionId),
    regions,
    postOverrides: {},
    activeMainRegionId,
    status: 'DRAFT',
    sourceLabel: `${provider} · ${regionLabel}`,
    fetchedAt: new Date().toISOString(),
    officialSourceMeta: {
      provider,
      feedStatus: 'LIVE',
      cached: false,
      regionLabel,
      ...(warnings.length > 0 ? { warning: warnings[0] } : {}),
    },
  };

  return {
    record,
    parsedCount,
    totalSlots: expectedSlots,
    warnings,
    regionLabel,
    stationCount,
    expectedStationCount: expected,
  };
}

function stripTagsInline(fragment: string): string {
  return fragment
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&raquo;/gi, '»')
    .replace(/[ \t\u00a0]+/g, ' ')
    .trim();
}

/**
 * Extracts table rows as arrays of cell text strings, handling both standard XHTML
 * and minified HTML5 pages (xosodaiphat.com, xoso.com.vn) that omit optional
 * closing `</tr>`, `</td>`, and `</th>` tags and nest `<h3>` inside `<th>`.
 */
function extractHtmlTableRows(tableHtml: string): string[][] {
  const rowChunks = tableHtml.split(/<tr\b[^>]*>/i).slice(1);
  const rows: string[][] = [];
  for (const chunk of rowChunks) {
    const cleanRow = chunk.replace(/<\/tr>[\s\S]*$/i, '');
    const cellChunks = cleanRow.split(/<t[dh]\b[^>]*>/i).slice(1);
    if (cellChunks.length === 0) continue;
    const cells = cellChunks.map((cell) => stripTagsInline(cell.replace(/<\/t[dh]>[\s\S]*$/i, '')));
    if (cells.some(Boolean)) {
      rows.push(cells);
    }
  }
  return rows;
}

/**
 * Generic fallback parser for public result pages that render one prize table per
 * draw date (rows G.8..G.ĐB for XSMN, ĐB..G.7 for XSMB, one column per station).
 * Handles minified HTML5 without closing `</tr>`/`</td>`/`</th>` tags.
 */
export function parseOfficialHtmlTables(
  html: string,
  drawDate: string,
  session: SessionId,
  provider: string
): OfficialFeedParseResult | null {
  const m = drawDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const dateText = `${m[3]}/${m[2]}/${m[1]}`;

  // Clean scripts/styles once so date lookups never hit JS variables.
  const sanitized = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');

  const schema = getCycleTierSchema(session);
  const specByKey = new Map(schema.map((spec) => [spec.key, spec]));
  const totalSlots = schema.reduce((sum, t) => sum + t.count, 0);

  // Locate each occurrence of the target date (either in a heading before a <table>
  // OR inside the <table> itself, e.g. `<td>05/12/2026</td>`) and score candidate tables.
  let searchPos = 0;
  let matchedRows: Array<{ tier: BatchTierKey; cells: string[] }> = [];
  let matchedScore = 0;
  let provinceNames: string[] = [];
  const inspectedTables = new Set<number>();

  while (searchPos < sanitized.length) {
    const dateIdx = sanitized.indexOf(dateText, searchPos);
    if (dateIdx < 0) break;
    searchPos = dateIdx + dateText.length;

    let tableStartIdx = -1;
    let tableInnerHtml = '';

    // Case 1: dateText appears inside an enclosing <table>...</table>
    const beforeDate = sanitized.slice(0, dateIdx);
    const lastOpenTable = beforeDate.toLowerCase().lastIndexOf('<table');
    const lastCloseTable = beforeDate.toLowerCase().lastIndexOf('</table');
    if (lastOpenTable > lastCloseTable) {
      const enclosingMatch = sanitized.slice(lastOpenTable).match(/^<table\b[^>]*>([\s\S]*?)<\/table>/i);
      if (enclosingMatch) {
        tableStartIdx = lastOpenTable;
        tableInnerHtml = enclosingMatch[1];
      }
    }

    // Case 2: dateText appears in a heading/caption before the next <table>
    if (tableStartIdx < 0) {
      const afterDate = sanitized.slice(dateIdx);
      const tableMatch = afterDate.match(/<table\b[^>]*>([\s\S]*?)<\/table>/i);
      if (!tableMatch) continue;
      const between = stripTagsInline(afterDate.slice(0, tableMatch.index ?? 0));
      const otherDates = (between.match(/\b\d{2}\/\d{2}\/\d{4}\b/g) ?? []).filter((d) => d !== dateText);
      if (otherDates.length > 0) continue;
      tableStartIdx = dateIdx + (tableMatch.index ?? 0);
      tableInnerHtml = tableMatch[1];
    }

    if (inspectedTables.has(tableStartIdx)) continue;
    inspectedTables.add(tableStartIdx);

    const rawRows = extractHtmlTableRows(tableInnerHtml);
    if (rawRows.length === 0) continue;

    const candidateRows: Array<{ tier: BatchTierKey; cells: string[] }> = [];
    const seen = new Set<BatchTierKey>();
    let candidateProvinces: string[] = [];

    for (const cells of rawRows) {
      const first = cells[0] ?? '';
      if (
        candidateProvinces.length === 0 &&
        cells.length >= 2 &&
        (/^(?:giải|g|ngày|thứ\s*\S*|chủ\s*nhật)?$/i.test(first) || first === dateText)
      ) {
        const maybeProvinces = cells.slice(1).filter(Boolean);
        // Header row has province names (letters, not pure draw numbers or ticket codes like XSHCM-12A7)
        if (
          maybeProvinces.length >= 2 &&
          maybeProvinces.every((p) => /[a-zA-ZÀ-ỹ]/.test(p) && !/^XS[A-Z]{2,}/i.test(p))
        ) {
          candidateProvinces = maybeProvinces;
          continue;
        }
      }
      const tier = mapPrizeLabelToTier(first, session);
      if (!tier || seen.has(tier) || !specByKey.has(tier)) continue;
      seen.add(tier);
      candidateRows.push({ tier, cells: cells.slice(1) });
    }

    const candidateColCount = Math.max(
      ...candidateRows.map((r) => r.cells.filter((c) => /\d{2,6}/.test(c)).length),
      0
    );
    const candidateScore = candidateRows.length * 10 + candidateColCount;
    if (candidateScore > matchedScore) {
      matchedRows = candidateRows;
      matchedScore = candidateScore;
      provinceNames = candidateProvinces;
    }
  }

  if (matchedRows.length === 0) return null;

  const regions = createEmptyRegions(session);
  const warnings: string[] = [];
  let parsedCount = 0;
  let stationCount = 0;
  let regionLabel = session === 'PM_1630' ? 'XSMN · S1' : 'XSMB · S1';

  if (session === 'PM_1630') {
    const columnCount = Math.max(...matchedRows.map((r) => r.cells.length), provinceNames.length, 1);
    const order = Array.from({ length: Math.min(columnCount, PM_STATION_REGIONS.length) }, (_, i) => i);
    if (provinceNames.length >= order.length) {
      order.sort((a, b) => {
        const ra = getXsmnScheduleRank(provinceNames[a] ?? '', drawDate);
        const rb = getXsmnScheduleRank(provinceNames[b] ?? '', drawDate);
        return ra !== rb ? ra - rb : a - b;
      });
    }
    const used = new Set<RegionId>();
    order.forEach((colIdx, slot) => {
      const rid = PM_STATION_REGIONS[slot];
      const col = regions[rid];
      if (!col) return;
      used.add(rid);
      if (provinceNames[colIdx]) col.name = provinceNames[colIdx];
      let count = 0;
      for (const row of matchedRows) {
        const spec = specByKey.get(row.tier)!;
        const tokens = (row.cells[colIdx] ?? '').match(/\d{2,6}/g) ?? [];
        if (tokens.length > 0) count += assignTierDigits(col, row.tier, tokens, spec.digits, spec.count);
      }
      if (count > 0) stationCount += 1;
      if (rid === 'S1' && col.name) {
        regionLabel = `XSMN · ${col.name}`;
      }
    });
    for (const rid of PM_STATION_REGIONS) {
      if (!used.has(rid)) delete regions[rid];
    }
    parsedCount = order.reduce((sum, _c, slot) => {
      const col = regions[PM_STATION_REGIONS[slot]];
      if (!col) return sum;
      return (
        sum +
        Object.values(col.tiers).reduce(
          (n, arr) => n + (arr ?? []).filter((v) => v && v.trim() !== '').length,
          0
        )
      );
    }, 0);
  } else {
    const s1 = regions.S1!;
    for (const row of matchedRows) {
      const spec = specByKey.get(row.tier)!;
      const tokens = row.cells.join(' ').match(/\d{2,6}/g) ?? [];
      if (tokens.length > 0) parsedCount += assignTierDigits(s1, row.tier, tokens, spec.digits, spec.count);
    }
    if (parsedCount > 0) stationCount = 1;
    s1.name = regionLabel;
  }

  if (parsedCount === 0) return null;
  const expected = getExpectedStationCount(drawDate, session);
  const expectedSlots = totalSlots * (session === 'PM_1630' ? expected : 1);
  if (parsedCount < expectedSlots) {
    warnings.push(`Parsed ${parsedCount}/${expectedSlots} official draw slots.`);
  }

  const activeMainRegionId: RegionId = 'S1';
  const record: WindowReferenceRecord = {
    key: getWindowKey(drawDate, session),
    date: drawDate,
    session,
    posts: derivePostsFromRegions(regions, session, {}, activeMainRegionId),
    regions,
    postOverrides: {},
    activeMainRegionId,
    status: 'DRAFT',
    sourceLabel: `${provider} · ${regionLabel}`,
    fetchedAt: new Date().toISOString(),
    officialSourceMeta: {
      provider,
      feedStatus: 'LIVE',
      cached: false,
      regionLabel,
      ...(warnings.length > 0 ? { warning: warnings[0] } : {}),
    },
  };

  return {
    record,
    parsedCount,
    totalSlots: expectedSlots,
    warnings,
    regionLabel,
    stationCount,
    expectedStationCount: expected,
  };
}
