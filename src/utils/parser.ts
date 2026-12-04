import {
  ABCD_POSTS,
  ALL_POSTS,
  BetCurrency,
  BetType,
  ParsedLineResult,
  PostId,
  TicketLine,
} from '../types/lottery';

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
 * Parses post tokens such as "F", "A", "CD", "FABCD", "ABCD", "F A B", "ALL5".
 * Recognizes 'F' (case-insensitive) as the first post (and gracefully maps legacy HO/ហូ to F).
 */
export function parsePostTokens(rawToken: string): PostId[] | null {
  const cleaned = rawToken
    .trim()
    .replace(/[:=]/g, '')
    .replace(/ហូ/g, ' F ')
    .toUpperCase();
  if (!cleaned) return null;

  if (
    cleaned === 'ALL' ||
    cleaned === 'ALL5' ||
    cleaned === 'ALL 5' ||
    cleaned === '5P' ||
    cleaned === 'FABCD'
  ) {
    return [...ALL_POSTS];
  }
  if (cleaned === 'ABCD') {
    return [...ABCD_POSTS];
  }
  if (cleaned === 'HO' || cleaned === 'F') {
    return ['F'];
  }

  // Must not look like a bet number (e.g. 2+ consecutive digits)
  if (/\d{2,}/.test(cleaned)) {
    return null;
  }

  const tokens = cleaned.split(/[\s,+/]+/).filter(Boolean);
  const found: PostId[] = [];

  for (const tok of tokens) {
    if (tok === 'HO' || tok === 'F') {
      if (!found.includes('F')) found.push('F');
    } else if (/^[FABCD]+$/.test(tok)) {
      for (const ch of tok) {
        const p = ch as PostId;
        if (!found.includes(p)) found.push(p);
      }
    } else {
      return null;
    }
  }

  // Sort canonically in F, A, B, C, D order
  if (found.length === 0) return null;
  return ALL_POSTS.filter((p) => found.includes(p));
}

export function parsePostHeader(rawLine: string): PostId[] | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;
  // A header line has no bet number (no 2+ digit sequence unless "ALL 5")
  if (/\d{2,}/.test(trimmed) && !/ALL\s*5/i.test(trimmed)) {
    return null;
  }
  return parsePostTokens(trimmed);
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
  const unitBetKHR =
    currency === 'USD' ? Math.round(originalAmount * rate) : Math.round(originalAmount);

  return { currency, originalAmount, unitBetKHR };
}

function isNumberExprToken(tok: string): boolean {
  return /^(\d{2,3})([xX*+])?$/.test(tok) || /^(\d{2,3})[~-](\d{2,3})([xX*+])?$/.test(tok);
}

export function parseSingleBetLine(
  rawLine: string,
  defaultPosts: PostId[],
  defaultCurrency: BetCurrency = 'KHR',
  exchangeRate: number = 4000,
  idPrefix: string = 'line',
  defaultQuickStake?: QuickStakeOption
): { line?: TicketLine; error?: string } {
  const trimmed = rawLine.trim();
  if (!trimmed) return { error: 'Empty line' };

  let activePosts = [...defaultPosts];
  let expr = trimmed;

  // 1) Support colon prefix e.g. "CD: 34 1,000" or "F: 55 2$" or "CD: 542"
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const maybeHeader = trimmed.slice(0, colonIdx);
    const headerPosts = parsePostTokens(maybeHeader);
    if (headerPosts) {
      activePosts = headerPosts;
      expr = trimmed.slice(colonIdx + 1).trim();
    }
  }

  // Tokenize remaining expression
  const tokens = expr.replace(/[=@]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return { error: 'Format: <number> [amount] [posts] (e.g. 456+, 542 1,000, or 55 2$ A)' };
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
    const fallbackUnitKHR =
      fallbackStake.currency === 'USD'
        ? Math.round(fallbackStake.originalAmount * exchangeRate)
        : Math.round(fallbackStake.originalAmount);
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

    // No amount on this line, check if rest is post tokens (e.g. "542 CD")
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
      error: `Invalid bet amount "${rest[0]}" (use 1,000, 10k, 2$, or leave blank for Quick Price)`,
    };
  };

  let numberToken = '';
  let resolvedResult: ResolvedRest;

  // Detect layout:
  // A) [Number] [Optional Amount] [Optional Posts...]
  // B) [Optional Posts...] [Number] [Optional Amount] [Optional Posts...]
  if (isNumberExprToken(tokens[0])) {
    numberToken = tokens[0];
    resolvedResult = resolveRestTokens(tokens.slice(1));
  } else {
    const numIdx = tokens.findIndex((t) => isNumberExprToken(t));
    if (numIdx > 0) {
      const prefixPosts = parsePostTokens(tokens.slice(0, numIdx).join(' '));
      if (!prefixPosts) {
        return { error: `Unrecognized post selector "${tokens.slice(0, numIdx).join(' ')}"` };
      }
      activePosts = prefixPosts;
      numberToken = tokens[numIdx];
      resolvedResult = resolveRestTokens(tokens.slice(numIdx + 1));
    } else {
      return {
        error: `Invalid number "${tokens[0]}". Use 2 or 3 digits (e.g. 542, 456x, 456+, 20~29).`,
      };
    }
  }

  if (!resolvedResult.ok) {
    return { error: resolvedResult.error };
  }

  const parsedAmount = resolvedResult.amount;
  const hasExplicitAmount = resolvedResult.hasExplicitAmount;
  if (resolvedResult.overridePosts) {
    activePosts = resolvedResult.overridePosts;
  }

  if (resolvedResult.postTokensList.length > 0) {
    const inlinePosts = parsePostTokens(resolvedResult.postTokensList.join(' '));
    if (!inlinePosts) {
      return {
        error: `Invalid posts "${resolvedResult.postTokensList.join(' ')}". Use F, A, B, C, D, CD, or FABCD.`,
      };
    }
    activePosts = inlinePosts;
  }

  if (activePosts.length === 0) {
    return { error: 'Select at least 1 post (F, A, B, C, or D).' };
  }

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
    const lineGrossKHR = expandedNumbers.length * parsedAmount.unitBetKHR * activePosts.length;

    return {
      line: {
        id: `${idPrefix}_${Math.random().toString(36).slice(2, 8)}`,
        rawInput: trimmed,
        normalizedCode: `${startStr}~${endStr}${hasPerm ? 'x' : ''}`,
        betType,
        isPermutation: hasPerm,
        isRange: true,
        expandedNumbers,
        currency: parsedAmount.currency,
        originalAmount: parsedAmount.originalAmount,
        unitBetKHR: parsedAmount.unitBetKHR,
        hasExplicitAmount,
        posts: activePosts,
        lineGrossKHR,
      },
    };
  }

  // Case 2: Single number or permutation e.g. 123x, 456+, 123*, 333, 12x, 34
  const singleMatch = numberToken.match(/^(\d{2,3})([xX*+])?$/);
  if (!singleMatch) {
    return { error: `Invalid number "${numberToken}". Use 2 or 3 digits (e.g. 542, 456x, 456+, 20~29).` };
  }

  const baseDigits = singleMatch[1];
  const isPerm = Boolean(singleMatch[2]);
  const betType: BetType = baseDigits.length === 3 ? '3D' : '2D';
  const expandedNumbers = isPerm ? getUniquePermutations(baseDigits) : [baseDigits];
  const lineGrossKHR = expandedNumbers.length * parsedAmount.unitBetKHR * activePosts.length;

  return {
    line: {
      id: `${idPrefix}_${Math.random().toString(36).slice(2, 8)}`,
      rawInput: trimmed,
      normalizedCode: `${baseDigits}${isPerm ? 'x' : ''}`,
      betType,
      isPermutation: isPerm,
      isRange: false,
      expandedNumbers,
      currency: parsedAmount.currency,
      originalAmount: parsedAmount.originalAmount,
      unitBetKHR: parsedAmount.unitBetKHR,
      hasExplicitAmount,
      posts: activePosts,
      lineGrossKHR,
    },
  };
}

