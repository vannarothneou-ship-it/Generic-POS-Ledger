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

function htmlToLines(html: string): string[] {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(tr|h[1-6]|p|div|li|section|table|caption)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean);
}

const PRIZE_ROW = /^(?:G\.?\s*)?(ĐB|DB|Đặc\s*biệt|[1-8])\s*\|/i;

/**
 * Generic fallback parser for public result pages that render one prize table per
 * draw date (rows G.8..G.ĐB for XSMN, ĐB..G.7 for XSMB, one column per station).
 * It is deliberately structure-agnostic: it flattens the HTML to table rows and
 * reads rows by their prize label, so small markup changes do not break it.
 */
export function parseOfficialHtmlTables(
  html: string,
  drawDate: string,
  session: SessionId,
  provider: string
): OfficialFeedParseResult | null {
  const lines = htmlToLines(html);
  const m = drawDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const dateText = `${m[3]}/${m[2]}/${m[1]}`;
  const start = lines.findIndex((line) => line.includes(dateText) && !line.includes('|'));
  if (start < 0) return null;

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^loto\b/i.test(line) || (/\b\d{2}\/\d{2}\/\d{4}\b/.test(line) && !line.includes('|') && !line.includes(dateText))) {
      end = i;
      break;
    }
  }
  const section = lines.slice(start + 1, end);

  const schema = getCycleTierSchema(session);
  const specByKey = new Map(schema.map((spec) => [spec.key, spec]));
  const totalSlots = schema.reduce((sum, t) => sum + t.count, 0);

  const header = section.find((line) => /^giải\b/i.test(line) && line.includes('|'));
  const provinceNames = header
    ? header
        .split('|')
        .map((cell) => cell.trim())
        .filter(Boolean)
        .slice(1)
    : [];

  const rows: Array<{ tier: BatchTierKey; cells: string[] }> = [];
  const seen = new Set<BatchTierKey>();
  for (const line of section) {
    const rm = line.match(PRIZE_ROW);
    if (!rm) continue;
    const label = rm[1].toUpperCase();
    let tier: BatchTierKey | null = null;
    if (label === 'ĐB' || label === 'DB' || label.startsWith('ĐẶC')) tier = 'primary';
    else {
      const n = Number(label);
      if (n >= 1 && n <= 8 && !(n === 8 && session !== 'PM_1630')) tier = `tier${n}` as BatchTierKey;
    }
    if (!tier || seen.has(tier) || !specByKey.has(tier)) continue;
    seen.add(tier);
    const cells = line
      .split('|')
      .map((cell) => cell.trim())
      .slice(1)
      .filter((cell, idx, arr) => cell !== '' || idx < arr.length - 1);
    rows.push({ tier, cells });
  }
  if (rows.length === 0) return null;

  const regions = createEmptyRegions(session);
  const warnings: string[] = [];
  let parsedCount = 0;
  let stationCount = 0;
  let regionLabel = session === 'PM_1630' ? 'XSMN · S1' : 'XSMB · S1';

  if (session === 'PM_1630') {
    const columnCount = Math.max(...rows.map((r) => r.cells.length), provinceNames.length, 1);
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
      for (const row of rows) {
        const spec = specByKey.get(row.tier)!;
        const tokens = (row.cells[colIdx] ?? '').match(/\d{2,6}/g) ?? [];
        if (tokens.length > 0) count += assignTierDigits(col, row.tier, tokens, spec.digits, spec.count);
      }
      if (count > 0) stationCount += 1;
      if (rid === 'S1') {
        parsedCount = count;
        if (col.name) regionLabel = `XSMN · ${col.name}`;
      }
    });
    for (const rid of PM_STATION_REGIONS) {
      if (!used.has(rid)) delete regions[rid];
    }
    // parsedCount reports all stations' filled slots so partial live draws are visible.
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
    for (const row of rows) {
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
