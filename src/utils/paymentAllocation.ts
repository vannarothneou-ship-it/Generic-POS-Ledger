import { BatchOrder, PaymentAllocation } from '../types/pos';

export class PaymentAllocationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentAllocationError';
  }
}

export interface CreditAllocationResult {
  allocations: PaymentAllocation[];
  orders: BatchOrder[];
  allocatedAmountKHR: number;
}

export function allocateCreditPayment(
  orders: BatchOrder[],
  buyerId: string,
  amountKHR: number,
  priorUnallocatedCollectionsKHR = 0,
  now = new Date().toISOString(),
  targetOrderId?: string
): CreditAllocationResult {
  if (typeof buyerId !== 'string' || !buyerId.trim()) {
    throw new PaymentAllocationError('A valid customer is required.');
  }
  if (!Number.isSafeInteger(amountKHR) || amountKHR <= 0) {
    throw new PaymentAllocationError('Payment amount must be a positive whole-riel amount.');
  }

  if (!Number.isSafeInteger(priorUnallocatedCollectionsKHR) || priorUnallocatedCollectionsKHR < 0) {
    throw new PaymentAllocationError('Previously recorded collections are invalid.');
  }

  const allOrderIds = new Set<string>();
  for (const order of orders) {
    if (typeof order.id !== 'string' || !order.id.trim() || allOrderIds.has(order.id)) {
      throw new PaymentAllocationError('Order records contain a missing or duplicate order ID.');
    }
    allOrderIds.add(order.id);
  }

  const eligibleOrders = orders.filter(
    (order) => order.status === 'ACTIVE' && order.buyerId === buyerId && order.paymentMode === 'CREDIT'
  );
  const seenOrderIds = new Set<string>();
  for (const order of eligibleOrders) {
    if (!order.id || seenOrderIds.has(order.id)) {
      throw new PaymentAllocationError('Customer credit orders contain a missing or duplicate order ID.');
    }
    seenOrderIds.add(order.id);
    if (
      !Number.isSafeInteger(order.netTotalKHR) ||
      order.netTotalKHR < 0 ||
      !Number.isSafeInteger(order.paidAmountKHR) ||
      order.paidAmountKHR < 0 ||
      order.paidAmountKHR > order.netTotalKHR
    ) {
      throw new PaymentAllocationError(
        `Order ${order.id} has an invalid paid or outstanding balance. Reconcile it before recording a collection.`
      );
    }
  }

  const eligible = eligibleOrders
    .map((order) => ({
      order,
      outstanding: order.netTotalKHR - order.paidAmountKHR,
    }))
    .filter((entry) => entry.outstanding > 0)
    .sort((a, b) => {
      const dateOrder = a.order.date.localeCompare(b.order.date);
      if (dateOrder !== 0) return dateOrder;
      const createdOrder = a.order.createdAt.localeCompare(b.order.createdAt);
      return createdOrder !== 0 ? createdOrder : a.order.id.localeCompare(b.order.id);
    });

  // Apply legacy unallocated collections virtually in the same FIFO order so
  // later allocations do not assign the same outstanding amount twice.
  let legacyRemaining = priorUnallocatedCollectionsKHR;
  for (const entry of eligible) {
    if (legacyRemaining === 0) break;
    const offset = Math.min(legacyRemaining, entry.outstanding);
    entry.outstanding -= offset;
    legacyRemaining -= offset;
  }

  if (legacyRemaining > 0) {
    throw new PaymentAllocationError(
      'Previously recorded unallocated collections exceed the customer’s outstanding credit. Reconcile the ledger before recording another payment.'
    );
  }

  const remainingEligible = eligible.filter((entry) => entry.outstanding > 0);
  if (targetOrderId) {
    const targetIdx = remainingEligible.findIndex((entry) => entry.order.id === targetOrderId);
    if (targetIdx > 0) {
      const [targeted] = remainingEligible.splice(targetIdx, 1);
      remainingEligible.unshift(targeted);
    }
  }

  let totalOutstanding = 0;
  for (const entry of remainingEligible) {
    totalOutstanding += entry.outstanding;
    if (!Number.isSafeInteger(totalOutstanding)) {
      throw new PaymentAllocationError('Customer outstanding balance exceeds the supported amount.');
    }
  }
  if (amountKHR > totalOutstanding) {
    throw new PaymentAllocationError(
      `Payment exceeds the outstanding credit balance by ${amountKHR - totalOutstanding} KHR.`
    );
  }

  let remaining = amountKHR;
  const allocations: PaymentAllocation[] = [];
  const allocatedByOrder = new Map<string, number>();

  for (const entry of remainingEligible) {
    if (remaining === 0) break;
    if (entry.outstanding <= 0) continue;
    const allocation = Math.min(remaining, entry.outstanding);
    if (allocation <= 0) continue;
    allocations.push({ orderId: entry.order.id, amountKHR: allocation });
    allocatedByOrder.set(entry.order.id, allocation);
    remaining -= allocation;
  }

  if (remaining !== 0) {
    throw new PaymentAllocationError('Payment could not be fully allocated. No changes were applied.');
  }

  const updatedOrders = orders.map((order) => {
    const allocation = allocatedByOrder.get(order.id);
    if (allocation === undefined) return order;
    const paidAmountKHR = order.paidAmountKHR + allocation;
    if (!Number.isSafeInteger(paidAmountKHR) || paidAmountKHR > order.netTotalKHR) {
      throw new PaymentAllocationError(
        `Payment allocation would exceed the supported balance for order ${order.id}.`
      );
    }
    return {
      ...order,
      paidAmountKHR,
      updatedAt: now,
    };
  });

  return {
    allocations,
    orders: updatedOrders,
    allocatedAmountKHR: amountKHR,
  };
}
