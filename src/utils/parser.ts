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

const variantCache = new Map<string, string[]>();

export function getUniqueVariants(digits: string): string[] {
  const cached = variantCache.get(digits);
  if (cached) return cached;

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
  const out = Array.from(results);
  variantCache.set(digits, out);
  return out;
}

/**
 * Parses channel/post tokens such as "HO", "ហូ", "A", "B", "CD", "BCD", "ABCD",
 * "HOABCD", "ALL5", "ALL". Canonical posts are strictly ['ហូ', 'A', 'B', 'C', 'D'].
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
    cleaned === 'ALL5' ||
    cleaned === 'ALL 5' ||
    cleaned === 'HOABCD'
  ) {
    return [...ALL_POSTS];
  }
  if (cleaned === 'ABCD') {
    return [...ABCD_POSTS];
  }
  if (cleaned === 'HO') {
    return ['ហូ'];
  }

  // Must not look like a multi-digit code
  if (/\d{2,}/.test(cleaned)) {
    return null;
  }

  const tokens = cleaned.split(/[\s,+/]+/).filter(Boolean);
  const found: PostId[] = [];

  for (const tok of tokens) {
    if (tok === 'HO') {
      if (!found.includes('ហូ')) found.push('ហូ');
    } else if (/^(?:HO|[ABCD])+$/.test(tok)) {
      const parts = tok.match(/HO|[ABCD]/g) ?? [];
      for (const part of parts) {
        const p: PostId = part === 'HO' ? 'ហូ' : (part as PostId);
        if (!found.includes(p)) found.push(p);
      }
    } else {
      return null;
    }
  }

  if (found.length === 0) return null;
  return ALL_POSTS.filter((p) => found.includes(p));
}

function isLoChannelToken(tok: string): boolean {
  const normalized = tok.trim().toLowerCase();
  return normalized === 'lo' || normalized === 'ឡូ';
}

function parseLoRegionToken(tok: string): RegionId[] | null {
  const up = tok.trim().toUpperCase();
  if (up === 'S1') return ['S1'];
  return null;
}

export function parsePostHeader(
  rawLine: string
): { mode: AllocationMode; posts?: PostId[] } | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;
  const stripped = trimmed.replace(/[:=]/g, '').trim();
  if (isLoChannelToken(stripped)) {
    return { mode: 'LO' };
  }
  if (/\d{2,}/.test(trimmed) && !/ALL\s*5/i.test(trimmed)) {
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

const RE_TRAILING_K = /k$/i;
const RE_STRIP_CURRENCY = /[$៛\s]|usd|khr/g;
const RE_VALID_AMOUNT = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?k?$/;
const RE_CODE_SINGLE = /^(\d{2,3})([xX*+])?$/;
const RE_CODE_SEQ = /^(\d{2,3})[~-](\d{2,3})([xX*+])?$/;
const RE_AMT_CHANNEL = /^(\$?[\d,]+(?:\.\d+)?(?:[kK])?[$៛]?)((?:ho|ហូ|lo|ឡូ|[abcd])+)$/i;
const RE_SEQ_ATTACHED = /^(\d{2,3})~(\d{2,3})([+xX*]?)[xX*\-](\$?[\d,]+(?:\.\d+)?[kK]?[$៛]?(?:ho|ហូ|lo|ឡូ|[abcd])*)$/i;
const RE_PLUS_ATTACHED = /^(\d{2,3})\+[xX*\-]?(\$?[\d,]+(?:\.\d+)?[kK]?[$៛]?(?:ho|ហូ|lo|ឡូ|[abcd])*)$/i;
const RE_DELIM_ATTACHED = /^(\d{2,3})([xX*\-])(\$?[\d,]+(?:\.\d+)?[kK]?[$៛]?(?:ho|ហូ|lo|ឡូ|[abcd])*)$/i;
const RE_PURE_DIGITS = /^\d+$/;

export function parseInlineAmount(
  token: string,
  defaultCurrency: OrderCurrency,
  rate: number
): { currency: OrderCurrency; originalAmount: number; unitRateKHR: number } | null {
  const trimmed = token.trim();
  if (!trimmed) return null;

  const hasDollar = trimmed.includes('$') || /usd/i.test(trimmed);
  const hasRiel = trimmed.includes('៛') || /khr/i.test(trimmed);
  const hasK = RE_TRAILING_K.test(trimmed.replace(/[$៛,\s]/g, ''));

  const currency: OrderCurrency = hasDollar
    ? 'USD'
    : hasRiel || hasK
    ? 'KHR'
    : defaultCurrency;

  const numericStr = trimmed
    .toLowerCase()
    .replace(RE_STRIP_CURRENCY, '');
  if (!RE_VALID_AMOUNT.test(numericStr)) {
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
    return null;
  }
}

function isStandaloneCodeExprToken(tok: string): boolean {
  return RE_CODE_SINGLE.test(tok) || RE_CODE_SEQ.test(tok);
}

/**
 * Splits a token like "100B", "500BCD", "200CD", "10kCD", "2$A", "500ho", "500lo"
 * into [amountToken, channelSuffix] when it doesn't already parse cleanly as a pure amount.
 */
