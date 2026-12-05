import test from 'node:test';
import assert from 'node:assert/strict';

import { BuyerProfile, LedgerPayment, Ticket } from '../src/types/lottery.ts';
import { allocateCreditPayment, PaymentAllocationError } from '../src/utils/paymentAllocation.ts';
import { computeBuyerLedgerSummaries } from '../src/utils/settlementEngine.ts';

const buyer: BuyerProfile = {
  id: 'buyer-1',
  name: 'Allocation Test',
  role: 'WALK_IN',
  discountPercent: 0,
  multiplier2D: 80,
  multiplier3D: 700,
  defaultPaymentMode: 'CREDIT',
  allowCreditOverflow: false,
  sessionBudgetLimitKHR: null,
  createdAt: '2026-12-05T00:00:00.000Z',
};

function ticket(id: string, amount: number, createdAt: string): Ticket {
  return {
    id,
    date: '2026-12-04',
    session: 'PM_1630',
    buyerId: buyer.id,
    buyerName: buyer.name,
    discountPercent: 0,
    multiplier2D: 80,
    multiplier3D: 700,
    paymentMode: 'CREDIT',
    lines: [],
    totalExpandedEntries: 1,
    grossTotalKHR: amount,
    discountAmountKHR: 0,
    netTotalKHR: amount,
    paidAmountKHR: 0,
    status: 'ACTIVE',
    version: 1,
    revisions: [],
    createdAt,
    updatedAt: createdAt,
  };
}

test('Payment allocation: distributes one collection FIFO across multiple credit tickets', () => {
  const first = ticket('PM-0001', 5000, '2026-12-04T08:00:00.000Z');
  const second = ticket('PM-0002', 7000, '2026-12-04T09:00:00.000Z');
  const result = allocateCreditPayment([second, first], buyer.id, 8000);

  assert.deepEqual(result.allocations, [
    { ticketId: 'PM-0001', amountKHR: 5000 },
    { ticketId: 'PM-0002', amountKHR: 3000 },
  ]);
  assert.equal(result.allocatedAmountKHR, 8000);
  assert.equal(result.tickets.find((t) => t.id === first.id)?.paidAmountKHR, 5000);
  assert.equal(result.tickets.find((t) => t.id === second.id)?.paidAmountKHR, 3000);
  assert.equal(result.tickets.find((t) => t.id === second.id)?.paymentMode, 'CREDIT');
});

test('Payment allocation: supports partial and final ticket payments', () => {
  const first = ticket('PM-0001', 5000, '2026-12-04T08:00:00.000Z');
  const partial = allocateCreditPayment([first], buyer.id, 2000);
  assert.equal(partial.tickets[0].paidAmountKHR, 2000);
  assert.equal(partial.tickets[0].paymentMode, 'CREDIT');

  const completed = allocateCreditPayment(partial.tickets, buyer.id, 3000);
  assert.equal(completed.tickets[0].paidAmountKHR, 5000);
  assert.equal(completed.tickets[0].paymentMode, 'CREDIT');
});

test('Payment allocation: ignores voided, other-customer, and fully paid tickets', () => {
  const eligible = ticket('PM-0001', 5000, '2026-12-04T08:00:00.000Z');
  const voided = { ...ticket('PM-0002', 5000, '2026-12-04T09:00:00.000Z'), status: 'VOIDED' as const };
  const otherBuyer = { ...ticket('PM-0003', 5000, '2026-12-04T10:00:00.000Z'), buyerId: 'other' };
  const paid = { ...ticket('PM-0004', 5000, '2026-12-04T11:00:00.000Z'), paidAmountKHR: 5000 };
  const result = allocateCreditPayment([eligible, voided, otherBuyer, paid], buyer.id, 5000);

  assert.deepEqual(result.allocations, [{ ticketId: eligible.id, amountKHR: 5000 }]);
  assert.equal(result.tickets.find((t) => t.id === voided.id)?.paidAmountKHR, 0);
});

test('Payment allocation: rejects overpayments and invalid amounts without mutating source tickets', () => {
  const first = ticket('PM-0001', 5000, '2026-12-04T08:00:00.000Z');
  assert.throws(() => allocateCreditPayment([first], buyer.id, 6000), PaymentAllocationError);
  assert.throws(() => allocateCreditPayment([first], buyer.id, 0), PaymentAllocationError);
  assert.throws(() => allocateCreditPayment([first], buyer.id, 100.5), PaymentAllocationError);
  assert.equal(first.paidAmountKHR, 0);
});

test('Ledger summary: allocated collections are not deducted twice; legacy unallocated payments remain supported', () => {
  const first = ticket('PM-0001', 5000, '2026-12-04T08:00:00.000Z');
  const allocated = allocateCreditPayment([first], buyer.id, 2000);
  const allocatedPayment: LedgerPayment = {
    id: 'pay-allocated',
    date: '2026-12-05',
    buyerId: buyer.id,
    buyerName: buyer.name,
    amountKHR: 2000,
    direction: 'COLLECT_CREDIT',
    allocations: allocated.allocations,
    note: 'Partial collection',
    createdAt: '2026-12-05T10:00:00.000Z',
  };
  const summary = computeBuyerLedgerSummaries(
    [buyer],
    allocated.tickets,
    {},
    [allocatedPayment]
  )[0];

  assert.equal(summary.unpaidCreditKHR, 3000);
  assert.equal(summary.paymentsCollectedKHR, 2000);
  assert.equal(summary.netBalanceDueFromBuyerKHR, 3000);

  const legacyPayment: LedgerPayment = {
    ...allocatedPayment,
    id: 'pay-legacy',
    allocations: undefined,
    amountKHR: 500,
  };
  const legacySummary = computeBuyerLedgerSummaries(
    [buyer],
    [first],
    {},
    [legacyPayment]
  )[0];
  assert.equal(legacySummary.unpaidCreditKHR, 4500);
  assert.equal(legacySummary.netBalanceDueFromBuyerKHR, 4500);
});

test('Payment allocation: legacy unallocated collections reserve the oldest ticket balance first', () => {
  const first = ticket('PM-0001', 5000, '2026-12-04T08:00:00.000Z');
  const second = ticket('PM-0002', 5000, '2026-12-04T09:00:00.000Z');
  const result = allocateCreditPayment([first, second], buyer.id, 4000, 2000);
  assert.deepEqual(result.allocations, [
    { ticketId: 'PM-0001', amountKHR: 3000 },
    { ticketId: 'PM-0002', amountKHR: 1000 },
  ]);
  assert.equal(result.tickets[0].paidAmountKHR, 3000);
  assert.equal(result.tickets[1].paidAmountKHR, 1000);
});
