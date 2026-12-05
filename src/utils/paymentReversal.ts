import { LedgerPayment, Ticket } from '../types/lottery';

export class PaymentReversalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentReversalError';
  }
}

export interface PaymentReversalResult {
  payments: LedgerPayment[];
  tickets: Ticket[];
  reversal: LedgerPayment;
}

/**
 * Reverses a ticket-allocated customer collection without deleting its source record.
 * Legacy unallocated collections and payouts are intentionally not reversible here.
 */
export function reverseCreditCollection(
  payments: LedgerPayment[],
  tickets: Ticket[],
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
      'This legacy collection has no ticket allocation. It must be reconciled manually before correction.'
    );
  }
  if (payments.some((payment) => payment.reversalOfPaymentId === original.id)) {
    throw new PaymentReversalError('This payment has already been reversed.');
  }

  const allocationTotals = new Map<string, number>();
  for (const allocation of original.allocations) {
    if (!allocation.ticketId || !Number.isSafeInteger(allocation.amountKHR) || allocation.amountKHR <= 0) {
      throw new PaymentReversalError('The original payment contains an invalid allocation.');
    }
    allocationTotals.set(
      allocation.ticketId,
      (allocationTotals.get(allocation.ticketId) ?? 0) + allocation.amountKHR
    );
  }

  const ticketById = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  for (const [ticketId, amountKHR] of allocationTotals) {
    const ticket = ticketById.get(ticketId);
    if (!ticket || ticket.buyerId !== original.buyerId) {
      throw new PaymentReversalError('A linked ticket is missing or belongs to another customer.');
    }
    if (!Number.isSafeInteger(ticket.paidAmountKHR) || ticket.paidAmountKHR < amountKHR) {
      throw new PaymentReversalError(
        'The ticket payment balance has changed. Reconcile the ticket before reversing this collection.'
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

  const updatedTickets = tickets.map((ticket) => {
    const amountKHR = allocationTotals.get(ticket.id);
    return amountKHR === undefined
      ? ticket
      : { ...ticket, paidAmountKHR: ticket.paidAmountKHR - amountKHR, updatedAt: now };
  });

  return {
    payments: [reversal, ...payments],
    tickets: updatedTickets,
    reversal,
  };
}
