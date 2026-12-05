import type { BatchOrder, BuyerProfile } from '../types/pos';

type BuyerBudgetOrder = Pick<BatchOrder, 'id' | 'buyerId' | 'status' | 'netTotalKHR'>;

export interface BuyerSessionStats {
  alreadySpentKHR: number;
  limitKHR: number | null;
  remainingBeforeDraftKHR: number;
  projectedTotalKHR: number;
  overByKHR: number;
}

/** Search buyers by the same visible identity fields used by the POS combobox. */
export function filterBuyers(
  buyers: readonly BuyerProfile[],
  query: string
): BuyerProfile[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return [...buyers];

  return buyers.filter((buyer) => {
    const matchName = buyer.name.toLowerCase().includes(normalizedQuery);
    const matchPhone = (buyer.phone ?? '').toLowerCase().includes(normalizedQuery);
    const matchCode =
      buyer.id.toLowerCase().includes(normalizedQuery) ||
      buyer.role.toLowerCase().includes(normalizedQuery);
    return matchName || matchPhone || matchCode;
  });
}

/** Pure POS customer budget projection, excluding the order currently being edited. */
export function getBuyerSessionStats(
  buyer: BuyerProfile | null | undefined,
  orders: readonly BuyerBudgetOrder[],
  editingOrderId: string | null,
  draftTotalKHR: number
): BuyerSessionStats {
  if (!buyer) {
    return {
      alreadySpentKHR: 0,
      limitKHR: null,
      remainingBeforeDraftKHR: Infinity,
      projectedTotalKHR: 0,
      overByKHR: 0,
    };
  }

  const alreadySpentKHR = orders
    .filter(
      (order) =>
        order.status === 'ACTIVE' &&
        order.buyerId === buyer.id &&
        order.id !== editingOrderId
    )
    .reduce((sum, order) => sum + order.netTotalKHR, 0);

  const limitKHR = buyer.sessionBudgetLimitKHR;
  const projectedTotalKHR = alreadySpentKHR + draftTotalKHR;
  const remainingBeforeDraftKHR =
    limitKHR !== null ? Math.max(0, limitKHR - alreadySpentKHR) : Infinity;
  const overByKHR =
    limitKHR !== null ? Math.max(0, projectedTotalKHR - limitKHR) : 0;

  return {
    alreadySpentKHR,
    limitKHR,
    remainingBeforeDraftKHR,
    projectedTotalKHR,
    overByKHR,
  };
}