export function parseShorthandBatch(
  rawText: string,
  selectedPosts: PostId[],
  defaultCurrency: BetCurrency = 'KHR',
  exchangeRate: number = 4000,
  defaultQuickStake?: QuickStakeOption
): {
  lines: TicketLine[];
  results: ParsedLineResult[];
  errors: ParsedLineResult[];
} {
  const rawLines = rawText.split(/\r?\n/);
  let currentPosts: PostId[] = [...selectedPosts];
  const lines: TicketLine[] = [];
  const results: ParsedLineResult[] = [];
  const errors: ParsedLineResult[] = [];

  rawLines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    const headerPosts = parsePostHeader(trimmed);
    if (headerPosts) {
      currentPosts = headerPosts;
      results.push({
        lineNumber: idx + 1,
        rawLine: trimmed,
        isHeaderOnly: true,
        headerPosts,
      });
      return;
    }

    const parsed = parseSingleBetLine(
      trimmed,
      currentPosts,
      defaultCurrency,
      exchangeRate,
      `ln_${idx + 1}`,
      defaultQuickStake
    );

    const res: ParsedLineResult = {
      lineNumber: idx + 1,
      rawLine: trimmed,
      isHeaderOnly: false,
      line: parsed.line,
      error: parsed.error,
    };

    results.push(res);
    if (parsed.line) {
      lines.push(parsed.line);
    } else if (parsed.error) {
      errors.push(res);
    }
  });

  return { lines, results, errors };
}

export function recalcLineSubtotal(line: TicketLine, exchangeRate: number = 4000): TicketLine {
  const unitBetKHR =
    line.currency === 'USD'
      ? Math.round(line.originalAmount * exchangeRate)
      : Math.round(line.originalAmount);
  return {
    ...line,
    unitBetKHR,
    lineGrossKHR: line.expandedNumbers.length * unitBetKHR * line.posts.length,
  };
}

export function formatLinesToShorthand(lines: TicketLine[], defaultPosts?: PostId[]): string {
  const defaultKey = defaultPosts ? ALL_POSTS.filter((p) => defaultPosts.includes(p)).join('') : '';
  return lines
    .map((l) => {
      const linePostsKey = ALL_POSTS.filter((p) => l.posts.includes(p)).join('');
      const includePosts = !defaultPosts || linePostsKey !== defaultKey;
      if (l.hasExplicitAmount === false) {
        return includePosts && linePostsKey
          ? `${l.normalizedCode} ${linePostsKey}`
          : l.normalizedCode;
      }
      const amtStr = formatShorthandAmount(l.currency, l.originalAmount);
      return includePosts && linePostsKey
        ? `${l.normalizedCode} ${amtStr} ${linePostsKey}`
        : `${l.normalizedCode} ${amtStr}`;
    })
    .join('\n');
}
