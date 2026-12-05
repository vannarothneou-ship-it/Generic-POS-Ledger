import {
  ABCD_POSTS,
  ALL_POSTS,
  ALL_STATIONS,
  BetCurrency,
  BetMode,
  BetType,
  ParsedLineResult,
  PostId,
  StationId,
  TicketLine,
} from '../types/lottery';
import { calculateDiscountKHR, calculateLineGrossKHR, convertToKHR, sumKHR } from './money';

export function getUniquePermutations(digits: string): string[] {
  const results = new Set<string>();
  const arr = digits.split('');

  function permute(current: string[], remaining: string[]) {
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
      permute([...current, ch], nextRemaining);
    }
  }

  permute([], arr);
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

  // Must not look like a bet number (e.g. 2+ consecutive digits)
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

export function parsePostHeader(rawLine: string): { mode: BetMode; posts?: PostId[] } | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;
  const stripped = trimmed.replace(/[:=]/g, '').trim();
  if (isLoToken(stripped)) {
    return { mode: 'LO' };
  }
  if (/\d{2,}/.test(trimmed) && !/ALL\s*[56]/i.test(trimmed)) {
    return null;
  }
  const posts = parsePostTokens(trimmed);
  return posts ? { mode: 'POST', posts } : null;
}

export interface QuickStakeOption {
  currency: BetCurrency;
  originalAmount: number;
}

export function formatShorthandAmount(currency: BetCurrency, originalAmount: number): string {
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
  defaultCurrency: BetCurrency,
  rate: number
): { currency: BetCurrency; originalAmount: number; unitBetKHR: number } | null {
  const trimmed = token.trim();
  if (!trimmed) return null;

  const hasDollar = trimmed.includes('$') || /usd/i.test(trimmed);
  const hasRiel = trimmed.includes('៛') || /khr/i.test(trimmed);
  const hasK = /k$/i.test(trimmed.replace(/[$៛,\s]/g, ''));

  const currency: BetCurrency = hasDollar
    ? 'USD'
    : hasRiel || hasK
    ? 'KHR'
    : defaultCurrency;

  const numericStr = trimmed
    .toLowerCase()
    .replace(/[$៛,\s]|usd|khr/g, '');
  if (!numericStr) return null;

  let value = Number.NaN;
  if (numericStr.endsWith('k')) {
    const num = Number(numericStr.slice(0, -1));
    if (!Number.isNaN(num)) value = num * 1000;
  } else {
    value = Number(numericStr);
  }

  if (!Number.isFinite(value) || value <= 0) return null;

  const originalAmount =
    currency === 'USD' ? Math.round(value * 100) / 100 : Math.round(value);
  const unitBetKHR = convertToKHR(originalAmount, currency, rate);

  return { currency, originalAmount, unitBetKHR };
}

function isStandaloneNumberExprToken(tok: string): boolean {
  return /^(\d{2,3})([xX*+])?$/.test(tok) || /^(\d{2,3})[~-](\d{2,3})([xX*+])?$/.test(tok);
}

function isLoToken(tok: string): boolean {
  const normalized = tok.trim().toLowerCase();
  return normalized === 'lo' || normalized === 'lô' || tok.trim() === 'ឡូ';
}

function parseLoStationToken(tok: string): StationId[] | null {
  const up = tok.trim().toUpperCase();
  if (up === 'ALL' || up === 'S123') return [...ALL_STATIONS];
  const m = up.match(/^S([123]+)$/);
  if (!m) return null;
  const set = new Set<StationId>();
  for (const ch of m[1]) {
    const sid = `S${ch}` as StationId;
    if (ALL_STATIONS.includes(sid)) set.add(sid);
  }
  return set.size > 0 ? ALL_STATIONS.filter((s) => set.has(s)) : null;
}

/**
 * Splits a token like "100B", "500BCD", "200CD", "10kCD", "2$A", "500ho", "500lo"
 * into [amountToken, channelSuffix] when it doesn't already parse cleanly as a pure amount.
 */
function splitAmountAndTrailingChannel(tok: string): [string] | [string, string] {
  if (parseInlineAmount(tok, 'KHR', 4000) !== null) {
    return [tok];
  }
  const m = tok.match(
    /^(\$?[\d,]+(?:\.\d+)?(?:[kK])?[$៛]?)((?:ho|ហូ|lo|lô|ឡូ|[abcdf])+)$/i
  );
  if (m && parseInlineAmount(m[1], 'KHR', 4000) !== null) {
    return [m[1], m[2]];
  }
  return [tok];
}

