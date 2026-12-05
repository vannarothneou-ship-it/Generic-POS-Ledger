import { BatchOrder, LedgerPayment } from '../types/pos';

export class OrderFinancialGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrderFinancialGuardError';
  }
}

export function hasOrderFinancialActivity(order: BatchOrder, payments: LedgerPayment[]): boolean {
  return (
    order.paidAmountKHR > 0 ||
    Boolean(order.settlementCleared || order.settlementClearedAt) ||
    payments.some((payment) =>
      payment.allocations?.some((allocation) => allocation.orderId === order.id)
    )
  );
}

export function assertOrderCanBeEdited(
  order: BatchOrder,
  payments: LedgerPayment[],
  nextBuyerId: string
): void {
  if (order.status !== 'ACTIVE') {
    throw new OrderFinancialGuardError('Voided orders cannot be edited.');
  }
  if (hasOrderFinancialActivity(order, payments)) {
    throw new OrderFinancialGuardError(
      'This order has financial activity. Reverse or reconcile it before making changes.'
    );
  }
  if (typeof nextBuyerId !== 'string' || !nextBuyerId.trim()) {
    throw new OrderFinancialGuardError('A valid customer is required.');
  }
}

export function assertOrderCanBeVoided(
  order: BatchOrder,
  payments: LedgerPayment[],
  reason: string
): void {
  if (typeof reason !== 'string' || !reason.trim()) {
    throw new OrderFinancialGuardError('A reason is required to void an order.');
  }
  if (order.status !== 'ACTIVE') {
    throw new OrderFinancialGuardError('Only active orders can be voided.');
  }
  if (hasOrderFinancialActivity(order, payments)) {
    throw new OrderFinancialGuardError(
      'This order has financial activity. Use a refund or reversal workflow before voiding it.'
    );
  }
}
