import { BuyerProfile, LedgerPayment, Ticket } from '../types/lottery';

export type ReconciliationSeverity = 'ERROR' | 'WARNING';

export interface ReconciliationFinding {
  id: string;
  severity: ReconciliationSeverity;
  code: string;
  title: string;
  detail: string;
  entityId?: string;
  amountKHR?: number;
}

export interface LedgerReconciliationReport {
  checkedAt: string;
  findings: ReconciliationFinding[];
  errorCount: number;
  warningCount: number;
  healthy: boolean;
  totals: {
    activeCreditOutstandingKHR: number;
    allocatedCollectionsKHR: number;
    legacyUnallocatedCollectionsKHR: number;
  };
}

/** Read-only integrity checks. This function never modifies source records or balances. */
export function reconcileLedger(
  buyers: BuyerProfile[],
  tickets: Ticket[],
  payments: LedgerPayment[]
): LedgerReconciliationReport {
  const findings: ReconciliationFinding[] = [];
  const add = (
    severity: ReconciliationSeverity,
    code: string,
    title: string,
    detail: string,
    entityId?: string,
    amountKHR?: number
  ) => findings.push({
    id: `${code}:${entityId ?? findings.length}`,
    severity,
    code,
    title,
    detail,
    ...(entityId ? { entityId } : {}),
    ...(amountKHR === undefined ? {} : { amountKHR }),
  });

  const buyerIds = new Set<string>();
  for (const buyer of buyers) {
    if (buyerIds.has(buyer.id)) add('ERROR', 'DUPLICATE_BUYER_ID', 'Duplicate customer ID', `Customer ID ${buyer.id} appears more than once.`, buyer.id);
    buyerIds.add(buyer.id);
  }

  const ticketById = new Map<string, Ticket>();
  for (const ticket of tickets) {
    if (ticketById.has(ticket.id)) add('ERROR', 'DUPLICATE_TICKET_ID', 'Duplicate ticket ID', `Ticket ID ${ticket.id} appears more than once.`, ticket.id);
    else ticketById.set(ticket.id, ticket);

    if (!buyerIds.has(ticket.buyerId)) add('ERROR', 'ORPHAN_TICKET_BUYER', 'Ticket has no customer', `Ticket ${ticket.id} references missing customer ${ticket.buyerId}.`, ticket.id);
    if (!Number.isSafeInteger(ticket.netTotalKHR) || ticket.netTotalKHR < 0 ||
        !Number.isSafeInteger(ticket.paidAmountKHR) || ticket.paidAmountKHR < 0) {
      add('ERROR', 'INVALID_TICKET_MONEY', 'Invalid ticket money values', `Ticket ${ticket.id} has a negative, fractional, or unsafe net/paid amount.`, ticket.id);
    }
    if (ticket.paidAmountKHR > ticket.netTotalKHR) {
      add('ERROR', 'TICKET_OVERPAID', 'Ticket paid amount exceeds its total', `Ticket ${ticket.id} has ${ticket.paidAmountKHR} KHR paid against ${ticket.netTotalKHR} KHR billed.`, ticket.id, ticket.paidAmountKHR - ticket.netTotalKHR);
    }
  }

  const paymentById = new Map<string, LedgerPayment>();
  for (const payment of payments) {
    if (!paymentById.has(payment.id)) paymentById.set(payment.id, payment);
  }
  for (const payment of payments) {
    if (payments.indexOf(payment) !== payments.findIndex((entry) => entry.id === payment.id)) add('ERROR', 'DUPLICATE_PAYMENT_ID', 'Duplicate payment ID', `Payment ID ${payment.id} appears more than once.`, payment.id);
    if (!buyerIds.has(payment.buyerId)) add('ERROR', 'ORPHAN_PAYMENT_BUYER', 'Payment has no customer', `Payment ${payment.id} references missing customer ${payment.buyerId}.`, payment.id);

    if (!Number.isSafeInteger(payment.amountKHR) || payment.amountKHR < 0 && payment.direction !== 'PAY_WINNINGS') {
      add('ERROR', 'INVALID_PAYMENT_AMOUNT', 'Invalid payment amount', `Payment ${payment.id} has an invalid amount for direction ${payment.direction}.`, payment.id);
    }
    if (payment.direction === 'COLLECT_CREDIT' && payment.amountKHR <= 0) {
      add('ERROR', 'INVALID_COLLECTION_AMOUNT', 'Collection must be positive', `Collection ${payment.id} must be greater than zero.`, payment.id);
    }
    if (payment.direction === 'PAY_WINNINGS' && payment.amountKHR >= 0) {
      add('ERROR', 'INVALID_PAYOUT_AMOUNT', 'Payout must be negative', `Payout ${payment.id} must use a negative ledger amount.`, payment.id);
    }
    if (payment.direction === 'REVERSAL') {
      if (!payment.reversalOfPaymentId || !payment.reversalReason?.trim()) {
        add('ERROR', 'INVALID_REVERSAL_EVENT', 'Incomplete reversal record', `Reversal ${payment.id} is missing its source payment or reason.`, payment.id);
      }
      const source = payment.reversalOfPaymentId ? paymentById.get(payment.reversalOfPaymentId) : undefined;
      if (!source) add('ERROR', 'ORPHAN_REVERSAL', 'Reversal source is missing', `Reversal ${payment.id} references a missing payment.`, payment.id);
      else if (source.direction !== 'COLLECT_CREDIT') add('ERROR', 'INVALID_REVERSAL_SOURCE', 'Reversal source is not a collection', `Reversal ${payment.id} does not reference a customer collection.`, payment.id);
    }
  }

  const reversalCounts = new Map<string, number>();
  for (const payment of payments) {
    if (payment.reversalOfPaymentId) {
      reversalCounts.set(payment.reversalOfPaymentId, (reversalCounts.get(payment.reversalOfPaymentId) ?? 0) + 1);
    }
  }
  for (const [sourceId, count] of reversalCounts) {
    if (count > 1) add('ERROR', 'DUPLICATE_REVERSAL', 'Payment reversed more than once', `Payment ${sourceId} has ${count} reversal events.`, sourceId);
  }

  const reversedIds = new Set(reversalCounts.keys());
  const allocatedByTicket = new Map<string, number>();
  let allocatedCollectionsKHR = 0;
  let legacyUnallocatedCollectionsKHR = 0;

  for (const payment of payments) {
    if (payment.direction !== 'COLLECT_CREDIT' || reversedIds.has(payment.id)) continue;
    if (!payment.allocations?.length) {
      legacyUnallocatedCollectionsKHR += payment.amountKHR;
      continue;
    }

    let allocationTotal = 0;
    for (const allocation of payment.allocations) {
      if (!allocation.ticketId || !Number.isSafeInteger(allocation.amountKHR) || allocation.amountKHR <= 0) {
        add('ERROR', 'INVALID_ALLOCATION', 'Invalid payment allocation', `Payment ${payment.id} contains an invalid ticket allocation.`, payment.id);
        continue;
      }
      allocationTotal += allocation.amountKHR;
      const ticket = ticketById.get(allocation.ticketId);
      if (!ticket) {
        add('ERROR', 'ORPHAN_ALLOCATION', 'Allocation references missing ticket', `Payment ${payment.id} references missing ticket ${allocation.ticketId}.`, payment.id, allocation.amountKHR);
      } else if (ticket.buyerId !== payment.buyerId) {
        add('ERROR', 'CROSS_CUSTOMER_ALLOCATION', 'Allocation customer mismatch', `Payment ${payment.id} and ticket ${ticket.id} belong to different customers.`, payment.id, allocation.amountKHR);
      }
      allocatedByTicket.set(allocation.ticketId, (allocatedByTicket.get(allocation.ticketId) ?? 0) + allocation.amountKHR);
    }
    if (allocationTotal !== payment.amountKHR) {
      add('ERROR', 'ALLOCATION_TOTAL_MISMATCH', 'Payment and allocations do not match', `Payment ${payment.id} records ${payment.amountKHR} KHR but allocations total ${allocationTotal} KHR.`, payment.id, Math.abs(payment.amountKHR - allocationTotal));
    }
    allocatedCollectionsKHR += payment.amountKHR;
  }

  for (const [ticketId, allocatedKHR] of allocatedByTicket) {
    const ticket = ticketById.get(ticketId);
    if (ticket && ticket.paymentMode === 'CREDIT' && allocatedKHR > ticket.paidAmountKHR) {
      add('ERROR', 'ALLOCATIONS_EXCEED_PAID', 'Allocations exceed ticket paid amount', `Ticket ${ticketId} has ${allocatedKHR} KHR in active allocations but only ${ticket.paidAmountKHR} KHR recorded as paid.`, ticketId, allocatedKHR - ticket.paidAmountKHR);
    }
  }

  const activeCreditOutstandingKHR = tickets
    .filter((ticket) => ticket.status === 'ACTIVE' && ticket.paymentMode === 'CREDIT')
    .reduce((sum, ticket) => sum + Math.max(0, ticket.netTotalKHR - ticket.paidAmountKHR), 0);
  if (legacyUnallocatedCollectionsKHR > activeCreditOutstandingKHR) {
    add('WARNING', 'LEGACY_COLLECTIONS_EXCEED_CREDIT', 'Legacy collections exceed outstanding credit', `Unallocated historical collections total ${legacyUnallocatedCollectionsKHR} KHR, exceeding active outstanding credit of ${activeCreditOutstandingKHR} KHR. Review manually; no automatic adjustment was made.`, undefined, legacyUnallocatedCollectionsKHR - activeCreditOutstandingKHR);
  }
  if (legacyUnallocatedCollectionsKHR > 0) {
    add('WARNING', 'LEGACY_UNALLOCATED_COLLECTIONS', 'Historical collections need allocation review', `${legacyUnallocatedCollectionsKHR} KHR in legacy collections have no ticket-level allocation and cannot be fully matched automatically.`, undefined, legacyUnallocatedCollectionsKHR);
  }

  const errorCount = findings.filter((finding) => finding.severity === 'ERROR').length;
  const warningCount = findings.filter((finding) => finding.severity === 'WARNING').length;
  return {
    checkedAt: new Date().toISOString(),
    findings,
    errorCount,
    warningCount,
    healthy: errorCount === 0 && warningCount === 0,
    totals: { activeCreditOutstandingKHR, allocatedCollectionsKHR, legacyUnallocatedCollectionsKHR },
  };
}
