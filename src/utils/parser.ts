import {
  ABCD_POSTS,
  ALL_POSTS,
  ALL_REGIONS,
  AllocationMode,
  OrderCurrency,
  OrderLine,
  ParsedLineResult,
  PostId,
  RegionId,
  SkuTier,
} from '../types/pos';
import { calculateDiscountKHR, calculateLineGrossKHR, convertToKHR, sumKHR } from './money';

export function getUniqueVariants(digits: string): string[] {
  const results = new Set<string>();
  const arr = digits.split('');

  function expand(current: string[], remaining: string[]) {
    if (remaining.length === 0) {
      results.add(current.join(''));
      return;
    }
    const used = new Set<string>();
    for (let i = 0; i < remaining.length; i++) {
      const ch = remaining[i];
      if (used.has(ch)) continue;
      used.add(ch);
      const nextRemaining = [...remaining.slice(0, i), ...remaining.slice(i + 1)];
      expand([...current, ch], nextRemaining);
    }
  }

  expand([], arr);
  return Array.from(results);
}

/**
 * Parses channel/post tokens such as "HO", "ហូ", "A", "B", "CD", "BCD", "ABCD",
 * "F", "HOFABCD", "ALL". Keeps HO (ហូ) and F distinct.
 */
export function parsePostTokens(rawToken: string): PostId[] | null {
  const cleaned = rawToken
    .trim()
    .replace(/[:=]/g, '')
    .replace(/ហូ/g, ' HO ')
    .toUpperCase();
  if (!cleaned) return null;

  if (
    cleaned === 'ALL' ||
    cleaned === 'ALL6' ||
    cleaned === 'ALL 6' ||
    cleaned === 'HOFABCD' ||
    cleaned === 'HOABCD'
  ) {
    return [...ALL_POSTS];
  }
  if (cleaned === 'ALL5' || cleaned === 'ALL 5' || cleaned === 'FABCD') {
    return ['A', 'B', 'C', 'D', 'F'];
  }
  if (cleaned === 'ABCD') {
    return [...ABCD_POSTS];
  }
  if (cleaned === 'HO') {
    return ['HO'];
  }
  if (cleaned === 'F') {
    return ['F'];
  }

  // Must not look like a multi-digit SKU code
  if (/\d{2,}/.test(cleaned)) {
    return null;
  }

  const tokens = cleaned.split(/[\s,+/]+/).filter(Boolean);
  const found: PostId[] = [];

  for (const tok of tokens) {
    if (tok === 'HO') {
      if (!found.includes('HO')) found.push('HO');
    } else if (/^(?:HO|[FABCD])+$/.test(tok)) {
      const parts = tok.match(/HO|[FABCD]/g) ?? [];
      for (const part of parts) {
        const p = part as PostId;
        if (!found.includes(p)) found.push(p);
      }
    } else {
      return null;
    }
  }

  if (found.length === 0) return null;
  return ALL_POSTS.filter((p) => found.includes(p));
}

function isStandardChannelToken(tok: string): boolean {
  const normalized = tok.trim().toLowerCase();
  return (
    normalized === 's' ||
    normalized === 'std' ||
    normalized === 'standard' ||
    normalized === 'allch'
  );
}

function parseStandardRegionToken(tok: string): RegionId[] | null {
  const up = tok.trim().toUpperCase();
  if (up === 'ALL' || up === 'S123') return [...ALL_REGIONS];
  const m = up.match(/^S([123]+)$/);
  if (!m) return null;
  const set = new Set<RegionId>();
  for (const ch of m[1]) {
    const rid = `S${ch}` as RegionId;
    if (ALL_REGIONS.includes(rid)) set.add(rid);
  }
  return set.size > 0 ? ALL_REGIONS.filter((s) => set.has(s)) : null;
}

export function parsePostHeader(
  rawLine: string
): { mode: AllocationMode; posts?: PostId[] } | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;
  const stripped = trimmed.replace(/[:=]/g, '').trim();
  if (isStandardChannelToken(stripped)) {
    return { mode: 'STANDARD' };
  }
  if (/\d{2,}/.test(trimmed) && !/ALL\s*[56]/i.test(trimmed)) {
    return null;
  }
  const posts = parsePostTokens(trimmed);
  return posts ? { mode: 'CHANNEL', posts } : null;
}

