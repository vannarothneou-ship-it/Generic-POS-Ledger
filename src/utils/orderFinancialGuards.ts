import { BatchOrder, LedgerPayment } from '../types/pos';

export class OrderFinancialGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrderFinancialGuardError';
  }
}

export function hasOrderFinancialActivity(order: BatchOrder, payments: LedgerPayment[]): boolean {
  // Invalid balances must fail closed: do not permit edits or voids against
  // records whose financial state cannot be trusted.
  if (
    !Number.isSafeInteger(order.netTotalKHR) ||
    order.netTotalKHR < 0 ||
    !Number.isSafeInteger(order.paidAmountKHR) ||
    order.paidAmountKHR < 0 ||
    order.paidAmountKHR > order.netTotalKHR
  ) {
    return true;
  }

  const reversedPaymentIds = new Set(
    payments
      .filter((payment) => payment.direction === 'REVERSAL' && payment.reversalOfPaymentId)
      .map((payment) => payment.reversalOfPaymentId as string)
  );

  return (
    order.paidAmountKHR > 0 ||
    Boolean(order.settlementCleared || order.settlementClearedAt) ||
    payments.some((payment) =>
      payment.direction === 'COLLECT_CREDIT' &&
      !reversedPaymentIds.has(payment.id) &&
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
  const hasBlockingEditActivity =
    order.paymentMode === 'CASH'
      ? hasOrderFinancialActivity({ ...order, paidAmountKHR: 0 }, payments) ||
        !Number.isSafeInteger(order.paidAmountKHR) ||
        order.paidAmountKHR < 0 ||
        order.paidAmountKHR > order.netTotalKHR
      : hasOrderFinancialActivity(order, payments);
  if (hasBlockingEditActivity) {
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
  if (reason.trim().length > 240) {
    throw new OrderFinancialGuardError('The void reason must be 240 characters or fewer.');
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
