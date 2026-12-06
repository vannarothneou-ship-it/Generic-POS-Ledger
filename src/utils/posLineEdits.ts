import { ALL_POSTS, ABCD_POSTS, OrderLine, PostId } from '../types/pos';
import { recalcLineSubtotal } from './parser';

/**
 * Pure POS line-edit operations for posts ['ហូ', 'A', 'B', 'C', 'D'],
 * Lo (ឡូ) mode, bet rate stepping, and KHR/USD currency toggling.
 */
export function toggleLinePost(lines: OrderLine[], lineId: string, post: PostId, rate: number): OrderLine[] {
  return lines.map((line) => {
    if (line.id !== lineId) return line;
    const basePosts = line.allocationMode === 'LO' ? [] : line.posts;
    const exists = basePosts.includes(post);
    const nextPosts = exists
      ? basePosts.filter((candidate) => candidate !== post)
      : ALL_POSTS.filter((candidate) => basePosts.includes(candidate) || candidate === post);
    return recalcLineSubtotal(
      { ...line, allocationMode: 'CHANNEL', posts: nextPosts, loRegions: undefined },
      rate
    );
  });
}

export function toggleLineLoMode(
  lines: OrderLine[],
  lineId: string,
  selectedPosts: PostId[],
  rate: number
): OrderLine[] {
  return lines.map((line) => {
    if (line.id !== lineId) return line;
    if (line.allocationMode === 'LO') {
      const restoredPosts =
        line.posts.length > 0
          ? line.posts
          : selectedPosts.length > 0
          ? [...selectedPosts]
          : [...ABCD_POSTS];
      return recalcLineSubtotal(
        { ...line, allocationMode: 'CHANNEL', posts: restoredPosts, loRegions: undefined },
        rate
      );
    }
    return recalcLineSubtotal(
      { ...line, allocationMode: 'LO', posts: [], loRegions: ['S1'] },
      rate
    );
  });
}

export function stepLineRate(
  lines: OrderLine[],
  lineId: string,
  direction: -1 | 1,
  rate: number
): OrderLine[] {
  return lines.map((line) => {
    if (line.id !== lineId) return line;
    if (line.currency === 'USD') {
      const nextAmt = Math.max(1, Math.round((line.originalAmount + direction * 1) * 100) / 100);
      return recalcLineSubtotal({ ...line, originalAmount: nextAmt, hasExplicitAmount: true }, rate);
    }
    const step =
      line.originalAmount > 10000 || (line.originalAmount === 10000 && direction > 0)
        ? 1000
        : line.originalAmount > 1000 || (line.originalAmount === 1000 && direction > 0)
        ? 500
        : 100;
    const nextAmt = Math.max(100, line.originalAmount + direction * step);
    return recalcLineSubtotal({ ...line, originalAmount: nextAmt, hasExplicitAmount: true }, rate);
  });
}

export function toggleLineCurrency(lines: OrderLine[], lineId: string, rate: number): OrderLine[] {
  return lines.map((line) => {
    if (line.id !== lineId) return line;
    if (line.currency === 'KHR') {
      const usdAmt = Math.max(1, Math.round((line.originalAmount / rate) * 100) / 100);
      return recalcLineSubtotal(
        { ...line, currency: 'USD', originalAmount: usdAmt, hasExplicitAmount: true },
        rate
      );
    }
    const khrAmt = Math.max(100, Math.round((line.originalAmount * rate) / 100) * 100);
    return recalcLineSubtotal(
      { ...line, currency: 'KHR', originalAmount: khrAmt, hasExplicitAmount: true },
      rate
    );
  });
}