export interface QuickRateOption {
  currency: OrderCurrency;
  originalAmount: number;
}

export function formatShorthandAmount(currency: OrderCurrency, originalAmount: number): string {
  if (currency === 'USD') {
    return `${originalAmount}$`;
  }
  const rounded = Math.round(originalAmount);
  if (rounded >= 10000 && rounded % 1000 === 0) {
    return `${rounded / 1000}k`;
  }
  return rounded.toLocaleString('en-US');
}

export function parseInlineAmount(
  token: string,
  defaultCurrency: OrderCurrency,
  rate: number
): { currency: OrderCurrency; originalAmount: number; unitRateKHR: number } | null {
  const trimmed = token.trim();
  if (!trimmed) return null;

  const hasDollar = trimmed.includes('$') || /usd/i.test(trimmed);
  const hasRiel = trimmed.includes('៛') || /khr/i.test(trimmed);
  const hasK = /k$/i.test(trimmed.replace(/[$៛,\s]/g, ''));

  const currency: OrderCurrency = hasDollar
    ? 'USD'
    : hasRiel || hasK
    ? 'KHR'
    : defaultCurrency;

  const numericStr = trimmed
    .toLowerCase()
    .replace(/[$៛\s]|usd|khr/g, '');
  // Accept either ungrouped digits or correctly grouped thousands. Do not
  // silently reinterpret malformed values such as "1,2" as "12".
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?k?$/.test(numericStr)) {
    return null;
  }

  const normalized = numericStr.replace(/,/g, '');
  let value = Number.NaN;
  if (normalized.endsWith('k')) {
    const num = Number(normalized.slice(0, -1));
    if (Number.isFinite(num)) value = num * 1000;
  } else {
    value = Number(normalized);
  }

  if (!Number.isFinite(value) || value <= 0) return null;

  const originalAmount =
    currency === 'USD' ? Math.round(value * 100) / 100 : Math.round(value);
  try {
    const unitRateKHR = convertToKHR(originalAmount, currency, rate);
    return { currency, originalAmount, unitRateKHR };
  } catch {
    // Invalid exchange rates and unsafe converted totals are input errors,
    // not uncaught parser failures.
    return null;
  }
}

function isStandaloneCodeExprToken(tok: string): boolean {
  return /^(\d{2,3})([xX*+])?$/.test(tok) || /^(\d{2,3})[~-](\d{2,3})([xX*+])?$/.test(tok);
}

/**
 * Splits a token like "100B", "500BCD", "200CD", "10kCD", "2$A", "500ho", "500S"
 * into [amountToken, channelSuffix] when it doesn't already parse cleanly as a pure amount.
 */
function splitAmountAndTrailingChannel(tok: string): [string] | [string, string] {
  if (parseInlineAmount(tok, 'KHR', 4000) !== null) {
    return [tok];
  }
  const m = tok.match(
    /^(\$?[\d,]+(?:\.\d+)?(?:[kK])?[$៛]?)((?:ho|ហូ|std|[abcdfs])+)$/i
  );
  if (m && parseInlineAmount(m[1], 'KHR', 4000) !== null) {
    return [m[1], m[2]];
  }
  return [tok];
}

/**
 * Expands compact zero-space and delimited shorthand expressions into structured tokens:
 * - "213x100B"     -> ["213x", "100", "B"]     (variant set via x)
 * - "988x200CD"    -> ["988x", "200", "CD"]    (variant set via x)
 * - "11-500A"      -> ["11", "500", "A"]       (exact via -)
 * - "888-500BCD"   -> ["888", "500", "BCD"]    (exact via -)
 * - "20~29-500"    -> ["20~29", "500"]         (sequence via -)
 * - "456+x500"     -> ["456+", "500"]          (variant set)
 * - "456*500"      -> ["456*", "500"]          (variant set via *)
 * - "21*200"       -> ["21*", "200"]           (variant set via *)
 */