/**
 * Expands compact zero-space and delimited shorthand expressions into structured tokens:
 * - "213x100B"     -> ["213x", "100", "B"]     (permutation via x)
 * - "988x200CD"    -> ["988x", "200", "CD"]    (permutation via x)
 * - "11-500A"      -> ["11", "500", "A"]       (straight via -)
 * - "888-500BCD"   -> ["888", "500", "BCD"]    (straight via -)
 * - "20~29-500"    -> ["20~29", "500"]         (straight 10-code range via -)
 * - "456+x500"     -> ["456+", "500"]          (permutation)
 * - "456*500"      -> ["456*", "500"]          (permutation via *)
 * - "21*200"       -> ["21*", "200"]           (permutation via *)
 */
function expandAttachedDelimiters(tokens: string[]): string[] {
  const out: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const hasTrailingSeparateToken = i + 1 < tokens.length;

    // 1) Range with attached delimiter + amount (+ optional trailing channels):
    // e.g. 20~29-500, 20~29-500AB, 20~29+x500, 20~29x500CD
    const rangeAttached = tok.match(
      /^(\d{2,3})~(\d{2,3})([+xX*]?)[xX*\-](\$?[\d,]+(?:\.\d+)?[kK]?[$៛]?(?:ho|ហូ|lo|lô|ឡូ|[abcdf])*)$/i
    );
    if (rangeAttached) {
      const [, a, b, permFlag, amtPlusChannel] = rangeAttached;
      out.push(`${a}~${b}${permFlag === '+' ? '+' : ''}`, ...splitAmountAndTrailingChannel(amtPlusChannel));
      continue;
    }

    // 2) Permutation '+' with optional delimiter 'x'/'*'/'' + attached amount (+ optional channel):
    // e.g. 456+x500, 456+500, 456+*2$CD
    const plusPermAttached = tok.match(
      /^(\d{2,3})\+[xX*\-]?(\$?[\d,]+(?:\.\d+)?[kK]?[$៛]?(?:ho|ហូ|lo|lô|ឡូ|[abcdf])*)$/i
    );
    if (plusPermAttached) {
      out.push(`${plusPermAttached[1]}+`, ...splitAmountAndTrailingChannel(plusPermAttached[2]));
      continue;
    }

    // 3) Attached delimiter x / * / - between number and amount (+ optional trailing channel):
    // e.g. 213x100B, 11-500A, 888-500BCD, 988x200CD, 21*200, 21-200, 456*500, 21x10kCD
    const attachedMatch = tok.match(
      /^(\d{2,3})([xX*\-])(\$?[\d,]+(?:\.\d+)?[kK]?[$៛]?(?:ho|ហូ|lo|lô|ឡូ|[abcdf])*)$/i
    );
    if (attachedMatch) {
      const [, leftDigits, delim, rightRaw] = attachedMatch;

      if (delim === '-') {
        const rightPureDigits = /^\d+$/.test(rightRaw);
        const nextIsAmount =
          hasTrailingSeparateToken &&
          parseInlineAmount(tokens[i + 1], 'KHR', 4000) !== null;

        if (nextIsAmount && rightPureDigits && leftDigits.length === rightRaw.length) {
          // e.g. "20-29 500" -> keep "20-29" as range token
          out.push(tok);
          continue;
        }

        // Allow small range like 120-125 if right side is pure digits of same length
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

      // 'x' or '*' attaches permutation flag onto the number token!
      // e.g. 213x100B -> ["213x", "100", "B"], 988x200CD -> ["988x", "200", "CD"], 21*200 -> ["21*", "200"]
      out.push(`${leftDigits}${delim}`, ...splitAmountAndTrailingChannel(rightRaw));
      continue;
    }

    // 4) Pure attached amount + channel (space-separated from number earlier, e.g. "542 100B")
    const splitAmt = splitAmountAndTrailingChannel(tok);
    out.push(...splitAmt);
  }

  return out;
}

