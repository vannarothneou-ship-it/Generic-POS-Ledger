import test from 'node:test';
import assert from 'node:assert/strict';

import { BatchOrder, BuyerProfile, LedgerPayment } from '../src/types/pos.ts';
import { allocateCreditPayment, PaymentAllocationError } from '../src/utils/paymentAllocation.ts';
import { computeCustomerLedgerSummaries } from '../src/utils/settlementEngine.ts';

const buyer: BuyerProfile = {
  id: 'buyer-1',
  name: 'Allocation Test',
  role: 'WALK_IN',
  discountPercent: 0,
  rateFactorT2: 80,
  rateFactorT3: 700,
  defaultPaymentMode: 'CREDIT',
  allowCreditOverflow: false,
  sessionBudgetLimitKHR: null,
  createdAt: '2026-12-05T00:00:00.000Z',
};

function order(id: string, amount: number, createdAt: string): BatchOrder {
  return {
    id,
    date: '2026-12-04',
    session: 'PM_1630',
    buyerId: buyer.id,
    buyerName: buyer.name,
    discountPercent: 0,
    rateFactorT2: 80,
    rateFactorT3: 700,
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

test('Payment allocation: distributes one collection FIFO across multiple credit orders', () => {
  const first = order('PM-0001', 5000, '2026-12-04T08:00:00.000Z');
  const second = order('PM-0002', 7000, '2026-12-04T09:00:00.000Z');
  const result = allocateCreditPayment([second, first], buyer.id, 8000);

  assert.deepEqual(result.allocations, [
    { orderId: 'PM-0001', amountKHR: 5000 },
    { orderId: 'PM-0002', amountKHR: 3000 },
  ]);
  assert.equal(result.allocatedAmountKHR, 8000);
  assert.equal(result.orders.find((o) => o.id === first.id)?.paidAmountKHR, 5000);
  assert.equal(result.orders.find((o) => o.id === second.id)?.paidAmountKHR, 3000);
  assert.equal(result.orders.find((o) => o.id === second.id)?.paymentMode, 'CREDIT');
});

test('Payment allocation: supports partial and final order payments', () => {
  const first = order('PM-0001', 5000, '2026-12-04T08:00:00.000Z');
  const partial = allocateCreditPayment([first], buyer.id, 2000);
  assert.equal(partial.orders[0].paidAmountKHR, 2000);
  assert.equal(partial.orders[0].paymentMode, 'CREDIT');

  const completed = allocateCreditPayment(partial.orders, buyer.id, 3000);
  assert.equal(completed.orders[0].paidAmountKHR, 5000);
  assert.equal(completed.orders[0].paymentMode, 'CREDIT');
});

test('Payment allocation: ignores voided, other-customer, and fully paid orders', () => {
  const eligible = order('PM-0001', 5000, '2026-12-04T08:00:00.000Z');
  const voided = { ...order('PM-0002', 5000, '2026-12-04T09:00:00.000Z'), status: 'VOIDED' as const };
  const otherBuyer = { ...order('PM-0003', 5000, '2026-12-04T10:00:00.000Z'), buyerId: 'other' };
  const paid = { ...order('PM-0004', 5000, '2026-12-04T11:00:00.000Z'), paidAmountKHR: 5000 };
  const result = allocateCreditPayment([eligible, voided, otherBuyer, paid], buyer.id, 5000);

  assert.deepEqual(result.allocations, [{ orderId: eligible.id, amountKHR: 5000 }]);
  assert.equal(result.orders.find((o) => o.id === voided.id)?.paidAmountKHR, 0);
});

test('Payment allocation: rejects overpayments and invalid amounts without mutating source orders', () => {
  const first = order('PM-0001', 5000, '2026-12-04T08:00:00.000Z');
  assert.throws(() => allocateCreditPayment([first], buyer.id, 6000), PaymentAllocationError);
  assert.throws(() => allocateCreditPayment([first], buyer.id, 0), PaymentAllocationError);
  assert.throws(() => allocateCreditPayment([first], buyer.id, 100.5), PaymentAllocationError);
  assert.equal(first.paidAmountKHR, 0);
});

test('Ledger summary: allocated collections are not deducted twice; legacy unallocated payments remain supported', () => {
  const first = order('PM-0001', 5000, '2026-12-04T08:00:00.000Z');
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
  const summary = computeCustomerLedgerSummaries(
    [buyer],
    allocated.orders,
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
  const legacySummary = computeCustomerLedgerSummaries(
    [buyer],
    [first],
    {},
    [legacyPayment]
  )[0];
  assert.equal(legacySummary.unpaidCreditKHR, 4500);
  assert.equal(legacySummary.netBalanceDueFromBuyerKHR, 4500);
});

test('Payment allocation: legacy unallocated collections reserve the oldest order balance first', () => {
  const first = order('PM-0001', 5000, '2026-12-04T08:00:00.000Z');
  const second = order('PM-0002', 5000, '2026-12-04T09:00:00.000Z');
  const result = allocateCreditPayment([first, second], buyer.id, 4000, 2000);
  assert.deepEqual(result.allocations, [
    { orderId: 'PM-0001', amountKHR: 3000 },
    { orderId: 'PM-0002', amountKHR: 1000 },
  ]);
  assert.equal(result.orders[0].paidAmountKHR, 3000);
  assert.equal(result.orders[1].paidAmountKHR, 1000);
});


test('Payment allocation: rejects legacy collections that exceed all outstanding customer credit', () => {
  const first = order('PM-LEGACY-1', 5000, '2026-12-04T08:00:00.000Z');
  assert.throws(
    () => allocateCreditPayment([first], buyer.id, 1, 6000),
    /unallocated collections exceed/
  );
});

test('Payment allocation: rejects duplicate IDs across all order records before allocation', () => {
  const first = order('PM-DUP-1', 5000, '2026-12-04T08:00:00.000Z');
  const unrelatedDuplicate = { ...order('PM-DUP-1', 3000, '2026-12-04T09:00:00.000Z'), buyerId: 'another-buyer' };
  assert.throws(
    () => allocateCreditPayment([first, unrelatedDuplicate], buyer.id, 1000),
    /duplicate order ID/
  );
});

test('Payment allocation: supports deterministic timestamps and preserves source order objects', () => {
  const first = order('PM-TIME-1', 5000, '2026-12-04T08:00:00.000Z');
  const result = allocateCreditPayment([first], buyer.id, 1000, 0, '2026-12-05T12:00:00.000Z');
  assert.equal(result.orders[0].updatedAt, '2026-12-05T12:00:00.000Z');
  assert.equal(first.paidAmountKHR, 0);
});

test('Payment allocation: skips orders fully covered by legacy unallocated collections (no zero allocations)', () => {
  const first = order('PM-LEGACY-FULL-1', 5000, '2026-12-04T08:00:00.000Z');
  const second = order('PM-LEGACY-FULL-2', 7000, '2026-12-04T09:00:00.000Z');
  const result = allocateCreditPayment([first, second], buyer.id, 3000, 5000);
  assert.deepEqual(result.allocations, [{ orderId: 'PM-LEGACY-FULL-2', amountKHR: 3000 }]);
  assert.equal(result.orders.find((o) => o.id === first.id)?.paidAmountKHR, 0);
  assert.equal(result.orders.find((o) => o.id === second.id)?.paidAmountKHR, 3000);
});

test('Payment allocation: prioritizes targetOrderId when quick-paying a specific ticket', () => {
  const first = order('PM-TARGET-1', 5000, '2026-12-04T08:00:00.000Z');
  const second = order('PM-TARGET-2', 3000, '2026-12-04T09:00:00.000Z');
  const result = allocateCreditPayment(
    [first, second],
    buyer.id,
    3000,
    0,
    '2026-12-05T12:00:00.000Z',
    second.id
  );
  assert.deepEqual(result.allocations, [{ orderId: second.id, amountKHR: 3000 }]);
  assert.equal(result.orders.find((o) => o.id === first.id)?.paidAmountKHR, 0);
  assert.equal(result.orders.find((o) => o.id === second.id)?.paidAmountKHR, 3000);
});