function expandAttachedDelimiters(tokens: string[]): string[] {
  const out: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const hasTrailingSeparateToken = i + 1 < tokens.length;

    // 1) Sequence with attached delimiter + amount (+ optional trailing channels):
    // e.g. 20~29-500, 20~29-500AB, 20~29+x500, 20~29x500CD
    const sequenceAttached = tok.match(
      /^(\d{2,3})~(\d{2,3})([+xX*]?)[xX*\-](\$?[\d,]+(?:\.\d+)?[kK]?[$៛]?(?:ho|ហូ|std|[abcdfs])*)$/i
    );
    if (sequenceAttached) {
      const [, a, b, variantFlag, amtPlusChannel] = sequenceAttached;
      out.push(
        `${a}~${b}${variantFlag === '+' ? '+' : ''}`,
        ...splitAmountAndTrailingChannel(amtPlusChannel)
      );
      continue;
    }

    // 2) Variant set '+' with optional delimiter 'x'/'*'/'' + attached amount (+ optional channel):
    // e.g. 456+x500, 456+500, 456+*2$CD
    const plusVariantAttached = tok.match(
      /^(\d{2,3})\+[xX*\-]?(\$?[\d,]+(?:\.\d+)?[kK]?[$៛]?(?:ho|ហូ|std|[abcdfs])*)$/i
    );
    if (plusVariantAttached) {
      out.push(`${plusVariantAttached[1]}+`, ...splitAmountAndTrailingChannel(plusVariantAttached[2]));
      continue;
    }

    // 3) Attached delimiter x / * / - linking code and amount (+ optional trailing channel):
    // e.g. 213x100B, 11-500A, 888-500BCD, 988x200CD, 21*200, 21-200, 456*500, 21x10kCD
    const attachedMatch = tok.match(
      /^(\d{2,3})([xX*\-])(\$?[\d,]+(?:\.\d+)?[kK]?[$៛]?(?:ho|ហូ|std|[abcdfs])*)$/i
    );
    if (attachedMatch) {
      const [, leftDigits, delim, rightRaw] = attachedMatch;

      if (delim === '-') {
        const rightPureDigits = /^\d+$/.test(rightRaw);
        const nextIsAmount =
          hasTrailingSeparateToken &&
          parseInlineAmount(tokens[i + 1], 'KHR', 4000) !== null;

        if (nextIsAmount && rightPureDigits && leftDigits.length === rightRaw.length) {
          // e.g. "20-29 500" -> keep "20-29" as sequence token
          out.push(tok);
          continue;
        }

        // Allow small sequence like 120-125 if right side is pure digits of same length
        if (
          rightPureDigits &&
          leftDigits.length === rightRaw.length &&
          Number(rightRaw) >= Number(leftDigits) &&
          Number(rightRaw) - Number(leftDigits) <= 25 &&
          Number(rightRaw) % 100 !== 0
        ) {
          out.push(tok);
          continue;
        }

        out.push(leftDigits, ...splitAmountAndTrailingChannel(rightRaw));
        continue;
      }

      // 'x' or '*' attaches variant flag onto the code token
      out.push(`${leftDigits}${delim}`, ...splitAmountAndTrailingChannel(rightRaw));
      continue;
    }

    // 4) Pure attached amount + channel (space-separated from code earlier, e.g. "542 100B")
    const splitAmt = splitAmountAndTrailingChannel(tok);
    out.push(...splitAmt);
  }

  return out;
}