export function parseSingleBetLine(
  rawLine: string,
  defaultPosts: PostId[],
  defaultCurrency: BetCurrency = 'KHR',
  exchangeRate: number = 4000,
  idPrefix: string = 'line',
  defaultQuickStake?: QuickStakeOption,
  defaultMode: BetMode = 'POST'
): { line?: TicketLine; hasExplicitChannel?: boolean; error?: string } {
  const trimmed = rawLine.trim();
  if (!trimmed) return { error: 'Empty line' };

  let activePosts = [...defaultPosts];
  let expr = trimmed;
  let betMode: BetMode = defaultMode;
  let hasExplicitChannel = false;
  const loStations: StationId[] = ['S1'];
  let customLoStations: StationId[] | null = null;

  // 1) Support colon prefix e.g. "CD: 34 1,000" or "HO: 55 2$" or "LO: 68 500"
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const maybeHeader = trimmed.slice(0, colonIdx).trim();
    if (isLoToken(maybeHeader)) {
      betMode = 'LO';
      hasExplicitChannel = true;
      expr = trimmed.slice(colonIdx + 1).trim();
    } else {
      const headerPosts = parsePostTokens(maybeHeader);
      if (headerPosts) {
        betMode = 'POST';
        activePosts = headerPosts;
        hasExplicitChannel = true;
        expr = trimmed.slice(colonIdx + 1).trim();
      }
    }
  }

  // Tokenize and handle spacing around LO / ឡូ or S1/S2/S3 station tokens
  const rawTokens = expr.replace(/[=@]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const preTokens: string[] = [];
  for (const tok of rawTokens) {
    if (isLoToken(tok)) {
      betMode = 'LO';
      hasExplicitChannel = true;
      continue;
    }
    const maybeStations = parseLoStationToken(tok);
    if (maybeStations && (betMode === 'LO' || rawTokens.some(isLoToken))) {
      betMode = 'LO';
      hasExplicitChannel = true;
      customLoStations = maybeStations;
      continue;
    }
    preTokens.push(tok);
  }

  const expandedTokens = expandAttachedDelimiters(preTokens);
  // Second pass to capture any "lo" / "ឡូ" split off by splitAmountAndTrailingChannel (e.g. "68-500lo")
  const tokens: string[] = [];
  for (const tok of expandedTokens) {
    if (isLoToken(tok)) {
      betMode = 'LO';
      hasExplicitChannel = true;
      continue;
    }
    tokens.push(tok);
  }

  if (tokens.length === 0) {
    return {
      error: 'Format: <code/range> [amount][channels] (e.g. 213x100B, 11-500A, 988x200CD, 542)',
    };
  }

  const fallbackStake: QuickStakeOption = defaultQuickStake ?? {
    currency: defaultCurrency,
    originalAmount: defaultCurrency === 'USD' ? 1 : 500,
  };

  type ResolvedRest =
    | {
        ok: true;
        amount: { currency: BetCurrency; originalAmount: number; unitBetKHR: number };
        hasExplicitAmount: boolean;
        overridePosts?: PostId[];
        postTokensList: string[];
      }
    | { ok: false; error: string };

  const resolveRestTokens = (rest: string[]): ResolvedRest => {
    const fallbackUnitKHR = convertToKHR(
      fallbackStake.originalAmount,
      fallbackStake.currency,
      exchangeRate
    );
    const fallbackResolved = {
      currency: fallbackStake.currency,
      originalAmount: fallbackStake.originalAmount,
      unitBetKHR: fallbackUnitKHR,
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

  let numberToken = '';
  let resolvedResult: ResolvedRest;

  if (isStandaloneNumberExprToken(tokens[0])) {
    numberToken = tokens[0];
    resolvedResult = resolveRestTokens(tokens.slice(1));
  } else {
    const numIdx = tokens.findIndex((t) => isStandaloneNumberExprToken(t));
    if (numIdx > 0) {
      const prefixPosts = parsePostTokens(tokens.slice(0, numIdx).join(' '));
      if (!prefixPosts) {
        return { error: `Unrecognized channel selector "${tokens.slice(0, numIdx).join(' ')}"` };
      }
      betMode = 'POST';
      activePosts = prefixPosts;
      hasExplicitChannel = true;
      numberToken = tokens[numIdx];
      resolvedResult = resolveRestTokens(tokens.slice(numIdx + 1));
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
    betMode = 'POST';
    activePosts = resolvedResult.overridePosts;
    hasExplicitChannel = true;
  }

  if (resolvedResult.postTokensList.length > 0) {
    const inlinePosts = parsePostTokens(resolvedResult.postTokensList.join(' '));
    if (!inlinePosts) {
      return {
        error: `Invalid channels "${resolvedResult.postTokensList.join(' ')}". Use ហូ/HO, A, B, C, D, F, or Lo.`,
      };
    }
    betMode = 'POST';
    activePosts = inlinePosts;
    hasExplicitChannel = true;
  }

  if (betMode === 'POST' && activePosts.length === 0) {
    return { error: 'Select at least 1 channel (ហូ, A, B, C, D, F, or Lo).' };
  }

  const resolvedLoStations = customLoStations ?? loStations;
  const multiplierSlots = betMode === 'LO' ? resolvedLoStations.length : activePosts.length;

  // Case 1: Range syntax e.g. 20~29 or 00~09 or 100~105 or 20~29+
  const rangeMatch = numberToken.match(/^(\d{2,3})[~-](\d{2,3})([xX*+])?$/);
  if (rangeMatch) {
    const startStr = rangeMatch[1];
    const endStr = rangeMatch[2];
    const hasPerm = Boolean(rangeMatch[3]);

    if (startStr.length !== endStr.length) {
      return { error: `Range endpoints "${startStr}" and "${endStr}" must have same digit length.` };
    }

    const digitLen = startStr.length;
    const startNum = Number(startStr);
    const endNum = Number(endStr);

    if (endNum < startNum) {
      return { error: `Range end (${endStr}) must be >= start (${startStr}).` };
    }
    if (endNum - startNum > 99) {
      return { error: `Range too large (${endNum - startNum + 1} numbers). Keep <= 100.` };
    }

    const expandedSet = new Set<string>();
    for (let n = startNum; n <= endNum; n++) {
      const padded = String(n).padStart(digitLen, '0');
      if (hasPerm) {
        for (const p of getUniquePermutations(padded)) {
          expandedSet.add(p);
        }
      } else {
        expandedSet.add(padded);
      }
    }

    const expandedNumbers = Array.from(expandedSet);
    const betType: BetType = digitLen === 3 ? '3D' : '2D';
    const lineGrossKHR = calculateLineGrossKHR(
      expandedNumbers.length,
      parsedAmount.unitBetKHR,
      multiplierSlots
    );

    return {
      hasExplicitChannel,
      line: {
        id: `${idPrefix}_${Math.random().toString(36).slice(2, 8)}`,
        rawInput: trimmed,
        normalizedCode: `${startStr}~${endStr}${hasPerm ? 'x' : ''}`,
        betType,
        betMode,
        isPermutation: hasPerm,
        isRange: true,
        expandedNumbers,
        currency: parsedAmount.currency,
        originalAmount: parsedAmount.originalAmount,
        unitBetKHR: parsedAmount.unitBetKHR,
        hasExplicitAmount,
        betOrigin: hasExplicitAmount ? 'EXPLICIT' : 'QUICK_PRICE',
        channelOrigin: hasExplicitChannel ? 'EXPLICIT' : 'GLOBAL',
        posts: betMode === 'LO' ? [] : activePosts,
        loStations: betMode === 'LO' ? resolvedLoStations : undefined,
        lineGrossKHR,
      },
    };
  }

  // Case 2: Single number or permutation e.g. 213x, 988x, 456+, 456*, 11, 888, 542
  const singleMatch = numberToken.match(/^(\d{2,3})([xX*+])?$/);
  if (!singleMatch) {
    return {
      error: `Invalid code "${numberToken}". Use 2 or 3 digits (e.g. 213x100B, 11-500A, 542).`,
    };
  }

  const baseDigits = singleMatch[1];
  const suffix = singleMatch[2];
  const isPerm = Boolean(suffix);
  const betType: BetType = baseDigits.length === 3 ? '3D' : '2D';
  const expandedNumbers = isPerm ? getUniquePermutations(baseDigits) : [baseDigits];
  const lineGrossKHR = expandedNumbers.length * parsedAmount.unitBetKHR * multiplierSlots;

  return {
    hasExplicitChannel,
    line: {
      id: `${idPrefix}_${Math.random().toString(36).slice(2, 8)}`,
      rawInput: trimmed,
      normalizedCode: `${baseDigits}${isPerm ? 'x' : ''}`,
      betType,
      betMode,
      isPermutation: isPerm,
      isRange: false,
      expandedNumbers,
      currency: parsedAmount.currency,
      originalAmount: parsedAmount.originalAmount,
      unitBetKHR: parsedAmount.unitBetKHR,
      hasExplicitAmount,
      betOrigin: hasExplicitAmount ? 'EXPLICIT' : 'QUICK_PRICE',
      channelOrigin: hasExplicitChannel ? 'EXPLICIT' : 'GLOBAL',
      posts: betMode === 'LO' ? [] : activePosts,
      loStations: betMode === 'LO' ? resolvedLoStations : undefined,
      lineGrossKHR,
    },
  };
}

export function parseShorthandBatch(
  rawText: string,
  selectedPosts: PostId[],
  defaultCurrency: BetCurrency = 'KHR',
  exchangeRate: number = 4000,
  defaultQuickStake?: QuickStakeOption,
  selectedMode: BetMode = 'POST'
): {
  lines: TicketLine[];
  results: ParsedLineResult[];
  errors: ParsedLineResult[];
  stickyPosts: PostId[];
  stickyMode: BetMode;
} {
  const rawLines = rawText.split(/\r?\n/);
  let currentPosts: PostId[] = [...selectedPosts];
  let currentMode: BetMode = selectedMode;
  let hasStickyOverride = false;
  let lastValidAmount: QuickStakeOption | undefined = undefined;

  const lines: TicketLine[] = [];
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
      hasStickyOverride = true;
      results.push({
        lineNumber: idx + 1,
        rawLine: trimmed,
        isHeaderOnly: true,
        headerPosts: headerTarget.posts,
      });
      return;
    }

    // Inherit bet amount from previous valid priced line; fall back to Quick Price if none yet
    const activeFallback = lastValidAmount ?? defaultQuickStake;

    const parsed = parseSingleBetLine(
      trimmed,
      currentPosts,
      defaultCurrency,
      exchangeRate,
      `ln_${idx + 1}`,
      activeFallback,
      currentMode
    );

    if (parsed.line) {
      const resolvedLine: TicketLine = {
        ...parsed.line,
        betOrigin: parsed.line.hasExplicitAmount
          ? 'EXPLICIT'
          : lastValidAmount
          ? 'INHERITED'
          : 'QUICK_PRICE',
        channelOrigin: parsed.hasExplicitChannel
          ? 'EXPLICIT'
          : hasStickyOverride
          ? 'STICKY'
          : 'GLOBAL',
      };

      if (parsed.line.hasExplicitAmount) {
        lastValidAmount = {
          currency: parsed.line.currency,
          originalAmount: parsed.line.originalAmount,
        };
      }

      // Sticky Active Channel: when a line specifies an explicit channel override,
      // subsequent lines without explicit channels inherit that active channel selection.
      if (parsed.hasExplicitChannel) {
        currentMode = resolvedLine.betMode ?? 'POST';
        if (currentMode === 'POST' && resolvedLine.posts.length > 0) {
          currentPosts = [...resolvedLine.posts];
        }
        hasStickyOverride = true;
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
    stickyPosts: currentPosts,
    stickyMode: currentMode,
  };
}

export function recalcLineSubtotal(line: TicketLine, exchangeRate: number = 4000): TicketLine {
  const unitBetKHR = convertToKHR(line.originalAmount, line.currency, exchangeRate);
  const slotCount =
    line.betMode === 'LO'
      ? Math.max(1, line.loStations?.length ?? 1)
      : line.posts.length;
  return {
    ...line,
    unitBetKHR,
    lineGrossKHR: calculateLineGrossKHR(line.expandedNumbers.length, unitBetKHR, slotCount),
  };
}

export function computeBatchBreakdownTotals(
  lines: TicketLine[],
  discountPercent: number = 0
): {
  totalExpandedEntries: number;
  grossTotalKHR: number;
  discountAmountKHR: number;
  netTotalKHR: number;
} {
  const totalExpandedEntries = lines.reduce((s, l) => {
    const slotCount = l.betMode === 'LO' ? Math.max(1, l.loStations?.length ?? 1) : l.posts.length;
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

export function formatLinesToShorthand(lines: TicketLine[], defaultPosts?: PostId[]): string {
  const defaultKey = defaultPosts ? formatPostsCompact(defaultPosts) : '';
  return lines
    .map((l) => {
      if (l.betMode === 'LO') {
        const stationSuffix =
          l.loStations &&
          l.loStations.length > 0 &&
          !(l.loStations.length === 1 && l.loStations[0] === 'S1')
            ? ` ${l.loStations.length === 3 ? 'S123' : l.loStations.join('')}`
            : '';
        if (l.hasExplicitAmount === false) {
          return `${l.normalizedCode} lo${stationSuffix}`;
        }
        const amtStr = formatShorthandAmount(l.currency, l.originalAmount);
        return `${l.normalizedCode}-${amtStr} lo${stationSuffix}`;
      }

      const linePostsKey = formatPostsCompact(l.posts);
      const includePosts = !defaultPosts || linePostsKey !== defaultKey;
      if (l.hasExplicitAmount === false) {
        return includePosts && linePostsKey
          ? `${l.normalizedCode} ${linePostsKey}`
          : l.normalizedCode;
      }
      const amtStr = formatShorthandAmount(l.currency, l.originalAmount);
      const sep = l.isPermutation && l.normalizedCode.endsWith('x') ? '' : '-';
      return includePosts && linePostsKey
        ? `${l.normalizedCode}${sep}${amtStr}${linePostsKey}`
        : `${l.normalizedCode}${sep}${amtStr}`;
    })
    .join('\n');
}