function splitAmountAndTrailingChannel(tok: string): [string] | [string, string] {
  if (parseInlineAmount(tok, 'KHR', 4000) !== null) {
    return [tok];
  }
  const m = tok.match(RE_AMT_CHANNEL);
  if (m && parseInlineAmount(m[1], 'KHR', 4000) !== null) {
    return [m[1], m[2]];
  }
  return [tok];
}

function expandAttachedDelimiters(tokens: string[]): string[] {
  const out: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const hasTrailingSeparateToken = i + 1 < tokens.length;

    const sequenceAttached = tok.match(RE_SEQ_ATTACHED);
    if (sequenceAttached) {
      const [, a, b, variantFlag, amtPlusChannel] = sequenceAttached;
      out.push(
        `${a}~${b}${variantFlag === '+' ? '+' : ''}`,
        ...splitAmountAndTrailingChannel(amtPlusChannel)
      );
      continue;
    }

    const plusVariantAttached = tok.match(RE_PLUS_ATTACHED);
    if (plusVariantAttached) {
      out.push(`${plusVariantAttached[1]}+`, ...splitAmountAndTrailingChannel(plusVariantAttached[2]));
      continue;
    }

    const attachedMatch = tok.match(RE_DELIM_ATTACHED);
    if (attachedMatch) {
      const [, leftDigits, delim, rightRaw] = attachedMatch;

      if (delim === '-') {
        const rightPureDigits = RE_PURE_DIGITS.test(rightRaw);
        const nextIsAmount =
          hasTrailingSeparateToken &&
          parseInlineAmount(tokens[i + 1], 'KHR', 4000) !== null;

        if (nextIsAmount && rightPureDigits && leftDigits.length === rightRaw.length) {
          out.push(tok);
          continue;
        }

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

      out.push(`${leftDigits}${delim}`, ...splitAmountAndTrailingChannel(rightRaw));
      continue;
    }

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
  const loRegions: RegionId[] = ['S1'];
  let customLoRegions: RegionId[] | null = null;

  // 1) Support colon prefix e.g. "CD: 34 1,000", "HO: 55 2$", "ហូ: 55 2$", "Lo: 68 500"
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const maybeHeader = trimmed.slice(0, colonIdx).trim();
    if (isLoChannelToken(maybeHeader)) {
      allocationMode = 'LO';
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

  const rawTokens = expr.replace(/[=@]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const preTokens: string[] = [];
  for (const tok of rawTokens) {
    if (isLoChannelToken(tok)) {
      allocationMode = 'LO';
      hasExplicitChannel = true;
      continue;
    }
    const maybeRegions = parseLoRegionToken(tok);
    if (maybeRegions && (allocationMode === 'LO' || rawTokens.some(isLoChannelToken))) {
      allocationMode = 'LO';
      hasExplicitChannel = true;
      customLoRegions = maybeRegions;
      continue;
    }
    preTokens.push(tok);
  }

  const expandedTokens = expandAttachedDelimiters(preTokens);
  // Second pass to capture any "lo" / "ឡូ" split off by splitAmountAndTrailingChannel (e.g. "68-500lo")
  const tokens: string[] = [];
  for (const tok of expandedTokens) {
    if (isLoChannelToken(tok)) {
      allocationMode = 'LO';
      hasExplicitChannel = true;
      continue;
    }
    tokens.push(tok);
  }

  if (tokens.length === 0) {
    return {
      error: 'Format: <number> [bet] [posts] (e.g. 21x200, 34x500 cd, 21x200 ho, 88x100 lo)',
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
      error: `Invalid amount or post "${rest[0]}" (use 500, 200cd, 10k, 2$, or lo)`,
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
        return { error: `Unrecognized post selector "${tokens.slice(0, codeIdx).join(' ')}"` };
      }
      allocationMode = 'CHANNEL';
      activePosts = prefixPosts;
      hasExplicitChannel = true;
      codeToken = tokens[codeIdx];
      resolvedResult = resolveRestTokens(tokens.slice(codeIdx + 1));
    } else {
      return {
        error: `Invalid number "${tokens[0]}". Use 2D or 3D digits (e.g. 21x200, 456+x500, 542).`,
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
        error: `Invalid posts "${resolvedResult.postTokensList.join(' ')}". Use ហូ/ho, A, B, C, D, or lo.`,
      };
    }
    allocationMode = 'CHANNEL';
    activePosts = inlinePosts;
    hasExplicitChannel = true;
  }

  if (allocationMode === 'CHANNEL' && activePosts.length === 0) {
    return { error: 'Select at least 1 post (ហូ, A, B, C, D, or Lo).' };
  }

  const resolvedRegions = customLoRegions ?? loRegions;
  const multiplierSlots =
    allocationMode === 'LO' ? resolvedRegions.length : activePosts.length;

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
      return { error: `Sequence too large (${endNum - startNum + 1} numbers). Keep <= 100.` };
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
        posts: allocationMode === 'LO' ? [] : activePosts,
        loRegions: allocationMode === 'LO' ? resolvedRegions : undefined,
        lineGrossKHR,
      },
    };
  }

  // Case 2: Single number or permutation set e.g. 213x, 988x, 456+, 456*, 11, 888, 542
  const singleMatch = codeToken.match(/^(\d{2,3})([xX*+])?$/);
  if (!singleMatch) {
    return {
      error: `Invalid number "${codeToken}". Use 2 or 3 digits (e.g. 21x200, 456+x500, 542).`,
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
      posts: allocationMode === 'LO' ? [] : activePosts,
      loRegions: allocationMode === 'LO' ? resolvedRegions : undefined,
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

  for (let idx = 0; idx < rawLines.length; idx++) {
    const trimmed = rawLines[idx].trim();
    if (!trimmed) continue;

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
      continue;
    }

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
  }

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
    line.allocationMode === 'LO'
      ? Math.max(1, line.loRegions?.length ?? ALL_REGIONS.length)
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
      l.allocationMode === 'LO'
        ? Math.max(1, l.loRegions?.length ?? ALL_REGIONS.length)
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
  return ALL_POSTS.filter((p) => posts.includes(p)).join('');
}

export function formatLinesToShorthand(lines: OrderLine[], defaultPosts?: PostId[]): string {
  const defaultKey = defaultPosts ? formatPostsCompact(defaultPosts) : '';
  return lines
    .map((l) => {
      if (l.allocationMode === 'LO') {
        if (l.hasExplicitAmount === false) {
          return `${l.normalizedCode} lo`;
        }
        const amtStr = formatShorthandAmount(l.currency, l.originalAmount);
        return `${l.normalizedCode}-${amtStr} lo`;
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
