import { BatchOrder, LedgerPayment } from '../types/pos';

export class PaymentReversalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentReversalError';
  }
}

export interface PaymentReversalResult {
  payments: LedgerPayment[];
  orders: BatchOrder[];
  reversal: LedgerPayment;
}

/**
 * Reverses an order-allocated customer collection without deleting its source record.
 * Legacy unallocated collections and outgoing settlements are intentionally not reversible here.
 */
export function reverseCreditCollection(
  payments: LedgerPayment[],
  orders: BatchOrder[],
  paymentId: string,
  reason: string,
  now = new Date().toISOString()
): PaymentReversalResult {
  const normalizedReason = reason.trim();
  if (!normalizedReason) {
    throw new PaymentReversalError('A reason is required to reverse a payment.');
  }

  const original = payments.find((payment) => payment.id === paymentId);
  if (!original) {
    throw new PaymentReversalError('The selected payment could not be found.');
  }
  if (original.direction !== 'COLLECT_CREDIT') {
    throw new PaymentReversalError('Only customer credit collections can be reversed here.');
  }
  if (!original.allocations?.length) {
    throw new PaymentReversalError(
      'This legacy collection has no order allocation. It must be reconciled manually before correction.'
    );
  }
  if (payments.some((payment) => payment.reversalOfPaymentId === original.id)) {
    throw new PaymentReversalError('This payment has already been reversed.');
  }

  const allocationTotals = new Map<string, number>();
  for (const allocation of original.allocations) {
    if (!allocation.orderId || !Number.isSafeInteger(allocation.amountKHR) || allocation.amountKHR <= 0) {
      throw new PaymentReversalError('The original payment contains an invalid allocation.');
    }
    allocationTotals.set(
      allocation.orderId,
      (allocationTotals.get(allocation.orderId) ?? 0) + allocation.amountKHR
    );
  }

  const orderById = new Map(orders.map((order) => [order.id, order]));
  for (const [orderId, amountKHR] of allocationTotals) {
    const order = orderById.get(orderId);
    if (!order || order.buyerId !== original.buyerId) {
      throw new PaymentReversalError('A linked order is missing or belongs to another customer.');
    }
    if (!Number.isSafeInteger(order.paidAmountKHR) || order.paidAmountKHR < amountKHR) {
      throw new PaymentReversalError(
        'The order payment balance has changed. Reconcile the order before reversing this collection.'
      );
    }
  }

  const reversal: LedgerPayment = {
    id: `reversal_${original.id}`,
    date: now.slice(0, 10),
    buyerId: original.buyerId,
    buyerName: original.buyerName,
    amountKHR: 0,
    direction: 'REVERSAL',
    reversalOfPaymentId: original.id,
    reversalReason: normalizedReason,
    note: `Reversal of ${original.id}`,
    createdAt: now,
  };

  const updatedOrders = orders.map((order) => {
    const amountKHR = allocationTotals.get(order.id);
    return amountKHR === undefined
      ? order
      : { ...order, paidAmountKHR: order.paidAmountKHR - amountKHR, updatedAt: now };
  });

  return {
    payments: [reversal, ...payments],
    orders: updatedOrders,
    reversal,
  };
}