export function parseSingleOrderLine(
  rawLine: string,
  defaultPosts: PostId[],
  defaultCurrency: OrderCurrency = 'KHR',
  exchangeRate: number = 4000,
  idPrefix: string = 'line',
  defaultQuickRate?: QuickRateOption,
  defaultMode: AllocationMode = 'CHANNEL'
): { line?: OrderLine; hasExplicitChannel?: boolean; error?: string } {
  const trimmed = rawLine.trim();
  if (!trimmed) return { error: 'Empty line' };

  let activePosts = [...defaultPosts];
  let expr = trimmed;
  let allocationMode: AllocationMode = defaultMode;
  let hasExplicitChannel = false;
  const standardRegions: RegionId[] = ['S1'];
  let customStandardRegions: RegionId[] | null = null;

  // 1) Support colon prefix e.g. "CD: 34 1,000" or "HO: 55 2$" or "S: 68 500"
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const maybeHeader = trimmed.slice(0, colonIdx).trim();
    if (isStandardChannelToken(maybeHeader)) {
      allocationMode = 'STANDARD';
      hasExplicitChannel = true;
      expr = trimmed.slice(colonIdx + 1).trim();
    } else {
      const headerPosts = parsePostTokens(maybeHeader);
      if (headerPosts) {
        allocationMode = 'CHANNEL';
        activePosts = headerPosts;
        hasExplicitChannel = true;
        expr = trimmed.slice(colonIdx + 1).trim();
      }
    }
  }

  // Tokenize and handle spacing around S / STD or S1/S2/S3 region tokens
  const rawTokens = expr.replace(/[=@]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const preTokens: string[] = [];
  for (const tok of rawTokens) {
    if (isStandardChannelToken(tok)) {
      allocationMode = 'STANDARD';
      hasExplicitChannel = true;
      continue;
    }
    const maybeRegions = parseStandardRegionToken(tok);
    if (maybeRegions && (allocationMode === 'STANDARD' || rawTokens.some(isStandardChannelToken))) {
      allocationMode = 'STANDARD';
      hasExplicitChannel = true;
      customStandardRegions = maybeRegions;
      continue;
    }
    preTokens.push(tok);
  }

  const expandedTokens = expandAttachedDelimiters(preTokens);
  // Second pass to capture any "S" / "STD" split off by splitAmountAndTrailingChannel (e.g. "68-500S")
  const tokens: string[] = [];
  for (const tok of expandedTokens) {
    if (isStandardChannelToken(tok)) {
      allocationMode = 'STANDARD';
      hasExplicitChannel = true;
      continue;
    }
    tokens.push(tok);
  }

  if (tokens.length === 0) {
    return {
      error: 'Format: <code/sequence> [amount][channels] (e.g. 213x100B, 11-500A, 988x200CD, 542)',
    };
  }

  const fallbackRate: QuickRateOption = defaultQuickRate ?? {
    currency: defaultCurrency,
    originalAmount: defaultCurrency === 'USD' ? 1 : 500,
  };

  type ResolvedRest =
    | {
        ok: true;
        amount: { currency: OrderCurrency; originalAmount: number; unitRateKHR: number };
        hasExplicitAmount: boolean;
        overridePosts?: PostId[];
        postTokensList: string[];
      }
    | { ok: false; error: string };

  const resolveRestTokens = (rest: string[]): ResolvedRest => {
    const fallbackUnitKHR = convertToKHR(
      fallbackRate.originalAmount,
      fallbackRate.currency,
      exchangeRate
    );
    const fallbackResolved = {
      currency: fallbackRate.currency,
      originalAmount: fallbackRate.originalAmount,
      unitRateKHR: fallbackUnitKHR,
    };

    if (rest.length === 0) {
      return {
        ok: true,
        amount: fallbackResolved,
        hasExplicitAmount: false,
        postTokensList: [],
      };
    }

    const maybeAmount = parseInlineAmount(rest[0], defaultCurrency, exchangeRate);
    if (maybeAmount) {
      return {
        ok: true,
        amount: maybeAmount,
        hasExplicitAmount: true,
        postTokensList: rest.slice(1),
      };
    }

    // No amount on this line, check if rest is channel tokens (e.g. "542 CD")
    const restAsPosts = parsePostTokens(rest.join(' '));
    if (restAsPosts) {
      return {
        ok: true,
        amount: fallbackResolved,
        hasExplicitAmount: false,
        overridePosts: restAsPosts,
        postTokensList: [],
      };
    }

    return {
      ok: false,
      error: `Invalid amount or channel "${rest[0]}" (use 100B, 500A, 200CD, 10k, 2$, or omit)`,
    };
  };

  let codeToken = '';
  let resolvedResult: ResolvedRest;

  if (isStandaloneCodeExprToken(tokens[0])) {
    codeToken = tokens[0];
    resolvedResult = resolveRestTokens(tokens.slice(1));
  } else {
    const codeIdx = tokens.findIndex((t) => isStandaloneCodeExprToken(t));
    if (codeIdx > 0) {
      const prefixPosts = parsePostTokens(tokens.slice(0, codeIdx).join(' '));
      if (!prefixPosts) {
        return { error: `Unrecognized channel selector "${tokens.slice(0, codeIdx).join(' ')}"` };
      }
      allocationMode = 'CHANNEL';
      activePosts = prefixPosts;
      hasExplicitChannel = true;
      codeToken = tokens[codeIdx];
      resolvedResult = resolveRestTokens(tokens.slice(codeIdx + 1));
    } else {
      return {
        error: `Invalid code "${tokens[0]}". Use 2 or 3 digits (e.g. 213x100B, 11-500A, 542, 20~29-500).`,
      };
    }
  }

  if (!resolvedResult.ok) {
    return { error: resolvedResult.error };
  }

  const parsedAmount = resolvedResult.amount;
  const hasExplicitAmount = resolvedResult.hasExplicitAmount;
  if (resolvedResult.overridePosts) {
    allocationMode = 'CHANNEL';
    activePosts = resolvedResult.overridePosts;
    hasExplicitChannel = true;
  }

  if (resolvedResult.postTokensList.length > 0) {
    const inlinePosts = parsePostTokens(resolvedResult.postTokensList.join(' '));
    if (!inlinePosts) {
      return {
        error: `Invalid channels "${resolvedResult.postTokensList.join(' ')}". Use ហូ/HO, A, B, C, D, F, or S.`,
      };
    }
    allocationMode = 'CHANNEL';
    activePosts = inlinePosts;
    hasExplicitChannel = true;
  }

  if (allocationMode === 'CHANNEL' && activePosts.length === 0) {
    return { error: 'Select at least 1 channel (ហូ, A, B, C, D, F, or S).' };
  }

  const resolvedRegions = customStandardRegions ?? standardRegions;
  const multiplierSlots =
    allocationMode === 'STANDARD' ? resolvedRegions.length : activePosts.length;

  // Case 1: Sequence syntax e.g. 20~29 or 00~09 or 100~105 or 20~29+
  const sequenceMatch = codeToken.match(/^(\d{2,3})[~-](\d{2,3})([xX*+])?$/);
  if (sequenceMatch) {
    const startStr = sequenceMatch[1];
    const endStr = sequenceMatch[2];
    const hasVariant = Boolean(sequenceMatch[3]);

    if (startStr.length !== endStr.length) {
      return { error: `Sequence endpoints "${startStr}" and "${endStr}" must have same digit length.` };
    }

    const digitLen = startStr.length;
    const startNum = Number(startStr);
    const endNum = Number(endStr);

    if (endNum < startNum) {
      return { error: `Sequence end (${endStr}) must be >= start (${startStr}).` };
    }
    if (endNum - startNum > 99) {
      return { error: `Sequence too large (${endNum - startNum + 1} codes). Keep <= 100.` };
    }

    const expandedSet = new Set<string>();
    for (let n = startNum; n <= endNum; n++) {
      const padded = String(n).padStart(digitLen, '0');
      if (hasVariant) {
        for (const v of getUniqueVariants(padded)) {
          expandedSet.add(v);
        }
      } else {
        expandedSet.add(padded);
      }
    }

    const expandedNumbers = Array.from(expandedSet);
    const skuTier: SkuTier = digitLen === 3 ? 'TIER_3' : 'TIER_2';
    const lineGrossKHR = calculateLineGrossKHR(
      expandedNumbers.length,
      parsedAmount.unitRateKHR,
      multiplierSlots
    );

    return {
      hasExplicitChannel,
      line: {
        id: `${idPrefix}_${Math.random().toString(36).slice(2, 8)}`,
        rawInput: trimmed,
        normalizedCode: `${startStr}~${endStr}${hasVariant ? 'x' : ''}`,
        skuTier,
        allocationMode,
        isVariantSet: hasVariant,
        isSequence: true,
        expandedNumbers,
        currency: parsedAmount.currency,
        originalAmount: parsedAmount.originalAmount,
        exchangeRateKHRPerUSD: parsedAmount.currency === 'USD' ? exchangeRate : undefined,
        unitRateKHR: parsedAmount.unitRateKHR,
        hasExplicitAmount,
        rateOrigin: hasExplicitAmount ? 'EXPLICIT' : 'QUICK_PRICE',
        channelOrigin: hasExplicitChannel ? 'EXPLICIT' : 'GLOBAL',
        posts: allocationMode === 'STANDARD' ? [] : activePosts,
        standardRegions: allocationMode === 'STANDARD' ? resolvedRegions : undefined,
        lineGrossKHR,
      },
    };
  }

  // Case 2: Single code or variant set e.g. 213x, 988x, 456+, 456*, 11, 888, 542
  const singleMatch = codeToken.match(/^(\d{2,3})([xX*+])?$/);
  if (!singleMatch) {
    return {
      error: `Invalid code "${codeToken}". Use 2 or 3 digits (e.g. 213x100B, 11-500A, 542).`,
    };
  }

  const baseDigits = singleMatch[1];
  const suffix = singleMatch[2];
  const isVariant = Boolean(suffix);
  const skuTier: SkuTier = baseDigits.length === 3 ? 'TIER_3' : 'TIER_2';
  const expandedNumbers = isVariant ? getUniqueVariants(baseDigits) : [baseDigits];
  const lineGrossKHR = calculateLineGrossKHR(
    expandedNumbers.length,
    parsedAmount.unitRateKHR,
    multiplierSlots
  );

  return {
    hasExplicitChannel,
    line: {
      id: `${idPrefix}_${Math.random().toString(36).slice(2, 8)}`,
      rawInput: trimmed,
      normalizedCode: `${baseDigits}${isVariant ? 'x' : ''}`,
      skuTier,
      allocationMode,
      isVariantSet: isVariant,
      isSequence: false,
      expandedNumbers,
      currency: parsedAmount.currency,
      originalAmount: parsedAmount.originalAmount,
      exchangeRateKHRPerUSD: parsedAmount.currency === 'USD' ? exchangeRate : undefined,
      unitRateKHR: parsedAmount.unitRateKHR,
      hasExplicitAmount,
      rateOrigin: hasExplicitAmount ? 'EXPLICIT' : 'QUICK_PRICE',
      channelOrigin: hasExplicitChannel ? 'EXPLICIT' : 'GLOBAL',
      posts: allocationMode === 'STANDARD' ? [] : activePosts,
      standardRegions: allocationMode === 'STANDARD' ? resolvedRegions : undefined,
      lineGrossKHR,
    },
  };
}

