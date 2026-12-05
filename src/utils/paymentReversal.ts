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
  const normalizedReason = typeof reason === 'string' ? reason.trim() : '';
  if (!normalizedReason) {
    throw new PaymentReversalError('A reason is required to reverse a payment.');
  }

  const matches = payments.filter((payment) => payment.id === paymentId);
  if (matches.length === 0) {
    throw new PaymentReversalError('The selected payment could not be found.');
  }
  if (matches.length !== 1) {
    throw new PaymentReversalError('The selected payment ID is duplicated. Reconcile the ledger before reversing it.');
  }
  const original = matches[0];
  if (original.direction !== 'COLLECT_CREDIT') {
    throw new PaymentReversalError('Only customer credit collections can be reversed here.');
  }
  if (!Number.isSafeInteger(original.amountKHR) || original.amountKHR <= 0) {
    throw new PaymentReversalError('The original payment amount is invalid.');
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
  let allocatedTotalKHR = 0;
  for (const allocation of original.allocations) {
    if (
      typeof allocation.orderId !== 'string' ||
      !allocation.orderId.trim() ||
      !Number.isSafeInteger(allocation.amountKHR) ||
      allocation.amountKHR <= 0
    ) {
      throw new PaymentReversalError('The original payment contains an invalid allocation.');
    }
    const nextForOrder = (allocationTotals.get(allocation.orderId) ?? 0) + allocation.amountKHR;
    allocatedTotalKHR += allocation.amountKHR;
    if (!Number.isSafeInteger(nextForOrder) || !Number.isSafeInteger(allocatedTotalKHR)) {
      throw new PaymentReversalError('The original payment allocations exceed the supported amount.');
    }
    allocationTotals.set(allocation.orderId, nextForOrder);
  }
  if (allocatedTotalKHR !== original.amountKHR) {
    throw new PaymentReversalError(
      'The original payment amount does not match its allocations. Reconcile the ledger before reversing it.'
    );
  }

  const orderById = new Map<string, BatchOrder>();
  for (const order of orders) {
    if (!order.id || orderById.has(order.id)) {
      throw new PaymentReversalError('Order records contain a missing or duplicate order ID.');
    }
    orderById.set(order.id, order);
  }
  for (const [orderId, amountKHR] of allocationTotals) {
    const order = orderById.get(orderId);
    if (!order || order.buyerId !== original.buyerId) {
      throw new PaymentReversalError('A linked order is missing or belongs to another customer.');
    }
    if (
      !Number.isSafeInteger(order.netTotalKHR) ||
      order.netTotalKHR < 0 ||
      !Number.isSafeInteger(order.paidAmountKHR) ||
      order.paidAmountKHR < amountKHR ||
      order.paidAmountKHR > order.netTotalKHR
    ) {
      throw new PaymentReversalError(
        'The order payment balance has changed or is invalid. Reconcile the order before reversing this collection.'
      );
    }
  }

  const reversalId = `reversal_${original.id}`;
  if (payments.some((payment) => payment.id === reversalId)) {
    throw new PaymentReversalError('The reversal event ID already exists. Reconcile the ledger before continuing.');
  }
  const reversal: LedgerPayment = {
    id: reversalId,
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
