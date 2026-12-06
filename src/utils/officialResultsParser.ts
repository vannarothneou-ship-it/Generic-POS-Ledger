import { PM_STATION_REGIONS } from '../types/pos.ts';
import type {
  BatchTierKey,
  OfficialSourceMeta,
  RegionCycleColumn,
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
  warning?: string;
  record?: WindowReferenceRecord;
}

/**
 * Formats YYYY-MM-DD into Vietnam RSS date tokens:
 * - "DD/MM/YYYY" / "DD-MM-YYYY" / "DD/MM"
 */
export function formatVnDateVariants(isoDate: string): string[] {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return [];
  const [, yyyy, mm, dd] = m;
  return [
    `${dd}/${mm}/${yyyy}`,
    `${dd}-${mm}-${yyyy}`,
    `${dd}/${mm}`,
    `${dd}-${mm}`,
  ];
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

function extractRssItems(xml: string): Array<{ title: string; description: string }> {
  const items: Array<{ title: string; description: string }> = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const descMatch = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i);
    items.push({
      title: decodeHtmlEntities(titleMatch?.[1] ?? ''),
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

function parseSingleStationMarkers(
  rawText: string,
  col: RegionCycleColumn,
  session: SessionId
): number {
  const schema = getCycleTierSchema(session);
  const specByKey = new Map(schema.map((s) => [s.key, s]));
  const normalized = decodeHtmlEntities(rawText)
    .replace(/Giải\s*đặc\s*biệt/gi, 'ĐB')
    .replace(/Đặc\s*biệt/gi, 'ĐB')
    .replace(/G\.?\s*ĐB/gi, 'ĐB')
    .replace(/G\.?\s*DB/gi, 'ĐB')
    .replace(/\bDB\b/gi, 'ĐB')
    .replace(/Giải\s*([1-8])/gi, 'G$1')
    .replace(/\bG\.?\s*([1-8])\b/gi, 'G$1');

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
 * For PM_1630 multi-province blocks "[TP. HCM] ... [Long An] ... [Bình Phước] ... [Hậu Giang]",
 * maps block 0->S1, block 1->F, block 2->I, block 3->N.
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

  if (session === 'PM_1630') {
    const decoded = decodeHtmlEntities(rawText);
    const stationRegex = /\[([^\]]+)\]\s*([\s\S]*?)(?=\[[^\]]+\]|$)/g;
    const blocks: Array<{ province: string; body: string }> = [];
    let sm: RegExpExecArray | null;
    while ((sm = stationRegex.exec(decoded)) !== null) {
      blocks.push({ province: sm[1].trim(), body: sm[2].trim() });
    }

    if (blocks.length > 0) {
      blocks.slice(0, PM_STATION_REGIONS.length).forEach((blk, idx) => {
        const rid = PM_STATION_REGIONS[idx];
        const col = regions[rid];
        if (!col) return;
        col.name =
          rid === 'S1'
            ? `XSMN · ${blk.province}`
            : `${rid} (S${idx + 1} · ${blk.province})`;
        const count = parseSingleStationMarkers(blk.body, col, session);
        if (rid === 'S1') {
          parsedCount = count;
          if (!options.regionLabel) {
            regionLabel = `XSMN · ${blk.province}`;
          }
        }
      });
    } else {
      parsedCount = parseSingleStationMarkers(rawText, s1, session);
    }
  } else {
    parsedCount = parseSingleStationMarkers(rawText, s1, session);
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
  const posts = derivePostsFromRegions(regions, session);

  const record: WindowReferenceRecord = {
    key: getWindowKey(drawDate, session),
    date: drawDate,
    session,
    posts,
    regions,
    postOverrides: {},
    finMappingMode: 'STATION_G8_G7',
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
  };
}

/**
 * Parses an official XSMN/XSMB RSS XML document, selecting the item matching `drawDate`
 * (or falling back to an explicitly matching date header). Returns null if no item matches the date.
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
  const matchingItem = items.find((item) => {
    const haystack = `${item.title} ${item.description}`;
    return dateVariants.some((variant) => haystack.includes(variant));
  });

  if (!matchingItem) {
    return null;
  }

  const targetBody = matchingItem.description;
  let regionLabel = session === 'PM_1630' ? 'XSMN · S1' : 'XSMB · S1';

  if (session === 'PM_1630') {
    const firstStation = targetBody.match(/\[([^\]]+)\]/);
    if (firstStation) {
      regionLabel = `XSMN · ${firstStation[1].trim()}`;
    }
  } else {
    const titleStation = matchingItem.title.replace(/kết quả xổ số miền bắc/i, '').trim();
    if (titleStation) {
      regionLabel = `XSMB · ${titleStation}`;
    }
  }

  return parseOfficialResultText(targetBody, drawDate, session, {
    provider,
    regionLabel,
    feedStatus: 'LIVE',
    cached: false,
  });
}