export function parseShorthandBatch(
  rawText: string,
  selectedPosts: PostId[],
  defaultCurrency: OrderCurrency = 'KHR',
  exchangeRate: number = 4000,
  defaultQuickRate?: QuickRateOption,
  selectedMode: AllocationMode = 'CHANNEL'
): {
  lines: OrderLine[];
  results: ParsedLineResult[];
  errors: ParsedLineResult[];
  pinnedPosts: PostId[];
  pinnedMode: AllocationMode;
} {
  const rawLines = rawText.split(/\r?\n/);
  let currentPosts: PostId[] = [...selectedPosts];
  let currentMode: AllocationMode = selectedMode;
  let hasPinnedOverride = false;
  let lastValidAmount: QuickRateOption | undefined = undefined;

  const lines: OrderLine[] = [];
  const results: ParsedLineResult[] = [];
  const errors: ParsedLineResult[] = [];

  rawLines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    const headerTarget = parsePostHeader(trimmed);
    if (headerTarget) {
      currentMode = headerTarget.mode;
      if (headerTarget.posts) {
        currentPosts = headerTarget.posts;
      }
      hasPinnedOverride = true;
      results.push({
        lineNumber: idx + 1,
        rawLine: trimmed,
        isHeaderOnly: true,
        headerPosts: headerTarget.posts,
      });
      return;
    }

    // Inherit unit rate from previous valid priced line; fall back to Quick Rate if none yet
    const activeFallback = lastValidAmount ?? defaultQuickRate;

    const parsed = parseSingleOrderLine(
      trimmed,
      currentPosts,
      defaultCurrency,
      exchangeRate,
      `ln_${idx + 1}`,
      activeFallback,
      currentMode
    );

    if (parsed.line) {
      const resolvedLine: OrderLine = {
        ...parsed.line,
        rateOrigin: parsed.line.hasExplicitAmount
          ? 'EXPLICIT'
          : lastValidAmount
          ? 'INHERITED'
          : 'QUICK_PRICE',
        channelOrigin: parsed.hasExplicitChannel
          ? 'EXPLICIT'
          : hasPinnedOverride
          ? 'PINNED'
          : 'GLOBAL',
      };

      if (parsed.line.hasExplicitAmount) {
        lastValidAmount = {
          currency: parsed.line.currency,
          originalAmount: parsed.line.originalAmount,
        };
      }

      // Pin Active Channel: when a line specifies an explicit channel override,
      // subsequent lines without explicit channels inherit that active channel selection.
      if (parsed.hasExplicitChannel) {
        currentMode = resolvedLine.allocationMode ?? 'CHANNEL';
        if (currentMode === 'CHANNEL' && resolvedLine.posts.length > 0) {
          currentPosts = [...resolvedLine.posts];
        }
        hasPinnedOverride = true;
      }

      const res: ParsedLineResult = {
        lineNumber: idx + 1,
        rawLine: trimmed,
        isHeaderOnly: false,
        line: resolvedLine,
      };
      results.push(res);
      lines.push(resolvedLine);
    } else {
      const res: ParsedLineResult = {
        lineNumber: idx + 1,
        rawLine: trimmed,
        isHeaderOnly: false,
        error: parsed.error,
      };
      results.push(res);
      if (parsed.error) {
        errors.push(res);
      }
    }
  });

  return {
    lines,
    results,
    errors,
    pinnedPosts: currentPosts,
    pinnedMode: currentMode,
  };
}

