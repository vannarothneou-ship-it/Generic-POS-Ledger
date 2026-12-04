import {
  ABCD_POSTS,
  ALL_POSTS,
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

export function parsePostHeader(rawLine: string): PostId[] | null {
  const cleaned = rawLine.trim().replace(/[:=]/g, '').toUpperCase();
  if (!cleaned) return null;

  // Check if line contains digits (if it has 2-3 digit bet numbers, it's not a pure post header)
  if (/\d{2,3}/.test(cleaned) && !/ALL\s*5/.test(cleaned)) {
    return null;
  }

  if (cleaned === 'ALL' || cleaned === 'ALL5' || cleaned === 'ALL 5' || cleaned === '5P') {
    return [...ALL_POSTS];
  }
  if (cleaned === 'ABCD') {
    return [...ABCD_POSTS];
  }
  if (cleaned === 'HO' || cleaned === 'ហូ') {
    return ['HO'];
  }

  // Parse combinations like "HO A B", "ABC", "A,B,C", "ហូABCD"
  let working = rawLine.trim().replace(/[:=]/g, '').replace(/ហូ/g, ' HO ').toUpperCase();
  const tokens = working.split(/[\s,+/]+/).filter(Boolean);
  const found: PostId[] = [];

  for (const tok of tokens) {
    if (tok === 'HO') {
      if (!found.includes('HO')) found.push('HO');
    } else if (/^[ABCD]+$/.test(tok)) {
      for (const ch of tok) {
        const p = ch as PostId;
        if (!found.includes(p)) found.push(p);
      }
    } else {
      return null;
    }
  }

  return found.length > 0 ? found : null;
}

function parseAmountToken(token: string, inputCurrency: 'KHR' | 'USD', rate: number): number | null {
  const cleaned = token.trim().toLowerCase().replace(/[,៛$]/g, '');
  if (!cleaned) return null;

  let value = Number.NaN;
  if (cleaned.endsWith('k')) {
    const num = Number(cleaned.slice(0, -1));
    if (!Number.isNaN(num)) value = num * 1000;
  } else {
    value = Number(cleaned);
  }

  if (!Number.isFinite(value) || value <= 0) return null;

  if (inputCurrency === 'USD') {
    return Math.round(value * rate);
  }
  return Math.round(value);
}

export function parseSingleBetLine(
  rawLine: string,
  defaultPosts: PostId[],
  inputCurrency: 'KHR' | 'USD' = 'KHR',
  exchangeRate: number = 4000,
  idPrefix: string = 'line'
): { line?: TicketLine; error?: string } {
  const trimmed = rawLine.trim();
  if (!trimmed) return { error: 'Empty line' };

  // Support optional inline post prefix e.g. "ABCD: 123x 200" or "HO 34 1000"
  let activePosts = [...defaultPosts];
  let expr = trimmed;

  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const maybeHeader = trimmed.slice(0, colonIdx);
    const headerPosts = parsePostHeader(maybeHeader);
    if (headerPosts) {
      activePosts = headerPosts;
      expr = trimmed.slice(colonIdx + 1).trim();
    }
  }

  if (activePosts.length === 0) {
    return { error: 'Select at least 1 post (ហូ, A, B, C, or D).' };
  }

  // Normalize separators (=, @, whitespace)
  const parts = expr.replace(/[=@]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) {
    return { error: 'Format: <number> <amount> (e.g. 123x 200 or 20~29 500)' };
  }

  const numberToken = parts[0];
  const amountToken = parts.slice(1).join('');

  const unitBetKHR = parseAmountToken(amountToken, inputCurrency, exchangeRate);
  if (unitBetKHR === null || unitBetKHR <= 0) {
    return { error: `Invalid bet amount "${parts.slice(1).join(' ')}"` };
  }

  // Case 1: Range syntax e.g. 20~29 or 00~09 or 100~105 or 20-29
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
    const lineGrossKHR = expandedNumbers.length * unitBetKHR * activePosts.length;

    return {
      line: {
        id: `${idPrefix}_${Math.random().toString(36).slice(2, 8)}`,
        rawInput: trimmed,
        normalizedCode: `${startStr}~${endStr}${hasPerm ? 'x' : ''}`,
        betType,
        isPermutation: hasPerm,
        isRange: true,
        expandedNumbers,
        unitBetKHR,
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
  const lineGrossKHR = expandedNumbers.length * unitBetKHR * activePosts.length;

  return {
    line: {
      id: `${idPrefix}_${Math.random().toString(36).slice(2, 8)}`,
      rawInput: trimmed,
      normalizedCode: `${baseDigits}${isPerm ? 'x' : ''}`,
      betType,
      isPermutation: isPerm,
      isRange: false,
      expandedNumbers,
      unitBetKHR,
      posts: activePosts,
      lineGrossKHR,
    },
  };
}

export function parseShorthandBatch(
  rawText: string,
  selectedPosts: PostId[],
  inputCurrency: 'KHR' | 'USD' = 'KHR',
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
      inputCurrency,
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

export function recalcLineSubtotal(line: TicketLine): TicketLine {
  return {
    ...line,
    lineGrossKHR: line.expandedNumbers.length * line.unitBetKHR * line.posts.length,
  };
}

export function formatLinesToShorthand(lines: TicketLine[]): string {
  return lines.map((l) => `${l.normalizedCode} ${l.unitBetKHR}`).join('\n');
}
