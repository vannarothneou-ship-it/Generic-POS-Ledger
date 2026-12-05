import { Ticket, PaymentAllocation } from '../types/lottery';

export class PaymentAllocationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentAllocationError';
  }
}

export interface CreditAllocationResult {
  allocations: PaymentAllocation[];
  tickets: Ticket[];
  allocatedAmountKHR: number;
}

export function allocateCreditPayment(
  tickets: Ticket[],
  buyerId: string,
  amountKHR: number
): CreditAllocationResult {
  if (!buyerId.trim()) {
    throw new PaymentAllocationError('A valid customer is required.');
  }
  if (!Number.isSafeInteger(amountKHR) || amountKHR <= 0) {
    throw new PaymentAllocationError('Payment amount must be a positive whole-riel amount.');
  }

  const eligible = tickets
    .filter((ticket) => ticket.status === 'ACTIVE' && ticket.buyerId === buyerId && ticket.paymentMode === 'CREDIT')
    .map((ticket) => ({
      ticket,
      outstanding: Math.max(0, ticket.netTotalKHR - ticket.paidAmountKHR),
    }))
    .filter((entry) => entry.outstanding > 0)
    .sort((a, b) => {
      const dateOrder = a.ticket.date.localeCompare(b.ticket.date);
      if (dateOrder !== 0) return dateOrder;
      const createdOrder = a.ticket.createdAt.localeCompare(b.ticket.createdAt);
      return createdOrder !== 0 ? createdOrder : a.ticket.id.localeCompare(b.ticket.id);
    });

  const totalOutstanding = eligible.reduce((sum, entry) => sum + entry.outstanding, 0);
  if (!Number.isSafeInteger(totalOutstanding)) {
    throw new PaymentAllocationError('Customer outstanding balance exceeds the supported amount.');
  }
  if (amountKHR > totalOutstanding) {
    throw new PaymentAllocationError(
      `Payment exceeds the outstanding credit balance by ${amountKHR - totalOutstanding} KHR.`
    );
  }

  let remaining = amountKHR;
  const allocations: PaymentAllocation[] = [];
  const allocatedByTicket = new Map<string, number>();

  for (const entry of eligible) {
    if (remaining === 0) break;
    const allocation = Math.min(remaining, entry.outstanding);
    allocations.push({ ticketId: entry.ticket.id, amountKHR: allocation });
    allocatedByTicket.set(entry.ticket.id, allocation);
    remaining -= allocation;
  }

  if (remaining !== 0) {
    throw new PaymentAllocationError('Payment could not be fully allocated. No changes were applied.');
  }

  const updatedTickets = tickets.map((ticket) => {
    const allocation = allocatedByTicket.get(ticket.id);
    if (allocation === undefined) return ticket;
    return {
      ...ticket,
      paidAmountKHR: ticket.paidAmountKHR + allocation,
      paymentMode: ticket.paidAmountKHR + allocation >= ticket.netTotalKHR ? 'CASH' as const : 'CREDIT' as const,
      updatedAt: new Date().toISOString(),
    };
  });

  return {
    allocations,
    tickets: updatedTickets,
    allocatedAmountKHR: amountKHR,
  };
}