export function recalcLineSubtotal(line: OrderLine, exchangeRate: number = 4000): OrderLine {
  const unitRateKHR = convertToKHR(line.originalAmount, line.currency, exchangeRate);
  const slotCount =
    line.allocationMode === 'STANDARD'
      ? Math.max(1, line.standardRegions?.length ?? 1)
      : line.posts.length;
  return {
    ...line,
    exchangeRateKHRPerUSD: line.currency === 'USD' ? exchangeRate : undefined,
    unitRateKHR,
    lineGrossKHR: calculateLineGrossKHR(line.expandedNumbers.length, unitRateKHR, slotCount),
  };
}

export function computeBatchBreakdownTotals(
  lines: OrderLine[],
  discountPercent: number = 0
): {
  totalExpandedEntries: number;
  grossTotalKHR: number;
  discountAmountKHR: number;
  netTotalKHR: number;
} {
  const totalExpandedEntries = lines.reduce((s, l) => {
    const slotCount =
      l.allocationMode === 'STANDARD'
        ? Math.max(1, l.standardRegions?.length ?? 1)
        : l.posts.length;
    return s + l.expandedNumbers.length * slotCount;
  }, 0);
  const grossTotalKHR = sumKHR(lines.map((line) => line.lineGrossKHR));
  const discountAmountKHR = calculateDiscountKHR(grossTotalKHR, discountPercent);
  const netTotalKHR = grossTotalKHR - discountAmountKHR;
  return {
    totalExpandedEntries,
    grossTotalKHR,
    discountAmountKHR,
    netTotalKHR,
  };
}

