import { ALL_POSTS, ABCD_POSTS, getSessionPosts, OrderLine, PostId, SessionId } from '../types/pos';
import { recalcLineSubtotal } from './parser';
import type { LoRuleInput } from './settlementEngine';

/**
 * Pure POS line-edit operations for session posts,
 * Lo (ឡូ) mode, bet rate stepping, and KHR/USD currency toggling.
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
  return lines.map((line) => {
    if (line.id !== lineId) return line;
    if (line.currency === 'KHR') {
      const usdAmt = Math.max(1, Math.round((line.originalAmount / rate) * 100) / 100);
      return recalcLineSubtotal(
        { ...line, currency: 'USD', originalAmount: usdAmt, hasExplicitAmount: true },
        rate,
        session,
        loRuleInput
      );
    }
    const khrAmt = Math.max(100, Math.round((line.originalAmount * rate) / 100) * 100);
    return recalcLineSubtotal(
      { ...line, currency: 'KHR', originalAmount: khrAmt, hasExplicitAmount: true },
      rate,
      session,
      loRuleInput
    );
  });
}
