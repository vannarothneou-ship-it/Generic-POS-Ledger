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

export function parseInlineAmount(
  token: string,
  defaultCurrency: BetCurrency,
  rate: number
): { currency: BetCurrency; originalAmount: number; unitBetKHR: number } | null {
  const trimmed = token.trim();
  if (!trimmed) return null;

  const hasDollar = trimmed.includes('$') || /usd/i.test(trimmed);
  const hasRiel = trimmed.includes('៛') || /khr/i.test(trimmed);

  const currency: BetCurrency = hasDollar
    ? 'USD'
    : hasRiel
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
  return /^(\d{2,3})([xX*])?$/.test(tok) || /^(\d{2,3})[~-](\d{2,3})([xX*])?$/.test(tok);
}

export function parseSingleBetLine(
  rawLine: string,
  defaultPosts: PostId[],
  defaultCurrency: BetCurrency = 'KHR',
  exchangeRate: number = 4000,
  idPrefix: string = 'line'
): { line?: TicketLine; error?: string } {
  const trimmed = rawLine.trim();
  if (!trimmed) return { error: 'Empty line' };

  let activePosts = [...defaultPosts];
  let expr = trimmed;

  // 1) Support colon prefix e.g. "CD: 34 1000" or "F: 55 2$"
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
  if (tokens.length < 2) {
    return { error: 'Format: <number> <amount> [posts] (e.g. 123x 200 or 34 1000 CD or 55 2$ A)' };
  }

  // Detect layout:
  // A) [Number] [Amount] [Optional Posts...]
  // B) [Optional Posts...] [Number] [Amount]
  let numberToken = '';
  let amountToken = '';
  let postTokensList: string[] = [];

  if (isNumberExprToken(tokens[0])) {
    numberToken = tokens[0];
    amountToken = tokens[1];
    postTokensList = tokens.slice(2);
  } else {
    // Look for the first token that is a number expression
    const numIdx = tokens.findIndex((t) => isNumberExprToken(t));
    if (numIdx > 0 && numIdx + 1 < tokens.length) {
      const prefixPosts = parsePostTokens(tokens.slice(0, numIdx).join(' '));
      if (!prefixPosts) {
        return { error: `Unrecognized post selector "${tokens.slice(0, numIdx).join(' ')}"` };
      }
      activePosts = prefixPosts;
      numberToken = tokens[numIdx];
      amountToken = tokens[numIdx + 1];
      postTokensList = tokens.slice(numIdx + 2);
    } else {
      return {
        error: `Invalid number "${tokens[0]}". Use 2 or 3 digits (e.g. 34, 12x, 123x, 20~29).`,
      };
    }
  }

  if (postTokensList.length > 0) {
    const inlinePosts = parsePostTokens(postTokensList.join(' '));
    if (!inlinePosts) {
      return { error: `Invalid posts "${postTokensList.join(' ')}". Use F, A, B, C, D, CD, or FABCD.` };
    }
    activePosts = inlinePosts;
  }

  if (activePosts.length === 0) {
    return { error: 'Select at least 1 post (F, A, B, C, or D).' };
  }

  const parsedAmount = parseInlineAmount(amountToken, defaultCurrency, exchangeRate);
  if (!parsedAmount) {
    return { error: `Invalid bet amount "${amountToken}"` };
  }

  // Case 1: Range syntax e.g. 20~29 or 00~09 or 100~105
  const rangeMatch = numberToken.match(/^(\d{2,3})[~-](\d{2,3})([xX*])?$/);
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
        posts: activePosts,
        lineGrossKHR,
      },
    };
  }

  // Case 2: Single number or permutation e.g. 123x, 123*, 333, 12x, 34
  const singleMatch = numberToken.match(/^(\d{2,3})([xX*])?$/);
  if (!singleMatch) {
    return { error: `Invalid number "${numberToken}". Use 2 or 3 digits (e.g. 34, 12x, 123x, 20~29).` };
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
      posts: activePosts,
      lineGrossKHR,
    },
  };
}

export function parseShorthandBatch(
  rawText: string,
  selectedPosts: PostId[],
  defaultCurrency: BetCurrency = 'KHR',
  exchangeRate: number = 4000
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
      `ln_${idx + 1}`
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
      const amtStr = l.currency === 'USD' ? `${l.originalAmount}$` : `${l.originalAmount}`;
      const linePostsKey = ALL_POSTS.filter((p) => l.posts.includes(p)).join('');
      const includePosts = !defaultPosts || linePostsKey !== defaultKey;
      return includePosts && linePostsKey
        ? `${l.normalizedCode} ${amtStr} ${linePostsKey}`
        : `${l.normalizedCode} ${amtStr}`;
    })
    .join('\n');
}
