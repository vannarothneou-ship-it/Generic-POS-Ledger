import { ALL_POSTS, BatchOrder, PostId } from '../types/pos';

type CashflowScope = 'PM_1630' | 'EV_1830' | 'COMBINED';
type CashflowBreakdownOrder = Pick<BatchOrder, 'date' | 'session' | 'status' | 'lines'>;

/** Read-only date/session-scoped post and tier breakdown. */
export function getCashflowBreakdown(
  orders: CashflowBreakdownOrder[],
  selectedDate: string,
  scope: CashflowScope
): {
  byPost: Record<PostId, number>;
  loVolumeKHR: number;
  grossT2: number;
  grossT3: number;
  total: number;
} {
  const scopedOrders = orders.filter((order) => {
    if (order.status !== 'ACTIVE' || order.date !== selectedDate) return false;
    if (scope === 'PM_1630') return order.session === 'PM_1630';
    if (scope === 'EV_1830') return order.session === 'EV_1830';
    return true;
  });

  const byPost = {} as Record<PostId, number>;
  for (const post of ALL_POSTS) byPost[post] = 0;

  let loVolumeKHR = 0;
  let grossT2 = 0;
  let grossT3 = 0;

  for (const order of scopedOrders) {
    for (const line of order.lines) {
      if (line.skuTier === 'TIER_2') grossT2 += line.lineGrossKHR;
      else grossT3 += line.lineGrossKHR;

      if (line.allocationMode === 'LO') {
        loVolumeKHR += line.lineGrossKHR;
        continue;
      }

      const perPostGross = line.expandedNumbers.length * line.unitRateKHR;
      for (const post of line.posts) {
        if (post in byPost) byPost[post] += perPostGross;
      }
    }
  }

  return { byPost, loVolumeKHR, grossT2, grossT3, total: grossT2 + grossT3 };
}
