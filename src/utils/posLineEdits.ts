import {
  ALL_POSTS,
  ABCD_POSTS,
  getSessionPosts,
  OrderCurrency,
  OrderLine,
  PostId,
  SessionId,
} from '../types/pos';
import { parseSingleOrderLine, QuickRateOption, recalcLineSubtotal } from './parser';
import type { LoRuleInput } from './settlementEngine';

/**
 * Pure POS line-edit operations for session posts,
 * Lo (ឡូ) mode, bet rate stepping, KHR/USD currency toggling,
 * drag-hold post toggling, and inline row shorthand replacement.
 */
export function toggleLinePost(
  lines: OrderLine[],
  lineId: string,
  post: PostId,
  rate: number,
  session: SessionId = 'PM_1630',
  loRuleInput?: LoRuleInput
): OrderLine[] {
  const allowedPosts = getSessionPosts(session);
  if (!allowedPosts.includes(post)) {
    return lines;
  }
  return lines.map((line) => {
    if (line.id !== lineId) return line;
    const basePosts = (line.allocationMode === 'LO' ? [] : line.posts).filter((p) =>
      allowedPosts.includes(p)
    );
    const exists = basePosts.includes(post);
    const nextPosts = exists
      ? basePosts.filter((candidate) => candidate !== post)
      : ALL_POSTS.filter(
          (candidate) =>
            allowedPosts.includes(candidate) &&
            (basePosts.includes(candidate) || candidate === post)
        );
    return recalcLineSubtotal(
      { ...line, allocationMode: 'CHANNEL', posts: nextPosts, loRegions: undefined },
      rate,
      session,
      loRuleInput
    );
  });
}

export function setLinePostActive(
  lines: OrderLine[],
  lineId: string,
  post: PostId,
  active: boolean,
  rate: number,
  session: SessionId = 'PM_1630',
  loRuleInput?: LoRuleInput
): OrderLine[] {
  const allowedPosts = getSessionPosts(session);
  if (!allowedPosts.includes(post)) {
    return lines;
  }
  return lines.map((line) => {
    if (line.id !== lineId) return line;
    const basePosts = (line.allocationMode === 'LO' ? [] : line.posts).filter((p) =>
      allowedPosts.includes(p)
    );
    const alreadyActive = line.allocationMode !== 'LO' && basePosts.includes(post);
    if (alreadyActive === active) return line;

    const nextPosts = active
      ? ALL_POSTS.filter(
          (candidate) =>
            allowedPosts.includes(candidate) &&
            (basePosts.includes(candidate) || candidate === post)
        )
      : basePosts.filter((candidate) => candidate !== post);

    return recalcLineSubtotal(
      { ...line, allocationMode: 'CHANNEL', posts: nextPosts, loRegions: undefined },
      rate,
      session,
      loRuleInput
    );
  });
}

export function toggleLineLoMode(
  lines: OrderLine[],
  lineId: string,
  selectedPosts: PostId[],
  rate: number,
  session: SessionId = 'PM_1630',
  loRuleInput?: LoRuleInput
): OrderLine[] {
  const allowedPosts = getSessionPosts(session);
  return lines.map((line) => {
    if (line.id !== lineId) return line;
    if (line.allocationMode === 'LO') {
      const candidate = line.posts.length > 0 ? line.posts : selectedPosts;
      const filtered = candidate.filter((p) => allowedPosts.includes(p));
      const restoredPosts = filtered.length > 0 ? filtered : [...ABCD_POSTS];
      return recalcLineSubtotal(
        { ...line, allocationMode: 'CHANNEL', posts: restoredPosts, loRegions: undefined },
        rate,
        session,
        loRuleInput
      );
    }
    return recalcLineSubtotal(
      { ...line, allocationMode: 'LO', posts: [], loRegions: ['S1'] },
      rate,
      session,
      loRuleInput
    );
  });
}

export function stepLineRate(
  lines: OrderLine[],
  lineId: string,
  direction: -1 | 1,
  rate: number,
  session: SessionId = 'PM_1630',
  loRuleInput?: LoRuleInput
): OrderLine[] {
  return lines.map((line) => {
    if (line.id !== lineId) return line;
    if (line.currency === 'USD') {
      const nextAmt = Math.max(1, Math.round((line.originalAmount + direction * 1) * 100) / 100);
      return recalcLineSubtotal(
        { ...line, originalAmount: nextAmt, hasExplicitAmount: true },
        rate,
        session,
        loRuleInput
      );
    }
    const step =
      line.originalAmount > 10000 || (line.originalAmount === 10000 && direction > 0)
        ? 1000
        : line.originalAmount > 1000 || (line.originalAmount === 1000 && direction > 0)
        ? 500
        : 100;
    const nextAmt = Math.max(100, line.originalAmount + direction * step);
    return recalcLineSubtotal(
      { ...line, originalAmount: nextAmt, hasExplicitAmount: true },
      rate,
      session,
      loRuleInput
    );
  });
}

export function toggleLineCurrency(
  lines: OrderLine[],
  lineId: string,
  rate: number,
  session: SessionId = 'PM_1630',
  loRuleInput?: LoRuleInput
): OrderLine[] {
  const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 4000;
  return lines.map((line) => {
    if (line.id !== lineId) return line;
    if (line.currency === 'KHR') {
      const usdAmt = Math.max(0.25, Math.round((line.originalAmount / safeRate) * 100) / 100);
      return recalcLineSubtotal(
        { ...line, currency: 'USD', originalAmount: usdAmt, hasExplicitAmount: true },
        safeRate,
        session,
        loRuleInput
      );
    }
    const khrAmt = Math.max(100, Math.round((line.originalAmount * safeRate) / 100) * 100);
    return recalcLineSubtotal(
      { ...line, currency: 'KHR', originalAmount: khrAmt, hasExplicitAmount: true },
      safeRate,
      session,
      loRuleInput
    );
  });
}

export function replaceLineFromShorthand(
  lines: OrderLine[],
  lineId: string,
  rawShorthand: string,
  defaultPosts: PostId[],
  defaultCurrency: OrderCurrency,
  rate: number,
  quickDefaultRate: QuickRateOption,
  session: SessionId = 'PM_1630',
  loRuleInput?: LoRuleInput
): { lines: OrderLine[]; error?: string } {
  const existing = lines.find((l) => l.id === lineId);
  if (!existing) return { lines, error: 'Line not found.' };

  const fallbackPosts =
    existing.allocationMode === 'LO' ? defaultPosts : existing.posts.length > 0 ? existing.posts : defaultPosts;
  const parsed = parseSingleOrderLine(
    rawShorthand,
    fallbackPosts,
    defaultCurrency,
    rate,
    'edit',
    {
      currency: existing.currency ?? quickDefaultRate.currency,
      originalAmount: existing.originalAmount || quickDefaultRate.originalAmount,
    },
    existing.allocationMode ?? 'CHANNEL',
    session,
    loRuleInput
  );

  if (!parsed.line) {
    return { lines, error: parsed.error ?? 'Invalid shorthand line.' };
  }

  const nextLine: OrderLine = {
    ...parsed.line,
    id: existing.id,
  };

  return {
    lines: lines.map((l) => (l.id === lineId ? nextLine : l)),
  };
}