export function formatPostsCompact(posts: PostId[]): string {
  return ALL_POSTS.filter((p) => posts.includes(p))
    .map((p) => (p === 'HO' ? 'HO' : p))
    .join('');
}

export function formatLinesToShorthand(lines: OrderLine[], defaultPosts?: PostId[]): string {
  const defaultKey = defaultPosts ? formatPostsCompact(defaultPosts) : '';
  return lines
    .map((l) => {
      if (l.allocationMode === 'STANDARD') {
        const regionSuffix =
          l.standardRegions &&
          l.standardRegions.length > 0 &&
          !(l.standardRegions.length === 1 && l.standardRegions[0] === 'S1')
            ? ` ${l.standardRegions.length === 3 ? 'S123' : l.standardRegions.join('')}`
            : '';
        if (l.hasExplicitAmount === false) {
          return `${l.normalizedCode} S${regionSuffix}`;
        }
        const amtStr = formatShorthandAmount(l.currency, l.originalAmount);
        return `${l.normalizedCode}-${amtStr} S${regionSuffix}`;
      }

      const linePostsKey = formatPostsCompact(l.posts);
      const includePosts = !defaultPosts || linePostsKey !== defaultKey;
      if (l.hasExplicitAmount === false) {
        return includePosts && linePostsKey
          ? `${l.normalizedCode} ${linePostsKey}`
          : l.normalizedCode;
      }
      const amtStr = formatShorthandAmount(l.currency, l.originalAmount);
      const sep = l.isVariantSet && l.normalizedCode.endsWith('x') ? '' : '-';
      return includePosts && linePostsKey
        ? `${l.normalizedCode}${sep}${amtStr}${linePostsKey}`
        : `${l.normalizedCode}${sep}${amtStr}`;
    })
    .join('\n');
}
