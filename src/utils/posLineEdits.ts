import { ALL_POSTS, ALL_REGIONS, ABCD_POSTS, OrderLine, PostId, RegionId } from '../types/pos';
import { recalcLineSubtotal } from './parser';

/**
 * Pure POS line-edit operations. These deliberately preserve the existing
 * operator-facing stepping, allocation defaults, and FX conversion behavior.
 */
export function toggleLinePost(lines: OrderLine[], lineId: string, post: PostId, rate: number): OrderLine[] {
  return lines.map((line) => {
    if (line.id !== lineId) return line;
    const basePosts = line.allocationMode === 'STANDARD' ? [] : line.posts;
    const exists = basePosts.includes(post);
    const nextPosts = exists
      ? basePosts.filter((candidate) => candidate !== post)
      : ALL_POSTS.filter((candidate) => basePosts.includes(candidate) || candidate === post);
    return recalcLineSubtotal(
      { ...line, allocationMode: 'CHANNEL', posts: nextPosts, standardRegions: undefined },
      rate
    );
  });
}

export function toggleLineStandardMode(
  lines: OrderLine[],
  lineId: string,
  selectedPosts: PostId[],
  rate: number
): OrderLine[] {
  return lines.map((line) => {
    if (line.id !== lineId) return line;
    if (line.allocationMode === 'STANDARD') {
      const restoredPosts =
        line.posts.length > 0
          ? line.posts
          : selectedPosts.length > 0
          ? [...selectedPosts]
          : [...ABCD_POSTS];
      return recalcLineSubtotal(
        { ...line, allocationMode: 'CHANNEL', posts: restoredPosts, standardRegions: undefined },
        rate
      );
    }
    return recalcLineSubtotal(
      { ...line, allocationMode: 'STANDARD', posts: [], standardRegions: ['S1'] },
      rate
    );
  });
}

export function toggleLineStandardRegion(
  lines: OrderLine[],
  lineId: string,
  regionId: RegionId,
  rate: number
): OrderLine[] {
  return lines.map((line) => {
    if (line.id !== lineId) return line;
    const current: RegionId[] =
      line.standardRegions && line.standardRegions.length > 0 ? line.standardRegions : ['S1'];
    const exists = current.includes(regionId);
    const next = exists
      ? current.filter((region) => region !== regionId)
      : ALL_REGIONS.filter((region) => current.includes(region) || region === regionId);
    if (next.length === 0) return line;
    return recalcLineSubtotal(
      { ...line, allocationMode: 'STANDARD', posts: [], standardRegions: next },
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
